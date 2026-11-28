const { app, BrowserWindow, globalShortcut, ipcMain, protocol, shell, BrowserView, safeStorage, session, nativeImage, dialog, screen, Menu } = require('electron');
const { setupWebContentsHandlers } = require('./ipc');
const { desktopCapturer } = require('electron');
const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const simpleGit = require('simple-git');
const fsPromises = require('fs/promises');
const os = require('os');
let pty;
let ptyLoadError = null;
try {
  pty = require('node-pty');
} catch (error) {
  pty = null;
  ptyLoadError = error;
  console.error('Failed to load node-pty:', error.message);
  console.error('Stack:', error.stack);
}

const cron = require('node-cron');

const cronJobs = new Map();
const daemons = new Map();

const sqlite3 = require('sqlite3');
const dbPath = process.env.INCOGNIDE_DB_PATH || path.join(os.homedir(), '.incognide', 'history.db');

let sharedDb = null;
function getSharedDb() {
    if (!sharedDb) {
        sharedDb = new sqlite3.Database(dbPath);
        sharedDb.run('PRAGMA busy_timeout = 5000');
        sharedDb.run('PRAGMA journal_mode = WAL');
    }
    return sharedDb;
}
function closeSharedDb() {
    if (sharedDb) {
        sharedDb.close();
        sharedDb = null;
    }
}
const fetch = require('node-fetch');
const crypto = require('crypto');
const http = require('http');
const yaml = require('js-yaml');

const IS_DEV_MODE = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');
const FRONTEND_PORT = IS_DEV_MODE ? 7337 : 6337;
const BACKEND_PORT = IS_DEV_MODE ? 5437 : 5337;
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;

const INCOGNIDE_BASE = process.env.INCOGNIDE_BASE || path.join(os.homedir(), '.incognide');

let splashWindow = null;

// INCOGNIDE_HOME resolution: env var takes precedence over ~/.incogniderc.
// This is standard POSIX behavior and lets tooling (e.g. the screenshot
// capture harness) point the app at a seeded demo home without mutating
// the user's persistent config.
let INCOGNIDE_HOME = process.env.INCOGNIDE_HOME || '';
if (typeof INCOGNIDE_HOME === 'string' && INCOGNIDE_HOME.startsWith('~')) {
  INCOGNIDE_HOME = INCOGNIDE_HOME.replace('~', os.homedir());
}
if (!INCOGNIDE_HOME) {
  try {
    const _rcPath = path.join(os.homedir(), '.incogniderc');
    if (fs.existsSync(_rcPath)) {
      const _rcContent = fs.readFileSync(_rcPath, 'utf-8');
      const _match = _rcContent.match(/^(?:export\s+)?INCOGNIDE_HOME=(.*)$/m);
      if (_match) {
        let _val = _match[1].trim();
        if ((_val.startsWith('"') && _val.endsWith('"')) || (_val.startsWith("'") && _val.endsWith("'"))) _val = _val.slice(1, -1);
        if (_val.startsWith('~')) _val = _val.replace('~', os.homedir());
        if (_val) INCOGNIDE_HOME = _val;
      }
    }
  } catch {}
}
if (!INCOGNIDE_HOME) {
  INCOGNIDE_HOME = path.join(os.homedir(), '.incognide');
}

function readRcFile(rcPath) {
  const result = {};
  try {
    if (fs.existsSync(rcPath)) {
      for (const line of fs.readFileSync(rcPath, 'utf-8').split('\n')) {
        const m = line.trim().replace(/^export\s+/, '').match(/^(\w+)=(.*)$/);
        if (m) {
          let v = m[2].trim();
          if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
          result[m[1]] = v;
        }
      }
    }
  } catch {}
  return result;
}

function ensureIncognideRc() {
  const rcPath = path.join(os.homedir(), '.incogniderc');
  let lines = [];
  if (fs.existsSync(rcPath)) {
    lines = fs.readFileSync(rcPath, 'utf-8').split('\n').filter(l => l.trim());
  }
  const has = (key) => lines.some(l => l.match(new RegExp(`^(?:export\\s+)?${key}=`)));
  const seed = (key, fallback) => {
    if (!has(key)) {
      const val = process.env[key] || fallback || '';
      if (val) lines.push(`export ${key}=${val}`);
    }
  };
  if (!has('INCOGNIDE_HOME')) lines.push('export INCOGNIDE_HOME=' + path.join(os.homedir(), '.incognide'));
  seed('INCOGNIDE_CHAT_MODEL');
  seed('INCOGNIDE_CHAT_PROVIDER');
  seed('INCOGNIDE_DEFAULT_NPC', 'ledbi');
  // Expand any remaining '~' in INCOGNIDE_HOME line so it never writes a literal tilde.
  lines = lines.map(l => {
    const match = l.match(/^(export\s+)?(INCOGNIDE_HOME=)(.*)$/);
    if (!match) return l;
    let val = match[3];
    if (val.startsWith('~')) val = val.replace('~', os.homedir());
    return `${match[1] || ''}${match[2]}${val}`;
  });
  try {
    fs.writeFileSync(rcPath, lines.join('\n') + '\n');
  } catch (err) {
    console.error('Failed to write .incogniderc:', err);
  }
  if (!fs.existsSync(INCOGNIDE_HOME)) {
    fs.mkdirSync(INCOGNIDE_HOME, { recursive: true });
  }
}
ensureIncognideRc();

function loadShellEnv() {
  const rcPath = path.join(os.homedir(), '.incogniderc');
  try {
    if (fs.existsSync(rcPath)) {
      const content = fs.readFileSync(rcPath, 'utf-8');
      const lines = content.split('\n');
      for (const line of lines) {
        const match = line.match(/^(?:export\s+)?(\w+)=(.*)$/);
        if (match) {
          let value = match[2].trim();
          if ((value.startsWith('"') && value.endsWith('"')) ||
              (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
          }
          if (value && !process.env[match[1]]) {
            if (typeof value === 'string' && value.startsWith('~')) {
              value = value.replace('~', os.homedir());
            }
            process.env[match[1]] = value;
          }
        }
      }
    }
  } catch (e) {
    console.log('Error loading .incogniderc into env:', e.message);
  }
}
loadShellEnv();

const RECENT_PATHS_FILE = path.join(INCOGNIDE_HOME, 'recent_paths.json');
const WINDOW_STATE_FILE = path.join(INCOGNIDE_HOME, 'window_state.json');
const OPEN_WORKSPACES_FILE = path.join(INCOGNIDE_HOME, 'open_workspaces.json');
// Every workspace ever opened, keyed by path, so closed ones remain discoverable.
// Removed only on an explicit "forget" action.
const WORKSPACE_HISTORY_FILE = path.join(INCOGNIDE_HOME, 'workspace_history.json');

function loadRecentPaths() {
  try {
    if (fs.existsSync(RECENT_PATHS_FILE)) {
      const data = JSON.parse(fs.readFileSync(RECENT_PATHS_FILE, 'utf-8'));
      if (Array.isArray(data)) return data;
    }
  } catch (e) {
    console.error('[RECENT_PATHS] Error loading:', e.message);
  }
  return [];
}

function saveRecentPaths(paths) {
  try {
    fs.writeFileSync(RECENT_PATHS_FILE, JSON.stringify(paths, null, 2));
  } catch (e) {
    console.error('[RECENT_PATHS] Error saving:', e.message);
  }
}

function addRecentPath(newPath) {
  const paths = loadRecentPaths();
  const filtered = paths.filter(p => p !== newPath);
  filtered.unshift(newPath);
  saveRecentPaths(filtered.slice(0, 20));
}

const DEFAULT_WINDOW_STATE = { width: 1200, height: 800 };

function loadWindowState() {
  try {
    if (fs.existsSync(WINDOW_STATE_FILE)) {
      const data = JSON.parse(fs.readFileSync(WINDOW_STATE_FILE, 'utf-8'));
      if (data && typeof data.width === 'number' && typeof data.height === 'number' &&
          data.width >= 400 && data.height >= 300) {
        return data;
      }
    }
  } catch (e) {
    console.error('[WINDOW_STATE] Error loading:', e.message);
  }
  return { ...DEFAULT_WINDOW_STATE };
}

function saveWindowState(state) {
  try {
    fs.writeFileSync(WINDOW_STATE_FILE, JSON.stringify(state, null, 2));
  } catch (e) {
    console.error('[WINDOW_STATE] Error saving:', e.message);
  }
}

function loadOpenWorkspaces() {
  try {
    if (fs.existsSync(OPEN_WORKSPACES_FILE)) {
      const data = JSON.parse(fs.readFileSync(OPEN_WORKSPACES_FILE, 'utf-8'));
      if (Array.isArray(data?.paths)) {
        return data.paths.filter(p => typeof p === 'string');
      }
    }
  } catch (e) {
    console.error('[OPEN_WORKSPACES] Error loading:', e.message);
  }
  return [];
}

function saveOpenWorkspaces(paths) {
  try {
    const unique = Array.from(new Set(paths.filter(p => typeof p === 'string')));
    fs.writeFileSync(OPEN_WORKSPACES_FILE, JSON.stringify({ paths: unique, timestamp: Date.now() }, null, 2));
  } catch (e) {
    console.error('[OPEN_WORKSPACES] Error saving:', e.message);
  }
}

function loadWorkspaceHistory() {
  try {
    if (fs.existsSync(WORKSPACE_HISTORY_FILE)) {
      const data = JSON.parse(fs.readFileSync(WORKSPACE_HISTORY_FILE, 'utf-8'));
      if (Array.isArray(data?.workspaces)) {
        return data.workspaces.filter((w) => w && typeof w.path === 'string');
      }
    }
  } catch (e) {
    console.error('[WORKSPACE_HISTORY] Error loading:', e.message);
  }
  return [];
}

function saveWorkspaceHistory(workspaces) {
  try {
    const byPath = new Map();
    for (const w of workspaces) {
      if (!w || typeof w.path !== 'string') continue;
      const normalized = w.path.replace(/\/+$/, '');
      const prev = byPath.get(normalized);
      const lastAccessed = Math.max(prev?.lastAccessed || 0, w.lastAccessed || 0);
      byPath.set(normalized, {
        path: normalized,
        lastAccessed: lastAccessed || Date.now(),
        firstSeen: prev?.firstSeen || w.firstSeen || Date.now(),
      });
    }
    const sorted = Array.from(byPath.values()).sort((a, b) => b.lastAccessed - a.lastAccessed);
    fs.writeFileSync(WORKSPACE_HISTORY_FILE, JSON.stringify({ workspaces: sorted }, null, 2));
  } catch (e) {
    console.error('[WORKSPACE_HISTORY] Error saving:', e.message);
  }
}

// Record a workspace in the durable history. Called on open and on access, never
// on close, so closed workspaces stay listed.
function recordWorkspaceHistory(wsPath, accessedAt) {
  if (!wsPath || typeof wsPath !== 'string') return;
  const normalized = wsPath.replace(/\/+$/, '');
  const history = loadWorkspaceHistory();
  const existing = history.find((w) => w.path.replace(/\/+$/, '') === normalized);
  if (existing) {
    existing.lastAccessed = accessedAt || Date.now();
  } else {
    history.push({ path: normalized, lastAccessed: accessedAt || Date.now(), firstSeen: Date.now() });
  }
  saveWorkspaceHistory(history);
}

function forgetWorkspaceFromHistory(wsPath) {
  if (!wsPath || typeof wsPath !== 'string') return false;
  const normalized = wsPath.replace(/\/+$/, '');
  const history = loadWorkspaceHistory();
  const kept = history.filter((w) => w.path.replace(/\/+$/, '') !== normalized);
  if (kept.length === history.length) return false;
  saveWorkspaceHistory(kept);
  return true;
}

function addOpenWorkspace(wsPath) {
  if (!wsPath || typeof wsPath !== 'string') return;
  const normalized = wsPath.replace(/\/+$/, '');
  const paths = loadOpenWorkspaces();
  if (!paths.includes(normalized)) {
    paths.push(normalized);
    saveOpenWorkspaces(paths);
  }
  recordWorkspaceHistory(normalized);
}

function removeOpenWorkspace(wsPath) {
  if (!wsPath || typeof wsPath !== 'string') return;
  const normalized = wsPath.replace(/\/+$/, '');
  const paths = loadOpenWorkspaces().filter(p => p.replace(/\/+$/, '') !== normalized);
  saveOpenWorkspaces(paths);
}

async function restoreOpenWorkspaces(skipFolder) {
  const skipNorm = skipFolder ? skipFolder.replace(/\/+$/, '') : null;
  const savedPaths = loadOpenWorkspaces();
  const alreadyOpen = new Set(Array.from(workspacePathByWindow.values()).map(p => p.replace(/\/+$/, '')));
  let opened = 0;
  for (const wsPath of savedPaths) {
    const norm = wsPath.replace(/\/+$/, '');
    if (skipNorm && norm === skipNorm) continue;
    if (alreadyOpen.has(norm)) continue;
    try {
      const stat = await fsPromises.stat(wsPath);
      if (!stat.isDirectory()) continue;
    } catch {
      console.log(`[OPEN_WORKSPACES] Skipping missing path: ${wsPath}`);
      continue;
    }
    createWindow({ folder: wsPath });
    alreadyOpen.add(norm);
    opened += 1;
  }
  console.log(`[OPEN_WORKSPACES] Restored ${opened} workspace windows`);
}

function clampWindowStateToDisplays(state) {
  const { screen } = require('electron');
  const displays = screen.getAllDisplays();
  if (!displays.length) return state;
  const primary = screen.getPrimaryDisplay();
  const area = primary.workArea;
  let { x, y, width, height, maximized } = state;
  const fitsSomeDisplay = displays.some(d => {
    const wa = d.workArea;
    return x !== undefined && y !== undefined &&
      x + width > wa.x + 50 && x < wa.x + wa.width - 50 &&
      y + height > wa.y + 50 && y < wa.y + wa.height - 50;
  });
  if (!fitsSomeDisplay || x === undefined || y === undefined) {
    x = area.x + Math.round((area.width - width) / 2);
    y = area.y + Math.round((area.height - height) / 2);
  }
  width = Math.min(width, area.width - 100);
  height = Math.min(height, area.height - 100);
  x = Math.max(area.x, Math.min(x, area.x + area.width - width - 20));
  y = Math.max(area.y, Math.min(y, area.y + area.height - height - 20));
  return { x, y, width, height, maximized: !!maximized };
}

if (IS_DEV_MODE) {
  app.setPath('userData', path.join(INCOGNIDE_HOME, 'dev'));
} else {
  app.setPath('userData', INCOGNIDE_HOME);
}

const logsDir = path.join(INCOGNIDE_HOME, 'logs');
try {
  fs.mkdirSync(logsDir, { recursive: true });
} catch (err) {
  console.error('Failed to create logs directory:', err);
}

const sessionTimestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const electronLogPath = path.join(logsDir, 'electron.log');
const backendLogPath = path.join(logsDir, 'backend.log');

const rotateLogIfNeeded = (logPath) => {
  try {
    if (fs.existsSync(logPath)) {
      const stats = fs.statSync(logPath);
      if (stats.size > 5 * 1024 * 1024) {
        const rotatedPath = logPath.replace('.log', `.${sessionTimestamp}.log`);
        fs.renameSync(logPath, rotatedPath);
      }
    }
  } catch (err) {
    console.error('Log rotation failed:', err);
  }
};

rotateLogIfNeeded(electronLogPath);
rotateLogIfNeeded(backendLogPath);

const electronLogStream = fs.createWriteStream(electronLogPath, { flags: 'a' });
const backendLogStream = fs.createWriteStream(backendLogPath, { flags: 'a' });

let mainWindow = null;


// Google rejects consumer sign-in when it sees an embedded browser that also
// advertises a custom app name. For accounts.google.com only, strip the
// app name token (e.g. "incognide/0.2.36") while keeping the rest of
// Electron's real UA, including "Electron/..." and the real Chromium version.
// This matches the fix used by Mise Browser and keeps Google in its lighter
// sign-in flow instead of routing into BotGuard's strict GlifWebSignIn checks.
const appNameToken = app.getName().replace(/[^a-zA-Z0-9]/g, '.');
const appNameUaRegex = new RegExp(`\\s*${appNameToken}/[\d.]+`, 'gi');
function stripAppNameFromGoogleUA(sess) {
  if (!sess || typeof sess.webRequest?.onBeforeSendHeaders !== 'function') return;
  sess.webRequest.onBeforeSendHeaders({ urls: ['https://accounts.google.com/*'] }, (details, callback) => {
    const headers = { ...details.requestHeaders };
    if (headers['User-Agent']) {
      const original = headers['User-Agent'];
      headers['User-Agent'] = original.replace(appNameUaRegex, '').trim();
      if (headers['User-Agent'] !== original) {
        console.log('[UA] Stripped app name from Google auth UA:', headers['User-Agent']);
      }
    }
    callback({ requestHeaders: headers });
  });
}
app.on('session-created', (sess) => stripAppNameFromGoogleUA(sess));
// Apply to sessions that may already exist (defaultSession, browser-global).
setImmediate(() => {
  try {
    const { session } = require('electron');
    stripAppNameFromGoogleUA(session.defaultSession);
    stripAppNameFromGoogleUA(session.fromPartition('persist:browser-global'));
  } catch (err) {
    console.error('[UA] Failed to hook existing sessions:', err);
  }
});

function getTargetWindow(event) {
    const senderWindow = event.sender ? BrowserWindow.fromWebContents(event.sender) : null;
    if (senderWindow && !senderWindow.isDestroyed()) return senderWindow;
    const focusedWindow = BrowserWindow.getFocusedWindow();
    if (focusedWindow && !focusedWindow.isDestroyed()) return focusedWindow;
    if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
    const anyWindow = BrowserWindow.getAllWindows().find(w => !w.isDestroyed());
    return anyWindow || null;
}

ipcMain.on('window-minimize', (event) => {
    getTargetWindow(event)?.minimize();
});
ipcMain.on('window-maximize', (event) => {
    const win = getTargetWindow(event);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
});
ipcMain.on('window-close', (event) => {
    const win = getTargetWindow(event);
    if (win && !win.isDestroyed()) {
        win.close();
    } else {
        app.quit();
    }
});
ipcMain.handle('window-is-maximized', (event) => {
    return getTargetWindow(event)?.isMaximized() ?? false;
});
function openAttachedDevTools(win) {
  if (!win || win.isDestroyed()) return;
  if (win.webContents.isDevToolsOpened()) {
    win.webContents.closeDevTools();
  } else {
    win.webContents.openDevTools({ mode: 'right' });
  }
}

ipcMain.on('window-open-devtools', (event) => {
  openAttachedDevTools(getTargetWindow(event));
});
ipcMain.on('window-toggle-devtools', (event) => {
  openAttachedDevTools(getTargetWindow(event));
});

ipcMain.on('menu-action', (event, { action, url }) => {
    const win = getTargetWindow(event);
    if (!win) return;
    switch (action) {
        case 'menu-activity-accept': {
            const focused = BrowserWindow.getFocusedWindow();
            const targetWin = focused && !focused.isDestroyed() ? focused : win;
            targetWin?.webContents.send('execute-activity-suggestion', { action: url });
            break;
        }
        case 'reload': win.webContents.reload(); break;
        case 'forceReload': win.webContents.reloadIgnoringCache(); break;
        case 'toggleDevTools': openAttachedDevTools(win); break;
        case 'toggleFullScreen': win.setFullScreen(!win.isFullScreen()); break;
        case 'minimize': win.minimize(); break;
        case 'zoom': if (win.isMaximized()) win.unmaximize(); else win.maximize(); break;
        case 'close': win.close(); break;
        case 'openExternal': shell.openExternal(url || 'https://incognide.com'); break;
        case 'open-manager': createManagerWindow(); break;
        case 'about':
            dialog.showMessageBox(win, {
                type: 'info',
                title: 'About Incognide',
                message: 'Incognide',
                detail: `Version: ${app.getVersion()}\nElectron: ${process.versions.electron}\nChrome: ${process.versions.chrome}\nNode: ${process.versions.node}`
            });
            break;
        default:
            win.webContents.send(action);
    }
});

let pdfView = null;
let uiHidden = false;
let frontendServer = null;
let clerkWebRequestRegistered = false;
let managerWindow = null;

function getMenuTargetWindow(focusedWindow) {
  if (focusedWindow && !focusedWindow.isDestroyed()) return focusedWindow;
  const current = BrowserWindow.getFocusedWindow();
  if (current && !current.isDestroyed()) return current;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  const anyWindow = BrowserWindow.getAllWindows().find(w => !w.isDestroyed());
  return anyWindow || null;
}

function sendToMenuWindow(channel, focusedWindow) {
  const win = getMenuTargetWindow(focusedWindow);
  win?.webContents.send(channel);
}

function applyAppMenu() {
  const isMac = process.platform === 'darwin';
  const menuTemplate = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: (_, focusedWindow) => sendToMenuWindow('menu-open-settings', focusedWindow) },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Chat', click: (_, focusedWindow) => sendToMenuWindow('menu-new-chat', focusedWindow) },
        { label: 'New Terminal', accelerator: isMac ? 'Ctrl+Shift+T' : 'Super+Shift+T', click: (_, focusedWindow) => sendToMenuWindow('menu-new-terminal', focusedWindow) },
        { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T', click: (_, focusedWindow) => sendToMenuWindow('menu-reopen-tab', focusedWindow) },
        { label: 'Reopen Closed Windows', click: (_, focusedWindow) => sendToMenuWindow('menu-reopen-windows', focusedWindow) },
        { label: 'New Browser Tab', accelerator: 'CmdOrCtrl+T', click: (_, focusedWindow) => sendToMenuWindow('browser-new-tab', focusedWindow) },
        { type: 'separator' },
        { label: 'Open File...', accelerator: 'CmdOrCtrl+O', click: (_, focusedWindow) => sendToMenuWindow('menu-open-file', focusedWindow) },
        { label: 'Open Folder...', accelerator: 'CmdOrCtrl+Shift+O', click: (_, focusedWindow) => sendToMenuWindow('open-folder-picker', focusedWindow) },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: (_, focusedWindow) => sendToMenuWindow('menu-save-file', focusedWindow) },
        { label: 'Save As...', accelerator: 'CmdOrCtrl+Shift+S', click: (_, focusedWindow) => sendToMenuWindow('menu-save-file-as', focusedWindow) },
        { type: 'separator' },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: (_, focusedWindow) => sendToMenuWindow('menu-close-tab', focusedWindow) },
        { type: 'separator' },
        ...(isMac ? [] : [
          { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: (_, focusedWindow) => sendToMenuWindow('menu-open-settings', focusedWindow) },
          { type: 'separator' },
          { role: 'quit' }
        ])
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' },
        { role: 'delete' }, { role: 'selectAll' }, { type: 'separator' },
        { label: 'Find', accelerator: 'CmdOrCtrl+F', click: (_, focusedWindow) => sendToMenuWindow('menu-find', focusedWindow) },
        { label: 'Find in Files', accelerator: 'CmdOrCtrl+Shift+F', click: (_, focusedWindow) => sendToMenuWindow('menu-global-search', focusedWindow) }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Command Palette', accelerator: 'CmdOrCtrl+P', click: (_, focusedWindow) => sendToMenuWindow('menu-command-palette', focusedWindow) },
        { type: 'separator' },
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+B', click: (_, focusedWindow) => sendToMenuWindow('menu-toggle-sidebar', focusedWindow) },
        { label: uiHidden ? 'Show UI' : 'Hide UI', accelerator: 'CmdOrCtrl+F11', click: (_, focusedWindow) => sendToMenuWindow('menu-toggle-hide-ui', focusedWindow) },
        { type: 'separator' },
        { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' },
        { type: 'separator' },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: (_, focusedWindow) => sendToMenuWindow('zoom-reset', focusedWindow) },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: (_, focusedWindow) => sendToMenuWindow('zoom-in', focusedWindow) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: (_, focusedWindow) => sendToMenuWindow('zoom-out', focusedWindow) },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', click: (_, focusedWindow) => sendToMenuWindow('menu-new-window', focusedWindow) },
        { label: 'Manager', accelerator: 'CmdOrCtrl+Shift+M', click: () => createManagerWindow() },
        { type: 'separator' },
        { role: 'minimize' }, { role: 'zoom' },
        ...(isMac
          ? [{ type: 'separator' }, { role: 'front' }, { type: 'separator' }, { role: 'window' }]
          : [{ role: 'close' }]),
        { type: 'separator' },
        { label: 'Split Pane Right', click: (_, focusedWindow) => sendToMenuWindow('menu-split-right', focusedWindow) },
        { label: 'Split Pane Down', click: (_, focusedWindow) => sendToMenuWindow('menu-split-down', focusedWindow) }
      ]
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Help & Documentation', click: (_, focusedWindow) => sendToMenuWindow('menu-open-help', focusedWindow) },
        { label: 'Keyboard Shortcuts', accelerator: 'CmdOrCtrl+/', click: (_, focusedWindow) => sendToMenuWindow('menu-show-shortcuts', focusedWindow) },
        { type: 'separator' },
        { label: 'Report Issue', click: () => shell.openExternal('https://github.com/NPC-Worldwide/incognide/issues') },
        { label: 'Visit Website', click: () => shell.openExternal('https://incognide.com') },
        { type: 'separator' },
        {
          label: 'About Incognide',
          click: (_, focusedWindow) => {
            const win = getMenuTargetWindow(focusedWindow);
            dialog.showMessageBox(win || undefined, {
              type: 'info',
              title: 'About Incognide',
              message: 'Incognide',
              detail: `Version: ${app.getVersion()}\nElectron: ${process.versions.electron}\nChrome: ${process.versions.chrome}\nNode: ${process.versions.node}`
            });
          }
        }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));
}

