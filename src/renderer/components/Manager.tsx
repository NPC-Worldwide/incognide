import React, { useEffect, useState, useRef } from 'react';
import AccountPane from './AccountPane';
import ModelManager from './ModelManager';
import {
  Box, Server, Monitor, Info, RefreshCw, Play, Square, RotateCcw,
  Terminal, Maximize2, Minus, X, XIcon, Eye, Trash2, AlertCircle, CheckCircle,
  Download, ExternalLink, Cpu, HardDrive, User, Settings, Activity, Brain,
  ChevronRight, ChevronDown, Copy, Check, Users, Plus, Search, Zap, Lightbulb
} from 'lucide-react';

type TabKey = 'overview' | 'workspaces' | 'backend' | 'device' | 'teams' | 'account' | 'updates' | 'models' | 'activity';

type BackendStatus = 'ok' | 'unhealthy' | 'unreachable' | 'unknown';

interface BackendHealth {
  status: BackendStatus;
  pid?: number | null;
  backendProcess?: { running: boolean; pid?: number; exitCode?: number | null };
  pythonPath?: string;
  backendUrl?: string;
  error?: string;
  timestamp?: string;
}

interface WorkspaceInfo {
  folderPath: string;
  lastAccessed?: number | null;
  firstSeen?: number | null;
  isOpen?: boolean;
}

interface WindowInfo {
  windowId: number;
  title: string;
  folderPath: string | null;
  bounds: { x: number; y: number; width: number; height: number };
  display: number;
}

interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  deviceType: string;
  platform: string;
}

interface ManagerState {
  version: string;
  backend: BackendHealth | null;
  windows: WindowInfo[];
  workspaces: WorkspaceInfo[];
  device: DeviceInfo | null;
}

interface LogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

const api = (window as any).api || {};

function useInterval(callback: () => void, delay: number | null) {
  const savedRef = useRef(callback);
  useEffect(() => { savedRef.current = callback; }, [callback]);
  useEffect(() => {
    if (delay === null) return;
    const id = setInterval(() => savedRef.current(), delay);
    return () => clearInterval(id);
  }, [delay]);
}

function classNames(...args: (string | false | null | undefined)[]) {
  return args.filter(Boolean).join(' ');
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="p-4 text-sm text-rose-400">
          Account pane failed to load: {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

function formatDate(iso?: string) {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleString(); } catch { return iso; }
}

const StatusBadge: React.FC<{ status: BackendStatus }> = ({ status }) => {
  const styles = {
    ok: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    unhealthy: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    unreachable: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
    unknown: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
  }[status];
  const Icon = status === 'ok' ? CheckCircle : status === 'unreachable' ? AlertCircle : Activity;
  return (
    <span className={classNames('inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] border', styles)}>
      <Icon size={12} /> {status.toUpperCase()}
    </span>
  );
};

const OverviewTab: React.FC<{ state: ManagerState; onRefresh: () => void; loading: boolean }> = ({ state, onRefresh, loading }) => {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div className="theme-bg-secondary border theme-border rounded p-4">
          <div className="flex items-center gap-2 theme-text-muted mb-2 text-xs">
            <Info size={14} /> Application
          </div>
          <div className="text-lg font-medium theme-text-primary">Incognide</div>
          <div className="text-sm theme-text-muted">Version {state.version || '—'}</div>
          <button
            onClick={() => api.openExternal?.('https://github.com/NPC-Worldwide/incognide/releases')}
            className="mt-3 inline-flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300"
          >
            <ExternalLink size={12} /> View releases
          </button>
        </div>
        <div className="theme-bg-secondary border theme-border rounded p-4">
          <div className="flex items-center gap-2 theme-text-muted mb-2 text-xs">
            <Server size={14} /> Backend
          </div>
          <div className="text-lg font-medium theme-text-primary">{state.backend?.status ? <StatusBadge status={state.backend.status} /> : '—'}</div>
          <div className="text-sm theme-text-muted mt-1">
            PID {state.backend?.pid ?? '—'} · {state.backend?.backendUrl ?? '—'}
          </div>
          <div className="text-xs theme-text-muted mt-1">
            {state.backend?.pythonPath || 'No python path configured'}
          </div>
        </div>
      </div>
      <div className="theme-bg-secondary border theme-border rounded p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 theme-text-muted text-xs">
            <Monitor size={14} /> Workspaces
          </div>
          <button
            onClick={onRefresh}
            disabled={loading}
            className="p-1 rounded hover:theme-bg-tertiary theme-text-muted disabled:opacity-50"
          >
            <RefreshCw size={14} className={classNames(loading && 'animate-spin')} />
          </button>
        </div>
        <div className="text-2xl font-medium theme-text-primary mt-2">{state.workspaces?.length ?? 0}</div>
        <div className="text-xs theme-text-muted">Saved workspace folders</div>
      </div>
    </div>
  );
};

