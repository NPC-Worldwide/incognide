"""PyInstaller hook for litellm.

litellm >= 1.111 ships a Rust extension (``litellm.rust_bridge._native``) whose
Rust code imports Python modules *by name at runtime* through
``py.import("litellm.rust_bridge.host.<mod>")``.  Because nothing in the Python
source tree imports those modules statically, PyInstaller's module graph never
sees them, and the frozen binary blows up at ``import litellm`` with:

    ModuleNotFoundError: No module named 'litellm.rust_bridge.host.logger'

raised from ``litellm/litellm_core_utils/get_model_cost_map.py`` because
``litellm/__init__.py`` builds the model cost map eagerly at import time via
``NativeModelCostMap`` (which lives in the Rust ``_native`` extension).

Collecting the whole ``litellm.rust_bridge`` package by submodule keeps the
Rust side's runtime import contract satisfied without pinning individual
module names, so new host modules added by litellm are picked up
automatically on the next build.
"""

from PyInstaller.utils.hooks import collect_data_files, collect_submodules

hiddenimports = collect_submodules("litellm.rust_bridge")

# litellm ships JSON/YAML model catalogues and the prebuilt ``_native``
# extension inside the package; both must land in the bundle.
datas = collect_data_files("litellm", includes=["**/*.json", "**/*.yaml", "**/*.yml", "**/*.pyi"])