ipcMain.handle('ui:setHidden', (event, hidden) => {
  uiHidden = !!hidden;
  applyAppMenu();
  return { success: true };
});

const ensureTablesExist = async () => {
  console.log('[DB] Ensuring all tables exist...');

  const createHighlightsTable = `
      CREATE TABLE IF NOT EXISTS pdf_highlights (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          file_path TEXT NOT NULL,
          highlighted_text TEXT NOT NULL,
          position_json TEXT NOT NULL,
          annotation TEXT DEFAULT '',
          color TEXT DEFAULT 'yellow',
          timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createBookmarksTable = `
      CREATE TABLE IF NOT EXISTS bookmarks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          url TEXT NOT NULL,
          folder_path TEXT,
          is_global BOOLEAN DEFAULT 0,
          timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createSiteLimitsTable = `
      CREATE TABLE IF NOT EXISTS site_limits (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          domain TEXT NOT NULL,
          folder_path TEXT,
          is_global BOOLEAN DEFAULT 0,
          hourly_time_limit INTEGER DEFAULT 0,
          daily_time_limit INTEGER DEFAULT 0,
          hourly_visit_limit INTEGER DEFAULT 0,
          daily_visit_limit INTEGER DEFAULT 0,
          hourly_time_used INTEGER DEFAULT 0,
          daily_time_used INTEGER DEFAULT 0,
          hourly_visits INTEGER DEFAULT 0,
          daily_visits INTEGER DEFAULT 0,
          last_hourly_reset DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_daily_reset DATE DEFAULT CURRENT_DATE,
          timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(domain, folder_path)
      );
  `;

  const createBrowserHistoryTable = `
      CREATE TABLE IF NOT EXISTS browser_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT,
          url TEXT NOT NULL,
          folder_path TEXT,
          pane_id TEXT,
          navigation_type TEXT DEFAULT 'click',
          visit_count INTEGER DEFAULT 1,
          last_visited DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createBrowserNavigationsTable = `
      CREATE TABLE IF NOT EXISTS browser_navigations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          pane_id TEXT NOT NULL,
          from_url TEXT,
          to_url TEXT NOT NULL,
          navigation_type TEXT DEFAULT 'click',
          folder_path TEXT,
          timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createDrawingsTable = `
      CREATE TABLE IF NOT EXISTS pdf_drawings (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          file_path TEXT NOT NULL,
          page_index INTEGER NOT NULL,
          drawing_type TEXT NOT NULL DEFAULT 'freehand',
          svg_path TEXT NOT NULL,
          stroke_color TEXT DEFAULT '#000000',
          stroke_width REAL DEFAULT 2,
          position_x REAL DEFAULT 0,
          position_y REAL DEFAULT 0,
          width REAL DEFAULT 100,
          height REAL DEFAULT 100,
          timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createJinxExecutionLogTable = `
      CREATE TABLE IF NOT EXISTS jinx_execution_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          jinx_name TEXT NOT NULL,
          npc_name TEXT,
          input_summary TEXT,
          output_summary TEXT,
          status TEXT DEFAULT 'success',
          duration_ms INTEGER,
          folder_path TEXT,
          job_id TEXT,
          job_type TEXT,
          log_file_path TEXT,
          timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createScheduledJobsTable = `
      CREATE TABLE IF NOT EXISTS scheduled_jobs (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          job_type TEXT NOT NULL CHECK(job_type IN ('jinx','finetune_instruction','finetune_diffusers','inference','activity_intelligence','autocomplete','knowledge_graph')),
          schedule TEXT NOT NULL,
          command TEXT,
          npc_name TEXT,
          jinx_name TEXT,
          payload TEXT,
          workspace_path TEXT,
          python_env_config TEXT,
          enabled INTEGER DEFAULT 1,
          next_run_at DATETIME,
          last_run_at DATETIME,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createDaemonStateTable = `
      CREATE TABLE IF NOT EXISTS daemon_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          pid INTEGER,
          port INTEGER,
          started_at DATETIME,
          last_heartbeat DATETIME,
          status TEXT
      );
  `;

  const createActivityLogTable = `
      CREATE TABLE IF NOT EXISTS activity_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          activity_type TEXT,
          activity_data TEXT,
          directory_path TEXT,
          npc TEXT,
          device_id TEXT,
          session_id TEXT,
          timestamp TEXT
      );
  `;

  const createAutocompleteSuggestionsTable = `
      CREATE TABLE IF NOT EXISTS autocomplete_suggestions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp TEXT,
          suggestion_type TEXT,
          input_context TEXT,
          suggestion TEXT,
          accepted INTEGER DEFAULT 0,
          npc TEXT,
          model TEXT,
          provider TEXT,
          directory_path TEXT
      );
  `;

  const createAutocompleteTrainingTable = `
      CREATE TABLE IF NOT EXISTS autocomplete_training (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          suggestion_type TEXT,
          input_text TEXT,
          output_text TEXT,
          accepted INTEGER DEFAULT 0,
          npc TEXT,
          model TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createKnowledgeGraphEntitiesTable = `
      CREATE TABLE IF NOT EXISTS kg_entities (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          entity_type TEXT DEFAULT 'concept',
          source TEXT,
          embedding BLOB,
          metadata TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createKnowledgeGraphRelationsTable = `
      CREATE TABLE IF NOT EXISTS kg_relations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          relation_type TEXT DEFAULT 'semantic',
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createKnowledgeGraphTriplesTable = `
      CREATE TABLE IF NOT EXISTS kg_triples (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          head_entity_id INTEGER NOT NULL,
          relation_id INTEGER NOT NULL,
          tail_entity_id INTEGER NOT NULL,
          weight REAL DEFAULT 1.0,
          source TEXT,
          metadata TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (head_entity_id) REFERENCES kg_entities(id),
          FOREIGN KEY (relation_id) REFERENCES kg_relations(id),
          FOREIGN KEY (tail_entity_id) REFERENCES kg_entities(id)
      );
  `;

  const createKnowledgeGraphLocationsTable = `
      CREATE TABLE IF NOT EXISTS kg_locations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          entity_id INTEGER NOT NULL,
          location_type TEXT NOT NULL,
          location_value TEXT NOT NULL,
          context_snippet TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (entity_id) REFERENCES kg_entities(id)
      );
  `;

  const createKnowledgeGraphEvolutionsTable = `
      CREATE TABLE IF NOT EXISTS kg_evolutions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_type TEXT DEFAULT 'incremental',
          entities_found INTEGER DEFAULT 0,
          triples_created INTEGER DEFAULT 0,
          cross_links INTEGER DEFAULT 0,
          duration_ms INTEGER,
          log_summary TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createConversationHistoryTable = `
      CREATE TABLE IF NOT EXISTS conversation_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          message_id TEXT UNIQUE NOT NULL,
          parent_message_id TEXT,
          branch_id TEXT,
          timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
          role TEXT NOT NULL,
          content TEXT,
          conversation_id TEXT NOT NULL,
          directory_path TEXT,
          model TEXT,
          provider TEXT,
          npc TEXT,
          team TEXT,
          reasoning_content TEXT,
          tool_calls TEXT,
          tool_results TEXT,
          params TEXT,
          input_tokens INTEGER,
          output_tokens INTEGER,
          cost TEXT,
          execution_mode TEXT,
          device_id TEXT,
          device_name TEXT
      );
  `;

  const createMessageAttachmentsTable = `
      CREATE TABLE IF NOT EXISTS message_attachments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          message_id TEXT NOT NULL,
          attachment_name TEXT,
          attachment_type TEXT,
          attachment_data BLOB,
          attachment_size INTEGER,
          file_path TEXT,
          upload_timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createFileIndexTable = `
      CREATE TABLE IF NOT EXISTS file_index (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          path TEXT UNIQUE NOT NULL,
          folder_path TEXT NOT NULL,
          filename TEXT NOT NULL,
          extension TEXT,
          size INTEGER DEFAULT 0,
          mtime INTEGER DEFAULT 0,
          content_hash TEXT,
          content_preview TEXT,
          indexed_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `;

  const createIndexes = `
      CREATE INDEX IF NOT EXISTS idx_file_path ON pdf_highlights(file_path);
      CREATE INDEX IF NOT EXISTS idx_pdf_drawings_file ON pdf_drawings(file_path);
      CREATE INDEX IF NOT EXISTS idx_bookmarks_folder ON bookmarks(folder_path);
      CREATE INDEX IF NOT EXISTS idx_bookmarks_global ON bookmarks(is_global);
      CREATE INDEX IF NOT EXISTS idx_history_folder ON browser_history(folder_path);
      CREATE INDEX IF NOT EXISTS idx_history_url ON browser_history(url);
      CREATE INDEX IF NOT EXISTS idx_history_pane ON browser_history(pane_id);
      CREATE INDEX IF NOT EXISTS idx_navigations_pane ON browser_navigations(pane_id);
      CREATE INDEX IF NOT EXISTS idx_navigations_folder ON browser_navigations(folder_path);
      CREATE INDEX IF NOT EXISTS idx_jinx_log_name ON jinx_execution_log(jinx_name);
      CREATE INDEX IF NOT EXISTS idx_jinx_log_folder ON jinx_execution_log(folder_path);
      CREATE INDEX IF NOT EXISTS idx_jinx_log_job_id ON jinx_execution_log(job_id);
      CREATE INDEX IF NOT EXISTS idx_sched_jobs_enabled ON scheduled_jobs(enabled);
      CREATE INDEX IF NOT EXISTS idx_sched_jobs_next ON scheduled_jobs(next_run_at);
      CREATE INDEX IF NOT EXISTS idx_activity_timestamp ON activity_log(timestamp);
      CREATE INDEX IF NOT EXISTS idx_activity_type ON activity_log(activity_type);
      CREATE INDEX IF NOT EXISTS idx_autocomplete_type ON autocomplete_suggestions(suggestion_type);
      CREATE INDEX IF NOT EXISTS idx_autocomplete_training_type ON autocomplete_training(suggestion_type);
      CREATE INDEX IF NOT EXISTS idx_kg_entity_name ON kg_entities(name);
      CREATE INDEX IF NOT EXISTS idx_kg_entity_type ON kg_entities(entity_type);
      CREATE INDEX IF NOT EXISTS idx_kg_triple_head ON kg_triples(head_entity_id);
      CREATE INDEX IF NOT EXISTS idx_kg_triple_tail ON kg_triples(tail_entity_id);
      CREATE INDEX IF NOT EXISTS idx_kg_triple_relation ON kg_triples(relation_id);
      CREATE INDEX IF NOT EXISTS idx_kg_location_entity ON kg_locations(entity_id);
      CREATE INDEX IF NOT EXISTS idx_kg_location_type ON kg_locations(location_type);
      CREATE INDEX IF NOT EXISTS idx_conv_history_conversation ON conversation_history(conversation_id);
      CREATE INDEX IF NOT EXISTS idx_conv_history_message ON conversation_history(message_id);
      CREATE INDEX IF NOT EXISTS idx_conv_history_timestamp ON conversation_history(timestamp);
      CREATE INDEX IF NOT EXISTS idx_conv_history_directory ON conversation_history(directory_path);
      CREATE INDEX IF NOT EXISTS idx_attachments_message ON message_attachments(message_id);
      CREATE INDEX IF NOT EXISTS idx_file_index_folder ON file_index(folder_path);
      CREATE INDEX IF NOT EXISTS idx_file_index_path ON file_index(path);
      CREATE INDEX IF NOT EXISTS idx_file_index_extension ON file_index(extension);
      CREATE INDEX IF NOT EXISTS idx_file_index_mtime ON file_index(mtime);
  `;

  try {
      await dbQuery(createHighlightsTable);
      await dbQuery(createBookmarksTable);
      await dbQuery(createSiteLimitsTable);
      await dbQuery(createBrowserHistoryTable);
      await dbQuery(createBrowserNavigationsTable);
      await dbQuery(createDrawingsTable);
      await dbQuery(createJinxExecutionLogTable);
      await dbQuery(createScheduledJobsTable);
      await dbQuery(createDaemonStateTable);
      await dbQuery(createActivityLogTable);
      await dbQuery(createAutocompleteSuggestionsTable);
      await dbQuery(createAutocompleteTrainingTable);
      await dbQuery(createKnowledgeGraphEntitiesTable);
      await dbQuery(createKnowledgeGraphRelationsTable);
      await dbQuery(createKnowledgeGraphTriplesTable);
      await dbQuery(createKnowledgeGraphLocationsTable);
      await dbQuery(createKnowledgeGraphEvolutionsTable);
      await dbQuery(createConversationHistoryTable);
      await dbQuery(createMessageAttachmentsTable);
      await dbQuery(createFileIndexTable);
      await dbQuery(createIndexes);

      try {
          await dbQuery(`CREATE VIRTUAL TABLE IF NOT EXISTS file_index_fts USING fts5(path, filename, content_preview, content='file_index', content_rowid=rowid)`);
          await dbQuery(`CREATE TRIGGER IF NOT EXISTS file_index_fts_insert AFTER INSERT ON file_index BEGIN INSERT INTO file_index_fts(rowid, path, filename, content_preview) VALUES (new.rowid, new.path, new.filename, new.content_preview); END`);
          await dbQuery(`CREATE TRIGGER IF NOT EXISTS file_index_fts_delete AFTER DELETE ON file_index BEGIN DELETE FROM file_index_fts WHERE rowid=old.rowid; END`);
          await dbQuery(`CREATE TRIGGER IF NOT EXISTS file_index_fts_update AFTER UPDATE OF content_preview ON file_index BEGIN UPDATE file_index_fts SET content_preview=new.content_preview WHERE rowid=old.rowid; END`);
          console.log('[DB] FTS5 index ready on file_index');
      } catch (ftsErr) {
          console.error('[DB] FTS5 setup error for file_index:', ftsErr.message);
      }

      try {
          await dbQuery(`CREATE VIRTUAL TABLE IF NOT EXISTS conversation_history_fts USING fts5(content, content='conversation_history', content_rowid=rowid)`);
          await dbQuery(`CREATE TRIGGER IF NOT EXISTS conversation_history_fts_insert AFTER INSERT ON conversation_history BEGIN INSERT INTO conversation_history_fts(rowid, content) VALUES (new.rowid, new.content); END`);
          await dbQuery(`CREATE TRIGGER IF NOT EXISTS conversation_history_fts_delete AFTER DELETE ON conversation_history BEGIN DELETE FROM conversation_history_fts WHERE rowid=old.rowid; END`);
          await dbQuery(`CREATE TRIGGER IF NOT EXISTS conversation_history_fts_update AFTER UPDATE OF content ON conversation_history BEGIN UPDATE conversation_history_fts SET content=new.content WHERE rowid=old.rowid; END`);
          console.log('[DB] FTS5 index ready on conversation_history');
      } catch (ftsErr) {
          console.error('[DB] FTS5 setup error:', ftsErr.message);
      }

      const addColumnIfMissing = async (table, column, definition) => {
          const cols = await dbQuery(`PRAGMA table_info(${table})`);
          if (!cols.find(c => c.name === column)) {
              await dbQuery(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
              console.log(`[DB] Added ${column} column to ${table}`);
          }
      };

      await addColumnIfMissing('browser_history', 'pane_id', 'TEXT');
      await addColumnIfMissing('browser_history', 'navigation_type', "TEXT DEFAULT 'click'");
      await addColumnIfMissing('pdf_highlights', 'color', "TEXT DEFAULT 'yellow'");
      await addColumnIfMissing('jinx_execution_log', 'job_id', 'TEXT');
      await addColumnIfMissing('jinx_execution_log', 'job_type', 'TEXT');
      await addColumnIfMissing('jinx_execution_log', 'log_file_path', 'TEXT');
      await addColumnIfMissing('activity_log', 'directory_path', 'TEXT');
      await addColumnIfMissing('activity_log', 'device_id', 'TEXT');
      await addColumnIfMissing('conversation_history', 'device_id', 'TEXT');
      await addColumnIfMissing('conversation_history', 'device_name', 'TEXT');

      try {
          const master = await dbQuery(`SELECT sql FROM sqlite_master WHERE type='table' AND name='scheduled_jobs'`);
          if (master.length && master[0].sql) {
              const needsMigrate = !master[0].sql.includes("'activity_intelligence'") || !master[0].sql.includes("'autocomplete'") || !master[0].sql.includes("'knowledge_graph'");
              if (needsMigrate) {
                  await dbQuery(`ALTER TABLE scheduled_jobs RENAME TO scheduled_jobs_old`);
                  await dbQuery(createScheduledJobsTable);
                  await dbQuery(`INSERT INTO scheduled_jobs SELECT * FROM scheduled_jobs_old`);
                  await dbQuery(`DROP TABLE scheduled_jobs_old`);
                  console.log('[DB] Migrated scheduled_jobs CHECK constraint');
              }
          }
      } catch (migrateErr) {
          console.error('[DB] scheduled_jobs migration error:', migrateErr.message);
      }

      console.log('[DB] All tables are ready.');
  } catch (error) {
      console.error('[DB] FATAL: Could not create tables.', error);
  }
};