const WorkspacesTab: React.FC<{ state: ManagerState; onRefresh: () => void; loading: boolean }> = ({ state, onRefresh, loading }) => {
  const [confirmForget, setConfirmForget] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(true);

  const openWorkspace = async (folderPath: string) => {
    await api.openNewWindow?.(folderPath);
    // Reflect the newly opened window without waiting for the next poll.
    setTimeout(() => onRefresh(), 600);
  };

  const forgetWorkspace = (folderPath: string) => {
    api.forgetWorkspace?.(folderPath);
    setConfirmForget(null);
    onRefresh();
  };

  const workspaceIsOpen = (ws: WorkspaceInfo) => (
    typeof ws.isOpen === 'boolean'
      ? ws.isOpen
      : (state.windows || []).some((w) => w.folderPath && w.folderPath.replace(/\/+$/, '') === ws.folderPath.replace(/\/+$/, ''))
  );

  const allWorkspaces = state.workspaces || [];
  const openCount = allWorkspaces.filter(workspaceIsOpen).length;
  const closedCount = allWorkspaces.length - openCount;
  const visibleWorkspaces = showClosed ? allWorkspaces : allWorkspaces.filter(workspaceIsOpen);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-xs theme-text-muted">
          {allWorkspaces.length} known workspace{allWorkspaces.length === 1 ? '' : 's'} · {openCount} open · {closedCount} closed
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => api.reopenClosedWindows?.()}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs bg-blue-600/20 text-blue-400 hover:bg-blue-600/30"
          >
            <ExternalLink size={12} /> Reopen all
          </button>
          <button
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs theme-text-muted hover:theme-bg-tertiary disabled:opacity-50"
          >
            <RefreshCw size={12} className={classNames(loading && 'animate-spin')} /> Refresh
          </button>
        </div>
      </div>
      {allWorkspaces.length === 0 && (
        <div className="theme-bg-secondary border theme-border rounded p-6 text-center text-sm theme-text-muted">
          No saved workspaces.
        </div>
      )}
      {allWorkspaces.length > 0 && (
        <button
          onClick={() => setShowClosed((v) => !v)}
          className="text-[10px] px-2 py-1 rounded border theme-border theme-text-muted hover:theme-bg-tertiary"
        >
          {showClosed ? 'Hide closed workspaces' : `Show ${closedCount} closed workspace${closedCount === 1 ? '' : 's'}`}
        </button>
      )}
      {visibleWorkspaces.map((ws) => {
        const isOpen = workspaceIsOpen(ws);
        return (
          <div
            key={ws.folderPath}
            className={classNames(
              'theme-bg-secondary border theme-border rounded p-3 flex items-center justify-between gap-3',
              !isOpen && 'opacity-60'
            )}
          >
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium theme-text-primary truncate flex items-center gap-1.5">
                {ws.folderPath.split('/').pop() || 'Untitled'}
                <span className={classNames(
                  'text-[9px] px-1.5 py-0.5 rounded font-normal',
                  isOpen ? 'bg-emerald-600/20 text-emerald-300' : 'bg-gray-600/30 theme-text-muted'
                )}>
                  {isOpen ? 'open' : 'closed'}
                </span>
              </div>
              <div className="text-xs theme-text-muted truncate">{ws.folderPath}</div>
              {ws.lastAccessed ? (
                <div className="text-[10px] theme-text-muted mt-0.5">Last opened {formatDate(new Date(ws.lastAccessed).toISOString())}</div>
              ) : null}
            </div>
            <div className="flex items-center gap-1">
              {!isOpen && (
                <button onClick={() => openWorkspace(ws.folderPath)} title="Open workspace" className="p-1.5 rounded hover:theme-bg-tertiary text-emerald-400">
                  <ExternalLink size={14} />
                </button>
              )}
              {isOpen && (
                <button
                  onClick={() => {
                    const win = (state.windows || []).find((w) => w.folderPath && w.folderPath.replace(/\/+$/, '') === ws.folderPath.replace(/\/+$/, ''));
                    if (win) api.focusWindowById?.(win.windowId);
                  }}
                  title="Focus open window"
                  className="p-1.5 rounded hover:theme-bg-tertiary theme-text-muted"
                >
                  <Eye size={14} />
                </button>
              )}
              {confirmForget === ws.folderPath ? (
                <>
                  <button onClick={() => forgetWorkspace(ws.folderPath)} title="Confirm forget" className="p-1.5 rounded hover:theme-bg-tertiary text-rose-400"><Trash2 size={14} /></button>
                  <button onClick={() => setConfirmForget(null)} title="Cancel" className="p-1.5 rounded hover:theme-bg-tertiary theme-text-muted"><XIcon size={14} /></button>
                </>
              ) : (
                <button onClick={() => setConfirmForget(ws.folderPath)} title="Forget saved workspace" className="p-1.5 rounded hover:theme-bg-tertiary theme-text-muted"><Trash2 size={14} /></button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

const BackendTab: React.FC<{ health: BackendHealth | null; onRefresh: () => void }> = ({ health, onRefresh }) => {
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [logs, setLogs] = useState<Record<string, LogEntry[]>>({});
  const [logsOpen, setLogsOpen] = useState(false);
  const [logType, setLogType] = useState<'backend' | 'electron'>('backend');
  const [installOpen, setInstallOpen] = useState(false);
  const [pythonPath, setPythonPath] = useState('');
  const [installProgress, setInstallProgress] = useState<string[]>([]);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (!api.onBackendInstallProgress) return;
    return api.onBackendInstallProgress((data: { text: string }) => {
      setInstallProgress((prev) => [...prev.slice(-200), data.text]);
    });
  }, []);

  const doAction = async (name: string, fn: () => Promise<any>) => {
    setActionLoading(name);
    try { await fn(); } finally { setActionLoading(null); onRefresh(); }
  };

  const loadLogs = async (type: 'backend' | 'electron' = logType) => {
    try {
      const text = await api.readLogFile?.(type);
      const parsed = !text ? [] : text
        .split('\n')
        .filter((l: string) => l.trim())
        .slice(-400)
        .map((line: string) => ({
          timestamp: '',
          level: line.toLowerCase().includes('error') ? 'error' as const : line.toLowerCase().includes('warn') ? 'warn' as const : 'info' as const,
          message: line,
        }));
      setLogs((prev) => ({ ...prev, [type]: parsed }));
      setLogsOpen(true);
    } catch (err) {
      console.error(`Failed to load ${type} logs:`, err);
      setLogs((prev) => ({ ...prev, [type]: [] }));
    }
  };

  // Refresh the visible log every few seconds while the panel is open.
  useEffect(() => {
    if (!logsOpen) return;
    loadLogs(logType);
    const id = setInterval(() => { loadLogs(logType); }, 3000);
    return () => clearInterval(id);
  }, [logsOpen, logType]);

  const openLogsDir = async () => {
    try {
      const dirs = await api.getLogsDir?.();
      if (dirs?.logsDir) api.openFile?.(dirs.logsDir);
    } catch {}
  };

  const handleInstall = async () => {
    if (!pythonPath.trim()) return;
    setInstalling(true);
    setInstallProgress([]);
    try {
      const result = await api.installAndStartBackend?.({ pythonPath: pythonPath.trim(), npcpyExtras: 'lite' });
      if (!result?.success) {
        setInstallProgress((prev) => [...prev, `Failed: ${result?.error || 'unknown error'}`]);
      }
    } catch (err) {
      setInstallProgress((prev) => [...prev, `Error: ${String(err)}`]);
    } finally {
      setInstalling(false);
      onRefresh();
    }
  };

  return (
    <div className="space-y-4">
      <div className="theme-bg-secondary border theme-border rounded p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-sm font-medium theme-text-primary">
            <Server size={14} /> Backend Status
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => doAction('start', () => api.startBackend?.())}
              disabled={!!actionLoading || health?.backendProcess?.running}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30 disabled:opacity-40"
            >
              <Play size={12} /> {actionLoading === 'start' ? 'Starting…' : 'Start'}
            </button>
            <button
              onClick={() => doAction('stop', () => api.stopBackend?.())}
              disabled={!!actionLoading || !health?.backendProcess?.running}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs bg-rose-600/20 text-rose-400 hover:bg-rose-600/30 disabled:opacity-40"
            >
              <Square size={12} /> {actionLoading === 'stop' ? 'Stopping…' : 'Stop'}
            </button>
            <button
              onClick={() => doAction('restart', () => api.restartBackend?.())}
              disabled={!!actionLoading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 disabled:opacity-40"
            >
              <RotateCcw size={12} /> {actionLoading === 'restart' ? 'Restarting…' : 'Restart'}
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="theme-bg-primary border theme-border rounded p-2">
            <div className="theme-text-muted">Status</div>
            <div className="mt-1">{health?.status ? <StatusBadge status={health.status} /> : '—'}</div>
          </div>
          <div className="theme-bg-primary border theme-border rounded p-2">
            <div className="theme-text-muted">Process</div>
            <div className="mt-1 theme-text-primary">{health?.backendProcess?.running ? `Running (PID ${health.pid ?? health.backendProcess.pid ?? '—'})` : 'Not running'}</div>
          </div>
          <div className="theme-bg-primary border theme-border rounded p-2 col-span-2">
            <div className="theme-text-muted">Path</div>
            <div className="mt-1 theme-text-primary font-mono break-all">{health?.pythonPath || '—'}</div>
          </div>
          <div className="theme-bg-primary border theme-border rounded p-2 col-span-2">
            <div className="theme-text-muted">URL</div>
            <div className="mt-1 theme-text-primary font-mono">{health?.backendUrl || '—'}</div>
          </div>
          {health?.error && (
            <div className="theme-bg-primary border theme-border rounded p-2 col-span-2">
              <div className="theme-text-muted">Error</div>
              <div className="mt-1 text-rose-400 text-[11px]">{health.error}</div>
            </div>
          )}
        </div>
      </div>

      <div className="theme-bg-secondary border theme-border rounded p-3">
        <button
          onClick={() => setInstallOpen((v) => !v)}
          className="w-full flex items-center justify-between text-xs font-medium theme-text-primary"
        >
          <span className="flex items-center gap-2"><Download size={14} /> Install / Repair Backend</span>
          {installOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        {installOpen && (
          <div className="mt-3 space-y-2">
            <div className="flex items-center gap-2">
              <input
                value={pythonPath}
                onChange={(e) => setPythonPath(e.target.value)}
                placeholder="/usr/bin/python3"
                className="flex-1 px-2 py-1.5 rounded text-xs theme-bg-primary theme-text-primary border theme-border outline-none focus:border-blue-500"
              />
              <button
                onClick={async () => {
                  const result = await api.findLocalPython?.();
                  if (result?.found) setPythonPath(result.pythonPath);
                }}
                disabled={installing}
                className="px-2 py-1.5 rounded text-xs theme-bg-tertiary theme-text-primary hover:theme-text-muted disabled:opacity-50"
              >
                Auto-find
              </button>
            </div>
            <button
              onClick={handleInstall}
              disabled={installing || !pythonPath.trim()}
              className="px-3 py-1.5 rounded text-xs bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 disabled:opacity-40"
            >
              {installing ? 'Installing…' : 'Install npcpy & start'}
            </button>
            {installProgress.length > 0 && (
              <div className="theme-bg-primary border theme-border rounded p-2 h-40 overflow-auto text-[10px] font-mono theme-text-muted">
                {installProgress.map((line, i) => (
                  <div key={i} className="py-0.5 border-b theme-border last:border-0">{line}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="theme-bg-secondary border theme-border rounded p-3">
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => { setLogsOpen((v) => !v); }}
            className="flex items-center gap-2 text-xs font-medium theme-text-primary"
          >
            <Terminal size={14} /> Logs
            {logsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          <div className="flex items-center gap-1">
            <div className="flex rounded border theme-border overflow-hidden">
              {(['backend', 'electron'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => { setLogType(t); setLogsOpen(true); }}
                  className={classNames(
                    'px-2 py-0.5 text-[10px] capitalize transition-colors',
                    logType === t ? 'bg-blue-600/25 text-blue-300' : 'theme-text-muted hover:theme-bg-tertiary'
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
            <button
              onClick={() => loadLogs(logType)}
              className="p-1 rounded hover:theme-bg-tertiary theme-text-muted"
              title="Refresh log"
            >
              <RefreshCw size={12} />
            </button>
            <button
              onClick={openLogsDir}
              className="p-1 rounded hover:theme-bg-tertiary theme-text-muted"
              title="Open logs folder"
            >
              <ExternalLink size={12} />
            </button>
          </div>
        </div>
        {logsOpen && (
          <div className="mt-3 theme-bg-primary border theme-border rounded p-2 h-64 overflow-auto text-[10px] font-mono theme-text-muted">
            {(logs[logType] || []).length === 0 ? (
              <div className="theme-text-muted italic">No {logType} log entries.</div>
            ) : (
              [...(logs[logType] || [])].reverse().map((entry, i) => (
                <div key={i} className={classNames('py-0.5 border-b theme-border last:border-0 whitespace-pre-wrap break-all', entry.level === 'error' && 'text-rose-400', entry.level === 'warn' && 'text-amber-400')}>
                  {entry.message}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};

const DeviceTab: React.FC<{ device: DeviceInfo | null }> = ({ device }) => {
  const [copied, setCopied] = useState(false);
  const [name, setName] = useState(device?.deviceName || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(device?.deviceName || '');
  }, [device?.deviceName]);

  const copyId = () => {
    if (!device?.deviceId) return;
    navigator.clipboard.writeText(device.deviceId).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const saveName = async () => {
    if (!name.trim()) return;
    setSaving(true);
    await api.setDeviceName?.(name.trim());
    setSaving(false);
  };

  if (!device) {
    return (
      <div className="theme-bg-secondary border theme-border rounded p-6 text-center text-sm theme-text-muted">
        Device information unavailable.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="theme-bg-secondary border theme-border rounded p-4">
        <div className="flex items-center gap-2 theme-text-muted text-xs mb-3">
          <Cpu size={14} /> Device
        </div>
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between">
            <span className="theme-text-muted">Name</span>
            <div className="flex items-center gap-2">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="px-2 py-1 rounded text-xs theme-bg-primary theme-text-primary border theme-border outline-none focus:border-blue-500 w-48"
              />
              <button
                onClick={saveName}
                disabled={saving || name.trim() === device.deviceName}
                className="px-2 py-1 rounded text-xs bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 disabled:opacity-40"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="theme-text-muted">Platform</span>
            <span className="theme-text-primary">{device.platform}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="theme-text-muted">Type</span>
            <span className="theme-text-primary">{device.deviceType}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="theme-text-muted">Device ID</span>
            <button
              onClick={copyId}
              className="inline-flex items-center gap-1.5 text-xs theme-text-primary hover:text-blue-400"
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {device.deviceId}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const UpdatesTab: React.FC<{ version: string }> = ({ version }) => {
  const [checking, setChecking] = useState(false);
  const [latest, setLatest] = useState<string | null>(null);
  const [releaseUrl, setReleaseUrl] = useState<string | null>(null);
  const [hasUpdate, setHasUpdate] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = api.onUpdateDownloadProgress?.((data: { progress: number }) => setDownloadProgress(data.progress));
    return () => unsub?.();
  }, []);

  const check = async () => {
    setChecking(true);
    setLatest(null);
    setHasUpdate(false);
    setReleaseUrl(null);
    setDownloaded(false);
    setDownloadProgress(null);
    setError(null);
    try {
      const result = await api.checkForUpdates?.();
      if (result?.latestVersion) {
        setLatest(result.latestVersion);
        setHasUpdate(!!result.hasUpdate);
        setReleaseUrl(result.releaseUrl || null);
      }
      else if (result?.error) setError(result.error);
      else setError('Update check unavailable.');
    } catch (err) {
      setError(String(err));
    } finally {
      setChecking(false);
    }
  };

  const download = async () => {
    if (!releaseUrl) return;
    setDownloading(true);
    setDownloadProgress(0);
    setError(null);
    try {
      const result = await api.downloadAndInstallUpdate?.({ releaseUrl });
      if (result?.success) setDownloaded(true);
      else setError(result?.error || 'Download failed.');
    } catch (err) {
      setError(String(err));
    } finally {
      setDownloading(false);
    }
  };

  const upToDate = latest === version;

  return (
    <div className="space-y-4">
      <div className="theme-bg-secondary border theme-border rounded p-4">
        <div className="flex items-center gap-2 theme-text-muted text-xs mb-3">
          <Download size={14} /> Updates
        </div>
        <div className="text-sm theme-text-primary">Current version: <span className="font-medium">{version || '—'}</span></div>
        <div className="mt-3 flex items-center gap-3">
          <button
            onClick={check}
            disabled={checking}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 disabled:opacity-40"
          >
            <RefreshCw size={12} className={classNames(checking && 'animate-spin')} />
            {checking ? 'Checking…' : 'Check for updates'}
          </button>
          <button
            onClick={() => api.openExternal?.('https://github.com/NPC-Worldwide/incognide/releases/latest')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs theme-bg-tertiary theme-text-primary hover:theme-text-muted"
          >
            <ExternalLink size={12} /> Latest release
          </button>
        </div>
        {latest && (
          <div className={classNames('mt-3 text-sm', upToDate ? 'text-emerald-400' : 'text-amber-400')}>
            {upToDate ? `You are on the latest release (${latest}).` : `Latest release: ${latest}. An update is available.`}
          </div>
        )}
        {hasUpdate && releaseUrl && (
          <div className="mt-3">
            <button
              onClick={download}
              disabled={downloading || downloaded}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30 disabled:opacity-40"
            >
              <Download size={12} className={classNames(downloading && 'animate-spin')} />
              {downloaded ? 'Downloaded — installer launched' : downloading ? `Downloading… ${downloadProgress ?? 0}%` : `Download & install ${latest}`}
            </button>
            {downloading && downloadProgress !== null && (
              <div className="mt-2 h-1.5 theme-bg-tertiary rounded overflow-hidden">
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${downloadProgress}%` }} />
              </div>
            )}
          </div>
        )}
        {error && <div className="mt-3 text-sm text-rose-400">{error}</div>}
      </div>
    </div>
  );
};

const TeamsTab: React.FC<{ workspacePaths?: string[]; windowPaths?: string[] }> = ({ workspacePaths = [], windowPaths = [] }) => {
  const [teams, setTeams] = useState<Record<string, string>>({});
  const [discovered, setDiscovered] = useState<any[]>([]);
  const [scanning, setScanning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newPath, setNewPath] = useState('');

  // Guards against an in-flight read overwriting a newer local edit: any read
  // started before a write is discarded once that write has landed.
  const readSeqRef = useRef(0);
  const load = async () => {
    const seq = ++readSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const result = await api.teamsRead?.();
      if (seq !== readSeqRef.current) return; // superseded by a newer read/write
      if (result?.error) setError(result.error);
      else setTeams(result?.teams || {});
    } catch (err: any) {
      if (seq === readSeqRef.current) setError(err?.message || 'Failed to load teams');
    } finally {
      if (seq === readSeqRef.current) setLoading(false);
    }
  };

  // Writes, then re-reads so the list reflects what actually persisted.
  // The optimistic setTeams() makes the row appear instantly; the read-back
  // keeps the UI honest (the main process normalises paths on read) and makes a
  // failed write visible instead of leaving a phantom row on screen.
  const save = async (updated: Record<string, string>) => {
    setError(null);
    setTeams(updated);
    try {
      const result = await api.teamsWrite?.(updated);
      if (result?.error) {
        // Reconcile first: load() clears the error state at its start, so the
        // reason must be set afterwards or it would be wiped immediately.
        await load();
        setError(result.error);
        return false;
      }
      // Reconcile against disk only when the bridge confirmed a write. If it is
      // absent (non-Electron context) reloading returns {} and would wipe the
      // row we just added.
      if (result?.success) await load();
      return true;
    } catch (err: any) {
      await load();
      setError(err?.message || 'Failed to save teams');
      return false;
    }
  };

  const scan = async () => {
    setScanning(true);
    setError(null);
    try {
      const scanPaths = Array.from(new Set([...workspacePaths, ...windowPaths]));
      const scanArg = scanPaths[0] || '';
      const result = await api.teamsScan?.(scanArg);
      if (result?.error) setError(result.error);
      else setDiscovered(result?.discovered || []);
    } catch (err: any) {
      setError(err?.message || 'Team scan failed');
    }
    setScanning(false);
  };

  const addTeam = async () => {
    const key = newName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!newPath.trim()) {
      setError('Team path is required.');
      return;
    }
    if (!key) {
      // A name made entirely of stripped characters would otherwise fail
      // silently: no error, no row, nothing to explain why.
      setError('Team name must contain at least one letter, number, or underscore.');
      return;
    }
    if (teams[key]) {
      setError(`A team named "${key}" is already registered.`);
      return;
    }
    const ok = await save({ ...teams, [key]: newPath.trim() });
    if (ok) {
      setNewName('');
      setNewPath('');
    }
  };

  const removeTeam = async (key: string) => {
    const updated = { ...teams };
    delete updated[key];
    await save(updated);
  };

  const registerDiscovered = async (team: any) => {
    const key = (team.name || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!key) {
      setError(`Could not derive a team name from "${team.name || team.path}".`);
      return;
    }
    if (teams[key]) {
      setError(`A team named "${key}" is already registered.`);
      return;
    }
    const ok = await save({ ...teams, [key]: team.path });
    if (ok) setDiscovered(prev => prev.filter(t => t.path !== team.path));
  };

  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-4">
      <div className="theme-bg-secondary border theme-border rounded p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 theme-text-muted text-xs">
            <Users size={14} /> Registered Teams
          </div>
          <button
            onClick={load}
            disabled={loading}
            className="p-1 rounded hover:theme-bg-tertiary theme-text-muted disabled:opacity-50"
            title="Refresh"
          >
            <RefreshCw size={14} className={classNames(loading && 'animate-spin')} />
          </button>
        </div>

        {error && <div className="mb-3 text-sm text-rose-400">{error}</div>}

        {Object.keys(teams).length === 0 && (
          <div className="text-sm theme-text-muted mb-3">No teams registered.</div>
        )}

        <div className="space-y-2">
          {Object.entries(teams).sort(([a], [b]) => a.localeCompare(b)).map(([key, teamPath]) => (
            <div key={key} className="flex items-center justify-between px-3 py-2 rounded theme-bg-tertiary border theme-border text-xs">
              <div className="flex-1 min-w-0">
                <div className="font-medium theme-text-primary truncate">{key}</div>
                <div className="theme-text-muted truncate">{teamPath}</div>
              </div>
              <button
                onClick={() => removeTeam(key)}
                className="ml-2 p-1 rounded hover:bg-rose-600/20 text-rose-400"
                title="Remove"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>

        <div className="mt-4 pt-4 border-t theme-border space-y-2">
          <div className="flex items-center gap-2">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="team name"
              className="flex-1 px-2 py-1.5 rounded text-xs theme-bg-primary theme-text-primary border theme-border outline-none focus:border-blue-500"
            />
            <input
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              placeholder="/path/to/npc_team or /path/to/project"
              className="flex-[2] px-2 py-1.5 rounded text-xs theme-bg-primary theme-text-primary border theme-border outline-none focus:border-blue-500"
            />
            <button
              onClick={addTeam}
              disabled={!newName.trim() || !newPath.trim()}
              className="px-3 py-1.5 rounded text-xs bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 disabled:opacity-40 flex items-center gap-1"
            >
              <Plus size={12} /> Add
            </button>
          </div>
        </div>
      </div>

      <div className="theme-bg-secondary border theme-border rounded p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 theme-text-muted text-xs">
            <Search size={14} /> Discover Teams
          </div>
          <button
            onClick={scan}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 disabled:opacity-40"
          >
            <RefreshCw size={12} className={classNames(scanning && 'animate-spin')} />
            {scanning ? 'Scanning…' : 'Scan'}
          </button>
        </div>

        {discovered.length === 0 && !scanning && (
          <div className="text-sm theme-text-muted">No unregistered teams discovered.</div>
        )}

        <div className="space-y-2">
          {discovered.map((team, i) => (
            <div key={i} className="flex items-center justify-between px-3 py-2 rounded theme-bg-tertiary border theme-border text-xs">
              <div className="flex-1 min-w-0">
                <div className="font-medium theme-text-primary truncate flex items-center gap-1.5">
                  {team.name || 'Unknown'}
                  {/* What kind of declaration this is. npcpy loads .npc/.ctx from
                      the registered dir, but agents.md / agents/ from its PARENT,
                      so these are different animals and worth labelling. */}
                  <span className="px-1 py-0.5 rounded text-[9px] font-normal bg-blue-600/20 text-blue-300">
                    {team.kind === 'markdown_team' ? 'agents.md / agents'
                      : team.kind === 'markdown_team_child' ? 'markdown agents'
                      : 'npc_team'}
                  </span>
                  {team.needsCreate && (
                    <span className="px-1 py-0.5 rounded text-[9px] font-normal bg-amber-600/20 text-amber-300" title="Registering creates this directory">
                      creates dir
                    </span>
                  )}
                </div>
                <div className="theme-text-muted truncate">{team.path}</div>
                <div className="theme-text-muted truncate">
                  {team.npcCount || 0} NPC{(team.npcCount || 0) !== 1 ? 's' : ''}
                  {(team.agents || []).length > 0 && (
                    <span className="ml-1 opacity-70">· {team.agents.slice(0, 5).join(', ')}{team.agents.length > 5 ? '…' : ''}</span>
                  )}
                </div>
                {team.reason && <div className="theme-text-muted opacity-60 truncate">{team.reason}</div>}
              </div>
              <button
                onClick={() => registerDiscovered(team)}
                className="ml-2 px-2 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white text-[10px] flex items-center gap-1"
              >
                <Plus size={10} /> Register
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};


interface ActivityInfo {
  type: string;
  data: Record<string, any>;
  timestamp: string;
}

interface ActivityPrediction {
  type: 'suggestion' | 'pattern' | 'optimization';
  confidence: number;
  title: string;
  description: string;
  predictedAction?: string;
  target?: Record<string, any> | null;
  targetDescription?: string;
  top3?: Array<{ action: string; probability: number; target?: Record<string, any> | null; targetDescription?: string }>;
}

const RANGE_OPTIONS: { label: string; hours: number; bucket: number }[] = [
  { label: '1h', hours: 1, bucket: 5 },
  { label: '6h', hours: 6, bucket: 15 },
  { label: '24h', hours: 24, bucket: 60 },
  { label: '7d', hours: 168, bucket: 360 },
  { label: '30d', hours: 720, bucket: 1440 },
];

const CATEGORY_COLORS: Record<string, string> = {
  web: '#38bdf8',
  agent: '#a78bfa',
  editing: '#34d399',
  terminal: '#fbbf24',
  navigation: '#f472b6',
  files: '#fb923c',
  interaction: '#94a3b8',
  other: '#64748b',
};

const categoryColor = (c: string) => CATEGORY_COLORS[c] || CATEGORY_COLORS.other;

const ActivityChart: React.FC<{
  points: any[];
  categories: string[];
  bucketMinutes: number;
  activeCategories: Set<string>;
}> = ({ points, categories, bucketMinutes, activeCategories }) => {
  const [hover, setHover] = useState<{ x: number; y: number; label: string; values: [string, number][] } | null>(null);
  const height = 180;
  const width = 900;
  const padL = 34;
  const padR = 8;
  const padT = 8;
  const padB = 20;

  if (!points.length) {
    return <div className="text-xs theme-text-muted text-center py-10">No activity in this range.</div>;
  }

  const visibleCats = categories.filter(c => activeCategories.has(c));
  const maxY = Math.max(1, ...points.map(p => visibleCats.reduce((s, c) => s + (p[c] || 0), 0)));
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const stepX = points.length > 1 ? innerW / (points.length - 1) : innerW;

  const xAt = (i: number) => padL + (points.length > 1 ? i * stepX : innerW / 2);
  const yAt = (v: number) => padT + innerH - (v / maxY) * innerH;

  // stacked areas, one path per category
  const stackedValues: number[][] = points.map(() => []);
  const baseAccum = points.map(() => 0);
  for (const cat of visibleCats) {
    stackedValues.push(points.map(p => p[cat] || 0));
  }

  const seriesPaths: { cat: string; area: string; line: string }[] = [];
  const cum = points.map(() => 0);
  for (const cat of visibleCats) {
    const lower = [...cum];
    const upper = points.map((p, i) => { cum[i] += (p[cat] || 0); return cum[i]; });
    const topPts = upper.map((v, i) => `${xAt(i)},${yAt(v)}`);
    const botPts = lower.map((v, i) => `${xAt(i)},${yAt(v)}`).reverse();
    seriesPaths.push({
      cat,
      area: `M${topPts.join('L')}L${botPts.join('L')}Z`,
      line: `M${topPts.join('L')}`,
    });
  }

  const fmt = (ts: number) => {
    const d = new Date(ts);
    return bucketMinutes >= 1440
      ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  };

  const tickCount = Math.min(6, points.length);
  const tickIdx = Array.from({ length: tickCount }, (_, k) =>
    Math.round((k * (points.length - 1)) / Math.max(1, tickCount - 1))
  );

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        style={{ height }}
        onMouseLeave={() => setHover(null)}
      >
        {[0, 0.25, 0.5, 0.75, 1].map(f => {
          const v = Math.round(maxY * f);
          return (
            <g key={f}>
              <line x1={padL} x2={width - padR} y1={yAt(v)} y2={yAt(v)} stroke="currentColor" strokeOpacity={0.1} />
              <text x={padL - 6} y={yAt(v) + 3} textAnchor="end" fontSize={9} fill="currentColor" opacity={0.5}>{v}</text>
            </g>
          );
        })}
        {seriesPaths.map(sp => (
          <g key={sp.cat}>
            <path d={sp.area} fill={categoryColor(sp.cat)} fillOpacity={0.55} />
            <path d={sp.line} fill="none" stroke={categoryColor(sp.cat)} strokeWidth={1.2} />
          </g>
        ))}
        {tickIdx.map(i => (
          <text key={i} x={xAt(i)} y={height - 5} textAnchor="middle" fontSize={9} fill="currentColor" opacity={0.5}>
            {fmt(points[i].ts)}
          </text>
        ))}
        {points.map((p, i) => {
          const bw = Math.max(2, stepX);
          return (
            <rect
              key={i}
              x={xAt(i) - bw / 2}
              y={padT}
              width={bw}
              height={innerH}
              fill="transparent"
              onMouseEnter={() => setHover({
                x: xAt(i),
                y: padT,
                label: fmt(p.ts),
                values: visibleCats.map(c => [c, p[c] || 0] as [string, number]).filter(([, v]) => v > 0),
              })}
            />
          );
        })}
      </svg>
      {hover && (
        <div
          className="absolute pointer-events-none z-20 theme-bg-secondary border theme-border rounded px-2 py-1 text-[10px] shadow-lg"
          style={{ left: `${(hover.x / width) * 100}%`, top: 0, transform: 'translateX(-50%)' }}
        >
          <div className="theme-text-primary font-medium mb-0.5">{hover.label}</div>
          {hover.values.length === 0 && <div className="theme-text-muted">no events</div>}
          {hover.values.map(([c, v]) => (
            <div key={c} className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: categoryColor(c) }} />
              <span className="theme-text-muted">{c}</span>
              <span className="theme-text-primary ml-auto">{v}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const ActivityManagerTab: React.FC = () => {
  const [enabled, setEnabled] = useState(false);
  const [model, setModel] = useState('');
  const [provider, setProvider] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiUrl, setApiUrl] = useState('');

  const [predictions, setPredictions] = useState<ActivityPrediction[]>([]);
  const [predictionError, setPredictionError] = useState<string | null>(null);
  const [loadingPred, setLoadingPred] = useState(false);
  const [predictionLogs, setPredictionLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [analytics, setAnalytics] = useState<any>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  const [rangeIdx, setRangeIdx] = useState(2);
  const [source, setSource] = useState<'all' | 'app' | 'web'>('all');
  const [activeCategories, setActiveCategories] = useState<Set<string> | null>(null);

  const [decisionModels, setDecisionModels] = useState<{ model: string; provider: string; label?: string; source?: string }[]>([]);
  const [decisionModelsLoading, setDecisionModelsLoading] = useState(false);
  const [decisionModelsError, setDecisionModelsError] = useState<string | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');

  const range = RANGE_OPTIONS[rangeIdx];

  const loadSettings = async () => {
    const settings = await api.loadGlobalSettings?.().catch(() => null);
    const s = settings?.global_settings || {};
    setEnabled(s.is_activity_intelligence_enabled === true || s.INCOGNIDE_ACTIVITY_INTELLIGENCE_ENABLED === 'true' || s.INCOGNIDE_ACTIVITY_INTELLIGENCE_ENABLED === '1');
    setProvider(s.activity_provider || s.INCOGNIDE_ACTIVITY_PROVIDER || '');
    setModel(s.activity_model || s.INCOGNIDE_ACTIVITY_MODEL || '');
    setApiKey(s.activity_api_key || s.INCOGNIDE_ACTIVITY_API_KEY || '');
    setApiUrl(s.activity_api_url || s.INCOGNIDE_ACTIVITY_API_URL || '');
  };

  const loadAnalytics = async () => {
    setLoadingAnalytics(true);
    try {
      const res = await api.getActivityAnalytics?.({
        sinceHours: range.hours,
        bucketMinutes: range.bucket,
        source,
        categories: activeCategories ? Array.from(activeCategories) : null,
      });
      if (res && !res.error) {
        setAnalytics(res);
        if (activeCategories === null && Array.isArray(res.categories)) {
          setActiveCategories(new Set(res.categories));
        }
      }
    } catch (e) {
      console.error('Analytics load failed:', e);
    }
    setLoadingAnalytics(false);
  };

  const loadPredictions = async () => {
    setLoadingPred(true);
    setPredictionError(null);
    try {
      const res = await api.predictActivityNow?.();
      setPredictions(res?.predictions || []);
      setPredictionError(res?.error || null);
    } catch (e: any) {
      setPredictionError(e?.message || 'failed to predict');
      setPredictions([]);
    }
    setLoadingPred(false);
    loadPredictionLogs();
  };

  const loadPredictionLogs = async (opts: { silent?: boolean } = {}) => {
    if (!opts.silent) setLoadingLogs(true);
    try {
      const res = await api.getPredictionLogs?.({ limit: 50 });
      setPredictionLogs(res?.logs || []);
    } catch (e) {
      console.error('Prediction logs load failed:', e);
    }
    if (!opts.silent) setLoadingLogs(false);
  };

  const loadDecisionModels = async () => {
    setDecisionModelsLoading(true);
    setDecisionModelsError(null);
    try {
      const res = await api.getDecisionModels?.({ ollamaApiUrl: 'http://127.0.0.1:11434' });
      if (res?.error) setDecisionModelsError(res.error);
      setDecisionModels(Array.isArray(res?.models) ? res.models : []);
    } catch (e: any) {
      setDecisionModelsError(e?.message || 'failed to load decision models');
      setDecisionModels([]);
    }
    setDecisionModelsLoading(false);
  };

  useEffect(() => { loadSettings(); loadDecisionModels(); loadPredictionLogs(); }, []);
  useEffect(() => { loadAnalytics(); }, [rangeIdx, source]);

  // Poll so predictions made elsewhere (right sidebar, scheduled daemon job)
  // show up here without a manual refresh.
  useInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    loadPredictionLogs({ silent: true });
  }, 5000);

  // React immediately when another window logs a prediction, instead of waiting
  // for the next poll tick.
  useEffect(() => {
    const unsubscribe = api.onActivityPredictionUpdated?.(() => {
      loadPredictionLogs({ silent: true });
    });
    return () => unsubscribe?.();
  }, []);

  const saveConfig = async (patch: Record<string, string | boolean>) => {
    try {
      const settings = await api.loadGlobalSettings?.().catch(() => ({ global_settings: {} }));
      await api.saveGlobalSettings?.({ global_settings: { ...(settings?.global_settings || {}), ...patch } });
    } catch (err) {
      console.error('Failed to save activity config:', err);
    }
  };

  const toggleEnabled = async () => {
    const next = !enabled;
    setEnabled(next);
    await saveConfig({ is_activity_intelligence_enabled: next });
  };

  const toggleCategory = (cat: string) => {
    setActiveCategories(prev => {
      const next = new Set<string>(prev || (analytics?.categories || []));
      if (next.has(cat)) next.delete(cat); else next.add(cat);
      return next;
    });
  };

  const handleAccept = async (action: string, target?: Record<string, any> | null) => {
    try {
      await api.executeActivitySuggestion?.({ action, target: target || null });
    } catch (err) {
      console.error('Failed to execute suggestion:', err);
    }
  };

  const topSuggestion = predictions.find(p => p.type === 'suggestion');
  const cats: string[] = analytics?.categories || [];
  const visibleCats = activeCategories || new Set(cats);
  const total = analytics?.total ?? 0;

  return (
    <div className="space-y-4" data-activity-intelligence>
      {/* Prediction model */}
      <div className="theme-bg-secondary border theme-border rounded p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-sm font-medium theme-text-primary">
            <Brain size={14} /> Activity Intelligence
          </div>
          <label className="flex items-center gap-2 text-xs theme-text-muted cursor-pointer">
            <input type="checkbox" checked={enabled} onChange={toggleEnabled} />
            Enabled
          </label>
        </div>
        <p className="text-xs theme-text-muted mb-3">
          Predicts your next action from recent activity.
        </p>
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0 relative">
            <button
              type="button"
              onClick={() => { setModelPickerOpen(o => !o); if (!decisionModels.length) loadDecisionModels(); }}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-xs theme-bg-tertiary theme-border border theme-text-primary hover:opacity-90"
            >
              <span className="truncate">
                {model
                  ? `${model}${provider ? ` \u00b7 ${provider}` : ''}`
                  : (decisionModelsLoading ? 'Loading decision models...' : 'Select a decision model')}
              </span>
              <ChevronDown size={12} className="flex-shrink-0 theme-text-muted" />
            </button>

            {modelPickerOpen && (
              <>
                <div className="fixed inset-0 z-40" onMouseDown={() => setModelPickerOpen(false)} />
                <div className="absolute left-0 top-full mt-1 z-50 w-full max-h-80 overflow-auto theme-bg-secondary border theme-border rounded shadow-xl">
                  <div className="sticky top-0 theme-bg-secondary p-1.5 border-b theme-border">
                    <input
                      autoFocus
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder="Search decision models..."
                      className="w-full text-xs theme-bg-tertiary border theme-border rounded px-2 py-1 theme-text-primary"
                    />
                  </div>
                  {decisionModelsError && (
                    <div className="px-2 py-1.5 text-[10px] text-amber-400">{decisionModelsError}</div>
                  )}
                  {(() => {
                    const q = modelSearch.trim().toLowerCase();
                    const filtered = q
                      ? decisionModels.filter(m => m.model.toLowerCase().includes(q) || (m.provider || '').toLowerCase().includes(q))
                      : decisionModels;
                    if (filtered.length === 0) {
                      return (
                        <div className="px-2 py-3 text-xs theme-text-muted text-center">
                          {decisionModelsLoading ? 'Loading...' : 'No decision models found'}
                        </div>
                      );
                    }
                    const groups = new Map<string, typeof filtered>();
                    for (const m of filtered) {
                      const pv = m.provider || 'other';
                      if (!groups.has(pv)) groups.set(pv, []);
                      groups.get(pv)!.push(m);
                    }
                    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([pv, items]) => (
                      <div key={pv}>
                        <div className="px-2 pt-1.5 pb-0.5 text-[10px] uppercase tracking-wide theme-text-muted">
                          {pv} <span className="opacity-60">({items.length})</span>
                        </div>
                        {items.map((m) => {
                          const selected = m.model === model && (m.provider || '') === (provider || '');
                          return (
                            <button
                              key={`${m.provider}:${m.model}`}
                              onClick={() => {
                                setModel(m.model);
                                setProvider(m.provider || '');
                                saveConfig({ activity_model: m.model, activity_provider: m.provider || '' });
                                setModelPickerOpen(false);
                                setModelSearch('');
                              }}
                              className={`w-full text-left px-3 py-1 text-xs flex items-center gap-1.5 hover:theme-bg-tertiary ${selected ? 'text-blue-400' : 'theme-text-primary'}`}
                              title={m.model}
                            >
                              <span className="truncate flex-1">{m.label || m.model}</span>
                              {m.source === 'ollama' && (
                                <span className="text-[9px] px-1 rounded bg-amber-500/20 text-amber-400 flex-shrink-0">local</span>
                              )}
                              {selected && <Check size={11} className="flex-shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    ));
                  })()}
                </div>
              </>
            )}
          </div>
          <button
            onClick={loadPredictions}
            disabled={loadingPred || !enabled}
            className="flex-shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs theme-bg-tertiary hover:opacity-80 theme-text-primary disabled:opacity-50"
            title={enabled ? 'Run a prediction now' : 'Enable Activity Intelligence first'}
          >
            <RefreshCw size={12} className={loadingPred ? 'animate-spin' : ''} /> Predict
          </button>
        </div>

        {predictionError && (() => {
          // "Waiting for new activity" is the anti-repeat guard doing its job, not
          // a failure. Showing it in the error colour would train the user to read
          // a correct outcome as a bug.
          const isWaiting = /waiting for new activity/i.test(predictionError);
          return isWaiting ? (
            <div className="mt-2 flex items-start gap-1.5 text-[10px] theme-text-muted bg-black/20 border theme-border rounded px-2 py-1.5">
              <CheckCircle size={11} className="flex-shrink-0 mt-px" />
              <span className="break-words">{predictionError}</span>
            </div>
          ) : (
            <div className="mt-2 flex items-start gap-1.5 text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded px-2 py-1.5">
              <AlertCircle size={11} className="flex-shrink-0 mt-px" />
              <span className="break-words">{predictionError}</span>
            </div>
          );
        })()}
      </div>

      {/* Next suggestion */}
      {topSuggestion && (
        <div className="theme-bg-secondary border theme-border rounded p-4">
          <div className="flex items-center gap-2 theme-text-muted text-xs mb-2">
            <Lightbulb size={14} /> Next suggestion
          </div>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-lg font-medium theme-text-primary break-words">{topSuggestion.title}</div>
              <div className="text-xs theme-text-muted mt-1">
                {topSuggestion.description} · {((topSuggestion.confidence || 0) * 100).toFixed(0)}% confidence
              </div>
              {topSuggestion.targetDescription && (
                <div className="text-[11px] theme-text-muted mt-1">
                  Acts on: <span className="theme-text-primary">{topSuggestion.targetDescription}</span>
                </div>
              )}
            </div>
            <button
              onClick={() => handleAccept(topSuggestion.predictedAction || '', topSuggestion.target)}
              className="flex-shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded text-xs bg-green-600/20 text-green-400 hover:bg-green-600/30"
              title="Accept suggestion"
            >
              <Check size={12} /> Accept
            </button>
          </div>
          {topSuggestion.top3 && topSuggestion.top3.length > 0 && (
            <div className="mt-3 space-y-1">
              <div className="text-[10px] uppercase theme-text-muted">Runner-ups</div>
              {topSuggestion.top3.map((t: any, i: number) => (
                <button
                  key={i}
                  onClick={() => handleAccept(t.action || '', t.target)}
                  className="w-full flex items-center justify-between text-xs px-2 py-1 rounded hover:theme-bg-tertiary"
                >
                  <span className="theme-text-primary truncate">
                    {t.action?.replace(/:/g, ' · ').replace(/_/g, ' ') || '—'}
                    {t.targetDescription && (
                      <span className="theme-text-muted"> → {t.targetDescription}</span>
                    )}
                  </span>
                  <span className="theme-text-muted flex-shrink-0">{((t.probability || 0) * 100).toFixed(0)}%</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Prediction log */}
      <div className="theme-bg-secondary border theme-border rounded p-4">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 theme-text-primary text-sm font-medium">
            <Brain size={14} /> Prediction log
            <span className="text-xs font-normal theme-text-muted">
              {predictionLogs.length} entries
            </span>
          </div>
          <button
            onClick={() => loadPredictionLogs()}
            disabled={loadingLogs}
            className="p-1 rounded hover:theme-bg-tertiary theme-text-muted disabled:opacity-50"
            title="Refresh prediction log"
          >
            <RefreshCw size={12} className={loadingLogs ? 'animate-spin' : ''} />
          </button>
        </div>

        {predictionLogs.length === 0 ? (
          <div className="text-xs theme-text-muted text-center py-4">
            {loadingLogs ? 'Loading…' : 'No predictions logged yet. Press Predict.'}
          </div>
        ) : (
          <div className="space-y-1 max-h-72 overflow-auto">
            {predictionLogs.map((entry) => {
              const ok = entry.status === 'ok';
              return (
                <div
                  key={entry.id}
                  className="flex items-start gap-2 px-2 py-1.5 rounded theme-bg-tertiary text-[11px]"
                >
                  <span
                    className={`mt-1 w-1.5 h-1.5 rounded-full flex-shrink-0 ${ok ? 'bg-green-400' : 'bg-rose-400'}`}
                    title={ok ? 'success' : 'error'}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="theme-text-primary font-medium">
                        {ok ? (entry.predictedAction || '—').replace(/_/g, ' ') : 'failed'}
                      </span>
                      {ok && typeof entry.confidence === 'number' && (
                        <span className="theme-text-muted">
                          {(entry.confidence * 100).toFixed(0)}%
                        </span>
                      )}
                      <span className="theme-text-muted opacity-60 truncate" title={entry.model || ''}>
                        {entry.provider || '?'}/{entry.model || '?'}
                      </span>
                      <span className="theme-text-muted opacity-60">{entry.trigger}</span>
                      {typeof entry.latencyMs === 'number' && (
                        <span className="theme-text-muted opacity-60">{entry.latencyMs}ms</span>
                      )}
                    </div>
                    {ok && entry.topK && entry.topK.length > 1 && (
                      <div className="theme-text-muted mt-0.5 truncate">
                        {entry.topK.slice(1).map((t: any) => `${t.action} ${(t.probability * 100).toFixed(0)}%`).join(' · ')}
                      </div>
                    )}
                    {!ok && entry.error && (
                      <div className="text-amber-400 mt-0.5 break-words">{entry.error}</div>
                    )}
                  </div>
                  <span className="theme-text-muted opacity-60 flex-shrink-0">
                    {new Date(entry.createdAt).toLocaleTimeString()}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Activity over time */}
      <div className="theme-bg-secondary border theme-border rounded p-4">
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <div className="flex items-center gap-2 theme-text-primary text-sm font-medium">
            <Activity size={14} /> Activity
            <span className="text-xs font-normal theme-text-muted">
              {total.toLocaleString()} events
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="flex rounded overflow-hidden border theme-border">
              {RANGE_OPTIONS.map((r, i) => (
                <button
                  key={r.label}
                  onClick={() => setRangeIdx(i)}
                  className={`px-2 py-0.5 text-[10px] transition-colors ${i === rangeIdx ? 'bg-blue-600/30 text-blue-300' : 'theme-text-muted hover:theme-bg-tertiary'}`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <div className="flex rounded overflow-hidden border theme-border">
              {(['all', 'app', 'web'] as const).map(s => (
                <button
                  key={s}
                  onClick={() => setSource(s)}
                  className={`px-2 py-0.5 text-[10px] capitalize transition-colors ${s === source ? 'bg-blue-600/30 text-blue-300' : 'theme-text-muted hover:theme-bg-tertiary'}`}
                >
                  {s}
                </button>
              ))}
            </div>
            <button onClick={loadAnalytics} disabled={loadingAnalytics} className="p-1 rounded hover:theme-bg-tertiary theme-text-muted disabled:opacity-50">
              <RefreshCw size={12} className={loadingAnalytics ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        <ActivityChart
          points={analytics?.points || []}
          categories={cats}
          bucketMinutes={range.bucket}
          activeCategories={visibleCats}
        />

        {/* Category filter legend */}
        <div className="flex flex-wrap items-center gap-1.5 mt-3">
          {cats.map(c => {
            const on = visibleCats.has(c);
            const count = analytics?.categoryTotals?.[c] || 0;
            return (
              <button
                key={c}
                onClick={() => toggleCategory(c)}
                className={`flex items-center gap-1.5 px-2 py-0.5 rounded border text-[10px] transition-opacity ${on ? 'theme-border' : 'theme-border opacity-40'}`}
                title={`${c}: ${count}`}
              >
                <span className="w-2 h-2 rounded-sm" style={{ background: categoryColor(c) }} />
                <span className="theme-text-primary capitalize">{c}</span>
                <span className="theme-text-muted">{count}</span>
              </button>
            );
          })}
          {cats.length > 0 && (
            <button
              onClick={() => setActiveCategories(new Set(cats))}
              className="text-[10px] theme-text-muted hover:theme-text-primary px-1"
            >
              select all
            </button>
          )}
        </div>
      </div>

      {/* Top items */}
      {analytics?.topLabels?.length > 0 && (
        <div className="theme-bg-secondary border theme-border rounded p-4">
          <div className="theme-text-muted text-xs mb-2">Most frequent</div>
          <div className="space-y-1">
            {analytics.topLabels.map((t: any, i: number) => {
              const max = analytics.topLabels[0]?.count || 1;
              return (
                <div key={i} className="flex items-center gap-2 text-xs">
                  <span className="w-2 h-2 rounded-sm flex-shrink-0" style={{ background: categoryColor(t.category) }} />
                  <span className="theme-text-primary truncate w-56" title={t.label}>{t.label}</span>
                  <div className="flex-1 h-1.5 rounded bg-black/20 overflow-hidden">
                    <div
                      className="h-full rounded"
                      style={{ width: `${(t.count / max) * 100}%`, background: categoryColor(t.category) }}
                    />
                  </div>
                  <span className="theme-text-muted w-10 text-right">{t.count}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};


const Manager: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [state, setState] = useState<ManagerState>({ version: '', backend: null, windows: [], workspaces: [], device: null });
  const [loading, setLoading] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      const [version, backend, windows, workspaces, device] = await Promise.all([
        api.getAppVersion?.().catch(() => null),
        api.backendHealth?.().catch(() => null),
        api.getAllWindowsInfo?.().catch(() => []),
        api.getSavedWorkspaces?.().catch(() => []),
        api.getDeviceInfo?.().catch(() => null),
      ]);
      setState({ version: version || '', backend, windows: windows || [], workspaces: workspaces || [], device });
    } catch (err) {
      console.error('Manager refresh failed:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { refresh(); }, []);
  useInterval(refresh, 5000);

  // Sorted alphabetically by label; the landing tab stays Overview.
  const tabs: { key: TabKey; label: string; icon: React.ElementType }[] = [
    { key: 'account', label: 'Account', icon: User },
    { key: 'activity', label: 'Activity', icon: Brain },
    { key: 'backend', label: 'Backend', icon: Server },
    { key: 'device', label: 'Device', icon: HardDrive },
    { key: 'models', label: 'Models', icon: Box },
    { key: 'overview', label: 'Overview', icon: Box },
    { key: 'teams', label: 'Teams', icon: Users },
    { key: 'updates', label: 'Updates', icon: Download },
    { key: 'workspaces', label: 'Workspaces', icon: Monitor },
  ];

  return (
    <div className="h-screen flex flex-col theme-bg-primary theme-text-primary select-text">
      {/* Title bar only — macOS traffic lights occupy this row, so keep it empty except for a safe title margin. */}
      <div className="h-7 flex-shrink-0 flex items-center px-3 theme-bg-secondary border-b theme-border" style={{ WebkitAppRegion: 'drag' }}>
        <span className="text-xs font-medium theme-text-muted ml-20">Incognide Manager</span>
      </div>

      {/* Action bar sits below the draggable title area so window controls don't overlap. */}
      <div className="h-9 flex-shrink-0 flex items-center justify-between px-3 border-b theme-border">
        <div className="flex items-center gap-2">
          <Settings size={14} className="theme-text-muted" />
          <span className="text-sm font-medium">Incognide Manager</span>
        </div>
        <div className="flex items-center">
          <button
            onClick={refresh}
            disabled={loading}
            className="w-8 h-8 flex items-center justify-center rounded hover:theme-bg-tertiary theme-text-muted disabled:opacity-50"
            title="Refresh"
          >
            <RefreshCw size={14} className={classNames(loading && 'animate-spin')} />
          </button>
          <button
            onClick={() => api.closeManagerWindow?.()}
            className="w-8 h-8 flex items-center justify-center rounded hover:bg-rose-600 hover:text-white theme-text-muted transition-colors"
            title="Close Manager"
          >
            <XIcon size={14} />
          </button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <div className="w-48 flex-shrink-0 border-r theme-border theme-bg-secondary p-2 space-y-1">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                onClick={() => setActiveTab(t.key)}
                className={classNames(
                  'w-full flex items-center gap-2 px-3 py-2 rounded text-xs transition-colors',
                  activeTab === t.key ? 'bg-blue-600/20 text-blue-400' : 'theme-text-muted hover:theme-text-primary hover:theme-bg-tertiary'
                )}
              >
                <Icon size={14} /> {t.label}
              </button>
            );
          })}
        </div>
        <div className={classNames('flex-1', activeTab === 'account' || activeTab === 'models' ? 'overflow-hidden' : 'overflow-auto p-4')}>
          {activeTab === 'overview' && <OverviewTab state={state} onRefresh={refresh} loading={loading} />}
          {activeTab === 'workspaces' && <WorkspacesTab state={state} onRefresh={refresh} loading={loading} />}
          {activeTab === 'backend' && <BackendTab health={state.backend} onRefresh={refresh} />}
          {activeTab === 'device' && <DeviceTab device={state.device} />}
          {activeTab === 'teams' && <TeamsTab workspacePaths={state.workspaces.map(w => w.folderPath)} windowPaths={state.windows.map(w => w.folderPath).filter(Boolean) as string[]} />}
          {activeTab === 'models' && <ModelManager onOpenModelsYaml={async () => { const homeDir = await api.getHomeDir?.(); if (homeDir) api.openFile?.(`${homeDir}/.incognide/models.yaml`); }} />}
          {activeTab === 'account' && (
            <ErrorBoundary>
              <AccountPane nodeId="" />
            </ErrorBoundary>
          )}
          {activeTab === 'updates' && <UpdatesTab version={state.version} />}
          {activeTab === 'activity' && <ActivityManagerTab />}
        </div>
      </div>
    </div>
  );
};

export default Manager;
