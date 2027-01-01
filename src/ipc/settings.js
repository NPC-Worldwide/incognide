const path = require('path');
const fs = require('fs');
const fsPromises = require('fs/promises');
const os = require('os');
const { dialog, BrowserWindow } = require('electron');
const { spawn, execSync } = require('child_process');
const fetch = require('node-fetch');
const yaml = require('js-yaml');
const { detectTeamSources } = require('./teamSources');
const ActivityIntelligence = require('./activityIntelligence');

let INCOGNIDE_HOME = process.env.INCOGNIDE_HOME || path.join(os.homedir(), '.incognide');

// Populated as module-level helpers are defined; consumers read it after require().
const settingsExports = {};

/**
 * Live pane maps, keyed by BrowserWindow id.
 *
 * Module scope rather than inside register(): window teardown happens in the
 * main process and must be able to clear an entry no matter when it runs.
 */
const paneStore = new Map();

function _dropPanesForWindow(windowId) {
    try { paneStore.delete(windowId); } catch {}
}
settingsExports.dropOpenPanesForWindow = _dropPanesForWindow;

/**
 * Resolve the live pane map for a BrowserWindow id.
 *
 * Returns the `{ paneId: paneType }` map most recently reported by the
 * renderer for that window, or `{}` when nothing has been reported yet, so
 * callers can treat "no panes" and "unknown window" identically.
 */
function _openPanesForWindow(windowId) {
    if (windowId === null || windowId === undefined) return {};
    return paneStore.get(windowId) || {};
}
settingsExports.openPanesForWindow = _openPanesForWindow;

/**
 * BrowserWindow id for the webContents that sent an IPC message.
 *
 * Handlers receive an Electron `event` whose `sender` is a webContents, not a
 * window, so `sender.id` is a webContents id and does not match the id used to
 * key `paneStore`. Resolve through `BrowserWindow.fromWebContents` and fall
 * back to the webContents id only when the window is already gone.
 */
function _windowIdForSender(sender) {
    if (!sender) return null;
    try {
        const win = BrowserWindow.fromWebContents(sender);
        if (win && !win.isDestroyed()) return win.id;
    } catch {}
    return sender.id ?? null;
}
settingsExports.windowIdForSender = _windowIdForSender;

function _setOpenPanesForWindow(windowId, panes) {
    if (windowId === null || windowId === undefined) return;
    try {
        paneStore.set(windowId, panes || {});
    } catch {}
}
settingsExports.setOpenPanesForWindow = _setOpenPanesForWindow;

/**
 * Expand a leading `~` to the user's home directory.
 *
 * Uses path.join rather than string concatenation so the result has the
 * platform separator. `text.replace(/^~/, os.homedir())` yields
 * `C:\Users\me/npc_team` on Windows: the separator after home stays a forward
 * slash, so the value never compares equal to a path built with path.join and
 * downstream fs calls see a mixed-separator path.
 *
 * Accepts both `~/sub/path` and the Windows-style `~\sub\path`.
 */
const expandTilde = (filepath) => {
  if (typeof filepath !== 'string') return filepath;
  if (filepath === '~') return os.homedir();
  if (!filepath.startsWith('~')) return filepath;
  const rest = filepath.slice(1).replace(/^[\\/]+/, '');
  return rest ? path.join(os.homedir(), rest) : os.homedir();
};

const pythonEnvConfigPath = path.join(INCOGNIDE_HOME, 'python_envs.json');

const ensurePythonEnvConfig = async () => {
  const dir = path.dirname(pythonEnvConfigPath);
  await fsPromises.mkdir(dir, { recursive: true });
  try {
    await fsPromises.access(pythonEnvConfigPath);
  } catch {
    await fsPromises.writeFile(pythonEnvConfigPath, JSON.stringify({ workspaces: {} }));
  }
};

const readPythonEnvConfig = async () => {
  await ensurePythonEnvConfig();
  const content = await fsPromises.readFile(pythonEnvConfigPath, 'utf8');
  return JSON.parse(content);
};

const writePythonEnvConfig = async (data) => {
  await ensurePythonEnvConfig();
  await fsPromises.writeFile(pythonEnvConfigPath, JSON.stringify(data, null, 2));
};

const tilesConfigPath = path.join(INCOGNIDE_HOME, 'tiles.json');

const defaultTilesConfig = {
  tiles: [
    { id: 'theme', label: 'Theme', icon: 'theme', enabled: true, order: 0 },
    { id: 'chat', label: 'Chat', icon: 'plus', enabled: true, order: 1 },
    { id: 'folder', label: 'Folder', icon: 'folder', enabled: true, order: 2 },
    { id: 'browser', label: 'Browser', icon: 'globe', enabled: true, order: 3 },
    { id: 'terminal', label: 'Terminal', icon: 'terminal', enabled: true, order: 4, subTypes: ['system', 'npcsh'] },
    { id: 'code', label: 'Code', icon: 'code', enabled: true, order: 5 },
    { id: 'document', label: 'Doc', icon: 'file-text', enabled: true, order: 6, subTypes: ['docx', 'xlsx', 'pptx', 'mapx'] },
    { id: 'workspace', label: 'Incognide', icon: 'incognide', enabled: true, order: 7 }
  ],
  customTiles: []
};

const ensureTilesConfig = async () => {
  const dir = path.dirname(tilesConfigPath);
  await fsPromises.mkdir(dir, { recursive: true });
  try {
    await fsPromises.access(tilesConfigPath);
  } catch {
    await fsPromises.writeFile(tilesConfigPath, JSON.stringify(defaultTilesConfig, null, 2));
  }
};

const readTilesConfig = async () => {
  await ensureTilesConfig();
  const content = await fsPromises.readFile(tilesConfigPath, 'utf8');
  const config = JSON.parse(content);

  const defaultIds = defaultTilesConfig.tiles.map(t => t.id);
  const existingIds = (config.tiles || []).map(t => t.id);

  for (const defaultTile of defaultTilesConfig.tiles) {
    if (!existingIds.includes(defaultTile.id)) {
      config.tiles = config.tiles || [];
      config.tiles.push(defaultTile);
    }
  }
  return config;
};

const writeTilesConfig = async (data) => {
  await ensureTilesConfig();
  await fsPromises.writeFile(tilesConfigPath, JSON.stringify(data, null, 2));
};

const tileJinxDir = path.join(INCOGNIDE_HOME, 'tiles');

const tileSourceMap = {
  'db.jinx': { source: 'DBTool.tsx', label: 'DB Tool', icon: 'Database', order: 0 },
};

const componentsDir = path.join(__dirname, '..', 'renderer', 'components');

const generateJinxHeader = (meta) => `

`;

const ensureTileJinxDir = async () => {
  await fsPromises.mkdir(tileJinxDir, { recursive: true });
};

const tileJinxCacheDir = path.join(tileJinxDir, '.cache');