app.setAppUserModelId('com.incognide.chat');
app.name = 'incognide';
app.setName('incognide');

const formatLogMessage = (prefix, messages) => {
    const timestamp = new Date().toISOString();
    return `[${timestamp}] ${prefix} ${messages.join(' ')}`;
};

const log = (...messages) => {
    const msg = formatLogMessage('[ELECTRON]', messages);
    console.log(msg);
    electronLogStream.write(`${msg}\n`);
    splashLog(msg);
};

const logBackend = (...messages) => {
    const msg = formatLogMessage('[BACKEND]', messages);
    console.log(msg);
    backendLogStream.write(`${msg}\n`);
    splashLog(msg);
};

const MAX_SPLASH_LOGS = 50;
const pendingSplashLogs = [];

function flushSplashLogs() {
  if (!splashWindow || splashWindow.isDestroyed() || splashWindow.webContents.isLoading()) return;
  while (pendingSplashLogs.length) {
    const msg = pendingSplashLogs.shift();
    splashWindow.webContents.executeJavaScript(`window.__addLog(${JSON.stringify(msg)})`).catch(() => {});
  }
}

function splashLog(message) {
  if (!splashWindow) return;
  pendingSplashLogs.push(message);
  if (pendingSplashLogs.length > MAX_SPLASH_LOGS) {
    pendingSplashLogs.shift();
  }
  flushSplashLogs();
}

const ptySessions = new Map();
const ptyKillTimers = new Map();

const dbQuery = (query, params = []) => {

  const isReadQuery = query.trim().toUpperCase().startsWith('SELECT') || query.trim().toUpperCase().startsWith('PRAGMA');
  console.log(`[DB] EXECUTING: ${query.substring(0, 100).replace(/\s+/g, ' ')}...`, params);

  return new Promise((resolve, reject) => {
      const db = new sqlite3.Database(dbPath, sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE, (err) => {
          if (err) {
              console.error('[DB] CONNECTION ERROR:', err.message);
              return reject(err);
          }
      });

      if (isReadQuery) {

          db.all(query, params, (err, rows) => {
              db.close();
              if (err) {
                  console.error(`[DB] READ FAILED: ${err.message}`);
                  return reject(err);
              }
              resolve(rows);
          });
      } else {

          db.run(query, params, function(err) {
              db.close();
              if (err) {
                  console.error(`[DB] COMMAND FAILED: ${err.message}`);
                  return reject(err);
              }
              resolve({ lastID: this.lastID, changes: this.changes });
          });
      }
  });
};

function parseIncogniderc() {
  const rcPath = path.join(os.homedir(), '.incogniderc');
  const result = {};
  try {
    if (fs.existsSync(rcPath)) {
      const content = fs.readFileSync(rcPath, 'utf-8');
      const lines = content.split('\n');
      for (const line of lines) {
        const match = line.match(/^(?:export\s+)?(\w+)=(.*)$/);
        if (match) {
          let value = match[2].trim();
          if ((value.startsWith('"') && value.endsWith('"')) ||
              (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
          }
          result[match[1]] = value;
        }
      }
    }
  } catch (e) {
    console.log('Error reading .incogniderc:', e.message);
  }
  return result;
}

const DEFAULT_CONFIG = {
  baseDir: path.resolve(INCOGNIDE_HOME),
  stream: true,
  npc: 'ledbi',
};

const DEVICE_CONFIG_PATH = path.join(INCOGNIDE_HOME, 'device.json');

function getOrCreateDeviceId() {
  try {

    const dir = path.dirname(DEVICE_CONFIG_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (fs.existsSync(DEVICE_CONFIG_PATH)) {
      const config = JSON.parse(fs.readFileSync(DEVICE_CONFIG_PATH, 'utf-8'));
      if (config.deviceId) {
        log(`[DEVICE] Using existing device ID: ${config.deviceId}`);
        return config;
      }
    }

    const newConfig = {
      deviceId: crypto.randomUUID(),
      deviceName: os.hostname() || 'My Device',
      deviceType: process.platform,
      createdAt: new Date().toISOString()
    };

    fs.writeFileSync(DEVICE_CONFIG_PATH, JSON.stringify(newConfig, null, 2));
    log(`[DEVICE] Created new device ID: ${newConfig.deviceId}`);
    return newConfig;
  } catch (err) {
    log(`[DEVICE] Error getting/creating device ID: ${err.message}`);
    return {
      deviceId: crypto.randomUUID(),
      deviceName: os.hostname() || 'My Device',
      deviceType: process.platform,
      createdAt: new Date().toISOString(),
      isTemporary: true
    };
  }
}

function updateDeviceConfig(updates) {
  try {
    const currentConfig = getOrCreateDeviceId();
    const newConfig = { ...currentConfig, ...updates, updatedAt: new Date().toISOString() };
    fs.writeFileSync(DEVICE_CONFIG_PATH, JSON.stringify(newConfig, null, 2));
    log(`[DEVICE] Updated device config:`, updates);
    return newConfig;
  } catch (err) {
    log(`[DEVICE] Error updating device config: ${err.message}`);
    return null;
  }
}

const deviceConfig = getOrCreateDeviceId();
log(`[DEVICE] Initialized with device ID: ${deviceConfig.deviceId}, name: ${deviceConfig.deviceName}`);

function generateId() {
  return crypto.randomUUID();
}

const activeStreams = new Map();

let isCapturingScreenshot = false;

let lastScreenshotTime = 0;
const SCREENSHOT_COOLDOWN = 1000;

let backendProcess = null;
let _backendPath = null;
let _spawnArgs = [];
let _backendEnv = null;
let _backendStartupError = null;

function waitForProcessExit(proc, timeoutMs) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null || proc.killed) {
      resolve(true);
      return;
    }
    const onClose = () => resolve(true);
    proc.once('close', onClose);
    const timer = setTimeout(() => {
      proc.removeListener('close', onClose);
      resolve(false);
    }, timeoutMs);
  });
}

async function killBackendProcess() {
  if (!backendProcess) return;
  const proc = backendProcess;
  log(`Killing backend process (pid ${proc.pid})`);
  if (process.platform === 'win32') {
    try {
      execSync(`taskkill /T /PID ${proc.pid}`, { stdio: 'ignore', timeout: 3000 });
    } catch (e) {
      try { proc.kill('SIGTERM'); } catch (e2) {}
    }
  } else {
    try { process.kill(-proc.pid, 'SIGTERM'); } catch (e) {
      try { proc.kill('SIGTERM'); } catch (e2) {}
    }
  }

  const exited = await waitForProcessExit(proc, 3000);
  if (!exited) {
    log('Backend did not exit after SIGTERM, escalating to SIGKILL');
    if (process.platform === 'win32') {
      try {
        execSync(`taskkill /F /T /PID ${proc.pid}`, { stdio: 'ignore' });
      } catch (e) {
        try { proc.kill('SIGKILL'); } catch (e2) {}
      }
    } else {
      try { process.kill(-proc.pid, 'SIGKILL'); } catch (e) {
        try { proc.kill('SIGKILL'); } catch (e2) {}
      }
    }
    await waitForProcessExit(proc, 2000);
  }

  backendProcess = null;
}

function setBackendProcess(proc) {
  backendProcess = proc;
}

let daemonProcess = null;
const DAEMON_SCRIPT_PATH = app.isPackaged
  ? path.join(process.resourcesPath, 'daemon', 'incognide-daemon.js')
  : path.join(__dirname, 'daemon', 'incognide-daemon.js');

function spawnDaemon() {
  if (daemonProcess) {
    log('[daemon] Already spawned');
    return;
  }
  const scriptPath = fs.existsSync(DAEMON_SCRIPT_PATH)
    ? DAEMON_SCRIPT_PATH
    : path.join(__dirname, 'src', 'daemon', 'incognide-daemon.js');
  if (!fs.existsSync(scriptPath)) {
    log(`[daemon] Script not found at ${scriptPath}`);
    return;
  }
  log(`[daemon] Spawning daemon: ${scriptPath}`);
  daemonProcess = spawn(process.execPath, [scriptPath], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
    env: { ...process.env, INCOGNIDE_HOME },
  });
  daemonProcess.stdout.on('data', (d) => {
    log('[daemon stdout]', d.toString().trim());
  });
  daemonProcess.stderr.on('data', (d) => {
    log('[daemon stderr]', d.toString().trim());
  });
  daemonProcess.on('close', (code) => {
    log(`[daemon] exited with code ${code}`);
    daemonProcess = null;
  });
  daemonProcess.on('error', (err) => {
    log(`[daemon] spawn error: ${err.message}`);
    daemonProcess = null;
  });
}

function killDaemon() {
  if (!daemonProcess) {
    log('[daemon] Not running');
    return;
  }
  log('[daemon] Stopping daemon');
  if (process.platform === 'win32') {
    try {
      execSync(`taskkill /F /T /PID ${daemonProcess.pid}`, { stdio: 'ignore' });
    } catch (e) {
      try { daemonProcess.kill('SIGKILL'); } catch (e2) {}
    }
  } else {
    try { process.kill(-daemonProcess.pid, 'SIGTERM'); } catch (e) {
      try { daemonProcess.kill('SIGTERM'); } catch (e2) {}
    }
  }
  daemonProcess = null;
}

async function getDaemonStatus() {
  try {
    const rows = await dbQuery(`SELECT * FROM daemon_state WHERE id = 1`);
    if (!rows.length) return { running: false };
    const state = rows[0];
    let alive = false;
    if (state.pid && state.status === 'running') {
      try {
        process.kill(state.pid, 0);
        alive = true;
      } catch {}
    }
    return { running: alive, pid: state.pid, port: state.port, lastHeartbeat: state.last_heartbeat };
  } catch (err) {
    return { running: false, error: err.message };
  }
}

function spawnBackendProcess(bPath, bArgs, label, env) {
  log(`Spawning backend (${label}): ${bPath} ${bArgs.join(' ')}`);
  const proc = spawn(bPath, bArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
    env: env,
  });

  proc.stdout.on("data", (data) => {
    if (typeof logBackend === 'function') logBackend(`stdout: ${data.toString().trim()}`);
    else log(`Backend stdout: ${data.toString().trim()}`);
  });

  proc.stderr.on("data", (data) => {
    const msg = data.toString().trim();
    if (typeof logBackend === 'function') logBackend(`stderr: ${msg}`);
    else log(`Backend stderr: ${msg}`);
    if (msg.includes('ModuleNotFoundError') || msg.includes('ImportError')) {
      log(`CRITICAL: Backend missing dependencies: ${msg}`);
    }
  });

  proc.on('error', (err) => {
    log(`Backend process error (${label}): ${err.message}`);
  });

  proc.on('close', (code) => {
    if (code !== null && code !== 0) {
      if (typeof logBackend === 'function') logBackend(`Backend server (${label}) exited with code: ${code}`);
      else log(`Backend server (${label}) exited with code: ${code}`);
    }
  });

  return proc;
}

