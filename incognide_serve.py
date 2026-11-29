import os
import sys


def _install_log_tee():
    log_dir = os.environ.get(
        'INCOGNIDE_LOG_DIR',
        os.path.join(os.path.expanduser('~'), '.npcsh', 'incognide', 'logs'),
    )
    try:
        os.makedirs(log_dir, exist_ok=True)
    except OSError:
        return
    log_path = os.path.join(log_dir, 'backend.log')
    try:
        fh = open(log_path, 'a', buffering=1)
    except OSError:
        return

    class _Tee:
        def __init__(self, underlying, file_handle):
            self._u = underlying
            self._f = file_handle
        def write(self, data):
            try:
                self._u.write(data)
            except Exception:
                pass
            try:
                self._f.write(data)
            except Exception:
                pass
        def flush(self):
            for s in (self._u, self._f):
                try:
                    s.flush()
                except Exception:
                    pass
        def __getattr__(self, name):
            return getattr(self._u, name)

    sys.stdout = _Tee(sys.stdout, fh)
    sys.stderr = _Tee(sys.stderr, fh)


_install_log_tee()

# Work around a PyInstaller/setuptools incompatibility on macOS: newer setuptools
# can expose pkg_resources without NullProvider, but PyInstaller's runtime hook
# (pyi_rth_pkgres.py) subclasses it at import time. If we are frozen, import
# pkg_resources early and, if necessary, inject a minimal NullProvider stub so
# the hook can run.
if getattr(sys, 'frozen', False):
    try:
        import pkg_resources
        if not hasattr(pkg_resources, 'NullProvider'):
            class _MinimalNullProvider(pkg_resources.EmptyProvider):
                def __init__(self, module):
                    self.module = module
                    super().__init__()
            pkg_resources.NullProvider = _MinimalNullProvider
    except Exception:
        pass

def _check_litellm_rust_bridge():
    """Verify the litellm Rust bridge survived freezing; return an error or None.

    litellm >= 1.111 resolves ``litellm.rust_bridge.host.*`` from Rust at
    runtime, so those modules are invisible to PyInstaller's static analysis.
    If ``pyinstaller_hooks/hook-litellm.py`` (or the equivalent
    ``--collect-submodules=litellm.rust_bridge`` flag) is missing from the
    build, ``import litellm`` dies deep inside ``get_model_cost_map`` with a
    bare ``ModuleNotFoundError`` that gives no hint at the real cause.
    """
    try:
        import litellm.rust_bridge.host.logger  # noqa: F401
        import litellm.rust_bridge.host.model_cost  # noqa: F401
    except ImportError as exc:
        return exc
    return None


def _report_unbundled_bridge(exc):
    msg = (
        "\n[PREFLIGHT] litellm.rust_bridge modules were not bundled into this build:\n"
        f"[PREFLIGHT]   {exc!r}\n"
        "[PREFLIGHT] This is a frozen-build configuration problem, not a missing pip\n"
        "[PREFLIGHT] dependency: litellm.rust_bridge ships inside the litellm wheel.\n"
        "[PREFLIGHT] Rebuild with the litellm hook enabled, e.g.\n"
        "[PREFLIGHT]   pyinstaller --additional-hooks-dir=pyinstaller_hooks ... incognide_serve.py\n"
        "[PREFLIGHT] or pass --collect-submodules=litellm.rust_bridge explicitly.\n"
    )
    sys.stderr.write(msg)
    sys.stderr.flush()
    return msg


if getattr(sys, 'frozen', False):
    _bridge_error = _check_litellm_rust_bridge()
    if _bridge_error is not None:
        _report_unbundled_bridge(_bridge_error)
        if sys.argv[1:] == ['--test-import']:
            print("[TEST] FAILED: litellm.rust_bridge.host not bundled")
        sys.exit(1)


from npcpy.serve import start_flask_server

if __name__ == "__main__":
    if sys.argv[1:] == ['--test-import']:
        print("[TEST] Importing npcpy.serve...")
        from npcpy.serve import app
        print("[TEST] Importing npcpy.npc_compiler...")
        from npcpy.npc_compiler import CLIAgent, NPC, Team
        print("[TEST] Importing npcpy.gen.cli_agent...")
        from npcpy.gen.cli_agent import run_cli_agent, _is_cli_provider
        print("[TEST] litellm rust_bridge OK")
        print("[TEST] All imports OK")
        sys.exit(0)

    is_frozen = getattr(sys, 'frozen', False)
    is_dev = not is_frozen

    default_port = '5437' if is_dev else '5337'
    port = os.environ.get('INCOGNIDE_PORT', default_port)

    frontend_port = os.environ.get('FRONTEND_PORT', '7337' if port == '5437' else '6337')

    mode_str = 'dev' if is_dev else 'prod'
    print(f"Starting Flask server on http://0.0.0.0:{port} ({mode_str} mode)")

    incognide_home = os.environ.get('INCOGNIDE_HOME', os.path.expanduser('~/.incognide'))
    if incognide_home.startswith('~'):
        incognide_home = os.path.expanduser(incognide_home)
    db_path = os.environ.get('INCOGNIDE_DB_PATH', os.path.join(incognide_home, 'history.db'))
    if db_path.startswith('~'):
        db_path = os.path.expanduser(db_path)

    teams = {}
    try:
        import yaml
        teams_yaml_path = os.path.join(incognide_home, 'teams.yaml')
        if os.path.isfile(teams_yaml_path):
            with open(teams_yaml_path, 'r') as f:
                yaml_data = yaml.safe_load(f) or {}
            loaded = yaml_data.get('teams', yaml_data)
            if isinstance(loaded, dict):
                for team_name, team_path in loaded.items():
                    tp = os.path.abspath(os.path.expanduser(str(team_path).replace('~', os.path.expanduser('~'))))
                    if os.path.isdir(tp):
                        teams[str(team_name)] = tp
            elif isinstance(loaded, list):
                for team_path in loaded:
                    tp = os.path.abspath(os.path.expanduser(str(team_path).replace('~', os.path.expanduser('~'))))
                    if os.path.isdir(tp):
                        team_name = os.path.basename(tp)
                        teams[team_name] = tp
    except Exception:
        pass

    kg_registry = os.environ.get('INCOGNIDE_KG_REGISTRY', os.path.join(incognide_home, 'kg_registry.yaml'))

    start_flask_server(
        port=port,
        cors_origins=f"localhost:{frontend_port}",
        db_path=db_path,
        teams=teams,
        kg_registry=kg_registry,
        debug=False)