const compileJinxFile = async (jinxFilename) => {
  const jinxPath = path.join(tileJinxDir, jinxFilename);
  const cachePath = path.join(tileJinxCacheDir, jinxFilename.replace('.jinx', '.js'));

  try {
    let ts;
    try {
      ts = require('typescript');
    } catch (tsErr) {
      console.warn(`TypeScript not available, using fallback for ${jinxFilename}`);
      return createFallbackJinx(jinxFilename, cachePath, 'TypeScript not available');
    }

    let source;
    try {
      source = await fsPromises.readFile(jinxPath, 'utf8');
    } catch (readErr) {
      console.error(`Failed to read ${jinxFilename}:`, readErr.message);
      return createFallbackJinx(jinxFilename, cachePath, `Read error: ${readErr.message}`);
    }

    const exportMatch = source.match(/export\s+default\s+(\w+)\s*;?\s*$/m);
    const exportFuncMatch = source.match(/export\s+default\s+(?:function|const)\s+(\w+)/);
    const componentName = exportMatch?.[1] || exportFuncMatch?.[1] || 'Component';

    let cleaned = source.replace(/\/\*\*[\s\S]*?\*\/\s*\n?/, '');
    cleaned = cleaned.replace(/^#[^\n]*\n/gm, '');
    cleaned = cleaned.replace(/^import\s+.*?['"];?\s*$/gm, '');
    cleaned = cleaned.replace(/^export\s+(default\s+)?/gm, '');

    let result;
    try {
      result = ts.transpileModule(cleaned, {
        compilerOptions: {
          module: ts.ModuleKind.None,
          target: ts.ScriptTarget.ES2020,
          jsx: ts.JsxEmit.React,
          esModuleInterop: false,
          removeComments: true,
        },
        reportDiagnostics: true,
      });
    } catch (transpileErr) {
      console.error(`Transpile error in ${jinxFilename}:`, transpileErr.message);
      return createFallbackJinx(jinxFilename, cachePath, `Transpile error: ${transpileErr.message}`, componentName);
    }

    if (result.diagnostics && result.diagnostics.length > 0) {
      const errors = result.diagnostics.map(d => {
        try {
          return ts.flattenDiagnosticMessageText(d.messageText, '\n');
        } catch (e) {
          return String(d.messageText);
        }
      }).join('\n');
      console.error(`Compile diagnostics in ${jinxFilename}:`, errors);
    }

    let compiled = result.outputText || '';
    compiled = compiled.replace(/["']use strict["'];?\n?/g, '');
    compiled = compiled.replace(/Object\.defineProperty\(exports[\s\S]*?\);/g, '');
    compiled = compiled.replace(/exports\.\w+\s*=\s*/g, '');
    compiled = compiled.replace(/exports\.default\s*=\s*\w+;?/g, '');
    compiled = compiled.replace(/(?:var|const|let)\s+\w+\s*=\s*require\([^)]+\);?\n?/g, '');
    compiled = compiled.replace(/require\([^)]+\)/g, '{}');
    compiled = compiled.replace(/\w+_\d+\.(\w+)/g, '$1');
    compiled = compiled.replace(/react_1\.(\w+)/g, '$1');

    if (!compiled || compiled.trim().length < 10) {
      console.warn(`Empty compiled output for ${jinxFilename}, using fallback`);
      return createFallbackJinx(jinxFilename, cachePath, 'Empty compiled output', componentName);
    }

    const moduleCode = `// Compiled from ${jinxFilename}

${compiled}

var __componentName = "${componentName}";
var __component = ${componentName};
`;

    await fsPromises.mkdir(tileJinxCacheDir, { recursive: true });
    await fsPromises.writeFile(cachePath, moduleCode);
    return { success: true, componentName, cachePath };
  } catch (err) {
    console.error(`Failed to compile ${jinxFilename}:`, err.message);
    return createFallbackJinx(jinxFilename, cachePath, err.message);
  }
};

const createFallbackJinx = async (jinxFilename, cachePath, errorMessage, componentName = 'FallbackComponent') => {
  try {
    const fallbackCode = `// Fallback for ${jinxFilename} - compilation failed: ${errorMessage}

const ${componentName} = () => {
  return React.createElement('div', { 
    style: { 
      padding: '20px', 
      color: '#ff6b6b',
      fontFamily: 'system-ui, sans-serif'
    } 
  }, [
    React.createElement('h3', { key: 'title' }, 'Component Error'),
    React.createElement('p', { key: 'msg' }, 'Failed to load ${jinxFilename}: ${errorMessage}'),
    React.createElement('p', { key: 'hint', style: { fontSize: '12px', color: '#888' } }, 
      'Check the console for details. The app can still function.')
  ]);
};

var __componentName = "${componentName}";
var __component = ${componentName};
`;

    await fsPromises.mkdir(tileJinxCacheDir, { recursive: true });
    await fsPromises.writeFile(cachePath, fallbackCode);
    
    console.warn(`Created fallback for ${jinxFilename}: ${errorMessage}`);
    return { success: true, componentName, cachePath, fallback: true, error: errorMessage };
  } catch (fallbackErr) {
    console.error(`Failed to create fallback for ${jinxFilename}:`, fallbackErr.message);
    return { success: false, error: `${errorMessage}; Fallback failed: ${fallbackErr.message}` };
  }
};

const compileAllJinxFiles = async () => {
  try {
    await ensureTileJinxDir();
    await fsPromises.mkdir(tileJinxCacheDir, { recursive: true });

    const files = await fsPromises.readdir(tileJinxDir);
    const jinxFiles = files.filter(f => f.endsWith('.jinx'));

    const results = [];
    for (const jinxFile of jinxFiles) {
      try {
        const result = await compileJinxFile(jinxFile);
        results.push({ file: jinxFile, ...result });
      } catch (err) {
        results.push({ file: jinxFile, success: false, error: err.message });
      }
    }

    return { success: true, results };
  } catch (err) {
    console.error('Failed to compile jinx files:', err);
    return { success: false, error: err.message };
  }
};

const packageJson = require('../../package.json');
const APP_VERSION = packageJson.version;
const UPDATE_MANIFEST_URL = 'https://storage.googleapis.com/incognide-executables/manifest.json';

const resolvePythonPath = async (workspacePath, envConfig, getBackendPythonPath) => {
  const platform = process.platform;
  const isWindows = platform === 'win32';
  const pythonBin = isWindows ? 'python.exe' : 'python';
  const pythonBin3 = isWindows ? 'python3.exe' : 'python3';

  if (envConfig) {
    if (envConfig.type === 'venv' || envConfig.type === 'uv') {
      const binDir = isWindows ? 'Scripts' : 'bin';
      const venvPath = envConfig.venvPath || '.venv';
      const pythonPath = path.join(workspacePath, venvPath, binDir, pythonBin3);
      const pythonPath2 = path.join(workspacePath, venvPath, binDir, pythonBin);
      try {
        await fsPromises.access(pythonPath);
        return { pythonPath };
      } catch {
        try {
          await fsPromises.access(pythonPath2);
          return { pythonPath: pythonPath2 };
        } catch {}
      }
    } else if (envConfig.type === 'custom' && envConfig.customPath) {
      return { pythonPath: envConfig.customPath };
    } else if (envConfig.type === 'pyenv' && envConfig.pyenvVersion) {

      try {
        const pyenvRoot = execSync('pyenv root 2>/dev/null', { encoding: 'utf8' }).trim() || path.join(os.homedir(), '.pyenv');
        const pyenvPython = path.join(pyenvRoot, 'versions', envConfig.pyenvVersion, 'bin', 'python');
        await fsPromises.access(pyenvPython);
        return { pythonPath: pyenvPython };
      } catch {}
    } else if (envConfig.type === 'conda' && envConfig.condaEnv) {
      const condaRoot = envConfig.condaRoot || path.join(os.homedir(), 'miniconda3');
      const condaPython = path.join(condaRoot, 'envs', envConfig.condaEnv, isWindows ? 'python.exe' : 'bin/python');
      try {
        await fsPromises.access(condaPython);
        return { pythonPath: condaPython };
      } catch {}
    }
  }

  const venvPaths = ['.venv', 'venv', '.env', 'env'];
  for (const venvDir of venvPaths) {
    const binDir = isWindows ? 'Scripts' : 'bin';
    const venvPythonPath = path.join(workspacePath, venvDir, binDir, pythonBin3);
    const venvPythonPath2 = path.join(workspacePath, venvDir, binDir, pythonBin);
    try {
      await fsPromises.access(venvPythonPath);
      return { pythonPath: venvPythonPath };
    } catch {
      try {
        await fsPromises.access(venvPythonPath2);
        return { pythonPath: venvPythonPath2 };
      } catch {}
    }
  }

  const backendPython = getBackendPythonPath();
  if (backendPython) {
    return { pythonPath: backendPython };
  }

  try {
    const systemPython = execSync('which python3 || which python', { encoding: 'utf8' }).trim();
    if (systemPython) {
      return { pythonPath: systemPython };
    }
  } catch {}

  return null;
};

function register(ctx) {
  const { ipcMain, getMainWindow, callBackendApi, BACKEND_URL, BACKEND_PORT, log, generateId,
          cronJobs, daemons, scheduleCronJob,
          deviceConfig, updateDeviceConfig, getOrCreateDeviceId,
          needsFirstRunSetup, saveBackendPythonPath, markSetupComplete, getBackendPythonPath,
          getUserProfile, saveUserProfile,
          registerGlobalShortcut, app, backendProcess, killBackendProcess, setBackendProcess,
          ensureUserDataDirectory, waitForServer, logBackend,
          logsDir, electronLogPath, backendLogPath,
          dbQuery,
          readPythonEnvConfig: ctxReadPythonEnvConfig,
          INCOGNIDE_HOME: ctxIncognideHome,
          spawnDaemon, killDaemon, getDaemonStatus } = ctx;

  if (ctxIncognideHome) INCOGNIDE_HOME = ctxIncognideHome;

  const _readPythonEnvConfig = ctxReadPythonEnvConfig || readPythonEnvConfig;

  ipcMain.on('screenshot-captured', (event, data) => {
    const mainWindow = getMainWindow();
    if (mainWindow) {
      mainWindow.webContents.send('screenshot-captured-forward', {
        type: 'screenshot-captured',
        path: data.path,
        timestamp: data.timestamp
      });
    }
  });

  ipcMain.handle('daemon:start', async () => {
    try {
      spawnDaemon();
      await new Promise(r => setTimeout(r, 500));
      return await getDaemonStatus();
    } catch (err) {
      return { running: false, error: err.message };
    }
  });

  ipcMain.handle('daemon:stop', async () => {
    try {
      killDaemon();
      await new Promise(r => setTimeout(r, 500));
      return await getDaemonStatus();
    } catch (err) {
      return { running: false, error: err.message };
    }
  });

  ipcMain.handle('daemon:status', async () => {
    try { return await getDaemonStatus(); } catch (err) { return { running: false, error: err.message }; }
  });

  ipcMain.handle('daemon:restart', async () => {
    try {
      killDaemon();
      await new Promise(r => setTimeout(r, 1000));
      spawnDaemon();
      await new Promise(r => setTimeout(r, 500));
      return await getDaemonStatus();
    } catch (err) {
      return { running: false, error: err.message };
    }
  });

  ipcMain.handle('scheduledJob:list', async () => {
    try {
      const rows = await dbQuery(`SELECT * FROM scheduled_jobs ORDER BY created_at DESC`);
      return { jobs: rows };
    } catch (err) {
      return { jobs: [], error: err.message };
    }
  });

  ipcMain.handle('scheduledJob:create', async (event, params) => {
    try {
      const id = params.id || generateId?.() || `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await dbQuery(
        `INSERT INTO scheduled_jobs (id, name, job_type, schedule, command, npc_name, jinx_name, payload, workspace_path, python_env_config, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
        [
          id, params.name, params.jobType, params.schedule, params.command || null,
          params.npcName || null, params.jinxName || null,
          params.payload ? JSON.stringify(params.payload) : null,
          params.workspacePath || null,
          params.pythonEnvConfig ? JSON.stringify(params.pythonEnvConfig) : null,
          params.enabled !== undefined ? params.enabled : 1,
        ]
      );
      try {
        const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
        if (state?.[0]?.port) {
          await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
        }
      } catch {}
      return { success: true, id };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('scheduledJob:update', async (event, params) => {
    try {
      await dbQuery(
        `UPDATE scheduled_jobs SET
          name = COALESCE(?, name),
          schedule = COALESCE(?, schedule),
          command = COALESCE(?, command),
          npc_name = COALESCE(?, npc_name),
          jinx_name = COALESCE(?, jinx_name),
          payload = COALESCE(?, payload),
          workspace_path = COALESCE(?, workspace_path),
          python_env_config = COALESCE(?, python_env_config),
          updated_at = datetime('now')
         WHERE id = ?`,
        [
          params.name, params.schedule, params.command, params.npcName, params.jinxName,
          params.payload ? JSON.stringify(params.payload) : null,
          params.workspacePath, params.pythonEnvConfig ? JSON.stringify(params.pythonEnvConfig) : null,
          params.id,
        ]
      );
      try {
        const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
        if (state?.[0]?.port) {
          await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
        }
      } catch {}
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('scheduledJob:delete', async (event, jobId) => {
    try {
      await dbQuery(`DELETE FROM scheduled_jobs WHERE id = ?`, [jobId]);
      try {
        const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
        if (state?.[0]?.port) {
          await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
        }
      } catch {}
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('scheduledJob:toggle', async (event, { jobId, enabled }) => {
    try {
      await dbQuery(`UPDATE scheduled_jobs SET enabled = ?, updated_at = datetime('now') WHERE id = ?`, [enabled ? 1 : 0, jobId]);
      try {
        const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
        if (state?.[0]?.port) {
          await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
        }
      } catch {}
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('scheduledJob:runNow', async (event, jobId) => {
    try {
      const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
      if (state?.[0]?.port) {
        const res = await fetch(`http://127.0.0.1:${state[0].port}/run_now`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobId }),
          signal: AbortSignal.timeout(5000),
        });
        return await res.json();
      }
      return { error: 'Daemon not running' };
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('scheduledJob:history', async (event, jobId) => {
    try {
      const rows = await dbQuery(
        `SELECT * FROM jinx_execution_log WHERE job_id = ? ORDER BY timestamp DESC LIMIT 100`,
        [jobId]
      );
      return { logs: rows };
    } catch (err) {
      return { logs: [], error: err.message };
    }
  });

  const KG_REGISTRY_PATH = path.join(INCOGNIDE_HOME, 'kg_registry.yaml');
  const INDEX_LOCATIONS_PATH = path.join(INCOGNIDE_HOME, 'index_locations.json');

  async function readKgRegistry() {
    try {
      const raw = await fsPromises.readFile(KG_REGISTRY_PATH, 'utf8');
      const data = yaml.load(raw) || {};
      return { stores: data.stores || [] };
    } catch {
      return { stores: [] };
    }
  }

  async function writeKgRegistry(registry) {
    await fsPromises.mkdir(path.dirname(KG_REGISTRY_PATH), { recursive: true });
    const tmp = KG_REGISTRY_PATH + '.tmp';
    await fsPromises.writeFile(tmp, yaml.dump(registry, { lineWidth: -1 }));
    await fsPromises.rename(tmp, KG_REGISTRY_PATH);
  }

  const DEFAULT_INDEX_LOCATION = {
    knowledge_enabled: false,
    index_files: false,
    link_knowledge: false,
    extract_memories: false,
    auto_index: false,
    included_exts: [],
    excluded_dirs: [],
  };

  const DEFAULT_KNOWLEDGE_DEFAULTS = {
    included_exts: [],
    excluded_dirs: ['node_modules', '.git', '__pycache__', '.incognide', 'dist', 'build'],
    default_auto_index: false,
  };

  async function ensureIndexLocations() {
    await fsPromises.mkdir(path.dirname(INDEX_LOCATIONS_PATH), { recursive: true });
    try {
      await fsPromises.access(INDEX_LOCATIONS_PATH);
    } catch {
      await fsPromises.writeFile(
        INDEX_LOCATIONS_PATH,
        JSON.stringify({ locations: {}, defaults: DEFAULT_KNOWLEDGE_DEFAULTS }, null, 2)
      );
    }
  }

  async function readIndexLocations() {
    await ensureIndexLocations();
    try {
      const raw = await fsPromises.readFile(INDEX_LOCATIONS_PATH, 'utf8');
      const data = JSON.parse(raw);
      return data?.locations || {};
    } catch {
      return {};
    }
  }

  async function readKnowledgeDefaults() {
    await ensureIndexLocations();
    try {
      const raw = await fsPromises.readFile(INDEX_LOCATIONS_PATH, 'utf8');
      const data = JSON.parse(raw);
      return { ...DEFAULT_KNOWLEDGE_DEFAULTS, ...(data?.defaults || {}) };
    } catch {
      return { ...DEFAULT_KNOWLEDGE_DEFAULTS };
    }
  }

  async function writeIndexLocations(locations) {
    await ensureIndexLocations();
    const existingDefaults = await readKnowledgeDefaults();
    const tmp = INDEX_LOCATIONS_PATH + '.tmp';
    await fsPromises.writeFile(
      tmp,
      JSON.stringify({ locations, defaults: existingDefaults }, null, 2)
    );
    await fsPromises.rename(tmp, INDEX_LOCATIONS_PATH);
  }

  async function writeKnowledgeDefaults(updates) {
    await ensureIndexLocations();
    let data;
    try {
      const raw = await fsPromises.readFile(INDEX_LOCATIONS_PATH, 'utf8');
      data = JSON.parse(raw);
    } catch {
      data = { locations: {} };
    }
    data.defaults = { ...DEFAULT_KNOWLEDGE_DEFAULTS, ...(data.defaults || {}), ...updates };
    const tmp = INDEX_LOCATIONS_PATH + '.tmp';
    await fsPromises.writeFile(tmp, JSON.stringify(data, null, 2));
    await fsPromises.rename(tmp, INDEX_LOCATIONS_PATH);
  }

  async function getIndexLocationSettings(dirPath) {
    const locations = await readIndexLocations();
    return locations[dirPath] || { ...DEFAULT_INDEX_LOCATION };
  }

  async function getIndexLocationExtractMemories(dirPath) {
    const settings = await getIndexLocationSettings(dirPath);
    return settings.knowledge_enabled && settings.extract_memories;
  }

  function normalizePath(p) {
    return path.resolve(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
  }

  function parentDir(p) {
    const parent = path.dirname(p);
    if (parent === p) return null;
    return normalizePath(parent);
  }

  async function getEffectiveIndexLocationSettings(dirPath) {
    const normalized = normalizePath(dirPath);
    const locations = await readIndexLocations();
    let current = normalized;
    while (current) {
      const settings = locations[current];
      if (settings?.knowledge_enabled) {
        return { path: current, settings };
      }
      current = parentDir(current);
    }
    return { path: normalized, settings: { ...DEFAULT_INDEX_LOCATION } };
  }

  async function getEffectiveExtractMemories(dirPath) {
    const { settings } = await getEffectiveIndexLocationSettings(dirPath);
    return settings.extract_memories;
  }

  async function setIndexLocationSettings(dirPath, updates) {
    const normalized = normalizePath(dirPath);
    const locations = await readIndexLocations();
    const existing = locations[normalized] || { ...DEFAULT_INDEX_LOCATION };
    const next = { ...existing, ...updates, path: normalized };
    if (next.index_files || next.link_knowledge || next.extract_memories) {
      next.knowledge_enabled = true;
    }
    locations[normalized] = next;
    await writeIndexLocations(locations);
    return next;
  }

  async function enableKnowledgeLocation(dirPath) {
    const normalized = normalizePath(dirPath);
    const defaults = await readKnowledgeDefaults();
    const locations = await readIndexLocations();
    const existing = locations[normalized] || { ...DEFAULT_INDEX_LOCATION };
    if (!existing.knowledge_enabled) {
      existing.knowledge_enabled = true;
      existing.index_files = true;
      existing.link_knowledge = false;
      existing.extract_memories = false;
      existing.auto_index = defaults.default_auto_index;
      locations[normalized] = existing;
      await writeIndexLocations(locations);
    }
    return existing;
  }

  async function resetKnowledgeStore(dirPath) {
    const normalized = normalizePath(dirPath);
    const storePath = path.join(normalized, '.knowledge.yaml');
    const template = {
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      last_extracted_at: null,
      last_evolved_at: null,
      scanned_files: {},
      memories: [],
      knowledge: [],
      concepts: [],
      links: [],
    };
    await fsPromises.mkdir(normalized, { recursive: true });
    const tmp = storePath + '.tmp';
    await fsPromises.writeFile(tmp, yaml.dump(template, { lineWidth: -1 }));
    await fsPromises.rename(tmp, storePath);
    return { success: true };
  }

  const INDEXABLE_EXTS = new Set([
    '.py', '.js', '.ts', '.jsx', '.tsx', '.java', '.c', '.cpp', '.h',
    '.cs', '.go', '.rs', '.rb', '.php', '.swift', '.kt', '.scala',
    '.sh', '.bash', '.zsh', '.ps1', '.bat',
    '.txt', '.md', '.rst', '.log',
    '.csv', '.json', '.xml', '.yaml', '.yml',
    '.html', '.htm',
  ]);

  const INDEX_EXCLUDE_DIRS = new Set([
    '.git', '.hg', '.svn', 'node_modules', '__pycache__',
    '.pytest_cache', '.mypy_cache', 'dist', 'build',
    'venv', '.venv', 'env', '.env', '.tox', '.egg-info',
    '.local', '.cache', '.config', '.claude',
    '.github', '.vscode', '.idea', 'vendor',
    'site-packages', 'pip', 'setuptools',
    'target', 'out', '.gradle', '.terraform',
    'coverage', 'htmlcov', '.nyc_output',
    'tmp', 'temp', 'logs', 'uploads', 'media',
    '.DS_Store', '.Trash', '__MACOSX',
    'third_party', 'third-party', '3rdparty',
  ]);

  const MAX_FILE_INDEX_BYTES = 5 * 1024 * 1024;
  const PREVIEW_CHARS = 3000;

  async function _extractTextPreview(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (!INDEXABLE_EXTS.has(ext)) return '';
    try {
      const stat = await fsPromises.stat(filePath);
      if (!stat.isFile() || stat.size > MAX_FILE_INDEX_BYTES) return '';
      const text = await fsPromises.readFile(filePath, 'utf8');
      return text.replace(/\s+/g, ' ').trim();
    } catch {
      return '';
    }
  }

  async function _hashFile(filePath) {
    try {
      const crypto = require('crypto');
      const hash = crypto.createHash('sha256');
      const stream = fs.createReadStream(filePath);
      return new Promise((resolve, reject) => {
        stream.on('data', d => hash.update(d));
        stream.on('end', () => resolve(hash.digest('hex')));
        stream.on('error', reject);
      });
    } catch {
      return '';
    }
  }

  async function scanIndexLocation(dirPath, opts = {}) {
    const normalized = normalizePath(dirPath);
    const excludeDirs = new Set([...INDEX_EXCLUDE_DIRS, ...(opts.excludedDirs || [])]);
    const includeExts = opts.includedExts?.length ? new Set(opts.includedExts.map(e => e.toLowerCase())) : INDEXABLE_EXTS;
    const log = opts.log || (() => {});

    const seen = new Set();
    let scanned = 0;
    let added = 0;
    let updated = 0;
    let unchanged = 0;
    let errors = 0;

    async function walk(dir) {
      let entries;
      try {
        entries = await fsPromises.readdir(dir, { withFileTypes: true });
      } catch (e) {
        return;
      }
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (excludeDirs.has(entry.name) || entry.name.startsWith('.')) continue;
          await walk(fullPath);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (!includeExts.has(ext)) continue;
          seen.add(fullPath);
          try {
            const stat = await fsPromises.stat(fullPath);
            const existing = await dbQuery(`SELECT id, mtime, content_hash FROM file_index WHERE path = ?`, [fullPath]);
            const mtimeMs = stat.mtimeMs;
            if (existing.length && existing[0].mtime === mtimeMs) {
              unchanged++;
              continue;
            }
            const hash = await _hashFile(fullPath);
            if (existing.length && existing[0].content_hash === hash) {
              await dbQuery(`UPDATE file_index SET mtime = ?, indexed_at = datetime('now') WHERE id = ?`, [mtimeMs, existing[0].id]);
              unchanged++;
              continue;
            }
            const preview = (await _extractTextPreview(fullPath)).slice(0, PREVIEW_CHARS);
            if (existing.length) {
              await dbQuery(
                `UPDATE file_index SET folder_path = ?, filename = ?, extension = ?, size = ?, mtime = ?, content_hash = ?, content_preview = ?, indexed_at = datetime('now') WHERE id = ?`,
                [normalized, entry.name, ext, stat.size, mtimeMs, hash, preview, existing[0].id]
              );
              updated++;
            } else {
              await dbQuery(
                `INSERT INTO file_index (path, folder_path, filename, extension, size, mtime, content_hash, content_preview, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
                [fullPath, normalized, entry.name, ext, stat.size, mtimeMs, hash, preview]
              );
              added++;
            }
            scanned++;
            log(`  INDEX ${path.relative(normalized, fullPath)}`);
          } catch (e) {
            errors++;
            log(`  ERROR ${path.relative(normalized, fullPath)}: ${e.message}`);
          }
        }
      }
    }

    await walk(normalized);

    // Remove files no longer present
    const rows = await dbQuery(`SELECT path FROM file_index WHERE folder_path = ?`, [normalized]);
    let removed = 0;
    for (const row of rows) {
      if (!seen.has(row.path)) {
        await dbQuery(`DELETE FROM file_index WHERE path = ?`, [row.path]);
        removed++;
      }
    }

    return { scanned, added, updated, unchanged, removed, errors };
  }

  async function searchIndexedFiles(query, folderPath, limit = 50) {
    const pattern = query.trim();
    if (!pattern) return { files: [] };
    let sql;
    let params;
    if (folderPath) {
      sql = `
        SELECT fi.path, fi.filename, fi.extension, fi.size, fi.mtime, fi.content_preview,
               snippet(file_index_fts, 2, '', '', '', 120) as snippet
        FROM file_index_fts
        JOIN file_index fi ON fi.rowid = file_index_fts.rowid
        WHERE file_index_fts MATCH ? AND fi.folder_path = ?
        ORDER BY rank
        LIMIT ?
      `;
      params = [`${pattern}*`, normalizePath(folderPath), limit];
    } else {
      sql = `
        SELECT fi.path, fi.filename, fi.extension, fi.size, fi.mtime, fi.content_preview,
               snippet(file_index_fts, 2, '', '', '', 120) as snippet
        FROM file_index_fts
        JOIN file_index fi ON fi.rowid = file_index_fts.rowid
        WHERE file_index_fts MATCH ?
        ORDER BY rank
        LIMIT ?
      `;
      params = [`${pattern}*`, limit];
    }
    const rows = await dbQuery(sql, params);
    return {
      files: rows.map(r => ({
        path: r.path,
        name: r.filename,
        extension: r.extension,
        size: r.size,
        mtime: r.mtime,
        snippet: r.snippet || r.content_preview?.slice(0, 200),
      }))
    };
  }

  async function findKnowledgeStores(rootDir) {
    const stores = [];
    const excludeDirs = new Set(INDEX_EXCLUDE_DIRS);
    async function walk(dir) {
      let entries;
      try {
        entries = await fsPromises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isFile() && entry.name === '.knowledge.yaml') {
          stores.push(dir);
          continue;
        }
        if (entry.name.startsWith('.') || excludeDirs.has(entry.name)) continue;
        if (entry.isDirectory()) {
          await walk(full);
        }
      }
    }
    await walk(rootDir);
    return stores;
  }

  async function aggregateStoreData(rootDir) {
    const stores = await findKnowledgeStores(rootDir);
    const allMemories = [];
    const allKnowledge = [];
    for (const dir of stores) {
      const file = path.join(dir, '.knowledge.yaml');
      try {
        const raw = await fsPromises.readFile(file, 'utf8');
        const data = yaml.load(raw) || {};
        for (const m of data.memories || []) {
          allMemories.push({ ...m, _directory: dir });
        }
        for (const k of data.links || []) {
          allKnowledge.push({ ...k, directory: dir });
        }
      } catch {}
    }
    return { memories: allMemories, knowledge: allKnowledge };
  }

  async function aggregateKnowledgeCounts(rootDir) {
    const stores = await findKnowledgeStores(rootDir);
    let memoryCount = 0;
    let knowledgeCount = 0;
    let conceptCount = 0;
    let linkCount = 0;
    let lastExtractedAt = null;
    for (const dir of stores) {
      const file = path.join(dir, '.knowledge.yaml');
      try {
        const raw = await fsPromises.readFile(file, 'utf8');
        const data = yaml.load(raw) || {};
        memoryCount += (data.memories || []).length;
        knowledgeCount += (data.knowledge || []).length;
        conceptCount += (data.concepts || []).length;
        linkCount += (data.links || []).length;
        if (data.last_extracted_at) {
          const t = new Date(data.last_extracted_at).getTime();
          if (!lastExtractedAt || t > new Date(lastExtractedAt).getTime()) {
            lastExtractedAt = data.last_extracted_at;
          }
        }
      } catch {}
    }
    return { memoryCount, knowledgeCount, conceptCount, linkCount, lastExtractedAt, hasStoreFile: stores.length > 0 };
  }

  async function loadRecentPathsFromDisk() {
    try {
      const recentFile = path.join(INCOGNIDE_HOME, 'recent_paths.json');
      const data = JSON.parse(await fsPromises.readFile(recentFile, 'utf8'));
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  async function discoverIndexLocationSources() {
    const discovered = new Map();
    function add(p, source) {
      const normalized = normalizePath(p);
      if (!normalized || normalized === '/' || normalized === normalizePath(os.homedir())) return;
      const existing = discovered.get(normalized);
      const now = new Date().toISOString();
      if (!existing || source === 'workspace' || source === 'current') {
        discovered.set(normalized, { path: normalized, source, last_seen_at: now });
      } else {
        existing.last_seen_at = now;
      }
    }
    try {
      for (const p of await loadRecentPathsFromDisk()) add(p, 'recent');
    } catch {}
    try {
      const raw = await fsPromises.readFile(KG_REGISTRY_PATH, 'utf8');
      const data = yaml.load(raw) || {};
      for (const p of data.stores || []) add(p, 'registry');
    } catch {}
    try {
      const rows = await dbQuery(`SELECT DISTINCT directory_path FROM conversation_history WHERE directory_path IS NOT NULL AND directory_path != ''`);
      for (const row of rows) add(row.directory_path, 'conversation');
    } catch {}
    try {
      const rows = await dbQuery(`SELECT DISTINCT folder_path FROM bookmarks WHERE folder_path IS NOT NULL AND folder_path != ''`);
      for (const row of rows) add(row.folder_path, 'bookmark');
    } catch {}
    try {
      const rows = await dbQuery(`SELECT DISTINCT folder_path FROM browser_history WHERE folder_path IS NOT NULL AND folder_path != ''`);
      for (const row of rows) add(row.folder_path, 'browser');
    } catch {}
    return Array.from(discovered.values());
  }

  async function computeStaleReasons(dirPath, storeData, aggregateCounts = null) {
    const reasons = [];
    const counts = aggregateCounts || (await aggregateKnowledgeCounts(dirPath));
    const hasAnyStores = counts.hasStoreFile || fs.existsSync(path.join(dirPath, '.knowledge.yaml'));
    if (!hasAnyStores) {
      if ((storeData.memories || []).length > 0) {
        reasons.push('knowledge file missing');
      }
      return reasons;
    }
    let folderMtime = 0;
    try {
      const stat = await fsPromises.stat(dirPath);
      folderMtime = stat.mtimeMs;
    } catch {}
    const lastExtracted = counts.lastExtractedAt ? new Date(counts.lastExtractedAt).getTime() : 0;
    if (folderMtime > 0 && lastExtracted > 0 && folderMtime > lastExtracted) {
      reasons.push('folder modified since last index');
    }
    const totalMemories = counts.memoryCount + (storeData.memories || []).length;
    const hasScannedFiles = Object.keys(storeData.scanned_files || {}).length > 0;
    if (totalMemories > 0 && !hasScannedFiles) {
      reasons.push('old store format');
    }
    return reasons;
  }

  async function listIndexLocations() {
    const locations = await readIndexLocations();
    const sources = await discoverIndexLocationSources();
    const merged = new Map();
    for (const [p, settings] of Object.entries(locations)) {
      merged.set(p, { path: p, ...settings, discovered_from: 'registry', last_seen_at: settings.last_seen_at || null });
    }
    for (const source of sources) {
      const existing = merged.get(source.path) || { ...DEFAULT_INDEX_LOCATION, path: source.path };
      merged.set(source.path, { ...existing, discovered_from: source.source, last_seen_at: source.last_seen_at });
    }
    const fileCounts = {};
    try {
      const countRows = await dbQuery(`SELECT folder_path, COUNT(*) as c FROM file_index GROUP BY folder_path`);
      for (const r of countRows) fileCounts[r.folder_path] = r.c;
    } catch {}
    const results = [];
    for (const loc of merged.values()) {
      const dirPath = normalizePath(loc.path);
      const storePath = path.join(dirPath, '.knowledge.yaml');
      let storeData = {};
      if (fs.existsSync(storePath)) {
        try {
          storeData = yaml.load(await fsPromises.readFile(storePath, 'utf8')) || {};
        } catch {}
      }
      const counts = await aggregateKnowledgeCounts(dirPath);
      const staleReasons = await computeStaleReasons(dirPath, storeData, counts);
      results.push({
        ...loc,
        directory: dirPath,
        memoryCount: counts.memoryCount,
        knowledgeCount: counts.knowledgeCount,
        conceptCount: counts.conceptCount,
        linkCount: counts.linkCount,
        fileCount: fileCounts[dirPath] || 0,
        lastExtractedAt: counts.lastExtractedAt || storeData.last_extracted_at || null,
        hasStoreFile: counts.hasStoreFile || fs.existsSync(storePath),
        staleReasons,
      });
    }
    return results.sort((a, b) => (b.last_seen_at || '').localeCompare(a.last_seen_at || ''));
  }

  ipcMain.handle('indexLocations:list', async () => {
    try {
      const locations = await listIndexLocations();
      return { locations, error: null };
    } catch (err) {
      return { locations: [], error: err.message };
    }
  });

  ipcMain.handle('indexLocations:discover', async () => {
    try {
      const sources = await discoverIndexLocationSources();
      return { sources, error: null };
    } catch (err) {
      return { sources: [], error: err.message };
    }
  });

  ipcMain.handle('indexLocations:update', async (event, { dirPath, updates }) => {
    try {
      const settings = await setIndexLocationSettings(dirPath, updates);
      return { success: true, settings };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('indexLocations:enable', async (event, dirPath) => {
    try {
      const settings = await enableKnowledgeLocation(dirPath);
      return { success: true, settings };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('indexLocations:reset', async (event, dirPath) => {
    try {
      await resetKnowledgeStore(dirPath);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('indexLocations:scan', async (event, { dirPath, includedExts, excludedDirs }) => {
    try {
      const logs = [];
      const stats = await scanIndexLocation(dirPath, {
        includedExts,
        excludedDirs,
        log: (msg) => logs.push({ kind: 'stdout', message: msg, timestamp: Date.now() }),
      });
      return { success: true, stats, logs };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('indexLocations:search', async (event, { query, folderPath, limit }) => {
    try {
      const result = await searchIndexedFiles(query, folderPath, limit);
      return { ...result, error: null };
    } catch (err) {
      return { files: [], error: err.message };
    }
  });

  ipcMain.handle('indexLocations:shouldExtract', async (event, dirPath) => {
    try {
      const shouldExtract = await getEffectiveExtractMemories(dirPath);
      return { shouldExtract };
    } catch (err) {
      return { shouldExtract: false, error: err.message };
    }
  });

  ipcMain.handle('indexLocations:defaults', async () => {
    try {
      const defaults = await readKnowledgeDefaults();
      return { defaults, error: null };
    } catch (err) {
      return { defaults: { ...DEFAULT_KNOWLEDGE_DEFAULTS }, error: err.message };
    }
  });

  ipcMain.handle('indexLocations:updateDefaults', async (event, updates) => {
    try {
      await writeKnowledgeDefaults(updates);
      const defaults = await readKnowledgeDefaults();
      return { defaults, error: null };
    } catch (err) {
      return { defaults: { ...DEFAULT_KNOWLEDGE_DEFAULTS }, error: err.message };
    }
  });

  settingsExports.readIndexLocations = readIndexLocations;
  settingsExports.getIndexLocationSettings = getIndexLocationSettings;
  settingsExports.getEffectiveIndexLocationSettings = getEffectiveIndexLocationSettings;
  settingsExports.getEffectiveExtractMemories = getEffectiveExtractMemories;
  settingsExports.setIndexLocationSettings = setIndexLocationSettings;
  settingsExports.enableKnowledgeLocation = enableKnowledgeLocation;
  settingsExports.resetKnowledgeStore = resetKnowledgeStore;
  settingsExports.scanIndexLocation = scanIndexLocation;
  settingsExports.searchIndexedFiles = searchIndexedFiles;
  settingsExports.discoverIndexLocationSources = discoverIndexLocationSources;
  settingsExports.listIndexLocations = listIndexLocations;
  settingsExports.getIndexLocationExtractMemories = getIndexLocationExtractMemories;
  settingsExports.readKnowledgeDefaults = readKnowledgeDefaults;
  settingsExports.writeKnowledgeDefaults = writeKnowledgeDefaults;

  ipcMain.handle('kg:registerStore', async (event, dirPath) => {
    try {
      const registry = await readKgRegistry();
      const abs = path.resolve(dirPath);
      if (!registry.stores.includes(abs)) {
        registry.stores.push(abs);
        await writeKgRegistry(registry);
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('kg:unregisterStore', async (event, dirPath) => {
    try {
      const registry = await readKgRegistry();
      const abs = path.resolve(dirPath);
      registry.stores = registry.stores.filter((d) => d !== abs);
      await writeKgRegistry(registry);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('kg:scanAndRegister', async (event, rootPath) => {
    try {
      const registry = await readKgRegistry();
      const found = new Set(registry.stores);
      const walk = async (dir) => {
        const entries = await fsPromises.readdir(dir, { withFileTypes: true });
        for (const ent of entries) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory() && !ent.name.startsWith('.') && ent.name !== 'node_modules') {
            await walk(full);
          } else if (ent.name === '.knowledge.yaml') {
            found.add(path.resolve(dir));
          }
        }
      };
      await walk(path.resolve(rootPath || os.homedir()));
      registry.stores = Array.from(found).sort();
      await writeKgRegistry(registry);
      return { stores: registry.stores };
    } catch (err) {
      return { stores: [], error: err.message };
    }
  });

  ipcMain.handle('scanKnowledgeStores', async (event, workspacePath) => {
    try {
      const registry = await readKgRegistry();
      const results = [];
      for (const dir of registry.stores) {
        try {
          const counts = await aggregateKnowledgeCounts(dir);
          results.push({
            path: path.join(dir, '.knowledge.yaml'),
            directory: dir,
            memoryCount: counts.memoryCount,
            knowledgeCount: counts.knowledgeCount,
            conceptCount: counts.conceptCount,
            linkCount: counts.linkCount,
            lastExtractedAt: counts.lastExtractedAt || null,
            lastEvolvedAt: null,
          });
        } catch {
          results.push({ path: path.join(dir, '.knowledge.yaml'), directory: dir, memoryCount: 0, knowledgeCount: 0, conceptCount: 0, linkCount: 0 });
        }
      }
      return { stores: results };
    } catch (err) {
      return { stores: [], error: err.message };
    }
  });

  ipcMain.handle('kg:loadStoreData', async (event, { storePaths } = {}) => {
    try {
      let paths = Array.isArray(storePaths) ? storePaths : [];
      if (paths.length === 0) {
        const reg = await readKgRegistry();
        const regPaths = reg.stores.filter((s) => typeof s === 'string' && s);
        const locs = await readIndexLocations();
        const indexPaths = Object.keys(locs).filter((p) => locs[p]?.knowledge_enabled);
        const seen = new Set();
        paths = [];
        for (const p of [...indexPaths, ...regPaths]) {
          const np = normalizePath(p);
          if (!seen.has(np)) {
            seen.add(np);
            paths.push(np);
          }
        }
      }
      const allMemories = [];
      const allKnowledge = [];
      for (const dir of paths) {
        try {
          const agg = await aggregateStoreData(dir);
          allMemories.push(...agg.memories);
          allKnowledge.push(...agg.knowledge);
        } catch {}
      }
      return { memories: allMemories, knowledge: allKnowledge };
    } catch (err) {
      return { memories: [], knowledge: [], error: err.message };
    }
  });

  const kgPipelineProcs = new Map();

  ipcMain.handle('kgPipeline:run', async (event, params) => {
    const jobId = params.jobId || generateId?.() || `kg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const { step, storePaths, model, provider, context = '', contentText, operations, numSeeds, workspacePath } = params;
    if (!step || !Array.isArray(storePaths) || storePaths.length === 0) {
      return { error: 'Missing step or storePaths' };
    }

    const controller = new AbortController();
    kgPipelineProcs.set(jobId, controller);

    const push = (kind, message, data) => {
      const entry = { jobId, kind, message, data, timestamp: Date.now() };
      try { event.sender.send('kg-pipeline-log', entry); } catch {}
    };

    (async () => {
      try {
        const resp = await (globalThis.fetch || fetch)(`${BACKEND_URL}/api/kg/pipeline/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...params, jobId }),
          signal: controller.signal,
        });
        if (!resp.ok) {
          const text = await resp.text();
          push('error', `HTTP ${resp.status}: ${text}`);
          return;
        }
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop();
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const parsed = JSON.parse(line);
              push(parsed.kind || 'stdout', parsed.message || '', parsed.data || parsed);
            } catch {
              push('stdout', line);
            }
          }
        }
        if (buffer.trim()) {
          try {
            const parsed = JSON.parse(buffer);
            push(parsed.kind || 'stdout', parsed.message || '', parsed.data || parsed);
          } catch {
            push('stdout', buffer);
          }
        }
      } catch (err) {
        if (err.name === 'AbortError') {
          push('error', 'Aborted');
        } else {
          push('error', err.message);
        }
      } finally {
        kgPipelineProcs.delete(jobId);
        try {
          const defaults = await readKnowledgeDefaults();
          for (const dir of storePaths) {
            try {
              await scanIndexLocation(dir, {
                includedExts: defaults.included_exts,
                excludedDirs: defaults.excluded_dirs,
                log: (msg) => push('stdout', msg),
              });
            } catch (scanErr) {
              push('error', `File index failed for ${dir}: ${scanErr.message}`);
            }
          }
        } catch {}
        push('done', 'All stores processed');
      }
    })();

    return { success: true, jobId };
  });

  ipcMain.handle('kgPipeline:abort', async (event, jobId) => {
    const controller = kgPipelineProcs.get(jobId);
    if (controller && typeof controller.abort === 'function') {
      try { controller.abort(); } catch {}
      kgPipelineProcs.delete(jobId);
    }
    return { aborted: !!controller };
  });

  ipcMain.handle('getCronJobs', async () => {
    const rows = await dbQuery(`SELECT * FROM scheduled_jobs WHERE job_type = 'jinx' ORDER BY created_at DESC`);
    return { jobs: rows };
  });

  ipcMain.handle('scheduleJob', async (event, params) => {
    const id = params.id || generateId?.() || `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await dbQuery(
      `INSERT INTO scheduled_jobs (id, name, job_type, schedule, command, enabled, created_at, updated_at)
       VALUES (?, ?, 'jinx', ?, ?, ?, datetime('now'), datetime('now'))`,
      [id, params.name, params.schedule, params.command, params.enabled !== undefined ? params.enabled : 1]
    );
    try {
      const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
      if (state?.[0]?.port) {
        await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
      }
    } catch {}
    return { success: true, id };
  });

  ipcMain.handle('unscheduleJob', async (event, jobName) => {
    await dbQuery(`DELETE FROM scheduled_jobs WHERE name = ? AND job_type = 'jinx'`, [jobName]);
    try {
      const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
      if (state?.[0]?.port) {
        await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
      }
    } catch {}
    return { success: true };
  });

  ipcMain.handle('jobStatus', async (event, jobName) => {
    const rows = await dbQuery(`SELECT * FROM scheduled_jobs WHERE name = ? AND job_type = 'jinx' LIMIT 1`, [jobName]);
    if (!rows.length) return { error: 'Job not found' };
    return { job: rows[0] };
  });

  ipcMain.handle('jobReadScript', async (event, jobName) => {
    try {
      const safeName = String(jobName || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!safeName) return { error: 'invalid job name' };
      const candidates = [
        path.join(INCOGNIDE_HOME, 'npc_team', 'jobs', `${safeName}.sh`),
        path.join(os.homedir(), '.incognide', 'npc_team', 'jobs', `${safeName}.sh`),
      ];
      for (const scriptPath of candidates) {
        try {
          const content = await fsPromises.readFile(scriptPath, 'utf8');
          const stat = await fsPromises.stat(scriptPath);
          return { scriptPath, content, mtime: stat.mtime.toISOString() };
        } catch {}
      }
      return { error: 'script not found' };
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('jobWriteScript', async (event, jobName, content) => {
    try {
      const safeName = String(jobName || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!safeName) return { error: 'invalid job name' };
      const candidates = [
        path.join(INCOGNIDE_HOME, 'npc_team', 'jobs', `${safeName}.sh`),
        path.join(os.homedir(), '.incognide', 'npc_team', 'jobs', `${safeName}.sh`),
      ];
      for (const scriptPath of candidates) {
        try {
          await fsPromises.access(scriptPath);
          await fsPromises.writeFile(scriptPath, content, { mode: 0o755 });
          await fsPromises.chmod(scriptPath, 0o755);
          const stat = await fsPromises.stat(scriptPath);
          return { scriptPath, mtime: stat.mtime.toISOString() };
        } catch {}
      }
      return { error: 'script not found' };
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('jobRunNow', async (event, jobName) => {
    try {
      const safeName = String(jobName || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!safeName) return { error: 'invalid job name' };
      const candidates = [
        path.join(INCOGNIDE_HOME, 'npc_team', 'jobs', `${safeName}.sh`),
        path.join(os.homedir(), '.incognide', 'npc_team', 'jobs', `${safeName}.sh`),
      ];
      let scriptPath = null;
      for (const c of candidates) {
        try { await fsPromises.access(c); scriptPath = c; break; } catch {}
      }
      if (!scriptPath) return { error: 'script not found' };

      return await new Promise((resolve) => {
        const child = spawn('/bin/bash', [scriptPath], {
          env: { ...process.env },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        const cap = (s, buf) => {
          s.on('data', (d) => { buf.push(d.toString()); });
        };
        const outBuf = [];
        const errBuf = [];
        cap(child.stdout, outBuf);
        cap(child.stderr, errBuf);
        const timeout = setTimeout(() => {
          try { child.kill('SIGTERM'); } catch {}
        }, 5 * 60 * 1000);
        child.on('close', (code) => {
          clearTimeout(timeout);
          resolve({
            scriptPath,
            exitCode: code,
            stdout: outBuf.join(''),
            stderr: errBuf.join(''),
          });
        });
        child.on('error', (err) => {
          clearTimeout(timeout);
          resolve({ scriptPath, error: err.message });
        });
      });
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('jobReadFullLog', async (event, jobName) => {
    try {
      const safeName = String(jobName || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!safeName) return { error: 'invalid job name' };
      const candidates = [
        path.join(INCOGNIDE_HOME, 'npc_team', 'logs', `${safeName}.log`),
        path.join(os.homedir(), '.incognide', 'npc_team', 'logs', `${safeName}.log`),
      ];
      for (const logPath of candidates) {
        try {
          const content = await fsPromises.readFile(logPath, 'utf8');
          const stat = await fsPromises.stat(logPath);
          return { logPath, content, mtime: stat.mtime.toISOString(), size: stat.size };
        } catch {}
      }
      return { error: 'log not found' };
    } catch (err) {
      return { error: err.message };
    }
  });

  const _getCrontabLocal = () => {
    const platform = process.platform;
    const result = {};
    if (platform === 'win32') {
      try {
        result.scheduled_tasks = execSync('schtasks /query /fo LIST', { encoding: 'utf8', timeout: 10000 });
      } catch {}
      return result;
    }
    try { result.user_crontab = execSync('crontab -l 2>/dev/null', { encoding: 'utf8', timeout: 5000 }); } catch {}
    if (platform === 'linux') {
      try { result.system_crontab = fs.readFileSync('/etc/crontab', 'utf8'); } catch {}
      try {
        const cronDDir = '/etc/cron.d';
        if (fs.existsSync(cronDDir)) {
          result.cron_d = fs.readdirSync(cronDDir)
            .filter(f => !f.startsWith('.'))
            .map(f => {
              try { return { name: f, content: fs.readFileSync(path.join(cronDDir, f), 'utf8') }; }
              catch { return null; }
            }).filter(Boolean);
        }
      } catch {}
      try { result.timers = execSync('systemctl list-timers --all --no-pager 2>/dev/null', { encoding: 'utf8', timeout: 5000 }); } catch {}
      try { result.services = execSync('systemctl --user list-units --type=service --state=running --no-pager 2>/dev/null', { encoding: 'utf8', timeout: 5000 }); } catch {}
    }
    if (platform === 'darwin') {
      try {
        const launchDirs = ['/Library/LaunchDaemons', '/Library/LaunchAgents',
                            path.join(os.homedir(), 'Library/LaunchAgents')];
        result.cron_d = [];
        for (const dir of launchDirs) {
          if (fs.existsSync(dir)) {
            const files = fs.readdirSync(dir).filter(f => f.endsWith('.plist'));
            for (const f of files.slice(0, 20)) {
              try { result.cron_d.push({ name: `${path.basename(dir)}/${f}`, content: fs.readFileSync(path.join(dir, f), 'utf8') }); }
              catch {}
            }
          }
        }
      } catch {}
    }
    return result;
  };

  const _getSystemDaemonsLocal = () => {
    const platform = process.platform;
    const result = {};
    if (platform === 'linux') {
      try { result.services = execSync('systemctl list-units --type=service --state=running --no-pager 2>/dev/null', { encoding: 'utf8', timeout: 5000 }); } catch {}
      try { result.user_services = execSync('systemctl --user list-units --type=service --no-pager 2>/dev/null', { encoding: 'utf8', timeout: 5000 }); } catch {}
    } else if (platform === 'darwin') {
      try { result.launchd_jobs = execSync('launchctl list 2>/dev/null', { encoding: 'utf8', timeout: 5000 }); } catch {}
      try { result.user_services = execSync('launchctl list 2>/dev/null', { encoding: 'utf8', timeout: 5000 }); } catch {}
    } else if (platform === 'win32') {
      try { result.scheduled_tasks = execSync('schtasks /query /fo LIST', { encoding: 'utf8', timeout: 10000 }); } catch {}
    }
    try {
      const triggersDir = path.join(os.homedir(), '.incognide', 'triggers');
      if (fs.existsSync(triggersDir)) {
        result.npcsh_services = fs.readdirSync(triggersDir).filter(f => !f.startsWith('.'));
      }
    } catch {}
    return result;
  };

  const _getServiceInfoLocal = (unit) => {
    const platform = process.platform;
    const result = {};
    const safeUnit = String(unit).replace(/[^a-zA-Z0-9._\-]/g, '');
    if (!safeUnit) return result;
    if (platform === 'linux') {
      try { result.unit_file = execSync(`systemctl cat ${safeUnit} 2>/dev/null`, { encoding: 'utf8', timeout: 5000 }); } catch {}
      try { result.journal = execSync(`journalctl -u ${safeUnit} --no-pager -n 100 2>/dev/null`, { encoding: 'utf8', timeout: 5000 }); } catch {}
    } else if (platform === 'darwin') {
      try { result.unit_file = execSync(`launchctl print system/${safeUnit} 2>/dev/null || launchctl print gui/$(id -u)/${safeUnit} 2>/dev/null`, { encoding: 'utf8', timeout: 5000 }); } catch {}
      try {
        const searchDirs = ['/Library/LaunchDaemons', '/Library/LaunchAgents',
                            path.join(os.homedir(), 'Library/LaunchAgents')];
        for (const dir of searchDirs) {
          const plistPath = path.join(dir, `${safeUnit}.plist`);
          if (fs.existsSync(plistPath)) {
            result.unit_file = fs.readFileSync(plistPath, 'utf8');
            break;
          }
        }
      } catch {}
    } else if (platform === 'win32') {
      try { result.unit_file = execSync(`schtasks /query /tn "${safeUnit}" /fo LIST /v`, { encoding: 'utf8', timeout: 5000 }); } catch {}
    }
    return result;
  };

  ipcMain.handle('getCrontab', async () => {
    try {
      const r = await callBackendApi(`${BACKEND_URL}/api/cron/crontab`);
      if (r && !r.error) return r;
    } catch {}
    return _getCrontabLocal();
  });

  ipcMain.handle('getSystemDaemons', async () => {
    try {
      const r = await callBackendApi(`${BACKEND_URL}/api/cron/daemons`);
      if (r && !r.error) return r;
    } catch {}
    return _getSystemDaemonsLocal();
  });

  ipcMain.handle('getServiceInfo', async (event, unit) => {
    try {
      const r = await callBackendApi(`${BACKEND_URL}/api/cron/service-info/${encodeURIComponent(unit)}`);
      if (r && !r.error) return r;
    } catch {}
    return _getServiceInfoLocal(unit);
  });

  ipcMain.handle('addDaemon', (event, { path: daemonPath, name, command, npc, jinx }) => {
    const id = generateId();
    const isWindows = process.platform === 'win32';
    try {
      const proc = spawn(command, {
        shell: isWindows ? 'powershell.exe' : true,
        detached: !isWindows,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      if (!isWindows) proc.unref();
      proc.stdout.on('data', data => console.log(`[Daemon ${name}]: ${data.toString()}`));
      proc.stderr.on('data', data => console.error(`[Daemon ${name} err]: ${data.toString()}`));
      proc.on('exit', (code) => console.log(`[Daemon ${name}] exited ${code}`));
      daemons.set(id, { id, path: daemonPath, name, command, npc, jinx, process: proc });
      return { success: true, id };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('removeDaemon', (event, id) => {
    if (daemons.has(id)) {
      const daemon = daemons.get(id);
      if (daemon.process) {
        try {
          if (process.platform === 'win32') {
            try { execSync(`taskkill /PID ${daemon.process.pid} /T /F`, { timeout: 5000 }); }
            catch { daemon.process.kill(); }
          } else {
            try { process.kill(-daemon.process.pid, 'SIGTERM'); }
            catch { daemon.process.kill(); }
          }
        } catch { daemon.process.kill(); }
      }
      daemons.delete(id);
      return { success: true };
    }
    return { success: false, error: 'Daemon not found' };
  });

  ipcMain.handle('getDaemons', () => {
    return Array.from(daemons.values()).map(({ process, ...rest }) => rest);
  });


  ipcMain.handle('detect-local-models', async () => {
    const isMac = process.platform === 'darwin';
    const isWin = process.platform === 'win32';
    const whichCmd = isWin ? 'where' : 'which';
    const home = os.homedir();
    const extraBinDirs = isWin
      ? []
      : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          '/usr/bin',
          path.join(home, '.local', 'bin'),
          path.join(home, 'bin'),
          path.join(home, 'miniconda3', 'bin'),
          path.join(home, 'anaconda3', 'bin'),
        ];
    const pathExists = (p) => {
      try { return fs.existsSync(p); } catch { return false; }
    };
    const hasBinary = (name) => {
      try {
        execSync(`${whichCmd} ${name}`, { stdio: 'ignore', timeout: 2000 });
        return true;
      } catch {}
      const suffix = isWin ? '.exe' : '';
      for (const dir of extraBinDirs) {
        if (pathExists(path.join(dir, name + suffix))) return true;
      }
      return false;
    };
    const appExists = (appName) => {
      if (!isMac) return false;
      return pathExists(`/Applications/${appName}`)
        || pathExists(path.join(home, 'Applications', appName));
    };
    const probe = async (url) => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      }
    };

    const models = [];

    {
      const data = await probe('http://127.0.0.1:11434/api/tags');
      const running = !!data;
      const modelNames = running ? (data.models || []).map(m => m.name || m.model).filter(Boolean) : [];
      const installed = running
        || hasBinary('ollama')
        || appExists('Ollama.app')
        || (isWin && pathExists(path.join(home, 'AppData', 'Local', 'Programs', 'Ollama')));
      models.push({ provider: 'ollama', running, installed, models: modelNames });
    }

    {
      const data = await probe('http://127.0.0.1:1234/v1/models');
      const running = !!data;
      const modelNames = running ? (data.data || []).map(m => m.id).filter(Boolean) : [];
      const installed = running
        || hasBinary('lms')
        || appExists('LM Studio.app')
        || (isWin && pathExists(path.join(home, 'AppData', 'Local', 'LM-Studio')))
        || (isWin && pathExists(path.join(home, 'AppData', 'Local', 'Programs', 'LM Studio')));
      models.push({ provider: 'lmstudio', running, installed, models: modelNames });
    }

    {
      const data = await probe('http://127.0.0.1:9931/v1/models');
      const running = !!data;
      let modelNames = running ? (data.data || []).map(m => m.id).filter(Boolean) : [];
      const binaries = ['llama-server', 'llama-cli', 'koboldcpp'].filter(hasBinary);
      const installed = running || binaries.length > 0;
      if (!running && binaries.length > 0) modelNames = binaries;
      models.push({ provider: 'llamacpp', running, installed, models: modelNames });
    }

    {
      const data = await probe('http://127.0.0.1:8000/v1/models');
      const running = !!data;
      const modelNames = running ? (data.data || []).map(m => m.id).filter(Boolean) : [];
      const installed = running
        || hasBinary('omlx')
        || appExists('oMLX.app')
        || appExists('OMLX.app');
      models.push({ provider: 'omlx', running, installed, models: modelNames });
    }

    return { models };
  });

  ipcMain.handle('ollama:checkStatus', async () => {
    log('[Main Process] Checking Ollama status directly...');
    try {
      const { shell } = require('electron');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const response = await fetch('http://127.0.0.1:11434/api/tags', { signal: controller.signal });
      clearTimeout(timeout);
      if (response.ok) {
        const data = await response.json();
        return { installed: true, running: true, models: data.models || [] };
      }
      return { installed: true, running: false, models: [] };
    } catch (err) {
      return { installed: false, running: false, models: [], error: err.message };
    }
  });

  ipcMain.handle('local-provider:start', async (event, provider) => {
    const isMac = process.platform === 'darwin';
    const isWin = process.platform === 'win32';
    try {
      if (provider === 'ollama') {
        if (isMac) {
          spawn('open', ['-a', 'Ollama'], { detached: true, stdio: 'ignore' }).unref();
        } else {
          spawn('ollama', ['serve'], { detached: true, stdio: 'ignore' }).unref();
        }
        return { success: true, message: 'Ollama starting…' };
      }
      if (provider === 'lmstudio') {
        try {
          spawn('lms', ['server', 'start'], { detached: true, stdio: 'ignore' }).unref();
          return { success: true, message: 'LM Studio server starting…' };
        } catch {}
        if (isMac) {
          spawn('open', ['-a', 'LM Studio'], { detached: true, stdio: 'ignore' }).unref();
          return { success: true, message: 'LM Studio launched — start the server from the Developer tab.' };
        }
        return { success: false, error: 'lms CLI not found. Install LM Studio and enable the CLI.' };
      }
      if (provider === 'omlx') {
        if (isMac) {
          spawn('open', ['-a', 'oMLX'], { detached: true, stdio: 'ignore' }).unref();
          return { success: true, message: 'oMLX launched — start the server from the menu bar.' };
        }
        return { success: false, error: 'oMLX is macOS only.' };
      }
      if (provider === 'llamacpp') {
        return { success: false, error: 'llama.cpp requires a model path to start. Run `llama-server -m <model.gguf> --port 9931` in a terminal.' };
      }
      return { success: false, error: `Unknown provider: ${provider}` };
    } catch (err) {
      return { success: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('local-provider:stop', async (event, provider) => {
    const isWin = process.platform === 'win32';
    try {
      if (provider === 'lmstudio') {
        try {
          execSync('lms server stop', { stdio: 'ignore', timeout: 5000 });
          return { success: true, message: 'LM Studio server stopped' };
        } catch (err) {
          return { success: false, error: 'lms server stop failed — stop it from the LM Studio Developer tab.' };
        }
      }
      if (provider === 'ollama') {
        if (isWin) {
          try { execSync('taskkill /F /IM ollama.exe', { stdio: 'ignore', timeout: 5000 }); return { success: true }; }
          catch (err) { return { success: false, error: 'Could not stop Ollama — quit it from the system tray.' }; }
        }
        try { execSync("pkill -f 'ollama serve'", { stdio: 'ignore', timeout: 5000 }); return { success: true }; }
        catch { return { success: false, error: 'Could not stop Ollama — quit the Ollama app.' }; }
      }
      if (provider === 'llamacpp') {
        if (isWin) {
          try { execSync('taskkill /F /IM llama-server.exe', { stdio: 'ignore', timeout: 5000 }); return { success: true }; }
          catch { return { success: false, error: 'Could not stop llama-server.' }; }
        }
        try { execSync('pkill -f llama-server', { stdio: 'ignore', timeout: 5000 }); return { success: true }; }
        catch { return { success: false, error: 'Could not stop llama-server — no running process found.' }; }
      }
      if (provider === 'omlx') {
        return { success: false, error: 'Stop oMLX from its menu bar icon.' };
      }
      return { success: false, error: `Unknown provider: ${provider}` };
    } catch (err) {
      return { success: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('ollama:install', async () => {
    log('[Main Process] Installing Ollama directly (no backend required)...');
    const { shell } = require('electron');
    const OLLAMA_DOWNLOAD_URL = 'https://ollama.com/download';

    if (process.platform === 'darwin') {
      try {
        execSync('which brew', { stdio: 'ignore', timeout: 5000 });
        log('[Main Process] Homebrew found, attempting brew install ollama...');
        execSync('brew install ollama', { timeout: 120000, stdio: 'ignore' });
        log('[Main Process] Ollama installed via Homebrew');
        return { success: true, message: 'Ollama installed via Homebrew. Run `brew services start ollama` or launch Ollama to start it.' };
      } catch (brewErr) {
        log(`[Main Process] brew install failed: ${brewErr.message} — falling back to download URL`);
        await shell.openExternal(OLLAMA_DOWNLOAD_URL);
        return { success: false, openDownload: true, downloadUrl: OLLAMA_DOWNLOAD_URL, message: 'Download page opened. Install Ollama, then click Refresh.' };
      }
    } else {
      await shell.openExternal(OLLAMA_DOWNLOAD_URL);
      return { success: false, openDownload: true, downloadUrl: OLLAMA_DOWNLOAD_URL, message: 'Download page opened. Install Ollama, then click Refresh.' };
    }
  });

  ipcMain.handle('ollama:getLocalModels', async () => {
    log('[Main Process] Fetching local Ollama models directly...');
    try {
      const response = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`);
      const data = await response.json();
      const models = (data.models || []).map(m => ({
        name: m.name || m.model,
        size: m.size,
        modified_at: m.modified_at,
      })).filter(m => m.name);
      return { models };
    } catch (err) {
      log(`[Main Process] ollama:getLocalModels error: ${err.message}`);
      return { models: [], error: err.message };
    }
  });

  ipcMain.handle('ollama:deleteModel', async (event, { model }) => {
    log(`[Main Process] Deleting Ollama model directly: ${model}`);
    try {
      const response = await fetch('http://127.0.0.1:11434/api/delete', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: model }),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(`Ollama returned HTTP ${response.status}: ${text}`);
      }
      return { success: true };
    } catch (err) {
      log(`[Main Process] ollama:deleteModel error: ${err.message}`);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('ollama:pullModel', async (event, { model }) => {
    log(`[Main Process] Starting pull for model directly from Ollama: ${model}`);
    try {
        const response = await fetch('http://127.0.0.1:11434/api/pull', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: model, stream: true }),
        });

        if (!response.ok || !response.body) {
            const errorText = await response.text();
            throw new Error(`Ollama error on pull start: ${errorText}`);
        }

        const mainWindow = getMainWindow();
        const stream = response.body;
        stream.on('data', (chunk) => {
            try {
                const progressLines = chunk.toString().trim().split('\n');
                for (const line of progressLines) {
                    if (line) {
                      const progress = JSON.parse(line);

                      if (progress.status && progress.status.toLowerCase() === 'error') {
                          log(`[Ollama Pull] Received error from stream:`, progress.details);
                          mainWindow?.webContents.send('ollama-pull-error', progress.details || 'An unknown error occurred during download.');
                      } else {
                          const frontendProgress = {
                              status: progress.status,
                              details: `${progress.digest || ''} - ${progress.total ? (progress.completed / progress.total * 100).toFixed(1) + '%' : ''}`,
                              percent: progress.total ? (progress.completed / progress.total * 100) : null
                          };
                          mainWindow?.webContents.send('ollama-pull-progress', frontendProgress);
                      }
                    }
                }
            } catch (e) {
                console.error('Error parsing pull progress:', e);
                mainWindow?.webContents.send('ollama-pull-error', 'Failed to parse progress update.');
            }
        });

        stream.on('end', () => {
            log(`[Main Process] Pull stream for ${model} ended.`);
            mainWindow?.webContents.send('ollama-pull-complete');
        });

        stream.on('error', (err) => {
            log(`[Main Process] Pull stream for ${model} errored:`, err);
            mainWindow?.webContents.send('ollama-pull-error', err.message);
        });

        return { success: true, message: 'Pull started.' };
    } catch (err) {
        log(`[Main Process] Failed to initiate pull for ${model}:`, err);
        const mainWindow = getMainWindow();
        mainWindow?.webContents.send('ollama-pull-error', err.message);
        return { success: false, error: err.message };
    }
  });

  ipcMain.handle('python-env-get', async (event, { workspacePath }) => {
    try {
      const config = await _readPythonEnvConfig();
      return config.workspaces[workspacePath] || null;
    } catch (err) {
      console.error('Error getting python env config:', err);
      return null;
    }
  });

  // Persist the notebook's last-selected kernel name per workspace, without
  // touching the rest of the env config (type/venvPath/etc). Lets the notebook
  // restore the same interpreter across crashes and reopens without a reselect.
  ipcMain.handle('python-env-setLastKernel', async (event, { workspacePath, kernelName }) => {
    try {
      const config = await _readPythonEnvConfig();
      const existing = config.workspaces[workspacePath] || {};
      config.workspaces[workspacePath] = { ...existing, lastKernelName: kernelName, updatedAt: Date.now() };
      await writePythonEnvConfig(config);
      return { success: true };
    } catch (err) {
      console.error('Error saving last kernel name:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('python-env-save', async (event, { workspacePath, envConfig }) => {
    try {
      const config = await _readPythonEnvConfig();
      config.workspaces[workspacePath] = {
        ...envConfig,
        updatedAt: Date.now()
      };
      await writePythonEnvConfig(config);

      try {
        const pythonInfo = await resolvePythonPath(workspacePath, envConfig, getBackendPythonPath);
        if (pythonInfo?.pythonPath) {
          saveBackendPythonPath(pythonInfo.pythonPath);
        }
      } catch (rcErr) {
        console.error('Error updating .incogniderc:', rcErr);
      }

      return { success: true };
    } catch (err) {
      console.error('Error saving python env config:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('python-env-delete', async (event, { workspacePath }) => {
    try {
      const config = await _readPythonEnvConfig();
      delete config.workspaces[workspacePath];
      await writePythonEnvConfig(config);
      return { success: true };
    } catch (err) {
      console.error('Error deleting python env config:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('python-env-list', async () => {
    try {
      const config = await _readPythonEnvConfig();
      return config.workspaces;
    } catch (err) {
      console.error('Error listing python env configs:', err);
      return {};
    }
  });

  ipcMain.handle('python-env-detect', async (event, { workspacePath }) => {
    const detected = [];
    const platform = process.platform;
    const isWindows = platform === 'win32';
    const pythonBin = isWindows ? 'python.exe' : 'python';
    const pythonBin3 = isWindows ? 'python3.exe' : 'python3';

    const venvPaths = ['.venv', 'venv', '.env', 'env'];
    for (const venvDir of venvPaths) {
      const binDir = isWindows ? 'Scripts' : 'bin';
      const venvPythonPath = path.join(workspacePath, venvDir, binDir, pythonBin);
      const venvPython3Path = path.join(workspacePath, venvDir, binDir, pythonBin3);
      try {
        await fsPromises.access(venvPythonPath);
        detected.push({
          type: 'venv',
          name: `venv (${venvDir})`,
          path: venvPythonPath,
          venvPath: venvDir
        });
      } catch {
        try {
          await fsPromises.access(venvPython3Path);
          detected.push({
            type: 'venv',
            name: `venv (${venvDir})`,
            path: venvPython3Path,
            venvPath: venvDir
          });
        } catch {

        }
      }
    }

    const pyenvRoot = process.env.PYENV_ROOT || path.join(os.homedir(), '.pyenv');
    const pyenvVersionsDir = path.join(pyenvRoot, 'versions');

    const pyenvVersionFile = path.join(workspacePath, '.python-version');
    let localPyenvVersion = null;
    try {
      localPyenvVersion = (await fsPromises.readFile(pyenvVersionFile, 'utf8')).trim();
      const pyenvPythonPath = path.join(pyenvVersionsDir, localPyenvVersion, 'bin', pythonBin);
      try {
        await fsPromises.access(pyenvPythonPath);
        detected.push({
          type: 'pyenv',
          name: `pyenv (${localPyenvVersion}) - local`,
          path: pyenvPythonPath,
          pyenvVersion: localPyenvVersion,
          isLocalVersion: true
        });
      } catch {

        detected.push({
          type: 'pyenv',
          name: `pyenv (${localPyenvVersion}) - not installed`,
          path: null,
          pyenvVersion: localPyenvVersion,
          notInstalled: true
        });
      }
    } catch {

    }

    try {
      const versions = await fsPromises.readdir(pyenvVersionsDir);
      for (const version of versions) {

        if (version === localPyenvVersion) continue;

        if (version.startsWith('.') || version === 'envs') continue;

        const pyenvPythonPath = path.join(pyenvVersionsDir, version, 'bin', pythonBin);
        try {
          await fsPromises.access(pyenvPythonPath);
          detected.push({
            type: 'pyenv',
            name: `pyenv (${version})`,
            path: pyenvPythonPath,
            pyenvVersion: version
          });
        } catch {

        }
      }
    } catch {

    }

    const condaEnvFiles = ['environment.yml', 'environment.yaml'];
    for (const envFile of condaEnvFiles) {
      const envFilePath = path.join(workspacePath, envFile);
      try {
        const content = await fsPromises.readFile(envFilePath, 'utf8');

        const nameMatch = content.match(/^name:\s*(.+)$/m);
        if (nameMatch) {
          const envName = nameMatch[1].trim();

          const condaPaths = [
            path.join(os.homedir(), 'anaconda3'),
            path.join(os.homedir(), 'miniconda3'),
            path.join(os.homedir(), 'miniforge3'),
            path.join(os.homedir(), '.conda')
          ];
          for (const condaRoot of condaPaths) {
            const condaPythonPath = path.join(condaRoot, 'envs', envName, 'bin', pythonBin);
            try {
              await fsPromises.access(condaPythonPath);
              detected.push({
                type: 'conda',
                name: `conda (${envName})`,
                path: condaPythonPath,
                condaEnv: envName,
                condaRoot: condaRoot
              });
              break;
            } catch {

            }
          }
        }
      } catch {

      }
    }

    const pyprojectPath = path.join(workspacePath, 'pyproject.toml');
    try {
      const content = await fsPromises.readFile(pyprojectPath, 'utf8');
      if (content.includes('[tool.uv]') || content.includes('uv.lock')) {

        const uvVenvPath = path.join(workspacePath, '.venv', isWindows ? 'Scripts' : 'bin', pythonBin);
        try {
          await fsPromises.access(uvVenvPath);

          if (!detected.some(d => d.path === uvVenvPath)) {
            detected.push({
              type: 'uv',
              name: 'uv (.venv)',
              path: uvVenvPath,
              venvPath: '.venv'
            });
          }
        } catch {
          detected.push({
            type: 'uv',
            name: 'uv (not synced)',
            path: null,
            notInstalled: true,
            hint: 'Run "uv sync" to create environment'
          });
        }
      }
    } catch {

    }

    const uvLockPath = path.join(workspacePath, 'uv.lock');
    try {
      await fsPromises.access(uvLockPath);
      const uvVenvPath = path.join(workspacePath, '.venv', isWindows ? 'Scripts' : 'bin', pythonBin);
      try {
        await fsPromises.access(uvVenvPath);
        if (!detected.some(d => d.type === 'uv')) {
          detected.push({
            type: 'uv',
            name: 'uv (.venv)',
            path: uvVenvPath,
            venvPath: '.venv'
          });
        }
      } catch {
        if (!detected.some(d => d.type === 'uv')) {
          detected.push({
            type: 'uv',
            name: 'uv (not synced)',
            path: null,
            notInstalled: true,
            hint: 'Run "uv sync" to create environment'
          });
        }
      }
    } catch {

    }

    detected.push({
      type: 'system',
      name: 'System Python',
      path: isWindows ? 'python' : 'python3'
    });

    return detected;
  });

  ipcMain.handle('python-env-resolve', async (event, { workspacePath }) => {
    try {
      const config = await _readPythonEnvConfig();
      const envConfig = config.workspaces[workspacePath];

      if (!envConfig) {

        return { pythonPath: process.platform === 'win32' ? 'python' : 'python3' };
      }

      const platform = process.platform;
      const isWindows = platform === 'win32';
      const pythonBin = isWindows ? 'python.exe' : 'python';

      switch (envConfig.type) {
        case 'venv':
        case 'uv': {
          const binDir = isWindows ? 'Scripts' : 'bin';
          const venvPath = envConfig.venvPath || '.venv';
          return { pythonPath: path.join(workspacePath, venvPath, binDir, pythonBin) };
        }
        case 'pyenv': {
          const pyenvRoot = process.env.PYENV_ROOT || path.join(os.homedir(), '.pyenv');
          return { pythonPath: path.join(pyenvRoot, 'versions', envConfig.pyenvVersion, 'bin', pythonBin) };
        }
        case 'conda': {
          const condaRoot = envConfig.condaRoot || path.join(os.homedir(), 'anaconda3');
          return { pythonPath: path.join(condaRoot, 'envs', envConfig.condaEnv, 'bin', pythonBin) };
        }
        case 'custom': {
          return { pythonPath: envConfig.customPath };
        }
        case 'system':
        default:
          return { pythonPath: isWindows ? 'python' : 'python3' };
      }
    } catch (err) {
      console.error('Error resolving python path:', err);
      return { pythonPath: process.platform === 'win32' ? 'python' : 'python3' };
    }
  });

  ipcMain.handle('python-env-create', async (event, { workspacePath, venvName = '.venv', pythonPath = null }) => {
    try {
      const venvDir = path.join(workspacePath, venvName);

      try {
        await fsPromises.access(venvDir);
        return { success: false, error: `Virtual environment '${venvName}' already exists` };
      } catch {

      }

      const isWindows = process.platform === 'win32';
      let pythonCmd = pythonPath || (isWindows ? 'python' : 'python3');

      return new Promise((resolve) => {

        const args = ['-m', 'venv', venvDir];
        console.log(`[VENV] Creating venv with: ${pythonCmd} ${args.join(' ')}`);

        const proc = spawn(pythonCmd, args, {
          cwd: workspacePath,
          shell: isWindows
        });

        let stderr = '';
        proc.stderr.on('data', (data) => {
          stderr += data.toString();
        });

        proc.on('close', async (code) => {
          if (code === 0) {

            try {
              const config = await _readPythonEnvConfig();
              config.workspaces[workspacePath] = {
                type: 'venv',
                venvPath: venvName
              };
              await writePythonEnvConfig(config);

              resolve({
                success: true,
                venvPath: venvDir,
                message: `Virtual environment '${venvName}' created successfully`
              });
            } catch (configErr) {
              resolve({
                success: true,
                venvPath: venvDir,
                warning: 'Venv created but failed to auto-configure: ' + configErr.message
              });
            }
          } else {
            resolve({
              success: false,
              error: `Failed to create venv (exit code ${code}): ${stderr}`
            });
          }
        });

        proc.on('error', (err) => {
          resolve({ success: false, error: `Failed to spawn python: ${err.message}` });
        });
      });
    } catch (err) {
      console.error('Error creating venv:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('python-env-check-configured', async (event, { workspacePath }) => {
    try {
      const config = await _readPythonEnvConfig();
      const envConfig = config.workspaces[workspacePath];
      return { configured: !!envConfig, config: envConfig };
    } catch (err) {
      return { configured: false, error: err.message };
    }
  });

  ipcMain.handle('python-env-list-packages', async (event, workspacePath) => {
    try {
      const config = await _readPythonEnvConfig();
      const envConfig = config.workspaces[workspacePath];

      const pythonInfo = await resolvePythonPath(workspacePath, envConfig, getBackendPythonPath);
      if (!pythonInfo?.pythonPath) {
        return [];
      }

      return new Promise((resolve) => {
        const proc = spawn(pythonInfo.pythonPath, ['-m', 'pip', 'list', '--format=json'], {
          cwd: workspacePath,
          env: { ...process.env }
        });

        let stdout = '';
        let stderr = '';

        proc.stdout.on('data', (data) => { stdout += data.toString(); });
        proc.stderr.on('data', (data) => { stderr += data.toString(); });

        proc.on('close', (code) => {
          if (code === 0) {
            try {
              const packages = JSON.parse(stdout);
              resolve(packages.map(p => ({ name: p.name, version: p.version })));
            } catch {
              resolve([]);
            }
          } else {
            console.error('pip list failed:', stderr);
            resolve([]);
          }
        });

        proc.on('error', () => resolve([]));
      });
    } catch (err) {
      console.error('Error listing packages:', err);
      return [];
    }
  });

  ipcMain.handle('python-env-install-package', async (event, workspacePath, packageName, extraArgs = []) => {
    try {
      const config = await _readPythonEnvConfig();
      const envConfig = config.workspaces[workspacePath];

      const pythonInfo = await resolvePythonPath(workspacePath, envConfig, getBackendPythonPath);
      if (!pythonInfo?.pythonPath) {
        return { success: false, error: 'No Python environment configured' };
      }

      const packages = packageName.split(/\s+/).filter(p => p.trim());
      const args = ['-m', 'pip', 'install', ...packages, ...extraArgs];

      console.log(`[PIP] Installing: ${pythonInfo.pythonPath} ${args.join(' ')}`);

      return new Promise((resolve) => {
        const proc = spawn(pythonInfo.pythonPath, args, {
          cwd: workspacePath,
          env: { ...process.env }
        });

        let stdout = '';
        let stderr = '';

        proc.stdout.on('data', (data) => {
          stdout += data.toString();
          console.log('[PIP]', data.toString().trim());
        });
        proc.stderr.on('data', (data) => {
          stderr += data.toString();
          console.log('[PIP ERR]', data.toString().trim());
        });

        proc.on('close', (code) => {
          if (code === 0) {
            resolve({ success: true, output: stdout });
          } else {
            resolve({ success: false, error: stderr || 'Installation failed' });
          }
        });

        proc.on('error', (err) => {
          resolve({ success: false, error: err.message });
        });
      });
    } catch (err) {
      console.error('Error installing package:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('python-env-uninstall-package', async (event, workspacePath, packageName) => {
    try {
      const config = await _readPythonEnvConfig();
      const envConfig = config.workspaces[workspacePath];

      const pythonInfo = await resolvePythonPath(workspacePath, envConfig, getBackendPythonPath);
      if (!pythonInfo?.pythonPath) {
        return { success: false, error: 'No Python environment configured' };
      }

      const args = ['-m', 'pip', 'uninstall', '-y', packageName];

      console.log(`[PIP] Uninstalling: ${pythonInfo.pythonPath} ${args.join(' ')}`);

      return new Promise((resolve) => {
        const proc = spawn(pythonInfo.pythonPath, args, {
          cwd: workspacePath,
          env: { ...process.env }
        });

        let stderr = '';

        proc.stderr.on('data', (data) => { stderr += data.toString(); });

        proc.on('close', (code) => {
          if (code === 0) {
            resolve({ success: true });
          } else {
            resolve({ success: false, error: stderr || 'Uninstall failed' });
          }
        });

        proc.on('error', (err) => {
          resolve({ success: false, error: err.message });
        });
      });
    } catch (err) {
      console.error('Error uninstalling package:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('setup:checkNeeded', async () => {
    return { needed: needsFirstRunSetup() };
  });

  ipcMain.handle('setup:getBackendPythonPath', async () => {
    const pythonPath = getBackendPythonPath();
    return { pythonPath };
  });

  const KNOWN_PROVIDERS = [
    { provider: 'anthropic', envVar: 'ANTHROPIC_API_KEY', baseUrl: 'https://api.anthropic.com/v1', displayName: 'Anthropic' },
    { provider: 'ai21', envVar: 'AI21_API_KEY', baseUrl: 'https://api.ai21.com/studio/v1', displayName: 'AI21 Labs' },
    { provider: 'aigrow', envVar: 'AIGROW_API_KEY', baseUrl: 'https://aigrow.gg/v1', displayName: 'AIGROW' },
    { provider: 'atlara', envVar: 'ATLARA_API_KEY', baseUrl: 'https://api.atlara.ai/v1', displayName: 'Atlara' },
    { provider: 'atlascloud', envVar: 'ATLASCLOUD_API_KEY', baseUrl: 'https://api.atlascloud.ai/v1', displayName: 'Atlas Cloud' },
    { provider: 'azure', envVar: 'AZURE_API_KEY', baseUrl: 'https://{your-resource}.openai.azure.com', displayName: 'Azure OpenAI' },
    { provider: 'azure_ai', envVar: 'AZURE_AI_API_KEY', baseUrl: 'https://{your-resource}.cognitiveservices.azure.com', displayName: 'Azure AI' },
    { provider: 'bedrock', envVar: 'AWS_ACCESS_KEY_ID', baseUrl: 'https://bedrock-runtime.{region}.amazonaws.com', displayName: 'Amazon Bedrock' },
    { provider: 'bf16', envVar: 'BF16_API_KEY', baseUrl: 'https://api.bf16.ai/v1', displayName: 'bf16.ai' },
    { provider: 'cerebras', envVar: 'CEREBRAS_API_KEY', baseUrl: 'https://api.cerebras.ai/v1', displayName: 'Cerebras' },
    { provider: 'api_route', envVar: 'API_ROUTE_API_KEY', baseUrl: 'https://global.api-route.com/v1', displayName: 'API Route' },
    { provider: 'cheapaimodel', envVar: 'CHEAPAIMODEL_API_KEY', baseUrl: 'https://api.cheapaimodel.ai/v1', displayName: 'cheapaimodel' },
    { provider: 'cheaperinference', envVar: 'CHEAPERINFERENCE_API_KEY', baseUrl: 'https://api.cheaperinference.com/v1', displayName: 'Cheaper Inference' },
    { provider: 'cloudflare', envVar: 'CLOUDFLARE_API_KEY', baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai', displayName: 'Cloudflare AI' },
    { provider: 'cohere', envVar: 'COHERE_API_KEY', baseUrl: 'https://api.cohere.com/v1', displayName: 'Cohere' },
    { provider: 'deepinfra', envVar: 'DEEPINFRA_API_KEY', baseUrl: 'https://api.deepinfra.com/v1/openai', displayName: 'DeepInfra' },
    { provider: 'deepseek', envVar: 'DEEPSEEK_API_KEY', baseUrl: 'https://api.deepseek.com/v1', displayName: 'DeepSeek' },
    { provider: 'demonroute', envVar: 'DEMONROUTE_API_KEY', baseUrl: 'https://api.demonroute.com/v1', displayName: 'DemonRoute' },
    { provider: 'fireworks_ai', envVar: 'FIREWORKS_API_KEY', baseUrl: 'https://api.fireworks.ai/inference/v1', displayName: 'Fireworks AI' },
    { provider: 'gemini', envVar: 'GEMINI_API_KEY', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', displayName: 'Google Gemini' },
    { provider: 'groq', envVar: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1', displayName: 'Groq' },
    { provider: 'hopscotch', envVar: 'HOPSCOTCH_API_KEY', baseUrl: 'https://api.hopscotchlabs.ai/v1', displayName: 'Hopscotch' },
    { provider: 'hyperbolic', envVar: 'HYPERBOLIC_API_KEY', baseUrl: 'https://api.hyperbolic.xyz/v1', displayName: 'Hyperbolic' },
    { provider: 'impact_relay', envVar: 'IMPACT_RELAY_API_KEY', baseUrl: 'https://api.impact-relay.com/v1', displayName: 'Impact Relay' },
    { provider: 'infer', envVar: 'INFER_API_KEY', baseUrl: 'https://infer.flow7.org/v1', displayName: 'Infer' },
    { provider: 'mistral', envVar: 'MISTRAL_API_KEY', baseUrl: 'https://api.mistral.ai/v1', displayName: 'Mistral AI' },
    { provider: 'moonshot', envVar: 'MOONSHOT_API_KEY', baseUrl: 'https://api.moonshot.cn/v1', displayName: 'Moonshot AI' },
    { provider: 'nebius', envVar: 'NEBIUS_API_KEY', baseUrl: 'https://api.studio.nebius.ai/v1', displayName: 'Nebius AI' },
    { provider: 'nodecode', envVar: 'NODECODE_API_KEY', baseUrl: 'https://api.nodecode.ai/v1', displayName: 'Nodecode' },
    { provider: 'novita', envVar: 'NOVITA_API_KEY', baseUrl: 'https://api.novita.ai/v3/openai', displayName: 'Novita AI' },
    { provider: 'nvidia_nim', envVar: 'NVIDIA_NIM_API_KEY', baseUrl: 'https://integrate.api.nvidia.com/v1', displayName: 'NVIDIA NIM' },
    { provider: 'onomeo', envVar: 'ONOMEO_API_KEY', baseUrl: 'https://onomeo.com/v1', displayName: 'onomeo' },
    { provider: 'openai', envVar: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1', displayName: 'OpenAI' },
    { provider: 'openrouter', envVar: 'OPENROUTER_API_KEY', baseUrl: 'https://openrouter.ai/api/v1', displayName: 'OpenRouter' },
    {
      provider: 'orcarouter',
      envVar: 'ORCAROUTER_API_KEY',
      baseUrl: 'https://api.orcarouter.ai/v1',
      displayName: 'OrcaRouter',
      openAiCompatible: true,
      authBaseUrl: 'https://www.orcarouter.ai',
      keyDashboardUrl: 'https://www.orcarouter.ai/console/api-keys',
    },
    { provider: 'perplexity', envVar: 'PERPLEXITY_API_KEY', baseUrl: 'https://api.perplexity.ai', displayName: 'Perplexity' },
    { provider: 'replicate', envVar: 'REPLICATE_API_KEY', baseUrl: 'https://api.replicate.com/v1', displayName: 'Replicate' },
    { provider: 'requesty', envVar: 'REQUESTY_API_KEY', baseUrl: 'https://router.requesty.ai/v1', displayName: 'Requesty' },
    { provider: 'runcrate', envVar: 'RUNCRATE_API_KEY', baseUrl: 'https://api.runcrate.ai/v1', displayName: 'Runcrate' },
    { provider: 'sambanova', envVar: 'SAMBANOVA_API_KEY', baseUrl: 'https://api.sambanova.ai/v1', displayName: 'SambaNova' },
    { provider: 'standardcompute', envVar: 'STANDARDCOMPUTE_API_KEY', baseUrl: 'https://api.stdcmpt.com/v1', displayName: 'Standard Compute' },
    { provider: 'straitly', envVar: 'STRAITLY_API_KEY', baseUrl: 'https://api.straitly.ai/v1', displayName: 'Straitly' },
    { provider: 'synap', envVar: 'SYNAP_API_KEY', baseUrl: 'https://synap402.com/v1', displayName: 'Synap' },
    { provider: 'together', envVar: 'TOGETHER_API_KEY', baseUrl: 'https://api.together.xyz/v1', displayName: 'Together AI' },
    { provider: 'trustedrouter', envVar: 'TRUSTEDROUTER_API_KEY', baseUrl: 'https://api.trustedrouter.com/v1', displayName: 'TrustedRouter' },
    { provider: 'uberllm', envVar: 'UBERLLM_API_KEY', baseUrl: 'https://api.martllm.com/v1', displayName: 'MartLLM' },
    { provider: 'vertex_ai', envVar: 'VERTEX_AI_API_KEY', baseUrl: 'https://{region}-aiplatform.googleapis.com', displayName: 'Google Vertex AI' },
    { provider: 'voight', envVar: 'VOIGHT_API_KEY', baseUrl: 'https://gateway.voight.xyz/v1', displayName: 'Voight' },
    { provider: 'watsonx', envVar: 'WATSONX_API_KEY', baseUrl: 'https://{region}.ml.cloud.ibm.com', displayName: 'IBM Watsonx' },
    { provider: 'worldrouter', envVar: 'WORLDROUTER_API_KEY', baseUrl: 'https://inference-api.worldrouter.ai/v1', displayName: 'WorldRouter' },
    { provider: 'xai', envVar: 'XAI_API_KEY', baseUrl: 'https://api.x.ai/v1', displayName: 'xAI' },
    { provider: 'ollama', envVar: 'OLLAMA_API_KEY', baseUrl: 'http://localhost:11434', displayName: 'Ollama' },
  ];

  ipcMain.handle('get-known-providers', async () => {
    return KNOWN_PROVIDERS;
  });

  ipcMain.handle('detect-provider-keys', async () => {
    const envSources = new Set();
    for (const key of Object.keys(process.env)) envSources.add(key);
    const sourceFiles = [
      path.join(os.homedir(), '.incogniderc'),
      path.join(os.homedir(), '.env'),
      path.join(os.homedir(), '.zshrc'),
      path.join(os.homedir(), '.bashrc'),
      path.join(os.homedir(), '.bash_profile'),
    ];
    for (const f of sourceFiles) {
      try {
        const txt = await fsPromises.readFile(f, 'utf8');
        const matches = txt.matchAll(/(?:export\s+)?([A-Z_][A-Z0-9_]+)\s*=/g);
        for (const m of matches) envSources.add(m[1]);
      } catch {}
    }
    const detected = KNOWN_PROVIDERS.filter(k => envSources.has(k.envVar));

    try {
      const cpPath = path.join(INCOGNIDE_HOME, 'custom_providers.yaml');
      const content = await fsPromises.readFile(cpPath, 'utf8');
      const parsed = yaml.load(content);
      const providers = parsed?.providers || {};
      for (const [name, config] of Object.entries(providers)) {
        const apiKeyVar = config.api_key_var || `${name.toUpperCase()}_API_KEY`;
        if (!envSources.has(apiKeyVar)) continue;
        detected.push({
          provider: name,
          envVar: apiKeyVar,
          baseUrl: config.base_url || '',
          displayName: config.display_name || name,
          custom: true,
        });
      }
    } catch {}

    return detected;
  });

  ipcMain.handle('run-install-command', async (event, cmd) => {
    return await new Promise((resolve) => {
      if (!cmd || typeof cmd !== 'string' || /[;&|`$<>]/.test(cmd) || cmd.includes('&&') || cmd.includes('||')) {
        return resolve({ error: 'invalid command' });
      }
      const parts = cmd.trim().split(/\s+/);
      const bin = parts[0];
      const allowed = new Set(['brew', 'cargo', 'pip', 'pip3', 'uv', 'pipx']);
      if (!allowed.has(bin)) {
        return resolve({ error: `only ${[...allowed].join(', ')} allowed` });
      }
      const child = spawn(bin, parts.slice(1), { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } });
      const out = [];
      const err = [];
      child.stdout.on('data', (d) => {
        const s = d.toString();
        out.push(s);
        event.sender.send('install-progress', { text: s });
      });
      child.stderr.on('data', (d) => {
        const s = d.toString();
        err.push(s);
        event.sender.send('install-progress', { text: s });
      });
      const timeout = setTimeout(() => { try { child.kill('SIGTERM'); } catch {} }, 10 * 60 * 1000);
      child.on('close', (code) => {
        clearTimeout(timeout);
        resolve({ exitCode: code, stdout: out.join(''), stderr: err.join('') });
      });
      child.on('error', (e) => {
        clearTimeout(timeout);
        resolve({ error: e.message });
      });
    });
  });

  ipcMain.handle('check-binaries', async (event, names) => {
    const result = {};
    for (const name of names || []) {
      try {
        const which = process.platform === 'win32' ? 'where' : 'which';
        execSync(`${which} ${name}`, { stdio: 'ignore', timeout: 2000 });
        result[name] = true;
      } catch {
        result[name] = false;
      }
    }
    return result;
  });

  ipcMain.handle('setup:detectPython', async () => {
    const pythons = [];

    const tryPython = (cmd, name) => {
      try {
        const version = execSync(`${cmd} --version 2>&1`, { encoding: 'utf8' }).trim();
        const pathResult = execSync(`which ${cmd} 2>/dev/null || where ${cmd} 2>nul`, { encoding: 'utf8' }).trim().split('\n')[0];
        pythons.push({ name, cmd, version, path: pathResult });
      } catch {}
    };

    tryPython('python3', 'Python 3 (System)');
    tryPython('python', 'Python (System)');

    try {
      const pyenvVersions = execSync('pyenv versions --bare 2>/dev/null', { encoding: 'utf8' }).trim().split('\n').filter(v => v);
      const pyenvRoot = execSync('pyenv root', { encoding: 'utf8' }).trim();
      for (const ver of pyenvVersions) {
        pythons.push({
          name: `pyenv ${ver}`,
          cmd: 'pyenv',
          version: ver,
          path: path.join(pyenvRoot, 'versions', ver, 'bin', 'python')
        });
      }
    } catch {}

    try {
      const condaEnvs = execSync('conda env list --json 2>/dev/null', { encoding: 'utf8' });
      const envData = JSON.parse(condaEnvs);
      for (const envPath of (envData.envs || [])) {
        const envName = path.basename(envPath);
        pythons.push({
          name: `conda ${envName}`,
          cmd: 'conda',
          version: envName,
          path: path.join(envPath, process.platform === 'win32' ? 'python.exe' : 'bin/python')
        });
      }
    } catch {}

    return { pythons };
  });

  ipcMain.handle('setup:createVenv', async () => {
    const venvDir = path.join(INCOGNIDE_HOME, 'venv');

    try {

      await fsPromises.mkdir(path.dirname(venvDir), { recursive: true });

      try {
        await fsPromises.access(venvDir);

        const pythonPath = path.join(venvDir, 'bin', 'python');
        return { success: true, pythonPath, message: 'Using existing virtual environment' };
      } catch {}

      const isWindows = process.platform === 'win32';
      const pythonCmd = isWindows ? 'python' : 'python3';

      return new Promise((resolve) => {
        const args = ['-m', 'venv', venvDir];
        log(`[SETUP] Creating incognide venv: ${pythonCmd} ${args.join(' ')}`);

        const proc = spawn(pythonCmd, args, { shell: isWindows });

        let stderr = '';
        proc.stderr.on('data', (data) => { stderr += data.toString(); });

        proc.on('close', (code) => {
          if (code === 0) {
            const pythonPath = path.join(venvDir, isWindows ? 'Scripts' : 'bin', isWindows ? 'python.exe' : 'python');
            resolve({ success: true, pythonPath, message: 'Virtual environment created successfully' });
          } else {
            resolve({ success: false, error: `Failed to create venv: ${stderr}` });
          }
        });

        proc.on('error', (err) => {
          resolve({ success: false, error: `Failed to spawn python: ${err.message}` });
        });
      });
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('setup:installNpcpy', async (event, { pythonPath, extras = 'local' }) => {
    if (!pythonPath) {
      return { success: false, error: 'No Python path provided' };
    }

    const validExtras = ['lite', 'local', 'yap', 'all'];
    const safeExtras = validExtras.includes(extras) ? extras : 'local';

    const sender = event.sender;

    return new Promise((resolve) => {

      const args = ['-m', 'pip', 'install', '--upgrade', `npcpy[${safeExtras}]`, 'npcsh'];
      log(`[SETUP] Installing npcpy and npcsh: ${pythonPath} ${args.join(' ')}`);

      const proc = spawn(pythonPath, args, {
        env: { ...process.env }
      });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (data) => {
        const text = data.toString();
        stdout += text;
        log('[SETUP]', text.trim());

        if (sender && !sender.isDestroyed()) {
          sender.send('setup:installProgress', { type: 'stdout', text: text.trim() });
        }
      });

      proc.stderr.on('data', (data) => {
        const text = data.toString();
        stderr += text;
        log('[SETUP]', text.trim());

        if (sender && !sender.isDestroyed()) {
          sender.send('setup:installProgress', { type: 'stderr', text: text.trim() });
        }
      });

      proc.on('close', (code) => {
        if (code === 0) {
          resolve({ success: true, message: 'npcpy installed successfully' });
        } else {
          resolve({ success: false, error: stderr || 'Installation failed' });
        }
      });

      proc.on('error', (err) => {
        resolve({ success: false, error: err.message });
      });
    });
  });

  ipcMain.handle('setup:verifyDependencies', async (event, { pythonPath }) => {
    if (!pythonPath) {
      return { success: false, error: 'No Python path provided' };
    }

    const dependencies = [
      { name: 'npcpy', importCheck: 'import npcpy; print(npcpy.__version__)' },
      { name: 'npcsh', importCheck: 'import npcsh; print("ok")' },
      { name: 'flask', importCheck: 'import flask; print(flask.__version__)' },
    ];

    const results = [];
    for (const dep of dependencies) {
      try {
        const { execSync } = require('child_process');
        const output = execSync(`"${pythonPath}" -c "${dep.importCheck}"`, {
          encoding: 'utf8',
          timeout: 10000,
          windowsHide: true,
        }).trim();
        results.push({ name: dep.name, installed: true, version: output });
        log(`[SETUP] Verified ${dep.name}: ${output}`);
      } catch (err) {
        results.push({ name: dep.name, installed: false, error: err.message });
        log(`[SETUP] Missing dependency ${dep.name}: ${err.message}`);
      }
    }

    const allInstalled = results.every(r => r.installed);
    const missing = results.filter(r => !r.installed).map(r => r.name);

    return {
      success: allInstalled,
      results,
      missing,
      error: allInstalled ? null : `Missing dependencies: ${missing.join(', ')}`,
    };
  });

  ipcMain.handle('setup:complete', async (event, { pythonPath }) => {
    try {
      if (pythonPath) {
        const saved = saveBackendPythonPath(pythonPath);
        if (!saved) {
          return { success: false, error: 'Failed to save Python path to .incogniderc' };
        }
      }

      markSetupComplete();
      return { success: true, message: 'Setup completed successfully' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('setup:skip', async () => {
    markSetupComplete();
    return { success: true };
  });

  ipcMain.handle('setup:reset', async () => {
    const setupMarkerPath = path.join(INCOGNIDE_HOME, '.setup_complete');
    try {
      await fsPromises.unlink(setupMarkerPath);
      return { success: true };
    } catch (err) {

      return { success: true };
    }
  });

  ipcMain.handle('setup:restartBackend', async () => {
    try {

      if (killBackendProcess) {
        killBackendProcess();
      }

      const customPythonPath = getBackendPythonPath();

      if (!customPythonPath) {
        return { success: false, error: 'No Python path configured' };
      }

      const dataPath = ensureUserDataDirectory();

      let newBackendProcess = spawn(customPythonPath, ['-m', 'npcpy.serve'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: {
          ...process.env,
          INCOGNIDE_PORT: String(BACKEND_PORT),
          FLASK_DEBUG: '1',
          PYTHONUNBUFFERED: '1',
          PYTHONIOENCODING: 'utf-8',
          HOME: os.homedir(),
        },
      });

      setBackendProcess(newBackendProcess);

      newBackendProcess.stdout.on('data', (data) => {
        logBackend(`stdout: ${data.toString().trim()}`);
      });

      newBackendProcess.stderr.on('data', (data) => {
        logBackend(`stderr: ${data.toString().trim()}`);
      });

      const serverReady = await waitForServer(120, 1000, newBackendProcess);
      if (!serverReady) {
        if (newBackendProcess && !newBackendProcess.killed) {
          try { newBackendProcess.kill('SIGKILL'); } catch (e) {}
        }
        killBackendProcess();
        return { success: false, error: 'Backend failed to start' };
      }

      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('profile:get', async () => {
    try {
      return getUserProfile();
    } catch (err) {
      console.error('Error getting user profile:', err);
      return { path: 'local-ai', aiEnabled: true, extras: 'local', tutorialComplete: false, setupComplete: false };
    }
  });

  ipcMain.handle('profile:save', async (event, profile) => {
    try {
      const saved = saveUserProfile(profile);
      return { success: saved };
    } catch (err) {
      console.error('Error saving user profile:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tiles-config-get', async () => {
    try {
      return await readTilesConfig();
    } catch (err) {
      console.error('Error getting tiles config:', err);
      return defaultTilesConfig;
    }
  });

  ipcMain.handle('tiles-config-save', async (event, config) => {
    try {
      await writeTilesConfig(config);
      return { success: true };
    } catch (err) {
      console.error('Error saving tiles config:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tiles-config-reset', async () => {
    try {
      await writeTilesConfig(defaultTilesConfig);
      return { success: true, config: defaultTilesConfig };
    } catch (err) {
      console.error('Error resetting tiles config:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tiles-config-add-custom', async (event, customTile) => {
    try {
      const config = await readTilesConfig();
      config.customTiles = config.customTiles || [];
      customTile.id = `custom_${Date.now()}`;
      customTile.order = config.tiles.length + config.customTiles.length;
      config.customTiles.push(customTile);
      await writeTilesConfig(config);
      return { success: true, tile: customTile };
    } catch (err) {
      console.error('Error adding custom tile:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tiles-config-remove-custom', async (event, tileId) => {
    try {
      const config = await readTilesConfig();
      config.customTiles = (config.customTiles || []).filter(t => t.id !== tileId);
      await writeTilesConfig(config);
      return { success: true };
    } catch (err) {
      console.error('Error removing custom tile:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tile-jinx-list', async () => {
    try {
      await ensureTileJinxDir();

      const files = await fsPromises.readdir(tileJinxDir);
      const jinxFiles = files.filter(f => f.endsWith('.jinx'));

      const tiles = [];
      for (const file of jinxFiles) {
        const content = await fsPromises.readFile(path.join(tileJinxDir, file), 'utf8');
        tiles.push({ filename: file, content });
      }
      return { success: true, tiles };
    } catch (err) {
      console.error('Error listing tile jinxes:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tile-jinx-read', async (event, filename) => {
    try {
      await ensureTileJinxDir();
      const filePath = path.join(tileJinxDir, filename);
      const content = await fsPromises.readFile(filePath, 'utf8');
      return { success: true, content };
    } catch (err) {
      console.error('Error reading tile jinx:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tile-jinx-write', async (event, filename, content) => {
    try {
      await ensureTileJinxDir();
      if (!filename.endsWith('.jinx')) {
        filename += '.jinx';
      }
      const filePath = path.join(tileJinxDir, filename);
      await fsPromises.writeFile(filePath, content);
      return { success: true };
    } catch (err) {
      console.error('Error writing tile jinx:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tile-jinx-delete', async (event, filename) => {
    try {
      const filePath = path.join(tileJinxDir, filename);
      await fsPromises.unlink(filePath);
      return { success: true };
    } catch (err) {
      console.error('Error deleting tile jinx:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tile-jinx-reset', async () => {
    try {

      const files = await fsPromises.readdir(tileJinxDir);
      for (const file of files) {
        if (file.endsWith('.jinx')) {
          await fsPromises.unlink(path.join(tileJinxDir, file));
        }
      }

      for (const [filename, meta] of Object.entries(tileSourceMap)) {
        try {
          const sourcePath = path.join(componentsDir, meta.source);
          const sourceCode = await fsPromises.readFile(sourcePath, 'utf8');
          const header = generateJinxHeader({ ...meta, filename });
          await fsPromises.writeFile(path.join(tileJinxDir, filename), header + sourceCode);
        } catch (err) {
          console.warn(`Could not reset ${filename}:`, err.message);
        }
      }
      return { success: true };
    } catch (err) {
      console.error('Error resetting tile jinxes:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('transformTsx', async (event, code) => {
    try {
      const ts = require('typescript');

      const result = ts.transpileModule(code, {
        compilerOptions: {
          module: ts.ModuleKind.None,
          target: ts.ScriptTarget.ES2020,
          jsx: ts.JsxEmit.React,
          esModuleInterop: false,
          removeComments: true,
        },
        reportDiagnostics: true,
      });

      if (result.diagnostics && result.diagnostics.length > 0) {
        const errors = result.diagnostics.map(d => {
          const message = ts.flattenDiagnosticMessageText(d.messageText, '\n');
          const line = d.file ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
          return `Line ${line}: ${message}`;
        }).join('\n');
        return { success: false, error: errors };
      }

      return { success: true, output: result.outputText };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tile-jinx-compiled', async (event, filename) => {
    try {
      const cachePath = path.join(tileJinxCacheDir, filename.replace('.jinx', '.js'));

      try {
        const compiled = await fsPromises.readFile(cachePath, 'utf8');
        return { success: true, compiled };
      } catch {

        const result = await compileJinxFile(filename);
        if (result.success) {
          const compiled = await fsPromises.readFile(cachePath, 'utf8');
          return { success: true, compiled };
        }
        return result;
      }
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('tile-jinx-recompile', async () => {

    try {
      const cacheFiles = await fsPromises.readdir(tileJinxCacheDir);
      for (const file of cacheFiles) {
        await fsPromises.unlink(path.join(tileJinxCacheDir, file));
      }
    } catch {}
    return compileAllJinxFiles();
  });

  ipcMain.handle('loadProjectSettings', async (event, currentPath) => {
    try {
        const envPath = path.join(currentPath, '.env');
        const env_vars = {};
        try {
            const content = await fsPromises.readFile(envPath, 'utf8');
            for (const line of content.split('\n')) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith('#')) continue;
                const eqIdx = trimmed.indexOf('=');
                if (eqIdx === -1) continue;
                const key = trimmed.slice(0, eqIdx).replace(/^export\s+/, '').trim();
                let value = trimmed.slice(eqIdx + 1).trim();
                if ((value.startsWith('"') && value.endsWith('"')) ||
                    (value.startsWith("'") && value.endsWith("'"))) {
                    value = value.slice(1, -1);
                }
                if (key) env_vars[key] = value;
            }
        } catch (readErr) {
        }
        return { env_vars };
    } catch (err) {
        console.error('Error loading project settings in main:', err);
        return { error: err.message };
    }
  });

  ipcMain.handle('saveProjectSettings', async (event, { path: settingsPath, env_vars }) => {
    try {
        const envPath = path.join(settingsPath, '.env');
        const lines = Object.entries(env_vars || {}).map(([k, v]) => `${k}=${v}`);
        await fsPromises.mkdir(settingsPath, { recursive: true });
        await fsPromises.writeFile(envPath, lines.join('\n') + (lines.length ? '\n' : ''));
        return { success: true };
    } catch (err) {
        console.error('Error saving project settings in main:', err);
        return { error: err.message };
    }
  });

  const SETTINGS_KEY_MAP = {
    INCOGNIDE_CHAT_MODEL: 'model',
    INCOGNIDE_CHAT_PROVIDER: 'provider',
    INCOGNIDE_EMBEDDING_MODEL: 'embedding_model',
    INCOGNIDE_EMBEDDING_PROVIDER: 'embedding_provider',
    INCOGNIDE_SEARCH_PROVIDER: 'search_provider',
    INCOGNIDE_DEFAULT_FOLDER: 'default_folder',
    INCOGNIDE_HOME: 'data_directory',
    INCOGNIDE_PREDICTIVE_TEXT_ENABLED: 'is_predictive_text_enabled',
    INCOGNIDE_PREDICTIVE_TEXT_MODEL: 'predictive_text_model',
    INCOGNIDE_PREDICTIVE_TEXT_PROVIDER: 'predictive_text_provider',
    INCOGNIDE_ACTIVITY_INTELLIGENCE_ENABLED: 'is_activity_intelligence_enabled',
    INCOGNIDE_ACTIVITY_BASE_REPO: 'activity_base_repo_id',
    INCOGNIDE_ACTIVITY_MODEL: 'activity_model',
    INCOGNIDE_ACTIVITY_PROVIDER: 'activity_provider',
    INCOGNIDE_ACTIVITY_API_KEY: 'activity_api_key',
    INCOGNIDE_ACTIVITY_API_URL: 'activity_api_url',
    INCOGNIDE_KG_ENABLED: 'is_knowledge_graph_enabled',
    INCOGNIDE_KG_BASE_REPO: 'knowledge_graph_base_repo_id',
    BACKEND_PYTHON_PATH: 'backend_python_path',
  };
  const SETTINGS_KEY_MAP_REVERSE = Object.fromEntries(
    Object.entries(SETTINGS_KEY_MAP).map(([k, v]) => [v, k])
  );
  const GLOBAL_SETTINGS_DEFAULTS = {
    model: '',
    provider: '',
    embedding_model: 'nomic-embed-text',
    embedding_provider: 'ollama',
    search_provider: 'perplexity',
    default_folder: '~/.incognide/',
    data_directory: '~/.incognide',
    is_predictive_text_enabled: false,
    predictive_text_model: '',
    predictive_text_provider: '',
    is_activity_intelligence_enabled: false,
    activity_base_repo_id: '',
    activity_model: '',
    activity_provider: '',
    activity_api_key: '',
    activity_api_url: '',
    is_knowledge_graph_enabled: false,
    knowledge_graph_base_repo_id: '',
    backend_python_path: '',
  };


  ipcMain.handle('getGlobalSetting', async (event, key) => {
    try {
      const rcPath = path.join(os.homedir(), '.incogniderc');
      try {
        const content = await fsPromises.readFile(rcPath, 'utf8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const stripped = trimmed.replace(/^export\s+/, '');
          const eqIdx = stripped.indexOf('=');
          if (eqIdx === -1) continue;
          const envKey = stripped.slice(0, eqIdx).trim();
          if (envKey !== key) continue;
          let value = stripped.slice(eqIdx + 1).trim();
          if ((value.startsWith('"') && value.endsWith('"')) ||
              (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
          }
          return value;
        }
      } catch {}
      return null;
    } catch (err) {
      console.error('Error getting global setting:', err);
      return null;
    }
  });

  ipcMain.handle('saveGlobalSetting', async (event, key, value) => {
    try {
      const rcPath = path.join(os.homedir(), '.incogniderc');
      let existing = {};
      try {
        const content = await fsPromises.readFile(rcPath, 'utf8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const stripped = trimmed.replace(/^export\s+/, '');
          const eqIdx = stripped.indexOf('=');
          if (eqIdx === -1) continue;
          const envKey = stripped.slice(0, eqIdx).trim();
          let val = stripped.slice(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) ||
              (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          existing[envKey] = val;
        }
      } catch {}

      if (value === '' || value === null || value === undefined) {
        delete existing[key];
      } else {
        existing[key] = String(value);
      }

      const lines = Object.entries(existing).map(([k, v]) => `export ${k}=${JSON.stringify(v)}`);
      await fsPromises.writeFile(rcPath, lines.join('\n') + '\n');

      // Also set in process.env so backend Python process can see it
      if (value !== '' && value !== null && value !== undefined) {
        process.env[key] = String(value);
      } else {
        delete process.env[key];
      }

      return { success: true };
    } catch (err) {
      console.error('Error saving global setting:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('saveGlobalSettings', async (event, { global_settings, global_vars }) => {
    try {
        const rcPath = path.join(os.homedir(), '.incogniderc');

        let existing = {};
        let oldActivityEnabled = false;
        let oldBaseRepo = '';
        let oldPredictiveEnabled = false;
        let oldKGEnabled = false;
        try {
            const content = await fsPromises.readFile(rcPath, 'utf8');
            for (const line of content.split('\n')) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith('#')) continue;
                const stripped = trimmed.replace(/^export\s+/, '');
                const eqIdx = stripped.indexOf('=');
                if (eqIdx === -1) continue;
                const key = stripped.slice(0, eqIdx).trim();
                let val = stripped.slice(eqIdx + 1).trim();
                if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                    val = val.slice(1, -1);
                }
                existing[key] = val;
                if (key === 'INCOGNIDE_ACTIVITY_INTELLIGENCE_ENABLED') {
                    oldActivityEnabled = val === 'true' || val === '1';
                }
                if (key === 'INCOGNIDE_ACTIVITY_BASE_REPO') {
                    oldBaseRepo = val;
                }
                if (key === 'INCOGNIDE_PREDICTIVE_TEXT_ENABLED') {
                    oldPredictiveEnabled = val === 'true' || val === '1';
                }
                if (key === 'INCOGNIDE_KG_ENABLED') {
                    oldKGEnabled = val === 'true' || val === '1';
                }
            }
        } catch {}

        for (const [settingKey, value] of Object.entries(global_settings || {})) {
            const envKey = SETTINGS_KEY_MAP_REVERSE[settingKey] || settingKey;
            if (value === '' || value === null || value === undefined) {
                delete existing[envKey];
            } else {
                existing[envKey] = expandTilde(String(value));
            }
        }
        for (const [envKey, value] of Object.entries(global_vars || {})) {
            if (envKey.startsWith('CUSTOM_PROVIDER_')) continue;
            if (value === '' || value === null || value === undefined) {
                delete existing[envKey];
            } else {
                existing[envKey] = expandTilde(String(value));
            }
        }

        const homeValue = existing.INCOGNIDE_HOME;
        if (homeValue && typeof homeValue === 'string') {
            INCOGNIDE_HOME = homeValue;
            await fsPromises.mkdir(INCOGNIDE_HOME, { recursive: true });
        }

        const lines = Object.entries(existing).map(([k, v]) => `export ${k}=${JSON.stringify(v)}`);
        await fsPromises.writeFile(rcPath, lines.join('\n') + '\n');

        // Propagate API keys to process.env so the backend Python process can see them
        const API_KEY_RE = /^(OPENROUTER|OPENAI|ANTHROPIC|DEEPSEEK|GROQ|MISTRAL|XAI|GEMINI|PERPLEXITY|TOGETHER|FIREWORKS|CEREBRAS|AI21|AZURE|COHERE|NEBIUS|SAMBANOVA|NOVITA|HYPERBOLIC|MOONSHOT|MINIMAX|CLOUDFLARE|NVIDIA_NIM|WATSONX|VERTEX_AI|BEDROCK|REPLICATE)_API_KEY$/i;
        for (const [k, v] of Object.entries(existing)) {
            if (API_KEY_RE.test(k)) {
                if (v) process.env[k] = v;
                else delete process.env[k];
            }
        }

        const newActivityEnabled = global_settings?.is_activity_intelligence_enabled === true;
        const newBaseRepo = global_settings?.activity_base_repo_id || '';
        if (newActivityEnabled !== oldActivityEnabled || (newActivityEnabled && newBaseRepo !== oldBaseRepo)) {
            try {
                const rows = await dbQuery(`SELECT id, payload FROM scheduled_jobs WHERE job_type = 'activity_intelligence' LIMIT 1`);
                if (newActivityEnabled) {
                    const payload = JSON.stringify({
                        mode: 'incremental',
                        baseRepoId: newBaseRepo || null,
                    });
                    if (!rows.length) {
                        const id = generateId?.() || `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                        await dbQuery(
                          `INSERT INTO scheduled_jobs (id, name, job_type, schedule, payload, enabled, created_at, updated_at)
                           VALUES (?, ?, 'activity_intelligence', '0 */6 * * *', ?, 1, datetime('now'), datetime('now'))`,
                          [id, 'Activity Intelligence', payload]
                        );
                        const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
                        if (state?.[0]?.port) {
                            await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
                        }
                    } else if (newBaseRepo !== oldBaseRepo) {
                        await dbQuery(
                          `UPDATE scheduled_jobs SET payload = ?, updated_at = datetime('now') WHERE id = ?`,
                          [payload, rows[0].id]
                        );
                    }
                } else if (rows.length) {
                    await dbQuery(`DELETE FROM scheduled_jobs WHERE job_type = 'activity_intelligence'`);
                    const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
                    if (state?.[0]?.port) {
                        await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
                    }
                }
            } catch (syncErr) {
                console.error('[activity] Failed to sync scheduled job:', syncErr.message);
            }
        }

        const newPredictiveEnabled = global_settings?.is_predictive_text_enabled === true;
        if (newPredictiveEnabled !== oldPredictiveEnabled) {
            try {
                const rows = await dbQuery(`SELECT id FROM scheduled_jobs WHERE job_type = 'autocomplete' LIMIT 1`);
                if (newPredictiveEnabled) {
                    if (!rows.length) {
                        const id = generateId?.() || `ac_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                        await dbQuery(
                          `INSERT INTO scheduled_jobs (id, name, job_type, schedule, payload, enabled, created_at, updated_at)
                           VALUES (?, ?, 'autocomplete', '0 */6 * * *', ?, 1, datetime('now'), datetime('now'))`,
                          [id, 'Autocomplete Model', JSON.stringify({ mode: 'incremental' })]
                        );
                        const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
                        if (state?.[0]?.port) {
                            await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
                        }
                    }
                } else if (rows.length) {
                    await dbQuery(`DELETE FROM scheduled_jobs WHERE job_type = 'autocomplete'`);
                    const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
                    if (state?.[0]?.port) {
                        await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
                    }
                }
            } catch (syncErr) {
                console.error('[autocomplete] Failed to sync scheduled job:', syncErr.message);
            }
        }

        const newKGEnabled = global_settings?.is_knowledge_graph_enabled === true;
        if (newKGEnabled !== oldKGEnabled) {
            try {
                const rows = await dbQuery(`SELECT id FROM scheduled_jobs WHERE job_type = 'knowledge_graph' LIMIT 1`);
                if (newKGEnabled) {
                    if (!rows.length) {
                        const id = generateId?.() || `kg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                        await dbQuery(
                          `INSERT INTO scheduled_jobs (id, name, job_type, schedule, payload, enabled, created_at, updated_at)
                           VALUES (?, ?, 'knowledge_graph', '0 */12 * * *', ?, 1, datetime('now'), datetime('now'))`,
                          [id, 'Knowledge Graph Evolver', JSON.stringify({ mode: 'incremental' })]
                        );
                        const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
                        if (state?.[0]?.port) {
                            await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
                        }
                    }
                } else if (rows.length) {
                    await dbQuery(`DELETE FROM scheduled_jobs WHERE job_type = 'knowledge_graph'`);
                    const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
                    if (state?.[0]?.port) {
                        await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
                    }
                }
            } catch (syncErr) {
                console.error('[kg] Failed to sync scheduled job:', syncErr.message);
            }
        }

        return { success: true };
    } catch (err) {
        console.error('[SETTINGS] Error saving global settings:', err);
        return { error: err.message };
    }
  });

  ipcMain.handle('loadGlobalSettings', async () => {
    try {
        const rcPath = path.join(os.homedir(), '.incogniderc');
        const global_settings = { ...GLOBAL_SETTINGS_DEFAULTS };
        const global_vars = {};

        try {
            const content = await fsPromises.readFile(rcPath, 'utf8');
            for (const line of content.split('\n')) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith('#')) continue;
                const stripped = trimmed.replace(/^export\s+/, '');
                const eqIdx = stripped.indexOf('=');
                if (eqIdx === -1) continue;
                const envKey = stripped.slice(0, eqIdx).trim();
                let value = stripped.slice(eqIdx + 1).trim();
                if ((value.startsWith('"') && value.endsWith('"')) ||
                    (value.startsWith("'") && value.endsWith("'"))) {
                    value = value.slice(1, -1);
                }
                if (envKey in SETTINGS_KEY_MAP) {
                    const settingKey = SETTINGS_KEY_MAP[envKey];
                    if (settingKey === 'is_predictive_text_enabled' || settingKey === 'is_activity_intelligence_enabled' || settingKey === 'is_knowledge_graph_enabled') {
                        global_settings[settingKey] = value === 'true' || value === '1';
                    } else {
                        global_settings[settingKey] = value;
                    }
                } else if (envKey && !envKey.startsWith('CUSTOM_PROVIDER_')) {
                    global_vars[envKey] = value;
                }
            }
        } catch (readErr) {
        }

        return { global_settings, global_vars };
    } catch (err) {
        console.error('Error loading global settings:', err);
        return { error: err.message };
    }
  });

  ipcMain.handle('getLogsDir', async () => {
    return {
      logsDir,
      electronLog: electronLogPath,
      backendLog: backendLogPath
    };
  });

  ipcMain.handle('readLogFile', async (event, logType) => {
    try {
      const logCandidates = [];
      switch (logType) {
        case 'electron':
          logCandidates.push(electronLogPath);
          break;
        case 'backend':
          // The Python backend tees its own stdout/stderr to ~/.npcsh/incognide/logs/backend.log,
          // which is the file that actually receives backend output. backendLogPath is the
          // Electron-side stream and is only written by logBackend(). Prefer whichever file
          // was written most recently so the Manager shows live output.
          logCandidates.push(backendLogPath);
          logCandidates.push(path.join(os.homedir(), '.npcsh', 'incognide', 'logs', 'backend.log'));
          break;
        default:
          throw new Error(`Unknown log type: ${logType}`);
      }

      let logPath = null;
      let bestMtime = -1;
      for (const candidate of logCandidates) {
        try {
          if (!candidate || !fs.existsSync(candidate)) continue;
          const mtimeMs = fs.statSync(candidate).mtimeMs;
          if (mtimeMs > bestMtime) { bestMtime = mtimeMs; logPath = candidate; }
        } catch {}
      }

      if (logPath) {
        // Read only the tail: these files routinely exceed 100 MB.
        const stats = fs.statSync(logPath);
        const TAIL_BYTES = 512 * 1024;
        const start = Math.max(0, stats.size - TAIL_BYTES);
        const length = stats.size - start;
        const fd = fs.openSync(logPath, 'r');
        let tail = '';
        try {
          const buf = Buffer.alloc(length);
          fs.readSync(fd, buf, 0, length, start);
          tail = buf.toString('utf8');
        } finally {
          try { fs.closeSync(fd); } catch {}
        }
        // Drop a partial first line when we sliced mid-file.
        if (start > 0) {
          const nl = tail.indexOf('\n');
          if (nl !== -1) tail = tail.slice(nl + 1);
        }
        const lines = tail.split('\n');
        return lines.slice(-1000).join('\n');
      }
      return '';
    } catch (error) {
      console.error('Error reading log file:', error);
      return '';
    }
  });

  ipcMain.handle('getFileStats', async (event, filePath) => {
    let resolvedPath = filePath;
    if (filePath.startsWith('~')) {
        resolvedPath = filePath.replace('~', os.homedir());
    }

    const stats = await fsPromises.stat(resolvedPath);
    return {
        size: stats.size,
        mtime: stats.mtime,
        mtimeMs: stats.mtimeMs,
        ctime: stats.ctime
    };
  });

  ipcMain.handle('lintFile', async (event, { filePath, content, language }) => {
    const { execFile } = require('child_process');
    const tmpdir = os.tmpdir();
    const path = require('path');

    try {
      if (language === 'python') {

        const tmpFile = path.join(tmpdir, `incognide_lint_${Date.now()}.py`);
        await fsPromises.writeFile(tmpFile, content);
        try {
          const result = await new Promise((resolve, reject) => {
            execFile('ruff', ['check', '--output-format=json', '--no-fix', tmpFile], { timeout: 10000 }, (err, stdout) => {

              try { resolve(JSON.parse(stdout || '[]')); } catch { resolve([]); }
            });
          });
          await fsPromises.unlink(tmpFile).catch(() => {});
          return (result || []).map(d => ({
            from: { line: (d.location?.row || 1) - 1, col: (d.location?.column || 1) - 1 },
            to: { line: (d.end_location?.row || d.location?.row || 1) - 1, col: (d.end_location?.column || d.location?.column || 1) - 1 },
            message: `${d.code || ''}: ${d.message || ''}`.trim(),
            severity: d.code?.startsWith('E') ? 'error' : 'warning',
          }));
        } catch {

          try {
            const result = await new Promise((resolve) => {
              execFile('pyflakes', [tmpFile], { timeout: 10000 }, (err, stdout, stderr) => {
                const output = (stdout || '') + (stderr || '');
                const diagnostics = output.split('\n').filter(Boolean).map(line => {
                  const match = line.match(/:(\d+):(?:(\d+):)?\s*(.+)/);
                  if (match) {
                    return {
                      from: { line: parseInt(match[1]) - 1, col: match[2] ? parseInt(match[2]) - 1 : 0 },
                      to: { line: parseInt(match[1]) - 1, col: match[2] ? parseInt(match[2]) : 999 },
                      message: match[3],
                      severity: 'warning',
                    };
                  }
                  return null;
                }).filter(Boolean);
                resolve(diagnostics);
              });
            });
            await fsPromises.unlink(tmpFile).catch(() => {});
            return result;
          } catch {
            await fsPromises.unlink(tmpFile).catch(() => {});
            return [];
          }
        }
      }

      if (language === 'javascript' || language === 'typescript') {

        const tmpExt = language === 'typescript' ? '.ts' : '.js';
        const tmpFile = path.join(tmpdir, `incognide_lint_${Date.now()}${tmpExt}`);
        await fsPromises.writeFile(tmpFile, content);
        try {
          const result = await new Promise((resolve) => {
            execFile('eslint', ['--format=json', '--no-eslintrc', '--rule', '{"no-undef":"warn","no-unused-vars":"warn","no-extra-semi":"error","no-dupe-keys":"error","no-unreachable":"error","no-constant-condition":"warn","no-empty":"warn","valid-typeof":"error"}', tmpFile], { timeout: 10000 }, (err, stdout) => {
              try {
                const parsed = JSON.parse(stdout || '[]');
                const msgs = parsed[0]?.messages || [];
                resolve(msgs.map(m => ({
                  from: { line: (m.line || 1) - 1, col: (m.column || 1) - 1 },
                  to: { line: (m.endLine || m.line || 1) - 1, col: (m.endColumn || m.column || 1) - 1 },
                  message: `${m.ruleId || ''}: ${m.message || ''}`.trim(),
                  severity: m.severity === 2 ? 'error' : 'warning',
                })));
              } catch { resolve([]); }
            });
          });
          await fsPromises.unlink(tmpFile).catch(() => {});
          return result;
        } catch {
          await fsPromises.unlink(tmpFile).catch(() => {});
          return [];
        }
      }

      if (language === 'tex') {

        const tmpFile = path.join(tmpdir, `incognide_lint_${Date.now()}.tex`);
        await fsPromises.writeFile(tmpFile, content);
        try {
          const result = await new Promise((resolve) => {
            execFile('chktex', ['-q', '-f', '%l:%c:%k:%m\\n', tmpFile], { timeout: 10000 }, (err, stdout) => {
              const output = stdout || '';
              const diagnostics = output.split('\n').filter(Boolean).map(line => {
                const match = line.match(/^(\d+):(\d+):(\w+):(.+)/);
                if (match) {
                  return {
                    from: { line: parseInt(match[1]) - 1, col: parseInt(match[2]) - 1 },
                    to: { line: parseInt(match[1]) - 1, col: parseInt(match[2]) },
                    message: match[4].trim(),
                    severity: match[3] === 'Error' ? 'error' : 'warning',
                  };
                }
                return null;
              }).filter(Boolean);
              resolve(diagnostics);
            });
          });
          await fsPromises.unlink(tmpFile).catch(() => {});
          return result;
        } catch {
          await fsPromises.unlink(tmpFile).catch(() => {});
          return [];
        }
      }

      return [];
    } catch (err) {
      console.error('Lint error:', err);
      return [];
    }
  });

  ipcMain.handle('showPromptDialog', async (event, options) => {
    const { title, message, defaultValue } = options;
    const mainWindow = getMainWindow();
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: ['OK', 'Cancel'],
      title: title,
      message: message,
      detail: defaultValue,
      noLink: true,
    });
    if (result.response === 0) {
      return defaultValue;
    }
    return null;
  });

  const _checkPort = (host, port, timeoutMs = 2000) => {
    return new Promise((resolve) => {
      const net = require('net');
      const socket = new net.Socket();
      let resolved = false;
      const finish = (result) => {
        if (!resolved) { resolved = true; socket.destroy(); resolve(result); }
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.once('timeout', () => finish(false));
      socket.connect(port, host);
    });
  };

  const LOCAL_PROVIDER_CONFIG = {
    ollama:   { port: 11434, tagsUrl: 'http://127.0.0.1:11434/api/tags',       modelsKey: 'models',  nameKey: 'name'  },
    lmstudio: { port: 1234,  tagsUrl: 'http://127.0.0.1:1234/v1/models',       modelsKey: 'data',    nameKey: 'id'    },
    llamacpp: { port: 9931,  tagsUrl: 'http://127.0.0.1:9931/v1/models',       modelsKey: 'data',    nameKey: 'id'    },
    omlx:     { port: 8000,  tagsUrl: 'http://127.0.0.1:8000/v1/models',       modelsKey: 'data',    nameKey: 'id'    },
  };


// Robust cross-platform discovery of llama.cpp executables. On Windows we also
// walk PATH directories directly because users often add the folder containing
// llama-server.exe/llama-cli.exe to PATH, and 'where' may not resolve it.
function findLlamaCppBinaries() {
  const candidates = [
    'llama-server', 'llama-cli',
    'llama-server.exe', 'llama-cli.exe',
    'llama.cpp-server', 'llama.cpp-cli',
    'main', 'main.exe',
    'server', 'server.exe',
  ];
  const found = new Set();
  const lowerCandidates = candidates.map(c => c.toLowerCase());

  // 1) PATH lookup via system command
  for (const base of candidates) {
    try {
      const resolved = execSync(
        process.platform === 'win32' ? `where ${base}` : `which ${base}`,
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }
      );
      for (const line of resolved.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && fs.existsSync(trimmed)) found.add(path.resolve(trimmed));
      }
    } catch {}
  }

  // 2) Direct scan of PATH entries (catches .exe files in folders on Windows PATH)
  const rawPath = process.env.PATH || process.env.Path || '';
  const pathDirs = rawPath.split(process.platform === 'win32' ? ';' : ':');
  for (const dir of pathDirs) {
    if (!dir) continue;
    try {
      const entries = fs.readdirSync(dir);
      for (const entry of entries) {
        const lower = entry.toLowerCase();
        const name = path.basename(entry, path.extname(entry)).toLowerCase();
        if (lowerCandidates.some(c => c === lower || c === name)) {
          const full = path.join(dir, entry);
          if (fs.existsSync(full)) found.add(path.resolve(full));
        }
      }
    } catch {}
  }

  // 3) Common install locations
  const commonDirs = [
    path.join(os.homedir(), 'llama.cpp'),
    path.join(os.homedir(), 'llama.cpp', 'build', 'bin'),
    path.join(os.homedir(), 'llama.cpp', 'bin'),
    path.join(os.homedir(), 'projects', 'llama.cpp'),
    path.join(os.homedir(), 'projects', 'llama.cpp', 'build', 'bin'),
    path.join(os.homedir(), '.local', 'bin'),
    path.join(os.homedir(), '.local', 'llama.cpp', 'bin'),
    '/usr/local/bin',
    '/opt/llama.cpp/bin',
    '/opt/llama.cpp',
    '/opt/homebrew/bin',
    ...(process.platform === 'win32' ? [
      'C:\\llama.cpp',
      'C:\\llama.cpp\\bin',
      'C:\\llama.cpp\\build\\bin',
      'C:\\Program Files\\llama.cpp',
      'C:\\Program Files\\llama.cpp\\bin',
      'C:\\Program Files (x86)\\llama.cpp',
      'C:\\ProgramData\\llama.cpp',
      'C:\\tools\\llama.cpp',
      path.join(process.env.LOCALAPPDATA || os.homedir(), 'llama.cpp'),
      path.join(process.env.LOCALAPPDATA || os.homedir(), 'llama.cpp', 'bin'),
    ] : []),
  ];
  for (const dir of commonDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const entries = fs.readdirSync(dir);
      for (const entry of entries) {
        const lower = entry.toLowerCase();
        const name = path.basename(entry, path.extname(entry)).toLowerCase();
        if (lowerCandidates.some(c => c === lower || c === name)) {
          const full = path.join(dir, entry);
          try {
            if (fs.statSync(full).isFile()) found.add(path.resolve(full));
          } catch {}
        }
      }
    } catch {}
  }

  return Array.from(found).filter(p => fs.existsSync(p));
}

  ipcMain.handle('scan-local-models', async (event, provider) => {
    try {
        const homeDir = os.homedir();
        const ollamaModels = process.env.OLLAMA_MODELS || path.join(homeDir, '.ollama', 'models');
        const scanDirs = [
            path.join(ollamaModels, 'blobs'),
            path.join(homeDir, '.cache', 'lm-studio', 'models'),
            path.join(homeDir, '.lmstudio', 'models'),
            path.join(homeDir, 'LM Studio', 'models'),
            path.join(homeDir, '.cache', 'huggingface', 'hub'),
            path.join(homeDir, '.incognide', 'models'),
            path.join(homeDir, 'models'),
        ];

        const models = [];
        const seenPaths = new Set();

        const scanDir = async (dir, depth = 0) => {
            if (depth > 4) return;
            try {
                const entries = await fsPromises.readdir(dir, { withFileTypes: true });
                for (const entry of entries) {
                    const fullPath = path.join(dir, entry.name);
                    try {
                        const stats = await fsPromises.stat(fullPath);
                        if (stats.isDirectory() && !entry.name.startsWith('.git') && entry.name !== 'node_modules') {
                            await scanDir(fullPath, depth + 1);
                        } else if (stats.isFile()) {
                            const lowerName = entry.name.toLowerCase();
                            const ext = path.extname(lowerName);
                            const isMmproj = lowerName.startsWith('mmproj') || lowerName.includes('-mmproj') || lowerName.includes('_mmproj');
                            if ((ext === '.gguf' || ext === '.ggml') && !isMmproj && stats.size > 50 * 1024 * 1024 && !seenPaths.has(fullPath)) {
                                seenPaths.add(fullPath);
                                models.push({ name: entry.name, path: fullPath, size: stats.size, modified_at: stats.mtime.toISOString() });
                            }
                        }
                    } catch {}
                }
            } catch {}
        };

        const filterDirs = provider && LOCAL_PROVIDER_CONFIG[provider]
            ? scanDirs.filter(d => {
                const dl = d.toLowerCase().replace(/\\/g, '/');
                return dl.includes(provider === 'lmstudio' ? 'lm-studio' : provider);
              })
            : scanDirs;

        for (const dir of (filterDirs.length ? filterDirs : scanDirs)) {
            await scanDir(dir);
        }

        const cfg = provider && LOCAL_PROVIDER_CONFIG[provider];
        if (cfg && cfg.tagsUrl) {
            try {
                const res = await fetch(cfg.tagsUrl, { signal: AbortSignal.timeout(2000) });
                if (res.ok) {
                    const data = await res.json();
                    const apiModels = (data[cfg.modelsKey] || []).map(m => ({
                        name: m[cfg.nameKey],
                        path: null,
                        source: 'api',
                    }));
                    for (const m of apiModels) {
                        if (m.name && !models.some(x => x.name === m.name)) {
                            models.push(m);
                        }
                    }
                }
            } catch {}
        }

        const result = { models };
        if (provider === 'llamacpp' || provider === 'gguf') {
            const binaries = findLlamaCppBinaries();
            result.binaries = binaries;
            if (binaries.length === 0) {
                result.status = 'no_binary';
            } else if (!models.length) {
                result.status = 'binary_no_models';
            } else {
                result.status = 'ready';
            }
        }
        return result;
    } catch (err) {
        console.error('Error scanning local models:', err);
        return { models: [], error: err.message };
    }
  });

  ipcMain.handle('get-local-model-status', async (event, provider) => {
    try {
        const cfg = LOCAL_PROVIDER_CONFIG[provider];
        if (!cfg) return { running: false, installed: false, error: `Unknown provider: ${provider}` };

        let running = false;
        if (cfg.tagsUrl) {
            try {
                const res = await fetch(cfg.tagsUrl, { signal: AbortSignal.timeout(2000) });
                if (res.ok) {
                    const data = await res.json();
                    const models = data[cfg.modelsKey] || data.models || data.data;
                    if (Array.isArray(models)) running = true;
                }
            } catch {}
        }

        const isMac = process.platform === 'darwin';
        const isWin = process.platform === 'win32';
        const home = os.homedir();
        const extraBinDirs = isWin ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', path.join(home, '.local', 'bin'), path.join(home, 'bin')];
        const hasBin = (name) => {
            try { execSync(`${isWin ? 'where' : 'which'} ${name}`, { stdio: 'ignore', timeout: 2000 }); return true; } catch {}
            const suf = isWin ? '.exe' : '';
            return extraBinDirs.some(d => { try { return fs.existsSync(path.join(d, name + suf)); } catch { return false; } });
        };
        const appExists = (app) => {
            if (!isMac) return false;
            try { return fs.existsSync(`/Applications/${app}`) || fs.existsSync(path.join(home, 'Applications', app)); } catch { return false; }
        };

        let installed = running;
        if (!installed) {
            if (provider === 'ollama') {
                installed = hasBin('ollama') || appExists('Ollama.app');
            } else if (provider === 'lmstudio') {
                installed = hasBin('lms') || appExists('LM Studio.app');
            } else if (provider === 'llamacpp') {
                const binaries = findLlamaCppBinaries();
                installed = binaries.length > 0;
                return { running, installed, binaries };
            } else if (provider === 'omlx') {
                installed = hasBin('omlx') || appExists('oMLX.app') || appExists('OMLX.app');
            }
        }

        return { running, installed };
    } catch (err) {
        console.error('Error getting local model status:', err);
        return { running: false, installed: false, error: err.message };
    }
  });

  ipcMain.handle('scan-gguf-models', async (event, directory) => {
    try {
        const homeDir = os.homedir();

        const appData = process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
        const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');

        const ollamaModels = process.env.OLLAMA_MODELS || path.join(homeDir, '.ollama', 'models');
        const hfCache = process.env.HF_HOME || process.env.HUGGINGFACE_HUB_CACHE || path.join(homeDir, '.cache', 'huggingface', 'hub');

        const defaultDirs = [
            hfCache,

            path.join(homeDir, '.cache', 'lm-studio', 'models'),
            path.join(homeDir, '.lmstudio', 'models'),

            path.join(ollamaModels, 'blobs'),

            path.join(homeDir, '.local', 'share', 'gpt4all'),
            path.join(localAppData, 'nomic.ai', 'GPT4All', 'models'),
            path.join(localAppData, 'nomic.ai', 'GPT4All'),

            path.join(homeDir, 'jan', 'models'),

            path.join(appData, 'Msty', 'models'),

            path.join(homeDir, 'llama.cpp', 'models'),
            path.join(homeDir, '.local', 'share', 'llama.cpp', 'models'),

            path.join(homeDir, 'koboldcpp', 'models'),

            path.join(homeDir, 'text-generation-webui', 'models'),

            path.join(homeDir, '.incognide', 'models', 'gguf'),
            path.join(homeDir, '.incognide', 'models'),
            path.join(homeDir, 'models'),
            path.join(homeDir, 'Models'),
        ];

        const dirsToScan = directory
            ? [expandTilde(directory)]
            : defaultDirs;

        const models = [];
        const seenPaths = new Set();

        const scanDirectory = async (dir, depth = 0) => {
            if (depth > 5) return;
            try {
                const entries = await fsPromises.readdir(dir, { withFileTypes: true });
                for (const entry of entries) {
                    const fullPath = path.join(dir, entry.name);

                    try {
                        const stats = await fsPromises.stat(fullPath);
                        if (stats.isDirectory()) {

                            if (!entry.name.startsWith('.git') && entry.name !== 'node_modules') {
                                await scanDirectory(fullPath, depth + 1);
                            }
                        } else if (stats.isFile()) {
                            const lowerName = entry.name.toLowerCase();
                            const ext = path.extname(lowerName);
                            const isMmproj = lowerName.startsWith('mmproj') || lowerName.includes('-mmproj') || lowerName.includes('_mmproj');
                            if ((ext === '.gguf' || ext === '.ggml' || ext === '.bin') && !isMmproj) {

                                if (ext === '.bin' && entry.name.length < 10) continue;

                                if (!seenPaths.has(fullPath)) {
                                    seenPaths.add(fullPath);

                                    if (stats.size > 50 * 1024 * 1024) {
                                        models.push({
                                            name: entry.name,
                                            filename: entry.name,
                                            path: fullPath,
                                            size: stats.size,
                                            modified_at: stats.mtime.toISOString(),
                                            source: (() => {
                                                    const d = dir.replace(/\\/g, '/').toLowerCase();
                                                    if (d.includes('huggingface')) return 'HuggingFace';
                                                    if (d.includes('lm-studio') || d.includes('lmstudio')) return 'LM Studio';
                                                    if (d.includes('llama.cpp')) return 'llama.cpp';
                                                    if (d.includes('koboldcpp')) return 'KoboldCPP';
                                                    if (d.includes('ollama')) return 'Ollama';
                                                    if (d.includes('gpt4all') || d.includes('nomic.ai')) return 'GPT4All';
                                                    if (d.includes('text-generation-webui')) return 'oobabooga';
                                                    if (d.includes('/jan/')) return 'Jan';
                                                    if (d.includes('msty')) return 'Msty';
                                                    return 'Local';
                                                })()
                                        });
                                    }
                                }
                            }
                        }
                    } catch (statErr) {

                    }
                }
            } catch (err) {

            }
        };

        for (const dir of dirsToScan) {
            await scanDirectory(dir);
        }

        models.sort((a, b) => new Date(b.modified_at) - new Date(a.modified_at));

        return {
            models,
            scannedDirectories: dirsToScan.filter(d => {
                try {
                    fs.accessSync(d);
                    return true;
                } catch { return false; }
            })
        };
    } catch (err) {
        console.error('Error scanning GGUF models:', err);
        return { models: [], error: err.message };
    }
  });

  ipcMain.handle('browse-gguf-file', async (event) => {
    try {
        const mainWindow = getMainWindow();
        const result = await dialog.showOpenDialog(mainWindow, {
            title: 'Select GGUF/GGML Model File',
            filters: [
                { name: 'GGUF/GGML Models', extensions: ['gguf', 'ggml', 'bin'] },
                { name: 'All Files', extensions: ['*'] }
            ],
            properties: ['openFile']
        });

        if (result.canceled || !result.filePaths[0]) {
            return { canceled: true };
        }

        const filePath = result.filePaths[0];
        const stats = await fsPromises.stat(filePath);
        const filename = path.basename(filePath);

        return {
            success: true,
            model: {
                name: filename,
                filename: filename,
                path: filePath,
                size: stats.size,
                modified_at: stats.mtime.toISOString(),
                source: 'Manual'
            }
        };
    } catch (err) {
        console.error('Error browsing for GGUF file:', err);
        return { error: err.message };
    }
  });

  ipcMain.handle('download-hf-model', async (event, { url, targetDir }) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/models/hf/download`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, target_dir: targetDir })
        });
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        return await response.json();
    } catch (err) {
        console.error('Error downloading HF model:', err);
        return { error: err.message };
    }
  });

  ipcMain.handle('search-hf-models', async (event, { query, limit = 20 }) => {
    try {
        const url = `https://huggingface.co/api/models?search=${encodeURIComponent(query)}&limit=${limit}&sort=downloads&direction=-1`;
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error(`HuggingFace API returned HTTP ${response.status}`);
        const data = await response.json();
        return { models: Array.isArray(data) ? data : [] };
    } catch (err) {
        console.error('Error searching HF models:', err);
        return { models: [], error: err.message };
    }
  });

  ipcMain.handle('list-hf-files', async (event, { repoId }) => {
    try {
        const url = `https://huggingface.co/api/models/${encodeURIComponent(repoId)}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error(`HuggingFace API returned HTTP ${response.status}`);
        const data = await response.json();
        const files = (data.siblings || []).map(f => ({
            rfilename: f.rfilename,
            size: f.size,
            blob_id: f.blob_id,
            lfs: f.lfs,
        }));
        return { files };
    } catch (err) {
        console.error('Error listing HF files:', err);
        return { files: [], error: err.message };
    }
  });

  ipcMain.handle('download-hf-file', async (event, { repoId, filename, targetDir }) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/models/hf/download_file`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repo_id: repoId, filename, target_dir: targetDir })
        });
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        return await response.json();
    } catch (err) {
        console.error('Error downloading HF file:', err);
        return { error: err.message };
    }
  });

  ipcMain.handle('execute-activity-suggestion', async (event, suggestion) => {
    try {
      const { enabled } = await _readActivitySettings();
      if (!enabled) return { success: false, error: 'Activity intelligence disabled' };
      const senderWin = BrowserWindow.fromWebContents(event.sender);
      if (senderWin && !senderWin.isDestroyed()) {
        senderWin.webContents.send('execute-activity-suggestion', suggestion);
      }
      return { success: true };
    } catch (err) {
      console.error('[activity] execute suggestion failed:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('track-activity', async (event, activity) => {
    try {
        await dbQuery(
            `INSERT INTO activity_log (activity_type, activity_data, directory_path, npc, device_id, session_id, timestamp)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                activity.type || 'unknown',
                JSON.stringify(activity.data || {}),
                activity.directoryPath || null,
                activity.npc || null,
                activity.deviceId || null,
                activity.sessionId || null,
                new Date().toISOString()
            ]
        );
        return { success: true };
    } catch (err) {
        console.error('Error tracking activity:', err);
        return { error: err.message };
    }
  });


function _normalizeTs(ts) {
    if (!ts) return ts;
    const str = String(ts);
    // SQL style 'YYYY-MM-DD HH:MM:SS' is parsed as LOCAL time by some engines and as
    // UTC by others; force UTC so mixed sources land in the same buckets.
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
        return str.replace(' ', 'T') + 'Z';
    }
    return str;
}

function _activityCategory(activityType) {
    const t = String(activityType || '').toLowerCase();
    if (t.startsWith('pane_')) return 'navigation';
    if (t.includes('browser') || t.includes('website') || t.includes('tab')) return 'web';
    if (t.includes('keystroke') || t.includes('input') || t.includes('edit') || t.includes('save')) return 'editing';
    if (t.includes('terminal') || t.includes('command') || t.includes('shell')) return 'terminal';
    if (t.includes('chat') || t.includes('message') || t.includes('agent') || t.includes('jinx')) return 'agent';
    if (t.includes('file')) return 'files';
    if (t.includes('click') || t.includes('focus') || t.includes('shortcut')) return 'interaction';
    return 'other';
}

function _activityLabel(activityType, data) {
    if (!data) return activityType;
    if (data.paneType) return `pane:${data.paneType}`;
    if (data.command) return `cmd:${String(data.command).slice(0, 40)}`;
    if (data.filePath) return String(data.filePath).split(/[\\/]/).pop();
    if (data.url) { try { return new URL(data.url).hostname; } catch { return data.url; } }
    if (data.label) return String(data.label).slice(0, 40);
    return activityType;
}

  ipcMain.handle('get-decision-models', async (event, opts = {}) => {
    try {
        const params = new URLSearchParams();
        if (opts?.ollamaApiUrl) params.set('ollama_api_url', opts.ollamaApiUrl);
        const qs = params.toString();
        const url = `${BACKEND_URL}/api/decision/models${qs ? `?${qs}` : ''}`;
        const data = await callBackendApi(url);
        if (!data || data.success === false) {
            return { models: [], error: data?.error || 'backend unavailable' };
        }
        return {
            models: Array.isArray(data.models) ? data.models : [],
            count: data.count ?? 0,
            providers: data.providers ?? [],
            error: data.error || null,
        };
    } catch (err) {
        console.error('[decision-models] backend call failed:', err);
        return { models: [], error: err.message };
    }
  });

  ipcMain.handle('get-prediction-logs', async (event, opts = {}) => {
    try {
        await _ensurePredictionLogTable();
        const limit = Math.min(Math.max(1, Number(opts?.limit) || 50), 500);
        const rows = await dbQuery(
            `SELECT id, created_at, provider, model, status, predicted_action,
                    confidence, top_k, latency_ms, error, trigger
               FROM activity_prediction_log
              ORDER BY id DESC
              LIMIT ?`,
            [limit]
        );
        return {
            logs: (rows || []).map(r => ({
                id: r.id,
                createdAt: r.created_at,
                provider: r.provider,
                model: r.model,
                status: r.status,
                predictedAction: r.predicted_action,
                confidence: r.confidence,
                topK: (() => { try { return JSON.parse(r.top_k || '[]'); } catch { return []; } })(),
                latencyMs: r.latency_ms,
                error: r.error,
                trigger: r.trigger,
            })),
        };
    } catch (err) {
        return { logs: [], error: err.message };
    }
  });

  // Renderer publishes its live `{ paneId: paneType }` map here so Activity
  // Intelligence can distinguish open panes from panes that only exist in
  // history. Fire-and-forget (ipcRenderer.send), so there is nothing to return.
  ipcMain.on('activity-open-panes', (event, payload = {}) => {
    const windowId = _windowIdForSender(event.sender);
    _setOpenPanesForWindow(windowId, payload?.panes || {});
  });

  ipcMain.handle('predict-activity-now', async (event, opts = {}) => {
    const windowId = opts?.windowId ?? _windowIdForSender(event.sender);
    return await _predictWithDecisionModel('manual', opts?.openPanes || null, windowId, event.sender.id);
  });

  ipcMain.handle('get-activity-analytics', async (event, opts = {}) => {
    try {
        const {
            sinceHours = 168,
            categories = null,
            source = 'all',
            bucketMinutes = 60,
        } = opts || {};

        const sinceMs = Date.now() - Math.max(1, sinceHours) * 3600 * 1000;
        const sinceIso = new Date(sinceMs).toISOString();
        // activity_log stores ISO ('2026-11-27T06:26:17.336Z'); browser_history stores
        // SQL-style ('2026-11-27 06:20:07'). Comparing either against a raw string of the
        // other format silently drops rows, so build a bound in each table's own format.
        const sinceSql = new Date(sinceMs).toISOString().replace('T', ' ').replace('Z', '');

        const rows = [];

        if (source === 'all' || source === 'app') {
            const activityRows = await dbQuery(
                `SELECT activity_type, activity_data, timestamp, npc
                   FROM activity_log
                  WHERE timestamp >= ?
                  ORDER BY timestamp DESC
                  LIMIT 50000`,
                [sinceIso]
            ).catch(() => []);
            for (const r of activityRows) {
                let d = {};
                try { d = JSON.parse(r.activity_data || '{}'); } catch {}
                rows.push({
                    type: r.activity_type || 'unknown',
                    category: _activityCategory(r.activity_type),
                    data: d,
                    timestamp: _normalizeTs(r.timestamp),
                    label: _activityLabel(r.activity_type, d),
                });
            }
        }

        if (source === 'all' || source === 'web') {
            const browserRows = await dbQuery(
                `SELECT title, url, last_visited as timestamp, visit_count
                   FROM browser_history
                  WHERE last_visited >= ?
                  ORDER BY last_visited DESC
                  LIMIT 50000`,
                [sinceSql]
            ).catch(() => []);
            for (const r of browserRows) {
                let host = '';
                try { host = new URL(r.url).hostname; } catch {}
                rows.push({
                    type: 'website_visit',
                    category: 'web',
                    data: { url: r.url, title: r.title, host },
                    timestamp: _normalizeTs(r.timestamp),
                    label: host || r.title || r.url,
                    visitCount: r.visit_count || 1,
                });
            }
        }

        const catFilter = Array.isArray(categories) && categories.length > 0
            ? new Set(categories)
            : null;
        const filtered = catFilter ? rows.filter(r => catFilter.has(r.category)) : rows;

        // Category totals
        const catTotals = {};
        for (const r of filtered) {
            catTotals[r.category] = (catTotals[r.category] || 0) + 1;
        }

        // Top labels within category
        const labelTotals = {};
        for (const r of filtered) {
            const key = `${r.category}\u0000${r.label || r.type}`;
            if (!labelTotals[key]) labelTotals[key] = { category: r.category, label: r.label || r.type, count: 0 };
            labelTotals[key].count += (r.visitCount || 1);
        }
        const topLabels = Object.values(labelTotals)
            .sort((a, b) => b.count - a.count)
            .slice(0, 15);

        // Time buckets
        const bucketMs = Math.max(1, bucketMinutes) * 60 * 1000;
        const buckets = new Map();
        for (const r of filtered) {
            const ts = new Date(r.timestamp).getTime();
            if (!Number.isFinite(ts)) continue;
            const b = Math.floor(ts / bucketMs) * bucketMs;
            if (!buckets.has(b)) buckets.set(b, {});
            const slot = buckets.get(b);
            slot[r.category] = (slot[r.category] || 0) + 1;
        }
        const points = Array.from(buckets.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([ts, cats]) => ({ ts, ...cats }));

        const allCategories = Array.from(new Set(rows.map(r => r.category))).sort();

        return {
            points,
            categories: allCategories,
            categoryTotals: catTotals,
            topLabels,
            total: filtered.length,
            bucketMinutes,
            rangeHours: sinceHours,
            generatedAt: new Date().toISOString(),
        };
    } catch (err) {
        console.error('[activity-analytics] failed:', err);
        return { error: err.message, points: [], categories: [], categoryTotals: {}, topLabels: [], total: 0 };
    }
  });

  ipcMain.handle('get-activity-predictions', async (event, opts = {}) => {
    try {
        // Only live tables feed "recent activity".
        //
        // command_history, jinx_executions and memory_lifecycle are legacy npcsh
        // tables: nothing in this app writes them any more (their newest rows are
        // 2025-09-17, 2026-06-11 and 2026-02-28 respectively). Reading them here
        // would surface year-old rows as "recent", so they are excluded. The
        // activity_log and browser_history tables are both actively written.
        const [browserRows, activityRows] = await Promise.all([
            dbQuery(`SELECT title, url, MAX(last_visited) as timestamp, 'website_visit' as type FROM browser_history GROUP BY url ORDER BY timestamp DESC LIMIT 200`).catch(() => []),
            dbQuery(`SELECT activity_type, activity_data, timestamp, npc FROM activity_log ORDER BY timestamp DESC LIMIT 200`).catch(() => []),
        ]);

        const recentActivities = [
            ...browserRows.map(r => ({ type: r.type, data: { url: r.url, title: r.title }, timestamp: r.timestamp })),
            ...activityRows.map(r => { let d = {}; try { d = JSON.parse(r.activity_data || '{}'); } catch {} return { type: r.activity_type, data: d, timestamp: r.timestamp }; }),
        ].sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()).slice(0, 100);

        const domainCounts = {};
        for (const r of browserRows) {
            try { const h = new URL(r.url).hostname; domainCounts[h] = (domainCounts[h] || 0) + 1; } catch {}
        }
        const topDomains = Object.entries(domainCounts).sort((a, b) => b[1] - a[1]).slice(0, 5);

        const hourCounts = {};
        for (const r of recentActivities) {
            if (r.timestamp) { const h = new Date(r.timestamp).getHours(); hourCounts[h] = (hourCounts[h] || 0) + 1; }
        }
        const peakHours = Object.entries(hourCounts).sort((a, b) => b[1] - a[1]).map(([h]) => parseInt(h));

        let decisionPredictions = [];
        let decisionError = null;
        try {
            const windowId = opts?.windowId ?? _windowIdForSender(event.sender);
            const outcome = await _predictWithDecisionModel('panel', opts?.openPanes || null, windowId, event.sender.id);
            decisionPredictions = outcome.predictions || [];
            decisionError = outcome.error || null;
        } catch (err) {
            console.error('[activity] prediction failed:', err);
            decisionError = err.message;
        }

        const predictions = [
            ...decisionPredictions,
            ...topDomains.map(([domain, count]) => ({
                type: 'pattern',
                title: `Frequent site: ${domain}`,
                description: `Visited ${count} times recently`,
                confidence: Math.min(count / 50, 0.99)
            })),
        ];

        return {
            predictions,
            predictionError: decisionError,
            stats: {
                totalActivities: recentActivities.length,
                mostCommonPatterns: topDomains.map(([d, c]) => ({ pattern: [d], count: c, avgDuration: 0 })),
                peakHours
            },
            recentActivities,
        };
    } catch (err) {
        console.error('Error getting activity data from local DB:', err);
        return { predictions: [], stats: null, recentActivities: [], error: err.message };
    }
  });

  /**
   * Prediction log persistence.
   *
   * Every Decision Module invocation is recorded, success or failure, so the
   * UI can show what ran, against which model, and why a prediction was empty.
   * Without this a failed predict is indistinguishable from "no suggestion".
   */
  /**
   * Extract the JSON object a predictor script printed.
   *
   * The Python scripts pretty-print with indent=2, so "take the last line" only
   * ever yields "}". Parse the whole payload first, then fall back to scanning
   * for the last balanced {...} block in case other output was interleaved.
   */
  async function _readActivitySettings() {
      try {
          const rcPath = path.join(os.homedir(), '.incogniderc');
          const content = await fsPromises.readFile(rcPath, 'utf8');
          const settings = {};
          for (const line of content.split('\n')) {
              const trimmed = line.trim();
              if (!trimmed || trimmed.startsWith('#')) continue;
              const stripped = trimmed.replace(/^export\s+/, '');
              const eqIdx = stripped.indexOf('=');
              if (eqIdx === -1) continue;
              const key = stripped.slice(0, eqIdx).trim();
              let val = stripped.slice(eqIdx + 1).trim();
              if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                  val = val.slice(1, -1);
              }
              settings[key] = val;
          }
          const enabled = settings.INCOGNIDE_ACTIVITY_INTELLIGENCE_ENABLED === 'true' || settings.INCOGNIDE_ACTIVITY_INTELLIGENCE_ENABLED === '1';
          return {
              enabled: enabled,
              base_repo_id: settings.INCOGNIDE_ACTIVITY_BASE_REPO || '',
              provider: settings.INCOGNIDE_ACTIVITY_PROVIDER || 'ollama',
              model: settings.INCOGNIDE_ACTIVITY_MODEL || 'tev1:0.8b',
              api_key: settings.INCOGNIDE_ACTIVITY_API_KEY || '',
              api_url: settings.INCOGNIDE_ACTIVITY_API_URL || 'http://127.0.0.1:11434',
          };
      } catch {
          return { enabled: false, base_repo_id: '' };
      }
  }

  /**
   * Ensure the prediction log table exists.
   *
   * The daemon creates this table on the headless path, but the Electron main
   * process can call into the prediction pipeline before the daemon has ever
   * run, so it needs to be able to create it too. Schema is kept identical to
   * src/daemon/incognide-daemon.js so both writers agree.
   */
  let _predictionLogTableReady = false;
  async function _ensurePredictionLogTable() {
      if (_predictionLogTableReady) return;
      await dbQuery(
          `CREATE TABLE IF NOT EXISTS activity_prediction_log (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             created_at TEXT NOT NULL,
             provider TEXT,
             model TEXT,
             status TEXT NOT NULL,
             predicted_action TEXT,
             confidence REAL,
             top_k TEXT,
             latency_ms INTEGER,
             error TEXT,
             trigger TEXT
           )`
      );
      _predictionLogTableReady = true;
  }

  /**
   * Record one prediction attempt.
   *
   * Best-effort by design: a failure to log must never break a prediction the
   * user is waiting on, so every error path here swallows and reports through
   * the regular log channel. `originSenderId` identifies the webContents that
   * requested the prediction; it is not a column, so it only appears in error
   * diagnostics. The table is trimmed to the most recent 500 rows.
   */
  async function _logPrediction(entry = {}, originSenderId = null) {
      try {
          await _ensurePredictionLogTable();
          await dbQuery(
              `INSERT INTO activity_prediction_log
               (created_at, provider, model, status, predicted_action, confidence, top_k, latency_ms, error, trigger)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                  new Date().toISOString(),
                  entry.provider || null,
                  entry.model || null,
                  entry.status || 'error',
                  entry.predicted_action || null,
                  typeof entry.confidence === 'number' ? entry.confidence : null,
                  entry.top_k ? JSON.stringify(entry.top_k) : null,
                  entry.latency_ms ?? null,
                  entry.error || null,
                  entry.trigger || 'manual',
              ]
          );
          await dbQuery(
              `DELETE FROM activity_prediction_log
                WHERE id NOT IN (SELECT id FROM activity_prediction_log ORDER BY id DESC LIMIT 500)`
          );
      } catch (err) {
          log(`[activity] failed to log prediction (sender=${originSenderId ?? 'unknown'}): ${err.message}`);
      }
  }

  /** Labels of recently shown suggestions, newest first. */
  async function _recentSuggestedLabels(limit = 12) {
      try {
          await _ensurePredictionLogTable();
          const rows = await dbQuery(
              `SELECT predicted_action FROM activity_prediction_log
                WHERE status = 'ok' AND predicted_action IS NOT NULL
                ORDER BY id DESC LIMIT ?`,
              [limit]
          );
          return (rows || []).map(r => r.predicted_action).filter(Boolean);
      } catch {
          return [];
      }
  }

  /** Recent activity events, newest last, from the tables this app writes. */
  async function _recentActivityEvents(limit = 200) {
      const [browserRows, activityRows] = await Promise.all([
          dbQuery(
              `SELECT title, url, MAX(last_visited) as timestamp, 'website_visit' as type
                 FROM browser_history GROUP BY url ORDER BY timestamp DESC LIMIT ?`,
              [limit]
          ).catch(() => []),
          dbQuery(
              `SELECT activity_type, activity_data, timestamp
                 FROM activity_log ORDER BY timestamp DESC LIMIT ?`,
              [limit]
          ).catch(() => []),
      ]);

      const events = [];
      for (const r of activityRows) {
          let data = {};
          try { data = JSON.parse(r.activity_data || '{}'); } catch {}
          events.push({ type: r.activity_type, timestamp: r.timestamp, data });
      }
      for (const r of browserRows) {
          events.push({
              type: 'website_visit',
              timestamp: r.timestamp,
              data: { url: r.url, title: r.title },
          });
      }
      events.sort((a, b) => String(a.timestamp || '').localeCompare(String(b.timestamp || '')));
      return events;
  }

  /**
   * Ask for the next likely action.
   *
   * Everything Incognide-specific is resolved here, on the client side: the
   * vocabulary comes from this app's activity tables and live pane layout, and
   * the ranking happens against this window's state. The npcpy endpoint only
   * receives a prompt and a list of choices and returns a distribution, so it
   * stays a general-purpose decision call.
   */
  async function _predictWithDecisionModel(trigger = 'manual', openPanes = null, windowId = null, originSenderId = null) {
      const started = Date.now();

      const settings = await _readActivitySettings();
      if (!settings.enabled) {
          return { predictions: [], error: 'Activity Intelligence is disabled' };
      }
      if (!settings.model || !settings.provider) {
          const msg = 'No decision model configured';
          await _logPrediction({
              provider: settings.provider, model: settings.model,
              status: 'error', error: msg, latency_ms: Date.now() - started, trigger,
          }, originSenderId);
          return { predictions: [], error: msg };
      }

      if (!openPanes) openPanes = _openPanesForWindow(windowId);

      let events = [];
      let recentLabels = [];
      try {
          events = await _recentActivityEvents();
          recentLabels = await _recentSuggestedLabels(12);
      } catch (err) {
          log(`[activity] could not read activity: ${err.message}`);
      }

      if (events.length < 2) {
          const msg = 'Not enough activity history to predict.';
          await _logPrediction({
              provider: settings.provider, model: settings.model,
              status: 'error', error: msg, latency_ms: Date.now() - started, trigger,
          }, originSenderId);
          return { predictions: [], error: msg };
      }

      // With a single possible action there is nothing to decide, and the
      // decision API rejects a one-choice question outright.
      const sole = ActivityIntelligence.soleCandidate(events, openPanes, recentLabels);
      if (sole && sole.error) {
          await _logPrediction({
              provider: settings.provider, model: settings.model,
              status: 'error', error: sole.error, latency_ms: Date.now() - started, trigger,
          }, originSenderId);
          return { predictions: [], error: sole.error };
      }

      const criteria = ActivityIntelligence.buildCriteria(events, openPanes);
      if (!Object.keys(criteria).length) {
          const msg = 'No actionable next step to suggest right now.';
          await _logPrediction({
              provider: settings.provider, model: settings.model,
              status: 'error', error: msg, latency_ms: Date.now() - started, trigger,
          }, originSenderId);
          return { predictions: [], error: msg };
      }

      if (sole) {
          const verb = String(sole.predictedAction || '').replace(/_/g, ' ');
          const desc = sole.targetDescription || '';
          await _logPrediction({
              provider: settings.provider, model: settings.model,
              status: 'ok', predicted_action: sole.predictedAction,
              confidence: sole.confidence, top_k: sole.topK,
              latency_ms: Date.now() - started, trigger,
          }, originSenderId);
          return {
              predictions: [{
                  type: 'suggestion',
                  title: desc ? `${verb}: ${desc}` : verb,
                  description: 'Only available action',
                  confidence: sole.confidence,
                  predictedAction: sole.predictedAction,
                  target: sole.target,
                  targetDescription: desc,
                  top3: sole.topK,
              }],
              status: 'ok',
              predicted_action: sole.predictedAction,
              confidence: sole.confidence,
              top_k: sole.topK,
          };
      }

      log(`[activity] predict start: ${settings.provider}/${settings.model} (${Object.keys(criteria).length} choices)`);

      let data;
      try {
          data = await callBackendApi(`${BACKEND_URL}/api/decision/choice`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                  state: ActivityIntelligence.buildState(events),
                  instructions: ActivityIntelligence.INSTRUCTIONS,
                  criteria,
                  provider: settings.provider,
                  model: settings.model,
                  api_url: settings.api_url || undefined,
                  api_key: settings.api_key || undefined,
              }),
          });
      } catch (err) {
          const msg = `Backend unreachable: ${err.message}`;
          log(`[activity] ${msg}`);
          await _logPrediction({
              provider: settings.provider, model: settings.model,
              status: 'error', error: msg, latency_ms: Date.now() - started, trigger,
          }, originSenderId);
          return { predictions: [], error: msg };
      }

      const duration = Date.now() - started;

      if (!data || data.success === false || data.error) {
          const msg = (data && data.error) || 'backend unavailable';
          log(`[activity] predict failed: ${msg}`);
          await _logPrediction({
              provider: settings.provider, model: settings.model,
              status: 'error', error: msg, latency_ms: duration, trigger,
          }, originSenderId);
          return { predictions: [], error: msg };
      }

      const probabilities = data.probabilities || {};
      if (!Object.keys(probabilities).length) {
          const msg = 'Decision model returned no choices';
          await _logPrediction({
              provider: settings.provider, model: settings.model,
              status: 'error', error: msg, latency_ms: duration, trigger,
          }, originSenderId);
          return { predictions: [], error: msg };
      }

      const ranked = ActivityIntelligence.rankChoice(
          probabilities, events, openPanes, recentLabels
      );

      if (ranked.error) {
          log(`[activity] no suggestion: ${ranked.error}`);
          await _logPrediction({
              provider: settings.provider, model: settings.model,
              status: 'error', error: ranked.error, latency_ms: duration, trigger,
          }, originSenderId);
          return { predictions: [], error: ranked.error };
      }

      const verb = String(ranked.predictedAction || '').replace(/_/g, ' ');
      const targetDesc = ranked.targetDescription || '';
      const prediction = {
          type: 'suggestion',
          title: targetDesc ? `${verb}: ${targetDesc}` : verb,
          description: targetDesc
              ? 'Decision model prediction from activity sequence'
              : 'Decision model prediction',
          confidence: ranked.confidence || 0,
          predictedAction: ranked.predictedAction,
          target: ranked.target || null,
          targetDescription: targetDesc,
          top3: ranked.topK || [],
      };

      log(`[activity] predict ok: ${ranked.predictedAction} (${((ranked.confidence || 0) * 100).toFixed(0)}%)`);
      await _logPrediction({
          provider: settings.provider,
          model: settings.model,
          status: 'ok',
          predicted_action: ranked.predictedAction,
          confidence: ranked.confidence,
          top_k: ranked.topK,
          latency_ms: duration,
          trigger,
      }, originSenderId);

      return {
          predictions: [prediction],
          status: 'ok',
          predicted_action: ranked.predictedAction,
          confidence: ranked.confidence,
          top_k: ranked.topK,
      };
  }

  ipcMain.handle('train-activity-model', async (event, { mode = 'full' } = {}) => {
      const { enabled } = await _readActivitySettings();
      if (!enabled) return { success: false, error: 'Activity intelligence is disabled in settings' };
      // LLM-based Decision Module does not require offline training.
      return { success: true, note: 'LLM Decision Module predicts on-demand; no training required.' };

      try {
          const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
          const daemonPort = state?.[0]?.port;
          if (!daemonPort) {
              return { success: false, error: 'Daemon not running' };
          }

          const rows = await dbQuery(
            `SELECT id FROM scheduled_jobs WHERE job_type = 'activity_intelligence' LIMIT 1`
          );
          let jobId;
          if (!rows.length) {
              jobId = `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
              const { base_repo_id } = await _readActivitySettings();
              await dbQuery(
                `INSERT INTO scheduled_jobs (id, name, job_type, schedule, payload, enabled, created_at, updated_at)
                 VALUES (?, ?, 'activity_intelligence', '0 0 1 1 *', ?, 0, datetime('now'), datetime('now'))`,
                [
                  jobId,
                  'Activity Intelligence (ad-hoc)',
                  JSON.stringify({ mode, baseRepoId: base_repo_id || null }),
                ]
              );
          } else {
              jobId = rows[0].id;
          }

          const res = await fetch(`http://127.0.0.1:${daemonPort}/run_now`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jobId }),
              signal: AbortSignal.timeout(5000),
          });
          return await res.json();
      } catch (err) {
          console.error('[activity] train-activity-model error:', err);
          return { success: false, error: err.message };
      }
  });


  async function _readPredictiveSettings() {
      try {
          const rcPath = path.join(os.homedir(), '.incogniderc');
          const content = await fsPromises.readFile(rcPath, 'utf8');
          const settings = {};
          for (const line of content.split('\n')) {
              const trimmed = line.trim();
              if (!trimmed || trimmed.startsWith('#')) continue;
              const stripped = trimmed.replace(/^export\s+/, '');
              const eqIdx = stripped.indexOf('=');
              if (eqIdx === -1) continue;
              const key = stripped.slice(0, eqIdx).trim();
              let val = stripped.slice(eqIdx + 1).trim();
              if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                  val = val.slice(1, -1);
              }
              settings[key] = val;
          }
          return {
              enabled: settings.INCOGNIDE_PREDICTIVE_TEXT_ENABLED === 'true' || settings.INCOGNIDE_PREDICTIVE_TEXT_ENABLED === '1',
          };
      } catch {
          return { enabled: false };
      }
  }

  ipcMain.handle('get-autocomplete-suggestions', async (event, { context = '', maxLength = 20 } = {}) => {
      const { enabled } = await _readPredictiveSettings();
      if (!enabled) return { suggestions: [] };

      try {
          const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
          const daemonPort = state?.[0]?.port;
          if (!daemonPort) {
              console.error('[autocomplete] Daemon not running, cannot predict');
              return { suggestions: [] };
          }
          const res = await fetch(`http://127.0.0.1:${daemonPort}/autocomplete/predict`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ context, maxLength }),
              signal: AbortSignal.timeout(15000),
          });
          if (!res.ok) {
              console.error('[autocomplete] Daemon predict HTTP error:', res.status);
              return { suggestions: [] };
          }
          const result = await res.json();
          if (result.status !== 'ok' || result.error) {
              console.log('[autocomplete] predict returned error:', result.error || result.message);
              return { suggestions: [] };
          }
          return {
              suggestions: [{
                  text: result.completion || '',
                  confidence: result.confidence || 0.5,
              }],
          };
      } catch (err) {
          console.error('[autocomplete] predict daemon error:', err.message);
          return { suggestions: [] };
      }
  });

  ipcMain.handle('train-autocomplete-model', async (event, { mode = 'full' } = {}) => {
      const { enabled } = await _readPredictiveSettings();
      if (!enabled) return { success: false, error: 'Predictive text is disabled in settings' };

      try {
          const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
          const daemonPort = state?.[0]?.port;
          if (!daemonPort) {
              return { success: false, error: 'Daemon not running' };
          }

          const rows = await dbQuery(
            `SELECT id FROM scheduled_jobs WHERE job_type = 'autocomplete' LIMIT 1`
          );
          let jobId;
          if (!rows.length) {
              jobId = `ac_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
              await dbQuery(
                `INSERT INTO scheduled_jobs (id, name, job_type, schedule, payload, enabled, created_at, updated_at)
                 VALUES (?, ?, 'autocomplete', '0 0 1 1 *', ?, 0, datetime('now'), datetime('now'))`,
                [
                  jobId,
                  'Autocomplete (ad-hoc)',
                  JSON.stringify({ mode }),
                ]
              );
          } else {
              jobId = rows[0].id;
          }

          const res = await fetch(`http://127.0.0.1:${daemonPort}/run_now`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jobId }),
              signal: AbortSignal.timeout(5000),
          });
          return await res.json();
      } catch (err) {
          console.error('[autocomplete] train-autocomplete-model error:', err);
          return { success: false, error: err.message };
      }
  });


  async function _readKGSettings() {
      try {
          const rcPath = path.join(os.homedir(), '.incogniderc');
          const content = await fsPromises.readFile(rcPath, 'utf8');
          const settings = {};
          for (const line of content.split('\n')) {
              const trimmed = line.trim();
              if (!trimmed || trimmed.startsWith('#')) continue;
              const stripped = trimmed.replace(/^export\s+/, '');
              const eqIdx = stripped.indexOf('=');
              if (eqIdx === -1) continue;
              const key = stripped.slice(0, eqIdx).trim();
              let val = stripped.slice(eqIdx + 1).trim();
              if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                  val = val.slice(1, -1);
              }
              settings[key] = val;
          }
          return {
              enabled: settings.INCOGNIDE_KG_ENABLED === 'true' || settings.INCOGNIDE_KG_ENABLED === '1',
          };
      } catch {
          return { enabled: false };
      }
  }

  ipcMain.handle('kg:evolve', async (event, { full = false } = {}) => {
      const { enabled } = await _readKGSettings();
      if (!enabled) return { success: false, error: 'Knowledge graph is disabled in settings' };
      try {
          const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
          const daemonPort = state?.[0]?.port;
          if (!daemonPort) return { success: false, error: 'Daemon not running' };
          const rows = await dbQuery(`SELECT id FROM scheduled_jobs WHERE job_type = 'knowledge_graph' LIMIT 1`);
          let jobId;
          if (!rows.length) {
              jobId = `kg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
              await dbQuery(
                `INSERT INTO scheduled_jobs (id, name, job_type, schedule, payload, enabled, created_at, updated_at)
                 VALUES (?, ?, 'knowledge_graph', '0 0 1 1 *', ?, 0, datetime('now'), datetime('now'))`,
                [jobId, 'KG Evolve (ad-hoc)', JSON.stringify({ full })]
              );
          } else {
              jobId = rows[0].id;
          }
          const res = await fetch(`http://127.0.0.1:${daemonPort}/run_now`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jobId }),
              signal: AbortSignal.timeout(5000),
          });
          return await res.json();
      } catch (err) {
          console.error('[kg] evolve error:', err);
          return { success: false, error: err.message };
      }
  });

  const finetuneJobsDir = path.join(INCOGNIDE_HOME, 'finetune_jobs');

  function resolveFinetuneHelper(scriptName) {
    const { app } = require('electron');
    const candidates = [
      path.resolve(__dirname, '..', '..', 'resources', scriptName),
      path.join(process.resourcesPath || '', scriptName),
      path.join(app.getAppPath(), 'resources', scriptName),
    ];
    return candidates.find(p => { try { return fs.existsSync(p); } catch { return false; } });
  }

  async function spawnFinetuneJob(scriptName, workspacePath, jobPayload) {
    const config = await _readPythonEnvConfig();
    const envConfig = config?.workspaces?.[workspacePath];
    const resolved = envConfig ? await resolvePythonPath(workspacePath, envConfig) : null;
    const pythonPath = resolved?.pythonPath;
    if (!pythonPath) {
      return { error: 'No Python environment configured for this workspace. Open Team Management → Python Env and create a venv with npcpy + torch + diffusers installed.' };
    }
    const scriptPath = resolveFinetuneHelper(scriptName);
    if (!scriptPath) return { error: `${scriptName} not found in resources` };

    const jobId = `ft_${Date.now()}`;
    const jobDir = path.join(finetuneJobsDir, jobId);
    await fsPromises.mkdir(jobDir, { recursive: true });
    const statusFile = path.join(jobDir, 'status.json');

    const payload = { ...jobPayload, job_id: jobId, status_file: statusFile };

    const proc = spawn(pythonPath, [scriptPath], {
      stdio: ['pipe', 'ignore', 'ignore'],
      detached: true,
    });
    try {
      proc.stdin.write(JSON.stringify(payload));
      proc.stdin.end();
    } catch (err) {
      return { error: `Failed to start helper: ${err.message}` };
    }
    proc.unref();

    await fsPromises.writeFile(statusFile, JSON.stringify({ status: 'running', job_id: jobId, start_time: new Date().toISOString() }));
    return { job_id: jobId, status_file: statusFile };
  }

  async function readFinetuneStatus(jobId) {
    const statusFile = path.join(finetuneJobsDir, jobId, 'status.json');
    try {
      const raw = await fsPromises.readFile(statusFile, 'utf8');
      return JSON.parse(raw);
    } catch (err) {
      return { error: `Status not available for job ${jobId}: ${err.message}` };
    }
  }

  ipcMain.handle('finetune-diffusers', async (event, params) => {
    try {
      const workspacePath = params.workspacePath || params.currentPath;
      if (params.schedule) {
        const id = generateId?.() || `ft_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        await dbQuery(
          `INSERT INTO scheduled_jobs (id, name, job_type, schedule, workspace_path, python_env_config, payload, enabled, created_at, updated_at)
           VALUES (?, ?, 'finetune_diffusers', ?, ?, ?, ?, 1, datetime('now'), datetime('now'))`,
          [
            id,
            params.name || `Diffusers fine-tune ${new Date().toLocaleString()}`,
            params.schedule,
            workspacePath,
            params.pythonEnvConfig ? JSON.stringify(params.pythonEnvConfig) : null,
            JSON.stringify({
              images: params.images,
              captions: params.captions,
              output_name: params.outputName,
              output_path: params.outputPath,
              epochs: params.epochs,
              batch_size: params.batchSize,
              learning_rate: params.learningRate,
            }),
          ]
        );
        try {
          const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
          if (state?.[0]?.port) {
            await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
          }
        } catch {}
        return { scheduled: true, id };
      }
      return await spawnFinetuneJob('run_finetune_diffusers.py', workspacePath, {
        images: params.images,
        captions: params.captions,
        output_name: params.outputName,
        output_path: params.outputPath,
        epochs: params.epochs,
        batch_size: params.batchSize,
        learning_rate: params.learningRate,
      });
    } catch (error) {
      console.error('Finetune diffusers error:', error);
      return { error: error.message };
    }
  });

  ipcMain.handle('get-finetune-status', async (event, jobId) => readFinetuneStatus(jobId));

  ipcMain.handle('finetune-instruction', async (event, params) => {
    try {
      const workspacePath = params.workspacePath || params.currentPath;
      if (params.schedule) {
        const id = generateId?.() || `ft_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        await dbQuery(
          `INSERT INTO scheduled_jobs (id, name, job_type, schedule, workspace_path, python_env_config, payload, enabled, created_at, updated_at)
           VALUES (?, ?, 'finetune_instruction', ?, ?, ?, ?, 1, datetime('now'), datetime('now'))`,
          [
            id,
            params.name || `Instruction fine-tune ${new Date().toLocaleString()}`,
            params.schedule,
            workspacePath,
            params.pythonEnvConfig ? JSON.stringify(params.pythonEnvConfig) : null,
            JSON.stringify(params),
          ]
        );
        try {
          const state = await dbQuery(`SELECT port FROM daemon_state WHERE id = 1`);
          if (state?.[0]?.port) {
            await fetch(`http://127.0.0.1:${state[0].port}/reload`, { method: 'POST', signal: AbortSignal.timeout(2000) });
          }
        } catch {}
        return { scheduled: true, id };
      }
      return await spawnFinetuneJob('run_finetune_instruction.py', workspacePath, params);
    } catch (error) {
      console.error('Finetune instruction error:', error);
      return { error: error.message };
    }
  });

  ipcMain.handle('get-instruction-finetune-status', async (event, jobId) => readFinetuneStatus(jobId));

  ipcMain.handle('get-instruction-models', async (event, currentPath) => {
    try {
        const url = currentPath
            ? `${BACKEND_URL}/api/instruction_models?currentPath=${encodeURIComponent(currentPath)}`
            : `${BACKEND_URL}/api/instruction_models`;
        const response = await fetch(url);

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Failed to get instruction models');
        }

        return await response.json();
    } catch (error) {
        console.error('Get instruction models error:', error);
        return { error: error.message, models: [] };
    }
  });

  ipcMain.handle('genetic-create-population', async (event, params) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/genetic/create_population`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(params)
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Failed to create population');
        }

        return await response.json();
    } catch (error) {
        console.error('Create genetic population error:', error);
        return { error: error.message };
    }
  });

  ipcMain.handle('genetic-evolve', async (event, params) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/genetic/evolve`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(params)
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Failed to evolve population');
        }

        return await response.json();
    } catch (error) {
        console.error('Evolve population error:', error);
        return { error: error.message };
    }
  });

  ipcMain.handle('genetic-get-population', async (event, populationId) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/genetic/population/${populationId}`);

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Failed to get population');
        }

        return await response.json();
    } catch (error) {
        console.error('Get population error:', error);
        return { error: error.message };
    }
  });

  ipcMain.handle('genetic-list-populations', async (event) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/genetic/populations`);

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Failed to list populations');
        }

        return await response.json();
    } catch (error) {
        console.error('List populations error:', error);
        return { error: error.message, populations: [] };
    }
  });

  ipcMain.handle('genetic-delete-population', async (event, populationId) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/genetic/population/${populationId}`, {
            method: 'DELETE'
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Failed to delete population');
        }

        return await response.json();
    } catch (error) {
        console.error('Delete population error:', error);
        return { error: error.message };
    }
  });

  ipcMain.handle('genetic-inject', async (event, params) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/genetic/inject`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(params)
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Failed to inject individuals');
        }

        return await response.json();
    } catch (error) {
        console.error('Inject individuals error:', error);
        return { error: error.message };
    }
  });

  ipcMain.handle('getDeviceInfo', async () => {
    return getOrCreateDeviceId();
  });

  ipcMain.handle('setDeviceName', async (_event, name) => {
    return updateDeviceConfig({ deviceName: name });
  });

  ipcMain.handle('getDeviceId', async () => {
    const config = getOrCreateDeviceId();
    return config.deviceId;
  });

  ipcMain.handle('check-for-updates', async () => {
    try {
        log(`[UPDATE] Checking for updates. Current version: ${APP_VERSION}`);
        const response = await fetch(UPDATE_MANIFEST_URL);
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

        const manifest = await response.json();
        const latestVersion = manifest.version;

        const compareVersions = (a, b) => {
            const pa = a.split('.').map(Number);
            const pb = b.split('.').map(Number);
            for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
                const na = pa[i] || 0;
                const nb = pb[i] || 0;
                if (na > nb) return 1;
                if (na < nb) return -1;
            }
            return 0;
        };

        const hasUpdate = compareVersions(latestVersion, APP_VERSION) > 0;

        log(`[UPDATE] Latest version: ${latestVersion}, Has update: ${hasUpdate}`);

        const platform = process.platform;
        const arch = process.arch;
        let platformKey = 'macos-arm64';
        if (platform === 'win32') platformKey = 'windows-x64';
        else if (platform === 'linux') platformKey = arch === 'arm64' ? 'linux-arm64' : 'linux-x64';
        else if (platform === 'darwin') platformKey = arch === 'arm64' ? 'macos-arm64' : 'macos-x64';

        const releaseUrl = manifest.downloads?.[platformKey] || 'https://storage.googleapis.com/incognide-executables/manifest.json';

        return {
            success: true,
            currentVersion: APP_VERSION,
            latestVersion,
            hasUpdate,
            releaseUrl,
            downloads: manifest.downloads || {},
        };
    } catch (err) {
        log(`[UPDATE] Error checking for updates: ${err.message}`);
        return { success: false, error: err.message, currentVersion: APP_VERSION };
    }
  });

  ipcMain.handle('get-app-version', () => APP_VERSION);

  ipcMain.handle('download-and-install-update', async (event, { releaseUrl }) => {
    try {
      log(`[UPDATE] Downloading update from: ${releaseUrl}`);
      const tmpDir = path.join(os.tmpdir(), 'incognide-update');
      await fsPromises.mkdir(tmpDir, { recursive: true });

      const fileName = path.basename(new URL(releaseUrl).pathname) || 'incognide-update';
      const filePath = path.join(tmpDir, fileName);

      const response = await fetch(releaseUrl);
      if (!response.ok) throw new Error(`Download failed: ${response.status}`);

      const totalBytes = parseInt(response.headers.get('content-length') || '0', 10);
      let receivedBytes = 0;
      const fileStream = fs.createWriteStream(filePath);

      await new Promise((resolve, reject) => {
        response.body.on('data', (chunk) => {
          receivedBytes += chunk.length;
          if (totalBytes > 0) {
            const progress = Math.round((receivedBytes / totalBytes) * 100);
            event.sender.send('update-download-progress', { progress, receivedBytes, totalBytes });
          }
        });
        response.body.pipe(fileStream);
        response.body.on('error', reject);
        fileStream.on('finish', resolve);
        fileStream.on('error', reject);
      });

      log(`[UPDATE] Downloaded to: ${filePath}`);

      const platform = process.platform;
      if (platform === 'darwin' && filePath.endsWith('.dmg')) {

        spawn('open', [filePath], { detached: true, stdio: 'ignore' });
      } else if (platform === 'win32') {
        spawn(filePath, [], { detached: true, stdio: 'ignore' });
      } else if (platform === 'linux') {

        if (filePath.endsWith('.AppImage')) {
          await fsPromises.chmod(filePath, '755');
          spawn(filePath, [], { detached: true, stdio: 'ignore' });
        } else {
          spawn('xdg-open', [filePath], { detached: true, stdio: 'ignore' });
        }
      }

      return { success: true, filePath };
    } catch (err) {
      log(`[UPDATE] Download error: ${err.message}`);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('custom-providers:read', async () => {
    try {
      const filePath = path.join(INCOGNIDE_HOME, 'custom_providers.yaml');
      await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
      try {
        const content = await fsPromises.readFile(filePath, 'utf8');
        const parsed = yaml.load(content);
        return { providers: parsed?.providers || {} };
      } catch {
        return { providers: {} };
      }
    } catch (err) {
      return { error: err.message, providers: {} };
    }
  });

  ipcMain.handle('custom-providers:write', async (event, providers) => {
    try {
      const filePath = path.join(INCOGNIDE_HOME, 'custom_providers.yaml');
      await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
      const content = yaml.dump({ providers: providers || {} }, { lineWidth: -1 });
      await fsPromises.writeFile(filePath, content, 'utf8');
      return { success: true };
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('teams:read', async () => {
    try {
      const filePath = path.join(INCOGNIDE_HOME, 'teams.yaml');
      await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
      let teams = {};
      try {
        const content = await fsPromises.readFile(filePath, 'utf8');
        const parsed = yaml.load(content);
        teams = parsed?.teams || {};
      } catch {
      }
      for (const [key, teamPath] of Object.entries(teams)) {
        if (typeof teamPath === 'string') {
          teams[key] = expandTilde(teamPath);
        }
      }
      return { teams };
    } catch (err) {
      return { error: err.message, teams: {} };
    }
  });

  ipcMain.handle('teams:write', async (event, teams) => {
    try {
      const filePath = path.join(INCOGNIDE_HOME, 'teams.yaml');
      await fsPromises.mkdir(path.dirname(filePath), { recursive: true });

      // A markdown-only project has no npc_team dir of its own, but npcpy's
      // loader requires the registered path to exist (it reads agents.md from
      // dirname(team_path)), so registering one without creating the dir fails
      // with "Team directory not found". Create it here.
      for (const teamPath of Object.values(teams || {})) {
        if (typeof teamPath !== 'string' || !teamPath.trim()) continue;
        const abs = expandTilde(teamPath);
        try {
          await fsPromises.mkdir(abs, { recursive: true });
        } catch (mkErr) {
          if (mkErr.code !== 'EEXIST') throw mkErr;
        }
      }

      const content = yaml.dump({ teams: teams || {} }, { lineWidth: -1 });
      await fsPromises.writeFile(filePath, content, 'utf8');
      return { success: true };
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('teams:scan', async (event, scanInput) => {
    try {
      const teamsPath = path.join(INCOGNIDE_HOME, 'teams.yaml');
      let registered = {};
      try {
        const content = await fsPromises.readFile(teamsPath, 'utf8');
        const parsed = yaml.load(content);
        registered = parsed?.teams || {};
      } catch {}

      const expand = expandTilde;
      const registeredPaths = new Set(Object.values(registered).map(expand));

      const isAlreadyRegistered = (p) => {
        if (registeredPaths.has(p)) return true;
        for (const rp of registeredPaths) {
          if (p.startsWith(rp + path.sep) || rp.startsWith(p + path.sep)) return true;
        }
        return false;
      };

      // Detection lives in teamSources.js so the UI and the scan agree on what
      // counts as a team, and agree with npcpy's own loader about *which path*
      // to register (agents.md / agents/ are read from dirname(team_path)).
      const candidates = [];
      const consider = (dir) => {
        for (const c of detectTeamSources(dir)) {
          if (isAlreadyRegistered(c.path)) continue;
          candidates.push(c);
        }
      };

      const scanDirs = [];
      if (typeof scanInput === 'string' && scanInput) scanDirs.push(scanInput);
      else if (Array.isArray(scanInput)) {
        for (const p of scanInput) if (typeof p === 'string' && p) scanDirs.push(p);
      }

      const knownRoots = [
        path.join(INCOGNIDE_HOME, 'npc_team'),
        path.join(os.homedir(), '.npcsh', 'npc_team'),
      ];
      for (const k of knownRoots) consider(k);

      try {
        for (const entry of await fsPromises.readdir(INCOGNIDE_HOME)) {
          if (entry.startsWith('.') || entry === 'npc_team') continue;
          consider(path.join(INCOGNIDE_HOME, entry, 'npc_team'));
          consider(path.join(INCOGNIDE_HOME, entry));
        }
      } catch {}

      // Project roots: detectTeamSources already probes a child npc_team, so a
      // single call per root covers .npc/.ctx teams and markdown declarations.
      for (const dir of scanDirs) {
        const abs = expand(dir);
        consider(abs);
        try {
          for (const entry of await fsPromises.readdir(abs)) {
            if (entry.startsWith('.') || entry === 'node_modules') continue;
            consider(path.join(abs, entry));
          }
        } catch {}
      }

      if (scanDirs.length === 0) {
        try {
          for (const entry of await fsPromises.readdir(os.homedir())) {
            if (entry.startsWith('.') || entry === 'node_modules') continue;
            consider(path.join(os.homedir(), entry, 'npc_team'));
          }
        } catch {}
      }

      // De-dupe. Two candidates can describe the same agents from different
      // angles: `X/npc_team` (markdown_team, reads X/agents.md) and
      // `X/agents` (markdown_team_child, whose parent declares them). Keep the
      // one a user would more naturally register.
      const KIND_RANK = { npc_team: 0, markdown_team: 1, markdown_team_child: 2 };
      const bySignature = new Map();
      for (const c of candidates) {
        // same agent set from the same project == same team
        const projectRoot = c.kind === 'markdown_team'
          ? path.dirname(c.path)                    // X/npc_team -> X
          : path.dirname(c.path);                   // X/agents  -> X
        const sig = `${projectRoot}::${(c.agents || []).slice().sort().join(',')}`;
        const prev = bySignature.get(sig);
        const better = !prev
          || (KIND_RANK[c.kind] ?? 9) < (KIND_RANK[prev.kind] ?? 9);
        if (better) bySignature.set(sig, c);
      }
      // Same path can be described twice (a dir with a .ctx *and* an agents/
      // sibling). Keep the record that knows about more agents, so the UI can
      // show what will actually load.
      const byPath = new Map();
      for (const c of bySignature.values()) {
        const prev = byPath.get(c.path);
        if (!prev) { byPath.set(c.path, c); continue; }
        const richer = (c.agents || []).length > (prev.agents || []).length ? c : prev;
        const poorer = richer === c ? prev : c;
        byPath.set(c.path, {
          ...poorer,
          ...richer,
          agents: richer.agents,
          npcCount: richer.npcCount || poorer.npcCount,
          kind: richer.kind,
          reason: prev.reason && c.reason && prev.reason !== c.reason
            ? `${poorer.reason}; ${richer.reason}` : richer.reason,
        });
      }

      const discovered = Array.from(byPath.values()).map((c) => ({
        name: c.name,
        path: c.path,
        kind: c.kind,
        npcCount: c.npcCount,
        agents: c.agents || [],
        agentsMd: c.agentsMd || null,
        agentsDir: c.agentsDir || null,
        reason: c.reason,
        // The module decides this: a markdown team needs its child npc_team
        // directory to exist before npcpy can load it.
        needsCreate: !!c.needsCreate,
      }));

      return { discovered };
    } catch (err) {
      return { error: err.message, discovered: [] };
    }
  });
}

Object.assign(settingsExports, { register, readPythonEnvConfig, resolvePythonPath });
module.exports = settingsExports;