async function waitForServer(maxAttempts = 120, delay = 1000, proc = null) {
  log('Waiting for backend server to start...');

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const checkProc = proc || backendProcess;
    if (checkProc && checkProc.exitCode !== null) {
      log(`Backend process already exited with code ${checkProc.exitCode}, stopping wait`);
      return false;
    }
    try {
      const response = await fetch(`${BACKEND_URL}/api/health`);
      if (response.ok) {
        log(`Backend server is ready (attempt ${attempt}/${maxAttempts})`);
        return true;
      }
    } catch (err) {
      if (attempt === 1 || attempt % 5 === 0 || attempt === maxAttempts) {
        log(`Waiting for server... attempt ${attempt}/${maxAttempts}`);
      }
    }

    await new Promise(resolve => setTimeout(resolve, delay));
  }

  log('Backend server failed to start in the allocated time');
  return false;
}
function scheduleCronJob(job) {
  if (job.task) job.task.stop();
  job.task = cron.schedule(job.schedule, async () => {
    console.log(`[cron] ${job.id}: ${job.command}`);
    const logDir = path.join(INCOGNIDE_HOME, 'npc_team', 'logs');
    const logFile = path.join(logDir, `${job.id}.log`);
    try { await fsPromises.mkdir(logDir, { recursive: true }); } catch {}

    const parts = job.command.replace(/^\//, '').split(/\s+/);
    const jinxName = parts[0];
    const jinxArgs = parts.slice(1);

    const searchDirs = [
      path.join(os.homedir(), '.incognide', 'npc_team', 'jinxes'),
      path.join(INCOGNIDE_HOME, 'npc_team', 'jinxes'),
    ];
    let jinxFile = null;
    for (const dir of searchDirs) {
      try {
        const found = findJinxFile(dir, jinxName);
        if (found) { jinxFile = found; break; }
      } catch {}
    }

    if (!jinxFile) {
      const errMsg = `[cron] ${job.id}: jinx '${jinxName}' not found`;
      console.error(errMsg);
      await fsPromises.writeFile(logFile, errMsg + '\n');
      return;
    }

    const child = spawn(jinxFile, jinxArgs, { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    child.on('close', async (code) => {
      console.log(`[cron] ${job.id} exited ${code}`);
      await fsPromises.writeFile(logFile, output);
    });
  }, { scheduled: true });
  return job.task;
}

function findJinxFile(dir, name) {
  if (!fs.existsSync(dir)) return null;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const found = findJinxFile(full, name);
      if (found) return found;
    } else if (e.name === `${name}.jinx`) {
      return full;
    }
  }
  return null;
}

async function ensureBaseDir() {
  try {
    await fsPromises.mkdir(DEFAULT_CONFIG.baseDir, { recursive: true });
    await fsPromises.mkdir(path.join(DEFAULT_CONFIG.baseDir, 'config'), { recursive: true });
    await fsPromises.mkdir(path.join(DEFAULT_CONFIG.baseDir, 'images'), { recursive: true });
    await fsPromises.mkdir(path.join(DEFAULT_CONFIG.baseDir, 'screenshots'), { recursive: true });
  } catch (err) {
    console.error('Error creating base directory:', err);
  }
}


ipcMain.on('trigger-new-text-file', (event) => {
  event.sender.send('menu-new-text-file');
});

ipcMain.on('trigger-browser-new-tab', (event) => {
  event.sender.send('browser-new-tab');
});

const workspacePathByWindow = new Map();

ipcMain.on('set-workspace-path', (event, workspacePath) => {
  if (workspacePath && typeof workspacePath === 'string') {
    const windowId = event.sender.id;
    const normalized = workspacePath.replace(/\/+$/, '');
    const previous = workspacePathByWindow.get(windowId);
    if (previous && previous !== normalized) {
      removeOpenWorkspace(previous);
    }
    workspacePathByWindow.set(windowId, normalized);
    addOpenWorkspace(normalized);
    recordWorkspaceHistory(normalized);
    try {
      if (!event.sender.isDestroyed()) {
        event.sender.send('workspace-path-changed', normalized);
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win && !win.isDestroyed()) {
        const folderName = normalized.split(/[\\/]/).filter(Boolean).pop() || normalized;
        win.setTitle(`${folderName} — Incognide`);
      }
    } catch (e) {
      log(`[WORKSPACE] broadcast failed: ${e && e.message}`);
    }
    log(`[DOWNLOAD] Workspace path for window ${windowId}: ${normalized}`);
  }
});

function getWorkspacePathForWebContents(webContents) {

  if (workspacePathByWindow.has(webContents.id)) {
    return workspacePathByWindow.get(webContents.id);
  }

  const allWindows = BrowserWindow.getAllWindows();
  for (const win of allWindows) {
    if (win.webContents && workspacePathByWindow.has(win.webContents.id)) {

      if (win.webContents.id === webContents.hostWebContents?.id ||
          win.webContents === webContents.hostWebContents) {
        return workspacePathByWindow.get(win.webContents.id);
      }
    }
  }

  const paths = Array.from(workspacePathByWindow.values());
  return paths.length > 0 ? paths[paths.length - 1] : app.getPath('downloads');
}

let pendingFileOpen = null;

function getContentTypeFromExtension(filePath) {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  const mimeTypes = {
    'pdf': 'pdf',
    'csv': 'csv',
    'xlsx': 'csv',
    'xls': 'csv',
    'pptx': 'pptx',
    'tex': 'latex',
    'ipynb': 'notebook',
    'exp': 'exp',
    'pltx': 'exp',
    'docx': 'docx',
    'doc': 'docx',
    'zip': 'zip',
    'stl': 'stl',
    'txt': 'editor',
    'md': 'markdown-preview',
    'json': 'editor',
    'js': 'editor',
    'ts': 'editor',
    'jsx': 'editor',
    'tsx': 'editor',
    'py': 'editor',
    'rs': 'editor',
    'go': 'editor',
    'html': 'html',
    'css': 'editor',
    'png': 'image',
    'jpg': 'image',
    'jpeg': 'image',
    'gif': 'image',
    'webp': 'image',
    'bmp': 'image',
    'svg': 'image',
    'mp4': 'video',
    'mov': 'video',
    'webm': 'video',
    'avi': 'video',
    'mkv': 'video',
    'm4v': 'video',
    'wmv': 'video',
    'flv': 'video',
    'ogv': 'video'
  };
  return mimeTypes[ext] || 'editor';
}

function handleFileOpen(filePath) {
  log(`[FILE-OPEN] Received file open request: ${filePath}`);
  
  const windows = BrowserWindow.getAllWindows();
  if (windows.length === 0) {
    pendingFileOpen = filePath;
    log(`[FILE-OPEN] No windows open, storing for later: ${filePath}`);
    return;
  }
  
  const mainWindow = BrowserWindow.getFocusedWindow() || 
    (lastActiveWindow && !lastActiveWindow.isDestroyed() ? lastActiveWindow : null) ||
    windows[0];
  
  const contentType = getContentTypeFromExtension(filePath);
  log(`[FILE-OPEN] Opening ${filePath} as type: ${contentType}`);
  
  mainWindow.webContents.send('open-file-from-os', {
    filePath: filePath,
    contentType: contentType
  });
  
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function parseFileArgs(argv) {
  log(`[FILE-ARGS] Parsing command line args: ${JSON.stringify(argv)}`);
  
  const args = argv.slice(1);
  
  for (const arg of args) {
    if (arg.startsWith('-') || arg.startsWith('--')) continue;

    if (arg.startsWith('http://') || arg.startsWith('https://') || arg.startsWith('file://')) continue;

    if (fs.existsSync(arg) && fs.statSync(arg).isFile()) {
      log(`[FILE-ARGS] Found file in args: ${arg}`);
      handleFileOpen(arg);
      return;
    }
  }
  
  const folderArg = argv.find(arg => arg.startsWith('--folder='));
  if (folderArg) {
    const folderPath = folderArg.replace('--folder=', '');
    log(`[FILE-ARGS] Found folder arg: ${folderPath}`);
    return;
  }
}

function processPendingFileOpen(mainWindow) {
  if (pendingFileOpen) {
    log(`[FILE-OPEN] Processing pending file: ${pendingFileOpen}`);
    const contentType = getContentTypeFromExtension(pendingFileOpen);
    mainWindow.webContents.send('open-file-from-os', {
      filePath: pendingFileOpen,
      contentType: contentType
    });
    pendingFileOpen = null;
  }
}

app.setAsDefaultProtocolClient('incognide')
app.on('open-file', (event, path) => { event.preventDefault(); handleFileOpen(path); })
app.on('second-instance', (event, argv) => parseFileArgs(argv))

app.on('web-contents-created', (event, contents) => {

  contents.on('context-menu', async (e, params) => {

    if (contents.getType() !== 'webview' && params.isEditable) {
      const menu = Menu.buildFromTemplate([
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { type: 'separator' },
        { role: 'selectAll' },
      ]);
      menu.popup();
      return;
    }

    if (contents.getType() === 'webview') {
      e.preventDefault();

      const selectedText = params.selectionText || '';
      const linkURL = params.linkURL || '';
      const srcURL = params.srcURL || '';
      const pageURL = params.pageURL || '';
      const isEditable = params.isEditable || false;
      const mediaType = params.mediaType || 'none';

      log(`[CONTEXT MENU] Webview context menu: selectedText="${selectedText.substring(0, 50)}...", linkURL="${linkURL}", mediaType="${mediaType}"`);

      const ctxParentWin = BrowserWindow.fromWebContents(contents.hostWebContents || contents)
        || BrowserWindow.getFocusedWindow()
        || BrowserWindow.getAllWindows()[0];
      if (ctxParentWin && !ctxParentWin.isDestroyed()) {
        const menuTemplate = [];

        if (isEditable) {
          menuTemplate.push({ role: 'cut' });
        }
        if (selectedText) {
          menuTemplate.push({ role: 'copy' });
        }
        if (isEditable) {
          menuTemplate.push({ role: 'paste' });
        }
        if (isEditable) {
          menuTemplate.push({ role: 'selectAll' });
        }

        if (menuTemplate.length > 0) {
          menuTemplate.push({ type: 'separator' });
        }

        if (linkURL) {
          menuTemplate.push({
            label: 'Open Link in New Tab',
            click: () => ctxParentWin.webContents.send('browser-context-action', { action: 'openLink', url: linkURL }),
          });
          menuTemplate.push({
            label: 'Copy Link Address',
            click: () => { require('electron').clipboard.writeText(linkURL); },
          });
          menuTemplate.push({ type: 'separator' });
        }

        if (mediaType === 'image' && srcURL) {
          menuTemplate.push({
            label: 'Save Image As...',
            click: () => ctxParentWin.webContents.send('browser-context-action', { action: 'saveImage', url: srcURL }),
          });
          menuTemplate.push({
            label: 'Copy Image Address',
            click: () => { require('electron').clipboard.writeText(srcURL); },
          });
          menuTemplate.push({ type: 'separator' });
        }

        menuTemplate.push({
          label: 'Back',
          enabled: contents.navigationHistory.canGoBack(),
          click: () => contents.navigationHistory.goBack(),
        });
        menuTemplate.push({
          label: 'Forward',
          enabled: contents.navigationHistory.canGoForward(),
          click: () => contents.navigationHistory.goForward(),
        });
        menuTemplate.push({
          label: 'Reload',
          click: () => contents.reload(),
        });

        if (menuTemplate.length > 0) {
          const menu = Menu.buildFromTemplate(menuTemplate);
          menu.popup({ window: ctxParentWin });
        }
      }
    }
  });

  if (contents.getType() === 'webview') {
    contents.session.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const allowedPermissions = [
        'media',
        'mediaKeySystem',
        'geolocation',
        'notifications',
        'clipboard-read',
        'clipboard-write',
        'clipboard-sanitized-write',
        'display-capture',
        'video-capture',
        'audio-capture',
      ];
      if (allowedPermissions.includes(permission)) {
        log(`[Permissions] Granting ${permission} for webview`);
        callback(true);
      } else {
        log(`[Permissions] Denying ${permission} for webview`);
        callback(false);
      }
    });

    contents.session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      const allowedPermissions = [
        'media',
        'mediaKeySystem',
        'geolocation',
        'notifications',
        'clipboard-read',
        'clipboard-write',
        'clipboard-sanitized-write',
        'display-capture',
        'video-capture',
        'audio-capture',
      ];
      return allowedPermissions.includes(permission);
    });
  }

  if (contents.getType() === 'webview') {
    contents.session.setDisplayMediaRequestHandler(async (request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
        if (sources.length > 0) {
          callback({ video: sources[0], audio: 'loopback' });
        } else {
          callback({});
        }
      } catch (err) {
        log(`[Screen Share] Error: ${err.message}`);
        callback({});
      }
    });
  }

  if (contents.getType() === 'webview') {
    const AUTH_HOST_PATTERNS = [
      'accounts.google.com', 'accounts.youtube.com', 'myaccount.google.com',
      'login.microsoftonline.com', 'login.live.com', 'login.windows.net',
      'github.com/login', 'github.com/sessions',
      'auth0.com', 'okta.com', 'onelogin.com',
      'appleid.apple.com', 'idmsa.apple.com',
      'api.twitter.com/oauth', 'x.com/i/oauth',
      'facebook.com/v', 'facebook.com/dialog',
      'linkedin.com/oauth',
      'contacts.google.com/widget', 'apis.google.com',
      'plus.google.com', 'drive.google.com',
      'cloud.google.com', 'console.cloud.google.com',
      'reddit.com/login', 'reddit.com/account/login', 'auth.reddit.com', 'accounts.reddit.com',
      'www.reddit.com/login',
    ];
    const AUTH_PATH_PATTERNS = ['/oauth', '/auth/', '/login', '/signin', '/saml', '/sso'];

    const isAuthUrl = (url) => {
      if (!url || url === 'about:blank') return false;
      try {
        const u = new URL(url);
        const host = u.hostname.toLowerCase();
        if (AUTH_HOST_PATTERNS.some(h => host === h || host.endsWith('.' + h))) return true;
        const path = u.pathname.toLowerCase();
        if (AUTH_PATH_PATTERNS.some(p => path.includes(p))) return true;
        return false;
      } catch {
        return AUTH_HOST_PATTERNS.some(h => url.includes(h)) || AUTH_PATH_PATTERNS.some(p => url.includes(p));
      }
    };

    const sendToParent = (channel, payload) => {
      const parentWin = BrowserWindow.fromWebContents(contents.hostWebContents || contents)
        || BrowserWindow.getFocusedWindow()
        || BrowserWindow.getAllWindows()[0];
      if (parentWin && !parentWin.isDestroyed()) {
        parentWin.webContents.send(channel, payload);
      }
    };

    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (!url || url === 'about:blank') {
        log(`[WebView] Allowing about:blank popup (disposition: ${disposition}) - will capture navigation`);
        return { action: 'allow' };
      }

      if (isAuthUrl(url)) {
        log(`[WebView] Auth popup intercepted, navigating in same view: ${url}`);
        sendToParent('browser-navigate-in-same-view', { webContentsId: contents.id, url });
        return { action: 'deny' };
      }

      log(`[WebView] Intercepting window.open: ${url} (disposition: ${disposition})`);
      sendToParent('browser-open-in-new-tab', { url, disposition });
      return { action: 'deny' };
    });

    contents.on('did-create-window', (newWindow) => {
      const redirectPopup = (realUrl) => {
        if (!realUrl || realUrl === 'about:blank') return;
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(realUrl)) {
          log(`[WebView] Popup navigated to localhost (OAuth callback), skipping redirect: ${realUrl}`);
          return;
        }
        log(`[WebView] Popup navigated to: ${realUrl} - redirecting`);
        if (isAuthUrl(realUrl)) {
          sendToParent('browser-navigate-in-same-view', { webContentsId: contents.id, url: realUrl });
        } else {
          sendToParent('browser-open-in-new-tab', { url: realUrl, disposition: 'new-window' });
        }
        try { newWindow.close(); } catch (e) {}
      };

      try {
        const currentUrl = newWindow.webContents.getURL();
        if (currentUrl && currentUrl !== 'about:blank') {
          redirectPopup(currentUrl);
          return;
        }
      } catch (e) {}

      newWindow.webContents.on('did-navigate', (event, url) => redirectPopup(url));
      newWindow.webContents.on('will-navigate', (event, url) => {
        if (url && url !== 'about:blank') redirectPopup(url);
      });

      setTimeout(() => {
        try {
          if (!newWindow.isDestroyed()) {
            const url = newWindow.webContents.getURL();
            if (!url || url === 'about:blank') {
              log('[WebView] Closing stale about:blank popup after timeout');
              newWindow.close();
            }
          }
        } catch (e) {}
      }, 5000);
    });

    setupWebContentsHandlers(contents, () => mainWindow, log);
  }

});

async function deployIncognideTeamOnStartup() {
  const INCOGNIDE_TEAM_PATH = path.join(INCOGNIDE_HOME, 'npc_team');
  const destBase = INCOGNIDE_TEAM_PATH;
  const manifestPath = path.join(destBase, '.deploy_manifest.json');
  try {
    await fsPromises.mkdir(destBase, { recursive: true });
    const npcTeamSrc = app.isPackaged
      ? path.join(process.resourcesPath, 'npc_team')
      : path.join(__dirname, 'npc_team');
    if (!fs.existsSync(npcTeamSrc)) {
      log(`[Deploy] npc_team source not found at: ${npcTeamSrc}`);
      return { success: false, error: 'Source not found' };
    }
    const entries = await fsPromises.readdir(destBase);
    const hasManifest = fs.existsSync(manifestPath);
    if (entries.length > 0 && hasManifest) {
      log(`[Deploy] npc_team already present at ${destBase}, re-deploying to ensure latest files`);
    }
    let manifest = {};
    if (hasManifest) {
      try {
        manifest = JSON.parse(await fsPromises.readFile(manifestPath, 'utf8'));
      } catch {}
    }
    const newManifest = {};
    const copyAndTrack = async (src, dest, relBase = '') => {
      const stat = await fsPromises.stat(src);
      if (stat.isDirectory()) {
        await fsPromises.mkdir(dest, { recursive: true });
        const items = await fsPromises.readdir(src);
        for (const item of items) {
          await copyAndTrack(path.join(src, item), path.join(dest, item), relBase ? `${relBase}/${item}` : item);
        }
      } else {
        const srcHash = crypto.createHash('sha256').update(await fsPromises.readFile(src)).digest('hex');
        if (fs.existsSync(dest)) {
          const localHash = crypto.createHash('sha256').update(await fsPromises.readFile(dest)).digest('hex');
          const lastDeployedHash = manifest[relBase];
          const forceUpdate = process.env.INCOGNIDE_FORCE_UPDATE_NPCS === '1';
          if (forceUpdate) {
            await fsPromises.copyFile(src, dest);
            newManifest[relBase] = srcHash;
          } else if (localHash === srcHash) {
            newManifest[relBase] = srcHash;
          } else if (lastDeployedHash && localHash !== lastDeployedHash) {
            newManifest[relBase] = lastDeployedHash;
          } else if (!lastDeployedHash && localHash !== srcHash) {
            newManifest[relBase] = localHash;
          } else {
            await fsPromises.copyFile(src, dest);
            newManifest[relBase] = srcHash;
          }
        } else {
          await fsPromises.copyFile(src, dest);
          newManifest[relBase] = srcHash;
        }
      }
    };
    await copyAndTrack(npcTeamSrc, destBase);
    await fsPromises.writeFile(manifestPath, JSON.stringify(newManifest, null, 2));
    log(`[Deploy] Deployed incognide npc_team to ${destBase}`);
    return { success: true };
  } catch (e) {
    log(`[Deploy] Error deploying team: ${e.message}`);
    return { success: false, error: e.message };
  }
}

async function ensureIncognideTeamRegistered() {
  const teamsPath = path.join(INCOGNIDE_HOME, 'teams.yaml');
  const teamDir = path.join(INCOGNIDE_HOME, 'npc_team');
  try {
    await fsPromises.mkdir(path.dirname(teamsPath), { recursive: true });
    await fsPromises.mkdir(teamDir, { recursive: true });

    let teams = {};
    try {
      const content = await fsPromises.readFile(teamsPath, 'utf8');
      const parsed = yaml.load(content);
      if (parsed && typeof parsed === 'object') {
        teams = parsed.teams || parsed;
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        log(`[TeamRegistry] Could not read ${teamsPath}: ${err.message}`);
      }
    }

    const normalize = (v) => {
      if (typeof v !== 'string') return '';
      return path.resolve(v.replace(/^~(?=\/|$)/, os.homedir()).replace(/\//g, path.sep));
    };
    const targetResolved = path.resolve(teamDir);
    const alreadyRegistered = Object.entries(teams).some(([name, p]) => {
      if (name !== 'incognide') return false;
      return normalize(p) === targetResolved;
    });

    if (alreadyRegistered) {
      log('[TeamRegistry] incognide team already registered');
      return;
    }

    teams.incognide = teamDir.replace(/\\/g, '/');
    await fsPromises.writeFile(teamsPath, yaml.dump({ teams: teams }, { lineWidth: -1 }), 'utf8');
    log(`[TeamRegistry] Registered incognide team at ${teamDir}`);
  } catch (e) {
    log(`[TeamRegistry] Error registering incognide team: ${e.message}`);
  }
}

app.whenReady().then(async () => {
  splashWindow = new BrowserWindow({
    width: 400,
    height: 420,
    frame: false,
    alwaysOnTop: true,
    transparent: true,
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });
  splashWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`
<!DOCTYPE html>
<html>
<head>
<style>
body { margin:0; background:#0f0f23; display:flex; align-items:center; justify-content:center; height:100vh; font-family:system-ui,sans-serif; }
.box { text-align:center; color:#cdd6f4; width:90%; max-width:360px; }
.spinner { width:48px; height:48px; border:4px solid #313244; border-top-color:#89b4fa; border-radius:50%; animation:spin 1s linear infinite; margin:0 auto 16px; }
@keyframes spin { to { transform:rotate(360deg); } }
.title { font-size:20px; font-weight:600; margin-bottom:6px; }
.sub { font-size:13px; color:#6c7086; margin-bottom:10px; }
.hint { font-size:11px; color:#7f849c; margin-bottom:12px; }
#logs { text-align:left; font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace; font-size:11px; color:#a6adc8; background:#11111b; border:1px solid #313244; border-radius:6px; padding:8px; max-height:140px; overflow-y:auto; line-height:1.35; }
#logs:empty::before { content:'Waiting for startup...'; color:#585b70; }
#logs div { white-space:pre-wrap; word-break:break-word; }
#status { margin-top:10px; font-size:12px; color:#89b4fa; min-height:16px; }
</style>
</head>
<body>
<div class="box">
<div class="spinner"></div>
<div class="title">Incognide</div>
<div class="sub">Starting backend...</div>
<div class="hint">This may take a few seconds or minutes.</div>
<div id="logs"></div>
<div id="status"></div>
</div>
<script>
window.__addLog = function(msg) {
  const logs = document.getElementById('logs');
  const line = document.createElement('div');
  line.textContent = msg;
  logs.appendChild(line);
  logs.scrollTop = logs.scrollHeight;
  const status = document.getElementById('status');
  if (status) status.textContent = msg;
  while (logs.children.length > 50) logs.removeChild(logs.firstChild);
};
</script>
</body>
</html>
  `));
  splashWindow.once('ready-to-show', () => {
    splashWindow.show();
    flushSplashLogs();
  });

  const dataPath = ensureUserDataDirectory();
  await ensureTablesExist();

  // Ingest coding-agent transcripts (codex/claude/opencode) into
  // conversation_history so they are searchable and syncable alongside native
  // chats. Runs after the schema exists. Deliberately fire-and-forget: indexing
  // must never delay window creation, and ingestion is idempotent so a failed
  // pass simply retries next launch.
  setTimeout(() => {
    (async () => {
      try {
        const { ingestAgentHistory, ensureSourceColumns } = require('./ipc/agentHistory');
        await ensureSourceColumns(dbQuery);
        const stats = await ingestAgentHistory({ dbQuery, dbPath });
        log(`[AgentHistory] indexed ${stats.inserted} new message(s) from ${stats.scanned} source(s), ${stats.skipped} unchanged${stats.errors.length ? `, ${stats.errors.length} error(s)` : ''}`);
        if (stats.errors.length) log(`[AgentHistory] errors: ${stats.errors.slice(0, 5).join(' | ')}`);
      } catch (err) {
        log(`[AgentHistory] ingestion failed: ${err.message}`);
      }
    })();
  }, 4000);

  if (app.isPackaged) {
    try {
      await deployIncognideTeamOnStartup();
    } catch (e) {
      log(`[Deploy] Startup deploy error: ${e.message}`);
    }
  }

  await ensureIncognideTeamRegistered();

  try {
    const daemonStatus = await getDaemonStatus();
    if (daemonStatus.running) {
      log('[daemon] Reconnecting to existing daemon');
    } else {
      const enabledJobs = await dbQuery(`SELECT COUNT(*) as count FROM scheduled_jobs WHERE enabled = 1`);
      if (enabledJobs?.[0]?.count > 0 || daemonStatus.lastHeartbeat) {
        log('[daemon] Auto-starting daemon (enabled jobs exist or was previously running)');
        spawnDaemon();
      }
    }
  } catch (err) {
    log(`[daemon] Status check failed: ${err.message}`);
  }

  protocol.registerFileProtocol('file', (request, callback) => {
    const filepath = request.url.replace('file://', '');
    try {
        return callback(decodeURIComponent(filepath));
    } catch (error) {
        console.error(error);
    }
  });

  protocol.registerFileProtocol('media', (request, callback) => {
    const url = request.url.replace('media://', '');
    try {
        return callback(decodeURIComponent(url));
    } catch (error) {
        console.error(error);
    }
  });

  try {
    log('Starting backend server...');
    log(`Data directory: ${dataPath}`);

    try {
      fs.mkdirSync(dataPath, { recursive: true });
      fs.mkdirSync(path.join(os.homedir(), '.incognide', 'npc_team'), { recursive: true });
      fs.mkdirSync(path.join(os.homedir(), '.incognide', 'npc_team', 'jinxes'), { recursive: true });
      log('Created necessary directories for backend');
    } catch (dirErr) {
      log(`Warning: Could not create directories: ${dirErr.message}`);
    }

    const executableName = process.platform === 'win32' ? 'incognide_serve.exe' : 'incognide_serve';
    const bundledPath = app.isPackaged
      ? path.join(process.resourcesPath, 'backend', executableName)
      : path.join(app.getAppPath(), 'dist', 'resources', 'backend', executableName);

    const bundledExists = fs.existsSync(bundledPath);
    const devScriptPath = path.join(app.getAppPath(), 'incognide_serve.py');
    const devScriptExists = !app.isPackaged && fs.existsSync(devScriptPath);

    let spawnMode = 'bundled';
    if (!app.isPackaged && devScriptExists) {
      const pyPath = getBackendPythonPath();
      if (pyPath && fs.existsSync(pyPath)) {
        _backendPath = pyPath;
        _spawnArgs = ['-u', devScriptPath];
        spawnMode = 'python-dev';
        log(`Dev mode: spawning backend via ${pyPath} ${devScriptPath}`);
      } else {
        _backendPath = bundledPath;
      }
    } else {
      _backendPath = bundledPath;
    }

    if (spawnMode === 'bundled' && !bundledExists) {
      log(`Bundled backend not found at: ${_backendPath}`);
    }

    log(`Using backend path: ${_backendPath}${_spawnArgs.length ? ' ' + _spawnArgs.join(' ') : ''}`);

    let backendAlreadyRunning = false;
    const canSpawnDev = spawnMode === 'python-dev';
    const checkAttempts = (!bundledExists && !canSpawnDev) ? 15 : 1;
    for (let attempt = 0; attempt < checkAttempts && !backendAlreadyRunning; attempt++) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2000);
        const response = await fetch(`${BACKEND_URL}/api/health`, { signal: controller.signal });
        clearTimeout(timeout);
        if (response.ok) {
          log(`Backend already running on ${BACKEND_URL} - skipping spawn`);
          backendAlreadyRunning = true;
          _backendStartupError = null;
        }
      } catch (e) {
        if (attempt === 0) log(`No existing backend found on ${BACKEND_URL}, ${(bundledExists || canSpawnDev) ? 'will spawn new one' : 'polling for external backend...'}`);
      }
      if (!backendAlreadyRunning && attempt < checkAttempts - 1) {
        await new Promise(r => setTimeout(r, 1000));
      }
    }

    let serverReady = backendAlreadyRunning;

    if (!backendAlreadyRunning && spawnMode === 'bundled' && !bundledExists) {
      log('Skipping bundled backend spawn — binary missing and no external backend detected.');
      _backendStartupError = {
        message: `No backend detected on ${BACKEND_URL} and bundled binary is missing. Start the backend with \`python -m npcpy.serve\` or build the bundle.`,
        binaryPath: _backendPath,
        exitCode: null,
        timestamp: new Date().toISOString(),
      };
      return;
    }

    if (!backendAlreadyRunning) {
      _backendEnv = {
        ...process.env,
        INCOGNIDE_PORT: String(BACKEND_PORT),
        INCOGNIDE_FRONTEND_PORT: String(FRONTEND_PORT),
        INCOGNIDE_DB_PATH: dbPath,
        INCOGNIDE_KG_REGISTRY: path.join(INCOGNIDE_HOME, 'kg_registry.yaml'),
        FLASK_DEBUG: '1',
        PYTHONUNBUFFERED: '1',
        PYTHONIOENCODING: 'utf-8',
        HOME: os.homedir(),
        INCOGNIDE_BASE: path.join(os.homedir(), '.incognide'),
        INCOGNIDE_HOME: INCOGNIDE_HOME,
        INCOGNIDE_DATA_DIR: path.join(INCOGNIDE_HOME, 'data'),
      };

      backendProcess = spawnBackendProcess(_backendPath, _spawnArgs, spawnMode, _backendEnv);

      serverReady = await waitForServer();
    }

    if (!serverReady) {
      const triedBinary = _backendPath;
      const exitCode = backendProcess?.exitCode;

      // If the bundled binary is broken (e.g. PyInstaller/pkg_resources mismatch),
      // and the user has explicitly configured a Python interpreter, fall back to
      // running the local source script directly. This is disabled in packaged builds
      // unless BACKEND_PYTHON_PATH is set in ~/.incogniderc.
      const sourceScriptPath = path.join(app.getAppPath(), 'incognide_serve.py');
      const sourcePython = getBackendPythonPath();
      const canSourceFallback = spawnMode === 'bundled' && fs.existsSync(sourceScriptPath) && sourcePython && fs.existsSync(sourcePython);
      if (canSourceFallback) {
        log(`Bundled backend failed to start (binary: ${triedBinary}, exitCode: ${exitCode ?? 'null'}) — falling back to configured Python: ${sourcePython}`);
        await killBackendProcess();
        _backendPath = sourcePython;
        _spawnArgs = ['-u', sourceScriptPath];
        _backendEnv = {
          ...process.env,
          INCOGNIDE_PORT: String(BACKEND_PORT),
          INCOGNIDE_FRONTEND_PORT: String(FRONTEND_PORT),
          INCOGNIDE_DB_PATH: dbPath,
          INCOGNIDE_KG_REGISTRY: path.join(INCOGNIDE_HOME, 'kg_registry.yaml'),
          FLASK_DEBUG: '1',
          PYTHONUNBUFFERED: '1',
          PYTHONIOENCODING: 'utf-8',
          HOME: os.homedir(),
          INCOGNIDE_BASE: path.join(os.homedir(), '.incognide'),
          INCOGNIDE_HOME: INCOGNIDE_HOME,
          INCOGNIDE_DATA_DIR: path.join(INCOGNIDE_HOME, 'data'),
        };
        backendProcess = spawnBackendProcess(_backendPath, _spawnArgs, 'source-fallback', _backendEnv);
        serverReady = await waitForServer();
      }

      if (!serverReady) {
        const finalExitCode = backendProcess?.exitCode;
        const errorMsg = `Backend failed to start (tried: ${triedBinary}${spawnMode === 'bundled' ? `, fallback: ${_backendPath}` : ''}, exitCode: ${finalExitCode ?? 'null'}) — check backend.log for details`;
        log(errorMsg);
        _backendStartupError = {
          message: errorMsg,
          binaryPath: _backendPath,
          exitCode: finalExitCode,
          timestamp: new Date().toISOString(),
        };
        await killBackendProcess();
      } else {
        _backendStartupError = null;
      }
    } else {
      _backendStartupError = null;
    }
  } catch (err) {
    log(`Error spawning backend server: ${err.message}`);
    console.error('Error spawning backend server:', err);
    _backendStartupError = {
      message: err.message,
      pythonPath: _backendPath,
      timestamp: new Date().toISOString(),
    };
  }

  await ensureBaseDir();

  const cliArgs = {
    folder: null,
    bookmarks: []
  };

  const folderArg = process.argv.find(arg => arg.startsWith('--folder='));
  const bookmarksArg = process.argv.find(arg => arg.startsWith('--bookmarks='));

  const urlArg = process.argv.slice(2).find(arg =>
    arg.startsWith('http://') || arg.startsWith('https://') || arg.startsWith('file://')
  );

  const barePathArg = process.argv.slice(2).find(arg =>
    !arg.startsWith('--') &&
    !arg.startsWith('-') &&
    !arg.startsWith('http://') &&
    !arg.startsWith('https://') &&
    !arg.startsWith('file://') &&
    (arg.startsWith('/') || arg.startsWith('~') || arg.startsWith('.'))
  );

  const originalCwd = process.env.PWD || process.env.INIT_CWD || process.cwd();

  if (folderArg) {
    cliArgs.folder = folderArg.split('=')[1].replace(/^"|"$/g, '');
    log(`[CLI] Workspace folder (--folder): ${cliArgs.folder}`);
  } else if (barePathArg) {
    cliArgs.folder = barePathArg.startsWith('~')
      ? barePathArg.replace('~', os.homedir())
      : barePathArg;
    if (!path.isAbsolute(cliArgs.folder)) {
      cliArgs.folder = path.resolve(originalCwd, cliArgs.folder);
    }
    log(`[CLI] Workspace folder (bare path): ${cliArgs.folder}`);
  }

  if (bookmarksArg) {
    const urls = bookmarksArg.split('=')[1].replace(/^"|"$/g, '');
    cliArgs.bookmarks = urls.split(',').filter(u => u.trim());
    log(`[CLI] Workspace bookmarks: ${cliArgs.bookmarks.join(', ')}`);
  }

  if (urlArg) {
    cliArgs.openUrl = urlArg;
    log(`[CLI] URL to open in browser: ${urlArg}`);
  }

  createWindow(cliArgs);
});

async function callBackendApi(url, options = {}) {
  try {
    const response = await fetch(url, options);
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP error ${response.status}: ${errorText}`);
    }
    const data = await response.json();
    return JSON.parse(JSON.stringify(data, (_k, v) => {
      if (typeof v === 'number' && !Number.isFinite(v)) return null;
      if (v === undefined) return null;
      return v;
    }));
  } catch (err) {
    console.error(`API call failed to ${url}:`, err);
    return { error: String(err?.message || err), success: false };
  }
}
function ensureUserDataDirectory() {
  const userDataPath = path.join(INCOGNIDE_HOME, 'data');
  log('Creating user data directory:', userDataPath);

  try {
      fs.mkdirSync(userDataPath, { recursive: true });
      log('User data directory created/verified');
  } catch (err) {
      log('ERROR creating user data directory:', err);
  }

  return userDataPath;
}

function getBackendPythonPath() {

  const rcPath = path.join(os.homedir(), '.incogniderc');
  try {
    if (fs.existsSync(rcPath)) {
      const rcContent = fs.readFileSync(rcPath, 'utf8');
      const match = rcContent.match(/BACKEND_PYTHON_PATH=["']?([^"'\n]+)["']?/);
      if (match && match[1] && match[1].trim()) {
        const pythonPath = match[1].trim().replace(/^~/, os.homedir());

        if (fs.existsSync(pythonPath)) {
          log(`Found backend Python path: ${pythonPath}`);
          return pythonPath;
        } else {
          log(`Backend Python path configured but not found: ${pythonPath}`);
        }
      }
    }
  } catch (err) {
    log('Error reading backend Python path from .incogniderc:', err);
  }
  return null;
}

function needsFirstRunSetup() {

  const customPythonPath = getBackendPythonPath();
  if (customPythonPath) {
    return false;
  }

  const executableName = process.platform === 'win32' ? 'incognide_serve.exe' : 'incognide_serve';
  const bundledPath = app.isPackaged
    ? path.join(process.resourcesPath, 'backend', executableName)
    : path.join(app.getAppPath(), 'dist', 'resources', 'backend', executableName);

  if (fs.existsSync(bundledPath)) {
    return false;
  }

  const setupMarkerPath = path.join(INCOGNIDE_HOME, '.setup_complete');
  if (fs.existsSync(setupMarkerPath)) {
    return false;
  }

  log('First-run setup needed: no BACKEND_PYTHON_PATH and no bundled backend');
  return true;
}

function saveBackendPythonPath(pythonPath) {
  const rcPath = path.join(os.homedir(), '.incogniderc');
  let rcContent = '';

  try {
    if (fs.existsSync(rcPath)) {
      rcContent = fs.readFileSync(rcPath, 'utf8');
    }
  } catch (err) {
    log('Error reading .incogniderc:', err);
  }

  rcContent = rcContent.replace(/^BACKEND_PYTHON_PATH=.*$/gm, '').trim();

  rcContent = `${rcContent}\nBACKEND_PYTHON_PATH="${pythonPath}"\n`.trim() + '\n';

  try {
    fs.writeFileSync(rcPath, rcContent);
    log(`Saved BACKEND_PYTHON_PATH to .incogniderc: ${pythonPath}`);
    return true;
  } catch (err) {
    log('Error saving to .incogniderc:', err);
    return false;
  }
}

function markSetupComplete() {
  const setupMarkerPath = path.join(INCOGNIDE_HOME, '.setup_complete');
  try {
    fs.mkdirSync(path.dirname(setupMarkerPath), { recursive: true });
    fs.writeFileSync(setupMarkerPath, new Date().toISOString());
    return true;
  } catch (err) {
    log('Error marking setup complete:', err);
    return false;
  }
}

const userProfilePath = path.join(INCOGNIDE_HOME, 'user_profile.json');

const defaultUserProfile = {
  path: 'local-ai',
  aiEnabled: true,
  extras: 'local',
  tutorialComplete: false,
  setupComplete: false,
};

function getUserProfile() {
  try {
    if (fs.existsSync(userProfilePath)) {
      const content = fs.readFileSync(userProfilePath, 'utf8');
      return { ...defaultUserProfile, ...JSON.parse(content) };
    }
  } catch (err) {
    log('Error reading user profile:', err);
  }
  return { ...defaultUserProfile };
}

function saveUserProfile(profile) {
  try {
    fs.mkdirSync(path.dirname(userProfilePath), { recursive: true });
    const merged = { ...getUserProfile(), ...profile };
    fs.writeFileSync(userProfilePath, JSON.stringify(merged, null, 2));
    log('Saved user profile:', JSON.stringify(merged));
    return true;
  } catch (err) {
    log('Error saving user profile:', err);
    return false;
  }
}

function registerGlobalShortcut() {
  globalShortcut.unregisterAll();

  try {
    globalShortcut.register('Ctrl+Alt+4', async () => {
      const now = Date.now();
      if (isCapturingScreenshot || (now - lastScreenshotTime) < SCREENSHOT_COOLDOWN) {
        console.log('Screenshot capture blocked - too soon or already capturing');
        return;
      }

      isCapturingScreenshot = true;
      lastScreenshotTime = now;

      console.log('Screenshot shortcut triggered (Ctrl+Alt+4)');
      const { screen } = require('electron');
      const displays = screen.getAllDisplays();
      const primaryDisplay = displays[0];
      const scaleFactor = primaryDisplay.scaleFactor;

      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: {
            width: primaryDisplay.bounds.width * scaleFactor,
            height: primaryDisplay.bounds.height * scaleFactor
          }
        });

        if (!sources || sources.length === 0) {
          console.error('No screen sources found');
          isCapturingScreenshot = false;
          return;
        }

        const fullScreenImage = sources[0].thumbnail;
        const fullScreenDataUrl = fullScreenImage.toDataURL();

        const selectionWindow = new BrowserWindow({
          x: primaryDisplay.bounds.x,
          y: primaryDisplay.bounds.y,
          width: primaryDisplay.bounds.width,
          height: primaryDisplay.bounds.height,
          frame: false,
          transparent: true,
          alwaysOnTop: true,
          skipTaskbar: true,
          resizable: false,
          movable: false,
          hasShadow: false,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'renderer/components/selection-preload.js')
          }
        });
        selectionWindow.setIgnoreMouseEvents(false);
        selectionWindow.setVisibleOnAllWorkspaces(true);

        const handleScreenshot = async (event, bounds) => {
          try {

            const cropBounds = {
              x: Math.round(bounds.x * scaleFactor),
              y: Math.round(bounds.y * scaleFactor),
              width: Math.round(bounds.width * scaleFactor),
              height: Math.round(bounds.height * scaleFactor)
            };

            const croppedImage = fullScreenImage.crop(cropBounds);
            const screenshotsDir = path.join(DEFAULT_CONFIG.baseDir, 'screenshots');

            if (!fs.existsSync(screenshotsDir)) {
              fs.mkdirSync(screenshotsDir, { recursive: true });
            }

            const screenshotPath = path.join(screenshotsDir, `screenshot-${Date.now()}.png`);
            fs.writeFileSync(screenshotPath, croppedImage.toPNG());

            console.log('Screenshot saved to:', screenshotPath);
            const targetWindow = BrowserWindow.getFocusedWindow() || mainWindow;
            if (targetWindow && !targetWindow.isDestroyed()) {
              targetWindow.webContents.send('screenshot-captured', screenshotPath);
              if (targetWindow.isMinimized()) targetWindow.restore();
              targetWindow.show();
              targetWindow.focus();
            }

          } catch (error) {
            console.error('Screenshot crop/save failed:', error);
          } finally {
            ipcMain.removeListener('selection-complete', handleScreenshot);
            selectionWindow.close();
            isCapturingScreenshot = false;
          }
        };

        ipcMain.once('selection-complete', handleScreenshot);

        ipcMain.once('selection-cancel', () => {
          ipcMain.removeListener('selection-complete', handleScreenshot);
          selectionWindow.close();
          isCapturingScreenshot = false;
        });

        selectionWindow.loadFile(path.join(__dirname, 'renderer/components/selection.html'));

      } catch (error) {
        console.error('Screenshot capture failed:', error);
        isCapturingScreenshot = false;
      }
    });

  } catch (error) {
    console.error('Failed to register global shortcut:', error);
  }
}

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  console.log(`Another instance is already running (mode: ${IS_DEV_MODE ? 'dev' : 'production'})`);
  app.quit();
  process.exit(0);
} else {

  if (process.defaultApp) {

    app.setAsDefaultProtocolClient('incognide', process.execPath, [path.resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient('incognide');
  }

  let pendingDeepLinkUrl = null;

  let lastActiveWindow = null;
  app.on('browser-window-focus', (_, window) => { lastActiveWindow = window; });

  const openUrlInBrowserPane = (targetUrl) => {
    const windows = BrowserWindow.getAllWindows();
    if (windows.length) {
      const mainWindow = BrowserWindow.getFocusedWindow() ||
        (lastActiveWindow && !lastActiveWindow.isDestroyed() ? lastActiveWindow : null) ||
        windows[0];
      log(`[DEEP-LINK] Opening URL in browser pane: ${targetUrl}`);
      mainWindow.webContents.send('open-url-in-browser', { url: targetUrl });
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else {

      pendingDeepLinkUrl = targetUrl;
    }
  };

  app.on('open-url', (event, url) => {
    event.preventDefault();
    log(`[DEEP-LINK] Received open-url: ${url}`);

    if (url.startsWith('incognide://open-url')) {
      const prefix = 'incognide://open-url?url=';
      if (url.startsWith(prefix)) {
        let targetUrl = url.substring(prefix.length);

        targetUrl = decodeURIComponent(targetUrl);
        openUrlInBrowserPane(targetUrl);
      }
    } else if (url.startsWith('incognide://')) {

      const match = url.match(/url=(.+)/);
      if (match) {
        openUrlInBrowserPane(decodeURIComponent(match[1]));
      }
    }
  });

  const interceptFilePath = path.join(INCOGNIDE_HOME, 'browser_intercept.txt');
  let interceptWatcher = null;
  const startInterceptFileWatcher = () => {
    try {

      const interceptDir = path.dirname(interceptFilePath);
      fs.mkdirSync(interceptDir, { recursive: true });

      let lastSize = 0;
      try {
        lastSize = fs.statSync(interceptFilePath).size;
      } catch (e) {

      }

      interceptWatcher = fs.watch(interceptDir, (eventType, filename) => {
        if (filename !== 'browser_intercept.txt') return;
        try {
          const stat = fs.statSync(interceptFilePath);
          if (stat.size > lastSize) {

            const fd = fs.openSync(interceptFilePath, 'r');
            const buf = Buffer.alloc(stat.size - lastSize);
            fs.readSync(fd, buf, 0, buf.length, lastSize);
            fs.closeSync(fd);
            lastSize = stat.size;

            const newContent = buf.toString('utf8').trim();
            if (newContent) {

              const urls = newContent.split('\n').filter(u => u.trim());
              for (const url of urls) {
                const trimmed = url.trim();
                if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
                  log(`[INTERCEPT-FILE] Opening URL from browser_intercept.txt: ${trimmed}`);
                  openUrlInBrowserPane(trimmed);
                }
              }
            }
          }
        } catch (e) {
          log(`[INTERCEPT-FILE] Error reading intercept file: ${e.message}`);
        }
      });
      log('[INTERCEPT-FILE] Watching browser_intercept.txt for intercepted URLs');
    } catch (e) {
      log(`[INTERCEPT-FILE] Failed to start file watcher: ${e.message}`);
    }
  };

  const getPendingDeepLinkUrl = () => {
    const url = pendingDeepLinkUrl;
    pendingDeepLinkUrl = null;
    return url;
  };

  const expandHomeDir = (filepath) => {
    if (filepath.startsWith('~')) {
      return path.join(os.homedir(), filepath.slice(1));
    }
    return filepath;
  };

  app.on('second-instance', (event, commandLine, workingDirectory) => {
    const windows = BrowserWindow.getAllWindows();
    if (windows.length) {

      const mainWindow = BrowserWindow.getFocusedWindow() ||
        (lastActiveWindow && !lastActiveWindow.isDestroyed() ? lastActiveWindow : null) ||
        windows[0];

      const folderArg = commandLine.find(arg => arg.startsWith('--folder='));
      const barePathArg = commandLine.slice(1).find(arg =>
        !arg.startsWith('-') && (arg.startsWith('/') || arg.startsWith('~') || arg.startsWith('.'))
      );
      const actionArg = commandLine.find(arg => arg.startsWith('--action='));

      const urlArg = commandLine.slice(1).find(arg =>
        arg.startsWith('http://') || arg.startsWith('https://') || arg.startsWith('file://')
      );

      if (urlArg) {
        const isLocalhostCallback = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(urlArg);
        if (isLocalhostCallback) {
          log(`[SECOND-INSTANCE] Ignoring localhost OAuth callback (letting it reach local HTTP server): ${urlArg}`);
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
          return;
        }
        log(`[SECOND-INSTANCE] Opening URL in browser pane: ${urlArg}`);
        mainWindow.webContents.send('open-url-in-browser', { url: urlArg });
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        return;
      }

      let folder = null;
      if (folderArg) {
        folder = folderArg.split('=')[1].replace(/^"|"$/g, '');
      } else if (barePathArg) {
        folder = barePathArg.startsWith('~')
          ? barePathArg.replace('~', os.homedir())
          : barePathArg;
        if (!path.isAbsolute(folder)) {
          folder = path.resolve(workingDirectory, folder);
        }
      }

      if (folder) {
        log(`[SECOND-INSTANCE] Opening workspace: ${folder}`);
        mainWindow.webContents.send('cli-open-workspace', { folder });
      }

      if (actionArg) {
        try {
          const actionJson = actionArg.split('=').slice(1).join('=');
          const actionData = JSON.parse(actionJson);
          log(`[SECOND-INSTANCE] Executing action: ${actionData.action}`);
          mainWindow.webContents.send('execute-studio-action', actionData);
        } catch (err) {
          log(`[SECOND-INSTANCE] Failed to parse action: ${err.message}`);
        }
      }

      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  const convertFileToBase64 = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = error => reject(error);
      reader.readAsDataURL(file);
    });
  };

  const handleFileUpload = async (files) => {
    const attachmentData = [];
    for (const file of Array.from(files)) {
      const base64 = await convertFileToBase64(file);
      attachmentData.push({
        name: file.name,
        type: file.type,
        base64: base64
      });
    }
    await window.api.get_attachment_response(attachmentData);
  };

  protocol.registerSchemesAsPrivileged([{
    scheme: 'media',
    privileges: {
      standard: true,
      supportFetchAPI: true,
      stream: true,
      secure: true,
      corsEnabled: true
    }
  }]);

  async function getConversationsFromDb(dirPath) {
    return new Promise((resolve, reject) => {
      const db = new sqlite3.Database(dbPath);
      const query = `
        SELECT DISTINCT conversation_id,
              MIN(timestamp) as start_time,
              GROUP_CONCAT(content) as preview
        FROM conversation_history
        WHERE directory_path = ?
        GROUP BY conversation_id
        ORDER BY start_time DESC
      `;

      db.all(query, [dirPath], (err, rows) => {
        db.close();
        if (err) {
          reject(err);
        } else {
          resolve({
            conversations: rows.map(row => ({
              id: row.conversation_id,
              timestamp: row.start_time,
              preview: row.preview
            }))
          });
        }
      });
    });
  }
  function showWindow() {
    if (!mainWindow) {
      createWindow();
    }

    const { screen } = require('electron');
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.workAreaSize;

    mainWindow.setPosition(
      Math.round(width / 2 - 600),
      Math.round(height / 2 - 400)
    );

    mainWindow.show();
    mainWindow.focus();
  }

function createWindow(cliArgs = {}) {
    const { folder, bookmarks, openUrl, blank } = cliArgs;

    if (folder) {
        const normFolder = folder.replace(/\/+$/, '');
        for (const [windowId, wsPath] of workspacePathByWindow.entries()) {
            if (wsPath && wsPath.replace(/\/+$/, '') === normFolder) {
                const existing = BrowserWindow.getAllWindows().find(w => w.webContents?.id === windowId);
                if (existing && !existing.isDestroyed()) {
                    if (existing.isMinimized()) existing.restore();
                    existing.focus();
                    return existing;
                }
            }
        }
    }

    const possibleIconPaths = [
        path.resolve(__dirname, '..', 'assets', 'icon.png'),
        path.join(process.resourcesPath || '', 'assets', 'icon.png'),
        path.join(app.getAppPath(), 'assets', 'icon.png'),
    ];
    const iconPath = possibleIconPaths.find(p => fs.existsSync(p)) || possibleIconPaths[0];
    console.log(`[ICON DEBUG] Using icon path: ${iconPath}, exists: ${fs.existsSync(iconPath)}`);

    let appIcon = null;
    if (fs.existsSync(iconPath)) {
        appIcon = nativeImage.createFromPath(iconPath);
        console.log(`[ICON DEBUG] Created nativeImage, isEmpty: ${appIcon.isEmpty()}`);
    }

    console.log('Creating window');

    app.setName('Incognide');

    const windowState = clampWindowStateToDisplays(loadWindowState());

    const isMac = process.platform === 'darwin';
    mainWindow = new BrowserWindow({
      width: windowState.width,
      height: windowState.height,
      x: windowState.x,
      y: windowState.y,
      show: false,
      icon: appIcon || iconPath,
      title: 'Incognide',
      titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
      ...(isMac ? { trafficLightPosition: { x: 12, y: 8 } } : {}),
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: false,
        webviewTag: true,
        plugins: true,
        allowRunningInsecureContent: true,
        experimentalFeatures: true,
        preload: path.join(__dirname, 'preload.js')
      }
          });
    mainWindow.once('ready-to-show', () => {
      win.show();
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.close();
        splashWindow = null;
      }
      if (windowState.maximized) {
        win.maximize();
      }
      const devMode = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');
      if (devMode) {
        win.webContents.openDevTools({ mode: 'right' });
      }
    });

    const win = mainWindow;
    win.on('maximize', () => win.webContents.send('window-state-changed', { isMaximized: true }));
    win.on('unmaximize', () => win.webContents.send('window-state-changed', { isMaximized: false }));

    let saveStateTimeout;
    const doSaveWindowState = () => {
      try {
        const bounds = typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : win.getBounds();
        saveWindowState({ ...bounds, maximized: win.isMaximized() });
      } catch (e) {
        console.error('[WINDOW_STATE] Failed to save state:', e.message);
      }
    };
    const queueSaveWindowState = () => {
      clearTimeout(saveStateTimeout);
      saveStateTimeout = setTimeout(doSaveWindowState, 500);
    };
    win.on('resize', queueSaveWindowState);
    win.on('move', queueSaveWindowState);
    win.on('maximize', doSaveWindowState);
    win.on('unmaximize', doSaveWindowState);
    win.on('close', () => {
      clearTimeout(saveStateTimeout);
      doSaveWindowState();
      const closingPath = win.webContents?.id ? workspacePathByWindow.get(win.webContents.id) : null;
      if (closingPath) {
        removeOpenWorkspace(closingPath);
        workspacePathByWindow.delete(win.webContents.id);
      }
      // Drop this window's live pane map so a prediction in another window
      // never resolves against a layout that is going away.
      try { require('./ipc/settings').dropOpenPanesForWindow?.(win.id); } catch {}
    });

    win.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
      callback(true);
    });

    win.webContents.on('render-process-gone', (event, details) => {
      console.error('[RENDERER CRASH]', details);
    });
    win.webContents.on('console-message', (event, level, message, line, sourceId) => {
      const prefix = `[CONSOLE ${['debug','info','warn','error'][level] || level}]`;
      console.log(prefix, message, sourceId ? `(${sourceId}:${line})` : '');
    });

    if (process.platform === 'darwin') {
      win.on('swipe', (event, direction) => {
        if (direction === 'left') win.webContents.send('browser-swipe-back');
        if (direction === 'right') win.webContents.send('browser-swipe-forward');
      });
    }

    setTimeout(() => {
      if (appIcon && !appIcon.isEmpty()) {
        win.setIcon(appIcon);
      } else if (fs.existsSync(iconPath)) {
        win.setIcon(iconPath);
      } else {
        console.log(`Warning: Icon file not found at ${iconPath}`);
      }
    }, 100);

    registerGlobalShortcut();

applyAppMenu();

    win.webContents.session.webRequest.onBeforeSendHeaders({ urls: ['*://*.tile.openstreetmap.org/*', '*://*.tile.opentopomap.org/*'] }, (details, callback) => {
      details.requestHeaders['Referer'] = 'https://incognide.com';
      details.requestHeaders['User-Agent'] = 'Incognide/0.1 (https://incognide.com)';
      callback({ requestHeaders: details.requestHeaders });
    });

    win.webContents.session.webRequest.onBeforeSendHeaders({ urls: ['*://*.tile.openstreetmap.org/*', '*://*.tile.opentopomap.org/*'] }, (details, callback) => {
      details.requestHeaders['Referer'] = 'https://incognide.com';
      details.requestHeaders['User-Agent'] = 'Incognide/0.1 (https://incognide.com)';
      callback({ requestHeaders: details.requestHeaders });
    });

    win.webContents.session.webRequest.onBeforeSendHeaders({ urls: ['https://*.clerk.accounts.dev/*', 'https://clerk.app.incognide.com/*'] }, (details, callback) => {
      if (!details.requestHeaders['Origin']) {
        details.requestHeaders['Origin'] = `http://localhost:${FRONTEND_PORT}`;
      }
      callback({ requestHeaders: details.requestHeaders });
    });

    if (!clerkWebRequestRegistered) {
      clerkWebRequestRegistered = true;
      const defaultSession = require('electron').session.defaultSession;
      defaultSession.webRequest.onHeadersReceived((details, callback) => {
        const responseHeaders = { ...details.responseHeaders };
        if (responseHeaders['set-cookie']) {
          responseHeaders['set-cookie'] = responseHeaders['set-cookie'].map(cookie => {
            if (cookie.toLowerCase().includes('clerk') || cookie.toLowerCase().includes('__client')) {
              let fixed = cookie.replace(/\s*SameSite=[^;]+/gi, '');
              fixed = fixed.replace(/\s*Secure/gi, '');
              return fixed + '; SameSite=None; Secure';
            }
            return cookie;
          });
        }
        callback({
          responseHeaders: {
            ...responseHeaders,
            'Content-Security-Policy': [
          "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://js.stripe.com https://*.clerk.accounts.dev https://clerk.app.incognide.com https://www.google.com https://www.gstatic.com https://accounts.google.com https://accounts.youtube.com; " +
          "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://js.stripe.com https://fonts.googleapis.com https://www.google.com https://www.gstatic.com https://accounts.google.com https://accounts.youtube.com; " +
          "style-src-elem 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://js.stripe.com https://fonts.googleapis.com https://www.google.com https://www.gstatic.com https://accounts.google.com https://accounts.youtube.com; " +
          "img-src 'self' data: file: media: blob: http: https:; " +
          "font-src 'self' data: https://cdn.jsdelivr.net https://fonts.gstatic.com; " +
          `connect-src 'self' file: media: http://localhost:${FRONTEND_PORT} http://127.0.0.1:${BACKEND_PORT} ${BACKEND_URL} ${IS_DEV_MODE ? 'http://127.0.0.1:8080 ' : ''}blob: ws: wss: https://* http://*; ` +
          "frame-src 'self' file: data: blob: media: chrome-extension: https://js.stripe.com https://m.stripe.network https://checkout.stripe.com https://*.clerk.accounts.dev https://clerk.app.incognide.com https://accounts.youtube.com https://accounts.google.com https://www.google.com https://www.gstatic.com; " +
          "object-src 'self' file: data: blob: media: chrome-extension:; " +
          "worker-src 'self' blob: data:; " +
          "media-src 'self' data: file: blob: http: https:;"

            ]
          },
        });
      });
    }

    win.webContents.session.clearStorageData({
      storages: ['cookies'],
      origin: 'https://clerk.app.incognide.com'
    }).catch(() => {});
    win.webContents.session.clearStorageData({
      storages: ['cookies'],
      origin: 'https://active-wombat-22.clerk.accounts.dev'
    }).catch(() => {});

    const isDev = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');

    if (isDev) {
      win.loadURL(`http://localhost:${FRONTEND_PORT}`);
    } else {
      const distDir = path.join(app.getAppPath(), 'dist');
      if (frontendServer) {
        win.loadURL(`http://localhost:${FRONTEND_PORT}`);
      } else {
        const mimeTypes = {
          '.html': 'text/html',
          '.js': 'application/javascript',
          '.css': 'text/css',
          '.json': 'application/json',
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.gif': 'image/gif',
          '.svg': 'image/svg+xml',
          '.ico': 'image/x-icon',
          '.woff': 'font/woff',
          '.woff2': 'font/woff2',
          '.ttf': 'font/ttf',
          '.eot': 'application/vnd.ms-fontobject',
          '.otf': 'font/otf',
          '.wasm': 'application/wasm',
          '.map': 'application/json',
        };

        const _pendingStudioActions = {};
        let _studioActionCounter = 0;
        const _studioActionResults = {};
        const _studioSSESubscribers = [];
        function _notifyStudioSubscribers(action) {
          const dead = [];
          for (const sub of _studioSSESubscribers) {
            if (action.window_id && sub.windowId && action.window_id !== sub.windowId) {
              continue;
            }
            try { sub.send(action); } catch (e) { dead.push(sub); }
          }
          for (const sub of dead) {
            const idx = _studioSSESubscribers.indexOf(sub);
            if (idx !== -1) _studioSSESubscribers.splice(idx, 1);
          }
        }
        function _sendJSON(res, status, obj) {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(obj));
        }
        function _readBody(req) {
          return new Promise((resolve) => {
            let body = '';
            req.on('data', chunk => body += chunk);
            req.on('end', () => {
              try { resolve(JSON.parse(body)); } catch { resolve({}); }
            });
          });
        }

        frontendServer = http.createServer(async (req, res) => {
          const url = (req.url || '/').split('?')[0];

          if (url === '/api/studio/action' && req.method === 'POST') {
            const data = await _readBody(req);
            const action = data.action;
            const args = data.args || {};
            const windowId = data.window_id || '';
            if (!action) { _sendJSON(res, 400, { success: false, error: 'Missing action' }); return; }
            _studioActionCounter += 1;
            const actionId = `mcp_action_${_studioActionCounter}`;
            const actionData = { action, args, status: 'pending' };
            if (windowId) actionData.window_id = windowId;
            _pendingStudioActions[actionId] = actionData;
            console.log(`[Studio] Queued action ${actionId}: ${action}` + (windowId ? ` -> window ${windowId}` : ''));
            _notifyStudioSubscribers({ id: actionId, ...actionData });
            const start = Date.now();
            const interval = setInterval(() => {
              if (actionId in _studioActionResults || Date.now() - start > 30000) {
                clearInterval(interval);
              }
            }, 100);
            while (!(actionId in _studioActionResults) && Date.now() - start < 30000) {
              await new Promise(r => setTimeout(r, 100));
            }
            clearInterval(interval);
            const result = _studioActionResults[actionId];
            delete _studioActionResults[actionId];
            delete _pendingStudioActions[actionId];
            if (result) { _sendJSON(res, 200, result); }
            else { _sendJSON(res, 504, { success: false, error: 'Action timed out waiting for frontend' }); }
            return;
          }

          if (url === '/api/studio/pending_actions' && req.method === 'GET') {
            const pending = {};
            for (const [aid, action] of Object.entries(_pendingStudioActions)) {
              if (action.status === 'pending') pending[aid] = action;
            }
            _sendJSON(res, 200, { success: true, actions: pending });
            return;
          }

          if (url === '/api/studio/actions_stream' && req.method === 'GET') {
            res.writeHead(200, {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
              'Connection': 'keep-alive',
              'X-Accel-Buffering': 'no'
            });
            const qs = new URLSearchParams((req.url || '').split('?')[1] || '');
            const subscriberWindowId = qs.get('windowId') || null;
            const send = (payload) => {
              try { res.write(`data: ${JSON.stringify(payload)}\n\n`); } catch {}
            };
            const subscriber = { windowId: subscriberWindowId, send };
            _studioSSESubscribers.push(subscriber);
            for (const [aid, action] of Object.entries(_pendingStudioActions)) {
              if (action.status === 'pending') {
                if (action.window_id && subscriberWindowId && action.window_id !== subscriberWindowId) {
                  continue;
                }
                send({ id: aid, ...action });
              }
            }
            const keepalive = setInterval(() => {
              try { res.write(': keepalive\n\n'); } catch {}
            }, 30000);
            req.on('close', () => {
              clearInterval(keepalive);
              const idx = _studioSSESubscribers.indexOf(subscriber);
              if (idx !== -1) _studioSSESubscribers.splice(idx, 1);
            });
            return;
          }

          if (url === '/api/studio/action_complete' && req.method === 'POST') {
            const data = await _readBody(req);
            const actionId = data.actionId;
            const result = data.result || {};
            if (!actionId) { _sendJSON(res, 400, { success: false, error: 'Missing actionId' }); return; }
            if (_pendingStudioActions[actionId]) _pendingStudioActions[actionId].status = 'complete';
            _studioActionResults[actionId] = result;
            console.log(`[Studio] Action complete ${actionId}: success=${result.success || false}`);
            _sendJSON(res, 200, { success: true });
            return;
          }

          let filePath = path.join(distDir, decodeURIComponent(url));
          if (filePath.endsWith('/')) filePath += 'index.html';
          if (!filePath.startsWith(distDir)) {
            res.writeHead(403); res.end('Forbidden'); return;
          }
          fs.readFile(filePath, (err, data) => {
            if (err) {
              if (err.code === 'ENOENT') {
                const indexPath = path.join(distDir, 'index.html');
                fs.readFile(indexPath, (e2, data2) => {
                  if (e2) { res.writeHead(404); res.end('Not found'); }
                  else { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(data2); }
                });
              } else { res.writeHead(500); res.end('Server error'); }
              return;
            }
            const ext = path.extname(filePath).toLowerCase();
            res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
            res.end(data);
          });
        });
        frontendServer.listen(FRONTEND_PORT, '127.0.0.1', () => {
          console.log(`Frontend server running at http://localhost:${FRONTEND_PORT}`);
        });
        win.loadURL(`http://localhost:${FRONTEND_PORT}`);
      }
    }

    win.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
      console.error('Failed to load:', errorCode, errorDescription);
    });

    win.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown') {

        if (input.control && !input.shift && !input.alt && input.key.toLowerCase() === 'tab') {
          console.log('[CYCLE-MAIN] forward');
          event.preventDefault();
          win.webContents.send('menu-cycle-pane-forward');
          return;
        }

        if (input.control && input.shift && !input.alt && input.key.toLowerCase() === 'tab') {
          console.log('[CYCLE-MAIN] backward');
          event.preventDefault();
          win.webContents.send('menu-cycle-pane-backward');
          return;
        }

        if (input.control && !input.shift && !input.alt && input.key.toLowerCase() === 't') {
          event.preventDefault();
          win.webContents.send('browser-new-tab');
        }

        if (input.control && input.shift && !input.alt && input.key.toLowerCase() === 'o') {
          event.preventDefault();
          win.webContents.send('open-folder-picker');
        }
      }
    });

    const cliWorkspaceArgs = { folder, bookmarks, openUrl };

    win.webContents.on('did-finish-load', async () => {
      if (_backendStartupError) {
        await new Promise(resolve => setTimeout(resolve, 500));
        win.webContents.send('backend:startup-error', _backendStartupError);
        log('[STARTUP] Sent backend startup error notification to renderer');
      }

      if (blank) {
        await new Promise(resolve => setTimeout(resolve, 100));
        win.webContents.send('blank-window');
      }
      if (folder) {
        win.webContents.send('cli-open-workspace', { folder });
      }
      if (folder || (bookmarks && bookmarks.length > 0) || openUrl) {
        log(`[CLI] Sending workspace args to renderer: folder=${folder}, bookmarks=${bookmarks?.length || 0}, openUrl=${openUrl}`);

        await new Promise(resolve => setTimeout(resolve, 100));

        if (bookmarks && bookmarks.length > 0 && folder) {
          for (const url of bookmarks) {
            try {

              await dbQuery(
                'INSERT OR IGNORE INTO bookmarks (url, title, folder_path, is_global) VALUES (?, ?, ?, ?)',
                [url, url, folder, 0]
              );
              log(`[CLI] Added bookmark: ${url}`);
            } catch (err) {
              log(`[CLI] Error adding bookmark ${url}: ${err.message}`);
            }
          }
          win.webContents.send('cli-bookmarks-added', { bookmarks, folder });
        }

        if (openUrl) {
          log(`[CLI] Opening URL in browser pane: ${openUrl}`);
          win.webContents.send('open-url-in-browser', { url: openUrl });
        }
      }

      const pendingUrl = getPendingDeepLinkUrl();
      if (pendingUrl) {
        log(`[DEEP-LINK] Opening pending deep link URL: ${pendingUrl}`);
        win.webContents.send('open-url-in-browser', { url: pendingUrl });
      }

      processPendingFileOpen(win);

      // [SCREENSHOT-HOOK] Deterministic file open for automated screenshots.
      // Only active when INCOGNIDE_SCREENSHOT_MODE=1. Reads a space-separated
      // list of file paths from INCOGNIDE_SCREENSHOT_FILES and opens each one
      // via the standard open-file pipeline, staggered so panes settle.
      if (process.env.INCOGNIDE_SCREENSHOT_MODE === '1') {
        const files = (process.env.INCOGNIDE_SCREENSHOT_FILES || '').split(';;').filter(Boolean);
        files.forEach((fp, i) => {
          setTimeout(() => {
            try { handleFileOpen(fp); log(`[SCREENSHOT-HOOK] Opened ${fp}`); }
            catch (e) { log(`[SCREENSHOT-HOOK] Failed opening ${fp}: ${e.message}`); }
          }, 800 + i * 700);
        });
        if (process.env.INCOGNIDE_SCREENSHOT_URL) {
          setTimeout(() => {
            try {
              win.webContents.send('open-url-in-browser', { url: process.env.INCOGNIDE_SCREENSHOT_URL });
            } catch (e) { log(`[SCREENSHOT-HOOK] URL open failed: ${e.message}`); }
          }, 800 + files.length * 700);
        }
      }

      startInterceptFileWatcher();
    });

    return win;
}

function createManagerWindow() {
  if (managerWindow && !managerWindow.isDestroyed()) {
    if (managerWindow.isMinimized()) managerWindow.restore();
    managerWindow.focus();
    return managerWindow;
  }

  const isMac = process.platform === 'darwin';
  managerWindow = new BrowserWindow({
    width: 900,
    height: 620,
    minWidth: 640,
    minHeight: 420,
    show: false,
    title: 'Incognide Manager',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 12, y: 8 } } : {}),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
      webviewTag: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  const isDev = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');
  if (isDev) {
    managerWindow.loadURL(`http://localhost:${FRONTEND_PORT}/?manager=1`);
  } else if (frontendServer) {
    managerWindow.loadURL(`http://localhost:${FRONTEND_PORT}/?manager=1`);
  } else {
    managerWindow.loadURL(`file://${path.join(app.getAppPath(), 'dist', 'index.html')}?manager=1`);
  }

  managerWindow.once('ready-to-show', () => {
    managerWindow.show();
    if (isDev || process.env.INCOGNIDE_MANAGER_DEVTOOLS === '1') {
      managerWindow.webContents.openDevTools({ mode: 'right' });
    }
  });

  managerWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    console.error('manager failed to load', validatedURL, errorCode, errorDescription);
  });

  managerWindow.on('closed', () => {
    try { require('./ipc/settings').dropOpenPanesForWindow?.(managerWindow?.id); } catch {}
    managerWindow = null;
  });

  return managerWindow;
}

const { registerAll } = require('./ipc');
registerAll({
  ipcMain,
  getMainWindow: () => mainWindow,
  dbQuery,
  callBackendApi,
  BACKEND_URL,
  BACKEND_PORT,
  log,
  logBackend: typeof logBackend !== 'undefined' ? logBackend : log,
  generateId,
  activeStreams,
  DEFAULT_CONFIG,
  app,
  IS_DEV_MODE,
  cronJobs,
  daemons,
  scheduleCronJob,
  deviceConfig,
  updateDeviceConfig,
  getOrCreateDeviceId,
  needsFirstRunSetup,
  saveBackendPythonPath,
  markSetupComplete,
  getBackendPythonPath,
  getUserProfile,
  saveUserProfile,
  registerGlobalShortcut,
  backendProcess,
  killBackendProcess,
  setBackendProcess,
  spawnDaemon,
  killDaemon,
  getDaemonStatus,
  ensureUserDataDirectory,
  waitForServer,
  logsDir,
  electronLogPath,
  backendLogPath,
  ensureTablesExist,
  getSharedDb,
  closeSharedDb,
  appDir: __dirname,
  INCOGNIDE_BASE,
  INCOGNIDE_HOME,
});

ipcMain.handle('get-recent-paths', async () => {
  return loadRecentPaths();
});

ipcMain.handle('set-recent-paths', async (_event, paths) => {
  if (Array.isArray(paths)) {
    saveRecentPaths(paths.slice(0, 20));
  }
});

ipcMain.handle('add-recent-path', async (_event, newPath) => {
  if (newPath) {
    addRecentPath(newPath);
  }
});

ipcMain.handle('proxy-fetch', async (_event, url, options = {}) => {
  try {
    const resp = await fetch(url, {
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body || undefined,
    });
    const contentType = resp.headers.get('content-type') || '';
    let data;
    if (contentType.includes('json')) {
      data = await resp.json();
    } else {
      data = await resp.text();
    }
    return { ok: resp.ok, status: resp.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err.message };
  }
});

ipcMain.handle('list-serial-ports', async () => {
  try {
    const { SerialPort } = require('serialport');
    const ports = await SerialPort.list();
    return ports.map(p => ({ path: p.path, manufacturer: p.manufacturer, vendorId: p.vendorId, productId: p.productId }));
  } catch (err) {
    return [];
  }
});

ipcMain.handle('open-new-window', async (event, initialPath, options) => {
  if (initialPath) {
    const normPath = initialPath.replace(/\/+$/, '');
    if (!options?.skipDedup) {
      for (const [windowId, wsPath] of workspacePathByWindow.entries()) {
        if (wsPath && wsPath.replace(/\/+$/, '') === normPath) {
          const existing = BrowserWindow.getAllWindows().find(w => w.webContents?.id === windowId);
          if (existing && !existing.isDestroyed()) {
            if (existing.isMinimized()) existing.restore();
            existing.focus();
            return;
          }
        }
      }
    }
    const win = createWindow({ folder: initialPath });
    if (options?.bounds && win) {
      win.setBounds(options.bounds);
    }
    return win?.webContents?.id;
  } else {
    const win = createWindow({ blank: true });
    if (options?.bounds && win) {
      win.setBounds(options.bounds);
    }
    return win?.webContents?.id;
  }
});

ipcMain.handle('get-window-count', async () => {
  return BrowserWindow.getAllWindows().length;
});

ipcMain.handle('get-all-windows-info', async () => {
  const allWindows = BrowserWindow.getAllWindows();
  return allWindows
    .filter(w => !w.isDestroyed())
    .map(w => ({
      windowId: w.webContents?.id ?? w.id,
      folderPath: workspacePathByWindow.get(w.webContents?.id) || null,
      title: w.getTitle() || 'Untitled',
      bounds: w.getBounds(),
      display: require('electron').screen.getDisplayMatching(w.getBounds()).id,
    }));
});

ipcMain.handle('request-window-workspace', async (_event, windowId) => {
  const allWindows = BrowserWindow.getAllWindows();
  const target = allWindows.find(w => !w.isDestroyed() && (w.webContents?.id === windowId || w.id === windowId));
  if (!target) return null;
  try {
    const result = await target.webContents.executeJavaScript('window.__serializeWorkspace?.()');
    return result || null;
  } catch (e) {
    console.error('[WORKSPACE] Failed to serialize window workspace:', e);
    return null;
  }
});

ipcMain.handle('restore-window-workspace', async (_event, windowId, workspaceData) => {
  const allWindows = BrowserWindow.getAllWindows();
  const target = allWindows.find(w => !w.isDestroyed() && (w.webContents?.id === windowId || w.id === windowId));
  if (!target) return false;
  target.webContents.send('restore-workspace', workspaceData);
  return true;
});

ipcMain.handle('route-studio-action', async (_event, windowId, payload) => {
  const allWindows = BrowserWindow.getAllWindows();
  const target = allWindows.find(w => !w.isDestroyed() && (w.webContents?.id === windowId || w.id === windowId));
  if (!target) {
    console.error('[ROUTE_ACTION] Target window not found:', windowId);
    return { success: false, error: `Window ${windowId} not found` };
  }
  target.webContents.send('execute-studio-action', payload);
  return { success: true };
});

ipcMain.handle('report-saved-workspaces', async (_event, paths) => {
  if (!Array.isArray(paths)) return { success: false, error: 'paths must be an array' };
  const normalized = paths.filter(p => typeof p === 'string').map(p => p.replace(/\/+$/, ''));
  for (const p of normalized) {
    addOpenWorkspace(p);
  }
  return { success: true, count: normalized.length };
});

ipcMain.handle('reopen-closed-windows', async () => {
  const alreadyOpen = new Set(
    Array.from(workspacePathByWindow.values()).map((p) => p.replace(/\/+$/, ''))
  );
  const targets = loadWorkspaceHistory()
    .map((w) => w.path.replace(/\/+$/, ''))
    .filter((p) => !alreadyOpen.has(p));

  let opened = 0;
  for (const wsPath of targets) {
    try {
      const stat = await fsPromises.stat(wsPath);
      if (!stat.isDirectory()) continue;
    } catch {
      continue;
    }
    createWindow({ folder: wsPath });
    alreadyOpen.add(wsPath);
    opened += 1;
  }
  log(`[OPEN_WORKSPACES] Reopened ${opened} closed workspace(s) from history`);
  return { success: true, restored: opened };
});

ipcMain.handle('get-saved-workspaces', async () => {
  try {
    const openPaths = new Set(loadOpenWorkspaces().map((p) => p.replace(/\/+$/, '')));
    const history = loadWorkspaceHistory();

    // Union of history and currently-open paths, so a workspace opened before the
    // history file existed still shows up.
    const byPath = new Map();
    for (const entry of history) {
      const normalized = entry.path.replace(/\/+$/, '');
      byPath.set(normalized, {
        folderPath: normalized,
        lastAccessed: entry.lastAccessed || null,
        firstSeen: entry.firstSeen || null,
      });
    }
    for (const openPath of openPaths) {
      const normalized = openPath.replace(/\/+$/, '');
      if (!byPath.has(normalized)) {
        byPath.set(normalized, { folderPath: normalized, lastAccessed: null, firstSeen: null });
      }
    }

    const entries = Array.from(byPath.values()).map((entry) => ({
      ...entry,
      isOpen: openPaths.has(entry.folderPath),
    }));

    // Most recently accessed first; never-opened-last as a fallback.
    entries.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    return entries;
  } catch (err) {
    log(`[WORKSPACES] Error listing saved workspaces: ${err.message}`);
    return [];
  }
});

ipcMain.handle('forget-workspace', async (_event, folderPath) => {
  try {
    if (!folderPath || typeof folderPath !== 'string') return { success: false, error: 'invalid path' };
    removeOpenWorkspace(folderPath);
    // An explicit forget is the only thing that drops a workspace from history.
    forgetWorkspaceFromHistory(folderPath);
    return { success: true };
  } catch (err) {
    log(`[WORKSPACES] Error forgetting workspace: ${err.message}`);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('close-window-by-id', async (_event, windowId) => {
  const allWindows = BrowserWindow.getAllWindows();
  const target = allWindows.find(w => !w.isDestroyed() && (w.webContents?.id === windowId || w.id === windowId));
  if (target) {
    target.close();
    return true;
  }
  return false;
});

ipcMain.handle('focus-window-by-id', async (_event, windowId) => {
  const allWindows = BrowserWindow.getAllWindows();
  const target = allWindows.find(w => !w.isDestroyed() && (w.webContents?.id === windowId || w.id === windowId));
  if (target) {
    if (target.isMinimized()) target.restore();
    target.focus();
    return true;
  }
  return false;
});

ipcMain.handle('minimize-window-by-id', async (_event, windowId) => {
  const allWindows = BrowserWindow.getAllWindows();
  const target = allWindows.find(w => !w.isDestroyed() && (w.webContents?.id === windowId || w.id === windowId));
  if (target) {
    target.minimize();
    return true;
  }
  return false;
});

ipcMain.handle('maximize-window-by-id', async (_event, windowId) => {
  const allWindows = BrowserWindow.getAllWindows();
  const target = allWindows.find(w => !w.isDestroyed() && (w.webContents?.id === windowId || w.id === windowId));
  if (target) {
    if (target.isMaximized()) target.unmaximize();
    else target.maximize();
    return true;
  }
  return false;
});

ipcMain.handle('get-displays', async () => {
  const { screen } = require('electron');
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  return displays.map(d => ({
    id: d.id,
    label: d.label || `Display ${d.id}`,
    bounds: d.bounds,
    workArea: d.workArea,
    scaleFactor: d.scaleFactor,
    isPrimary: d.id === primary.id,
    size: d.size,
  }));
});

ipcMain.handle('move-window-to-display', async (_event, windowId, displayId) => {
  const { screen } = require('electron');
  const allWindows = BrowserWindow.getAllWindows();
  const target = allWindows.find(w => !w.isDestroyed() && (w.webContents?.id === windowId || w.id === windowId));
  if (!target) return false;
  const displays = screen.getAllDisplays();
  const targetDisplay = displays.find(d => d.id === displayId);
  if (!targetDisplay) return false;
  const currentBounds = target.getBounds();
  target.setBounds({
    x: targetDisplay.workArea.x + 50,
    y: targetDisplay.workArea.y + 50,
    width: Math.min(currentBounds.width, targetDisplay.workArea.width - 100),
    height: Math.min(currentBounds.height, targetDisplay.workArea.height - 100),
  });
  target.focus();
  return true;
});

ipcMain.handle('backend:health', async () => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(`${BACKEND_URL}/api/health`, { signal: controller.signal });
    clearTimeout(timeout);
    if (response.ok) {
      const data = await response.json();
      return {
        status: 'ok',
        pid: backendProcess?.pid || null,
        backendProcess: {
          running: backendProcess !== null && backendProcess.exitCode === null,
          pid: backendProcess?.pid || null,
          exitCode: backendProcess?.exitCode,
        },
        pythonPath: _backendPath,
        backendUrl: BACKEND_URL,
        timestamp: new Date().toISOString(),
        ...data
      };
    }
    return {
      status: 'unhealthy',
      error: `HTTP ${response.status}`,
      backendProcess: {
        running: backendProcess !== null && backendProcess.exitCode === null,
        pid: backendProcess?.pid || null,
        exitCode: backendProcess?.exitCode,
      },
      pythonPath: _backendPath,
      backendUrl: BACKEND_URL,
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    return {
      status: 'unreachable',
      error: err.message,
      backendProcess: {
        running: backendProcess !== null && backendProcess.exitCode === null,
        pid: backendProcess?.pid || null,
        exitCode: backendProcess?.exitCode,
      },
      pythonPath: _backendPath,
      backendUrl: BACKEND_URL,
      timestamp: new Date().toISOString(),
    };
  }
});

ipcMain.handle('backend:getStartupError', async () => {
  return _backendStartupError;
});

ipcMain.handle('backend:tryLocalPython', async () => {
  log('Searching for local Python >= 3.10...');
  const versionedBinaries = ['python3.13', 'python3.12', 'python3.11', 'python3.10'];

  for (const bin of versionedBinaries) {
    try {
      const result = execSync(`${bin} --version 2>&1`, { timeout: 5000 }).toString().trim();
      const match = result.match(/Python (\d+)\.(\d+)/);
      if (match) {
        const major = parseInt(match[1], 10);
        const minor = parseInt(match[2], 10);
        if (major > 3 || (major === 3 && minor >= 10)) {
          log(`Found Python ${major}.${minor} at: ${bin}`);
          return { found: true, pythonPath: bin, version: `${major}.${minor}` };
        }
      }
    } catch (e) {
    }
  }

  const pyenvBase = path.join(os.homedir(), '.pyenv', 'versions');
  if (fs.existsSync(pyenvBase)) {
    try {
      const entries = fs.readdirSync(pyenvBase);
      for (const entry of entries.sort().reverse()) {
        const pyBin = path.join(pyenvBase, entry, 'bin', 'python3');
        if (fs.existsSync(pyBin)) {
          try {
            const result = execSync(`"${pyBin}" --version 2>&1`, { timeout: 5000 }).toString().trim();
            const match = result.match(/Python (\d+)\.(\d+)/);
            if (match) {
              const major = parseInt(match[1], 10);
              const minor = parseInt(match[2], 10);
              if (major > 3 || (major === 3 && minor >= 10)) {
                log(`Found Python ${major}.${minor} via pyenv at: ${pyBin}`);
                return { found: true, pythonPath: pyBin, version: `${major}.${minor}` };
              }
            }
          } catch (e) {
          }
        }
      }
    } catch (e) {
      log(`Error reading pyenv versions: ${e.message}`);
    }
  }

  log('No Python >= 3.10 found');
  return { found: false, pythonPath: null, version: null };
});

ipcMain.handle('backend:installAndStart', async (event, { pythonPath, npcpyExtras = 'lite' }) => {
  const mainWindow = getMainWindow();
  const sendProgress = (text) => {
    event.sender.send('backend:installProgress', { text });
    log(`[backend:installAndStart] ${text}`);
  };

  try {
    const venvDir = path.join(INCOGNIDE_HOME, 'venv');

    sendProgress(`Creating virtual environment at ${venvDir}...`);

    if (fs.existsSync(venvDir)) {
      sendProgress('Removing existing venv...');
      fs.rmSync(venvDir, { recursive: true, force: true });
    }

    execSync(`"${pythonPath}" -m venv "${venvDir}"`, { timeout: 60000 });
    sendProgress('Virtual environment created.');

    const venvPython = path.join(venvDir, 'bin', 'python');

    sendProgress(`Installing npcpy[${npcpyExtras}]...`);

    await new Promise((resolve, reject) => {
      const installProc = spawn(venvPython, ['-m', 'pip', 'install', '--upgrade', `npcpy[${npcpyExtras}]`], {
        env: { ...process.env, HOME: os.homedir(), PYTHONUNBUFFERED: '1' },
      });

      installProc.stdout.on('data', (chunk) => {
        const lines = chunk.toString().split('\n').filter(l => l.trim());
        for (const line of lines) sendProgress(line);
      });
      installProc.stderr.on('data', (chunk) => {
        const lines = chunk.toString().split('\n').filter(l => l.trim());
        for (const line of lines) sendProgress(line);
      });
      installProc.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`pip install exited with code ${code}`));
      });
      installProc.on('error', reject);
    });

    sendProgress('Installation complete. Starting backend...');

    await killBackendProcess();
    await new Promise(resolve => setTimeout(resolve, 500));

    _backendEnv = {
      ...process.env,
      INCOGNIDE_PORT: String(BACKEND_PORT),
      INCOGNIDE_FRONTEND_PORT: String(FRONTEND_PORT),
      INCOGNIDE_KG_REGISTRY: path.join(INCOGNIDE_HOME, 'kg_registry.yaml'),
      FLASK_DEBUG: '1',
      PYTHONUNBUFFERED: '1',
      PYTHONIOENCODING: 'utf-8',
      HOME: os.homedir(),
      INCOGNIDE_BASE: path.join(os.homedir(), '.incognide'),
      INCOGNIDE_HOME: INCOGNIDE_HOME,
      INCOGNIDE_DATA_DIR: path.join(INCOGNIDE_HOME, 'data'),
    };

    _backendPath = venvPython;
    _spawnArgs = ['-m', 'npcpy.serve'];

    backendProcess = spawnBackendProcess(venvPython, ['-m', 'npcpy.serve'], 'venv-install', _backendEnv);
    const ready = await waitForServer(60, 1000);

    if (ready) {
      _backendStartupError = null;
      saveBackendPythonPath(venvPython);
      sendProgress('Backend started successfully.');
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('backend:started', { venvPython });
      }
      return { success: true };
    } else {
      const errMsg = `Backend did not become ready after install (exitCode: ${backendProcess?.exitCode ?? 'null'})`;
      sendProgress(errMsg);
      return { success: false, error: errMsg };
    }
  } catch (err) {
    log(`[backend:installAndStart] Error: ${err.message}`);
    sendProgress(`Error: ${err.message}`);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('reload-window', async (event) => {
  try {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    if (senderWindow && !senderWindow.isDestroyed()) {
      senderWindow.webContents.reloadIgnoringCache();
    }
    return { success: true };
  } catch (err) {
    log(`reload-window error: ${err.message}`);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backend:restart', async () => {
  try {
    log('Backend restart requested by renderer');

    // Confirm the old process is gone before spawning, so the port is actually
    // free and waitForServer can't false-positive against the dying server.
    await killBackendProcess();
    await new Promise(resolve => setTimeout(resolve, 500));

    // If spawn config is missing (e.g. dev mode using a manually-started server),
    // re-derive it from the persisted python path + the standard env template.
    if (!_backendPath || !_backendEnv) {
      const savedPython = getBackendPythonPath();
      if (!savedPython) {
        return { success: false, error: 'Backend spawn config not available and no saved python path' };
      }
      _backendPath = savedPython;
      _backendEnv = {
        ...process.env,
        INCOGNIDE_PORT: String(BACKEND_PORT),
        INCOGNIDE_FRONTEND_PORT: String(FRONTEND_PORT),
        INCOGNIDE_KG_REGISTRY: path.join(INCOGNIDE_HOME, 'kg_registry.yaml'),
        FLASK_DEBUG: '1',
        PYTHONUNBUFFERED: '1',
        PYTHONIOENCODING: 'utf-8',
        HOME: os.homedir(),
        INCOGNIDE_BASE: path.join(os.homedir(), '.incognide'),
        INCOGNIDE_HOME: INCOGNIDE_HOME,
        INCOGNIDE_DATA_DIR: path.join(INCOGNIDE_HOME, 'data'),
      };
      _spawnArgs = ['-m', 'npcpy.serve'];
    }

    backendProcess = spawnBackendProcess(_backendPath, _spawnArgs, 'restart', _backendEnv);

    // Pass the new process to waitForServer so it can detect an early exit.
    const ready = await waitForServer(45, 1000, backendProcess);

    // Ensure health came from the new process, not the old still-dying one.
    if (ready && backendProcess && backendProcess.exitCode === null) {
      log('Backend restarted successfully');
      return { success: true };
    } else {
      log('Backend restart failed — server did not become ready');
      if (backendProcess && backendProcess.exitCode !== null) {
        log(`New backend process exited with code ${backendProcess.exitCode}`);
      }
      return { success: false, error: 'Server did not start in time' };
    }
  } catch (err) {
    log(`Backend restart error: ${err.message}`);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backend:stop', async () => {
  try {
    await killBackendProcess();
    return { success: true };
  } catch (err) {
    log(`Backend stop error: ${err.message}`);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backend:start', async () => {
  try {
    if (backendProcess && backendProcess.exitCode === null) {
      return { success: false, error: 'Backend already running' };
    }
    if (!_backendPath || !_backendEnv) {
      const savedPython = getBackendPythonPath();
      if (!savedPython) {
        return { success: false, error: 'No backend spawn config. Use Install / Repair to configure Python.' };
      }
      _backendPath = savedPython;
      _backendEnv = {
        ...process.env,
        INCOGNIDE_PORT: String(BACKEND_PORT),
        INCOGNIDE_FRONTEND_PORT: String(FRONTEND_PORT),
        INCOGNIDE_KG_REGISTRY: path.join(INCOGNIDE_HOME, 'kg_registry.yaml'),
        FLASK_DEBUG: '1',
        PYTHONUNBUFFERED: '1',
        PYTHONIOENCODING: 'utf-8',
        HOME: os.homedir(),
        INCOGNIDE_BASE: path.join(os.homedir(), '.incognide'),
        INCOGNIDE_HOME: INCOGNIDE_HOME,
        INCOGNIDE_DATA_DIR: path.join(INCOGNIDE_HOME, 'data'),
      };
      _spawnArgs = ['-m', 'npcpy.serve'];
    }
    backendProcess = spawnBackendProcess(_backendPath, _spawnArgs, 'start', _backendEnv);
    const ready = await waitForServer(45, 1000, backendProcess);
    if (ready && backendProcess && backendProcess.exitCode === null) {
      log('Backend started successfully');
      return { success: true };
    }
    return { success: false, error: 'Server did not become ready' };
  } catch (err) {
    log(`Backend start error: ${err.message}`);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('open-manager-window', async () => {
  createManagerWindow();
  return { success: true };
});

ipcMain.handle('close-manager-window', async () => {
  if (managerWindow && !managerWindow.isDestroyed()) {
    managerWindow.close();
  }
  return { success: true };
});

ipcMain.handle('open-account-in-main', async () => {
  const win = BrowserWindow.getAllWindows().find(w => w !== managerWindow && !w.isDestroyed());
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
    win.webContents.send('menu-open-settings');
    return { success: true };
  }
  return { success: false, error: 'No main window available' };
});

app.on('before-quit', () => {
  closeSharedDb();
  if (backendProcess) {
    log('Killing backend process (before-quit)');
    // Synchronous event: start the async kill and let the OS reap the child
    // after the app exits. This is still better than the old fire-and-forget
    // immediate nulling because we actually send the signal and listen for exit.
    killBackendProcess().catch(err => log('before-quit kill error:', err));
  }
});

app.on('window-all-closed', () => {
    if (backendProcess) {
      log('Killing backend process');
      killBackendProcess();
    }
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });

  process.on('uncaughtException', (error) => {
    console.error('UNCAUGHT EXCEPTION:', error);
    console.error(error.stack);
  });

  console.log('MAIN PROCESS SETUP COMPLETE');
}
