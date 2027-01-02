const path = require('path');
const fs = require('fs');
const fsPromises = require('fs/promises');
const os = require('os');
const fetch = require('node-fetch');
const { shell } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const sqlite3 = require('sqlite3');
const yaml = require('js-yaml');
const orcarouterIpc = require('./orcarouter');
const { PROVIDER_ID: ORCAROUTER_PROVIDER, describe: describeOrcaRouter } = require('../services/orcarouter/provider');
const { CAPABILITY: ORCA_CAPABILITY, resolveCatalog: orcarouterCatalogResolve } = require('../services/orcarouter/catalog');
const { looksLikeOrcaKey, SOURCE_API_KEY: ORCA_SOURCE_API_KEY } = require('../services/orcarouter/credentials');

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

// ---- Conversation compression ---------------------------------------------
// A compression summary is stored as a normal user row in conversation_history.
// It is identified by having parent_message_id set to the message_id of the
// last message that was compressed. Model payloads include only the latest
// summary and messages that come after it.
function isCompressionMessage(m) {
    return m?.role === 'user' && !!m?.parent_message_id;
}

function findLatestCompression(messages) {
    if (!Array.isArray(messages)) return null;
    let latest = null;
    for (const m of messages) {
        if (isCompressionMessage(m)) {
            const rowId = typeof m?.rowId === 'number' ? m.rowId : null;
            if (latest === null || (rowId !== null && rowId > latest.rowId)) {
                latest = m;
            }
        }
    }
    return latest;
}

function applyCompression(messages) {
    if (!Array.isArray(messages)) return messages;
    const summary = findLatestCompression(messages);
    if (!summary) return messages;
    const summaryRowId = typeof summary.rowId === 'number' ? summary.rowId : null;
    const after = messages.filter((m) => typeof m?.rowId === 'number' && summaryRowId !== null && m.rowId > summaryRowId);
    return [summary, ...after];
}

function withRetry(operation, maxRetries = 5, delayMs = 50) {
    return new Promise((resolve, reject) => {
        const attempt = (retriesLeft) => {
            operation()
                .then(resolve)
                .catch((err) => {
                    const isBusy = err && (err.message?.includes('SQLITE_BUSY') || err.message?.includes('database is locked') || err.code === 'SQLITE_BUSY');
                    if (isBusy && retriesLeft > 0) {
                        setTimeout(() => attempt(retriesLeft - 1), delayMs);
                        delayMs *= 2;
                    } else {
                        reject(err);
                    }
                });
        };
        attempt(maxRetries);
    });
}

const expandTilde = (filepath) => {
  if (typeof filepath !== 'string') return filepath;
  if (filepath.startsWith('~/')) return path.join(os.homedir(), filepath.slice(2));
  if (filepath === '~') return os.homedir();
  return filepath;
};

/**
 * Categorize backend errors into user-friendly messages
 */
function categorizeBackendError(error) {
  const errorStr = String(error?.message || error || '');
  const errorCode = error?.code || '';

  // Connection errors
  if (errorCode === 'ECONNREFUSED' || errorStr.includes('ECONNREFUSED')) {
    return {
      userMessage: 'Cannot connect to AI backend. The backend server may not be running.',
      category: 'connection',
      suggestion: 'Try restarting the backend from the status bar menu.',
      original: errorStr,
    };
  }

  if (errorCode === 'ETIMEDOUT' || errorStr.includes('ETIMEDOUT') || errorStr.includes('timeout')) {
    return {
      userMessage: 'Request timed out. The AI service may be overloaded or the model may be too slow.',
      category: 'timeout',
      suggestion: 'Try again or use a smaller/faster model.',
      original: errorStr,
    };
  }

  if (errorCode === 'ENOTFOUND' || errorStr.includes('ENOTFOUND')) {
    return {
      userMessage: 'Cannot reach the AI service. Check your network connection.',
      category: 'network',
      suggestion: 'Verify your internet connection and try again.',
      original: errorStr,
    };
  }

  // HTTP status errors
  if (errorStr.includes('401') || errorStr.includes('Unauthorized')) {
    return {
      userMessage: 'Authentication failed. Your API key may be invalid or expired.',
      category: 'auth',
      suggestion: 'Check your API key in Settings.',
      original: errorStr,
    };
  }

  if (errorStr.includes('403') || errorStr.includes('Forbidden')) {
    return {
      userMessage: 'Access denied. You may not have permission to use this model.',
      category: 'auth',
      suggestion: 'Check your API key permissions or try a different model.',
      original: errorStr,
    };
  }

  if (errorStr.includes('429') || errorStr.includes('rate limit') || errorStr.includes('Too Many Requests')) {
    return {
      userMessage: 'Rate limit exceeded. Wait a moment before trying again.',
      category: 'rate_limit',
      suggestion: 'Wait a few seconds and retry your request.',
      original: errorStr,
    };
  }

  if (errorStr.includes('500') || errorStr.includes('Internal Server Error')) {
    return {
      userMessage: 'The AI service encountered an error. Try again in a moment.',
      category: 'server_error',
      suggestion: 'This is usually temporary. Try again shortly.',
      original: errorStr,
    };
  }

  if (errorStr.includes('503') || errorStr.includes('Service Unavailable')) {
    return {
      userMessage: 'The AI service is temporarily unavailable.',
      category: 'server_error',
      suggestion: 'The service may be overloaded. Try again shortly.',
      original: errorStr,
    };
  }

  // Model errors
  if (errorStr.includes('model not found') || errorStr.includes('Model not found') || errorStr.includes('does not exist')) {
    return {
      userMessage: 'The selected AI model is not available.',
      category: 'model',
      suggestion: 'Select a different model from the model picker.',
      original: errorStr,
    };
  }

  if (errorStr.includes('context length') || errorStr.includes('token limit') || errorStr.includes('too long')) {
    return {
      userMessage: 'The conversation is too long for this model.',
      category: 'context',
      suggestion: 'Start a new conversation or use a model with larger context.',
      original: errorStr,
    };
  }

  // Backend not started
  if (errorStr.includes('Backend returned no stream') || errorStr.includes('Failed to set up stream')) {
    return {
      userMessage: 'Unable to connect to the AI backend.',
      category: 'connection',
      suggestion: 'Check if the backend is running in the status bar.',
      original: errorStr,
    };
  }

  // Default fallback
  return {
    userMessage: 'An error occurred while processing your request.',
    category: 'unknown',
    suggestion: 'Check the logs for more details.',
    original: errorStr,
  };
}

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

async function resolveOrcaCredential() {
  const store = orcarouterIpc.getCredentialStore();
  const stored = store ? await store.read() : null;
  if (stored && stored.key) return stored;

  let key = process.env.ORCAROUTER_API_KEY;
  if (!key) {
    const rc = parseIncogniderc();
    key = rc.ORCAROUTER_API_KEY;
  }
  if (key && looksLikeOrcaKey(key)) {
    return {
      key,
      source: ORCA_SOURCE_API_KEY,
      needsReauth: false,
      generation: 1,
    };
  }
  return null;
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
          return pythonPath;
        }
      }
    }
  } catch (err) {
    console.log('Error reading backend Python path from .incogniderc:', err);
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

function register(ctx) {
  const {
    ipcMain,
    getMainWindow,
    dbQuery,
    callBackendApi,
    BACKEND_URL,
    BACKEND_PORT,
    log,
    generateId,
    activeStreams,
    DEFAULT_CONFIG,
    readPythonEnvConfig,
    resolvePythonPath,
    INCOGNIDE_HOME: ctxIncognideHome,
  } = ctx;

  const INCOGNIDE_HOME = ctxIncognideHome || path.join(os.homedir(), '.incognide');

  // conversationId -> streamId index, so a reloaded renderer can re-attach to an
  // in-progress backend stream by conversationId (see attachActiveStream / resumeStreamDrain).
  const activeConversations = new Map();
  const STREAM_DISCONNECT_TTL_MS = 10 * 60 * 1000; // orphan a disconnected stream's tail after 10 min
  const STREAM_BUFFER_CAP = 20000; // cap buffered chunks while no live sender is attached

  const senderReloadCleanups = new WeakMap();

  function cleanupStreamsForSender(sender) {
    for (const [streamId, entry] of activeStreams.entries()) {
      const entrySender = entry.sender || entry.eventSender;
      if (entrySender !== sender) continue;
      // Preserve in-progress chat/agent streams so a refreshed window can re-attach
      // and drain buffered chunks live (orphaned ones are reclaimed after TTL).
      if (entry.conversationId && Array.isArray(entry.buffer)) {
        entry.sender = null;
        if (!entry.disconnectedAt) entry.disconnectedAt = Date.now();
        log(`[Main Process] Detached stream ${streamId} (conversation ${entry.conversationId}) for live re-attach after renderer reload.`);
        continue;
      }
      try {
        if (entry.stream && typeof entry.stream.destroy === 'function') {
          entry.stream.destroy();
        }
      } catch {}
      activeStreams.delete(streamId);
      if (entry.conversationId) activeConversations.delete(entry.conversationId);
      log(`[Main Process] Cleaned up stream ${streamId} because renderer reloaded or was destroyed.`);
    }
  }

  function ensureSenderCleanup(sender) {
    if (!sender) return;
    if (senderReloadCleanups.has(sender)) {
      sender.removeListener('did-start-loading', senderReloadCleanups.get(sender));
      sender.removeListener('destroyed', senderReloadCleanups.get(sender));
    }
    const cleanup = () => cleanupStreamsForSender(sender);
    senderReloadCleanups.set(sender, cleanup);
    sender.on('did-start-loading', cleanup);
    sender.on('destroyed', cleanup);
  }

  // Reclaim orphaned streams: ones whose renderer died and were never re-attached.
  // Pre-disconnect content is already in the DB; the post-disconnect tail is lost here.
  setInterval(() => {
    const now = Date.now();
    for (const [streamId, entry] of activeStreams.entries()) {
      if (!entry) continue;
      const sender = entry.sender || entry.eventSender;
      const senderLive = sender && !sender.isDestroyed();
      if (senderLive) {
        entry.disconnectedAt = null;
        continue;
      }
      if (!entry.disconnectedAt) entry.disconnectedAt = now;
      if (now - entry.disconnectedAt > STREAM_DISCONNECT_TTL_MS) {
        try { entry.stream && typeof entry.stream.destroy === 'function' && entry.stream.destroy(); } catch {}
        activeStreams.delete(streamId);
        if (entry.conversationId) activeConversations.delete(entry.conversationId);
        log(`[Main Process] Reclaimed orphaned disconnected stream ${streamId} (conversation ${entry.conversationId}).`);
      }
    }
  }, 60000).unref();

  async function getCustomProviders() {
    try {
      const cpPath = path.join(INCOGNIDE_HOME, 'custom_providers.yaml');
      const content = await fsPromises.readFile(cpPath, 'utf8');
      const parsed = yaml.load(content);
      return parsed?.providers || {};
    } catch {
      return {};
    }
  }

  async function resolveWorkspacePython(workspacePath) {
    if (!workspacePath) return null;
    try {
      const config = await readPythonEnvConfig();
      const envConfig = config?.workspaces?.[workspacePath];
      if (!envConfig) return null;
      const resolved = await resolvePythonPath(workspacePath, envConfig);
      return resolved?.pythonPath || null;
    } catch {
      return null;
    }
  }

  function resolveHelperScript(scriptName) {
    const { app } = require('electron');
    const candidates = [
      path.resolve(__dirname, '..', '..', 'resources', scriptName),
      path.join(process.resourcesPath || '', scriptName),
      path.join(app.getAppPath(), 'resources', scriptName),
    ];
    return candidates.find(p => { try { return fs.existsSync(p); } catch { return false; } });
  }

  function shellOutHelper(pythonPath, scriptName, payload) {
    return new Promise((resolve) => {
      const scriptPath = resolveHelperScript(scriptName);
      if (!scriptPath) {
        resolve({ success: false, error: `${scriptName} not found in resources` });
        return;
      }
      const proc = spawn(pythonPath, [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      proc.stdout.on('data', d => { stdout += d.toString(); });
      proc.stderr.on('data', d => { stderr += d.toString(); });
      proc.on('error', (err) => {
        try { proc.kill(); } catch {}
        resolve({ success: false, error: `Failed to spawn ${pythonPath}: ${err.message}` });
      });
      proc.on('close', (code) => {
        if (code !== 0 && !stdout) {
          resolve({ success: false, error: stderr || `${scriptName} exited with code ${code}` });
          return;
        }
        try {
          const last = stdout.trim().split('\n').pop();
          resolve(JSON.parse(last));
        } catch (err) {
          resolve({ success: false, error: `Could not parse helper output: ${err.message}. stderr: ${stderr}` });
        }
      });
      try {
        proc.stdin.write(JSON.stringify(payload));
        proc.stdin.end();
      } catch (err) {
        try { proc.kill(); } catch {}
        resolve({ success: false, error: `Failed to write to helper stdin: ${err.message}` });
      }
    });
  }

  const shellOutImageGen = (pythonPath, payload) => shellOutHelper(pythonPath, 'run_image_gen.py', payload);

  ipcMain.handle('getAvailableModels', async (event, currentPath) => {

    if (!currentPath) {
        log('Error: getAvailableModels called without currentPath');
        return { models: [], error: 'Current path is required to fetch models.', provider_statuses: {} };
    }

    let backendModels = [];
    let backendError = null;
    const provider_statuses = {};

    let registeredTeamPaths = [];
    try {
      const teamsContent = await fsPromises.readFile(path.join(INCOGNIDE_HOME, 'teams.yaml'), 'utf8');
      const teamsParsed = yaml.load(teamsContent);
      for (const teamPath of Object.values(teamsParsed?.teams || {})) {
        const tp = String(teamPath || '').replace(/^~(?=\/|$)/, os.homedir());
        if (tp) registeredTeamPaths.push(tp);
      }
    } catch {}

    try {
        const url = new URL(`${BACKEND_URL}/api/models`);
        url.searchParams.append('currentPath', currentPath);
        if (registeredTeamPaths.length) {
          url.searchParams.append('registered_teams', registeredTeamPaths.join(','));
        }
        log('Fetching models from:', url.toString());

        const response = await fetch(url);

        if (!response.ok) {
            const errorText = await response.text();
            log(`Error fetching models: ${response.status} ${response.statusText} - ${errorText}`);
            backendError = `HTTP error ${response.status}: ${errorText}`;
        } else {
            const data = await response.json();
            log('Received models from backend:', data.models?.length);
            backendModels = data.models || [];
        }
    } catch (err) {
        log('Backend not available:', err.message);
        backendError = err.message;
    }

    const customProviderModels = [];
    try {
      const customProviders = await getCustomProviders();
      for (const [cpName, cpConfig] of Object.entries(customProviders)) {
        const cfg = cpConfig;
        if (!cfg?.base_url) continue;
        let apiKey = process.env[cfg.api_key_var];
        if (!apiKey) apiKey = findApiKeyInShellConfigs(cfg.api_key_var);
        if (!apiKey) {
          log(`[getAvailableModels] No API key for custom provider ${cpName}`);
          continue;
        }
        const cleanUrl = cfg.base_url.replace(/\/+$/, '');
        const modelsUrl = cleanUrl.endsWith('/models') ? cleanUrl : cleanUrl + '/models';
        const headers = { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 8000);
          let cpResponse;
          try {
            cpResponse = await fetch(modelsUrl, { headers, signal: controller.signal });
          } finally {
            clearTimeout(timeoutId);
          }
          if (cpResponse.ok) {
            const cpData = await cpResponse.json();
            const cpModels = (cpData.data || cpData.models || []).map((m) => ({
              value: `${cpName}/${m.id || m.name || m}`,
              display_name: `${m.id || m.name || m} (${cpName})`,
              provider: cpName,
              base_url: cfg.base_url,
              api_key_var: cfg.api_key_var,
              context_length: m.context_length ?? m.max_input_tokens ?? null,
            }));
            customProviderModels.push(...cpModels);
            log(`[getAvailableModels] ${cpName}: fetched ${cpModels.length} models`);
          } else {
            provider_statuses[cpName] = `HTTP ${cpResponse.status}`;
          }
        } catch (cpErr) {
          provider_statuses[cpName] = cpErr.message || String(cpErr);
          log(`[getAvailableModels] ${cpName} model fetch failed:`, cpErr.message);
        }
      }
    } catch (cpErr) {
      log('[getAvailableModels] Error loading custom providers:', cpErr.message);
    }

    // Merge providers the user configured in ~/.incognide/models.yaml. The
    // Python /api/models endpoint derives its list purely from team .ctx/.npc
    // config, so without this the team/ctx model dropdowns never reflect a
    // provider added through the selector.
    const userConfigModels = [];
    try {
      const userModelsRaw = await fsPromises
        .readFile(path.join(INCOGNIDE_HOME, 'models.yaml'), 'utf8')
        .catch(() => null);
      if (userModelsRaw) {
        const parsedUser = yaml.load(userModelsRaw) || {};
        const userProviders = Array.isArray(parsedUser.providers) ? parsedUser.providers : [];
        for (const prov of userProviders) {
          const pKey = String(prov?.name || prov?.provider || '').trim();
          if (!pKey) continue;
          const listed = Array.isArray(prov.models) ? prov.models.filter(Boolean) : [];
          if (listed.length > 0) {
            for (const m of listed) {
              userConfigModels.push({
                value: String(m),
                display_name: `${m} | ${pKey}`,
                provider: pKey,
                base_url: prov.api_url || undefined,
                api_key_var: prov.api_key_var || undefined,
              });
            }
            continue;
          }
          // No explicit models: discover them, but never invent a name.
          try {
            const discovered = await fetchProviderModels({
              provider: pKey,
              baseUrl: prov.api_url,
              apiKeyVar: prov.api_key_var,
            });
            for (const m of (discovered.models || [])) {
              const id = m.id || m.name;
              if (!id) continue;
              userConfigModels.push({
                value: id,
                display_name: `${id} | ${pKey}`,
                provider: pKey,
                base_url: prov.api_url || undefined,
                api_key_var: prov.api_key_var || undefined,
                context_window: m.context_length ?? null,
              });
            }
          } catch (provErr) {
            provider_statuses[pKey] = provErr.message || String(provErr);
            log(`[getAvailableModels] scan failed for user provider ${pKey}:`, provErr.message);
          }
        }
      }
    } catch (userErr) {
      log('[getAvailableModels] Error loading user models.yaml:', userErr.message);
    }

    // Dedupe on (provider, value); backend entries win so team-configured
    // context windows are preserved.
    const allModels = [];
    const seenModelKeys = new Set();
    for (const m of [...backendModels, ...userConfigModels, ...customProviderModels]) {
      if (!m || !m.value) continue;
      const key = `${String(m.provider || '').toLowerCase()}::${m.value}`;
      if (seenModelKeys.has(key)) continue;
      seenModelKeys.add(key);
      allModels.push(m);
    }

    if (backendError) provider_statuses['backend'] = backendError;
    if (allModels.length === 0 && backendError) {
        return { models: [], error: backendError, provider_statuses };
    }

    return { models: allModels, provider_statuses };
  });

  function findApiKeyInShellConfigs(apiKeyVar) {
    const sourceFiles = [
      path.join(os.homedir(), '.incogniderc'),
      path.join(os.homedir(), '.env'),
      path.join(os.homedir(), '.zshrc'),
      path.join(os.homedir(), '.bashrc'),
      path.join(os.homedir(), '.bash_profile'),
    ];
    for (const f of sourceFiles) {
      try {
        const content = fs.readFileSync(f, 'utf-8');
        const match = content.match(new RegExp(`(?:export\\s+)?${apiKeyVar}=(.*)`, 'm'));
        if (match) {
          let val = match[1].trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (val) return val;
        }
      } catch {}
    }
    return null;
  }

  async function _loadRegisteredTeamPaths() {
    let registeredTeams = [];
    try {
      const teamsContent = await fsPromises.readFile(path.join(INCOGNIDE_HOME, 'teams.yaml'), 'utf8');
      const teamsParsed = yaml.load(teamsContent);
      for (const teamPath of Object.values(teamsParsed?.teams || {})) {
        const tp = String(teamPath || '').replace(/^~(?=\/|$)/, os.homedir());
        if (tp) registeredTeams.push(tp);
      }
    } catch {}
    return registeredTeams;
  }

  ipcMain.handle('get-provider-models', async (event, { provider, baseUrl, apiKeyVar, capability, inputModalities }) => {
    const normalizedProvider = (provider || '').toLowerCase();

    // OrcaRouter is a first-class named provider: its catalog is discovered
    // through the shared catalog service, with the capability filter applied
    // here in the main process rather than in any renderer.
    if (normalizedProvider === ORCAROUTER_PROVIDER) {
      const record = await resolveOrcaCredential();
      const apiKey = record && !record.needsReauth ? record.key : null;
      const { apiBase } = describeOrcaRouter(process.env);

      const resolved = await orcarouterCatalogResolve({
        apiBase,
        apiKey,
        capability: capability || ORCA_CAPABILITY.CHAT,
        inputModalities: Array.isArray(inputModalities) ? inputModalities : null,
      });

      return {
        models: resolved.models.map((m) => ({
          id: m.id,
          value: m.id,
          name: m.name || m.id,
          display_name: m.name || m.id,
          provider: ORCAROUTER_PROVIDER,
          context_length: m.context_length,
          architecture: m.architecture,
          supported_endpoint_types: m.supported_endpoint_types,
          reasoning: m.reasoning,
          reasoning_efforts: m.reasoning_efforts,
        })),
        source: resolved.source,
        degraded: resolved.degraded,
        error: resolved.error ? resolved.message || resolved.error : null,
      };
    }

    // Try the provider's own OpenAI-compatible /models endpoint first.
    const direct = await fetchProviderModels({ provider, baseUrl, apiKeyVar });
    if (direct.models && direct.models.length > 0) {
      return direct;
    }

    // Fallback: ask backend for built-in providers.
    try {
      const response = await fetch(`${BACKEND_URL}/api/available_models?currentPath=~`);
      if (response.ok) {
        const data = await response.json();
        const filtered = (data.models || []).filter((m) => {
          const mp = (m.provider || '').toLowerCase();
          return mp === normalizedProvider || mp.startsWith(`${normalizedProvider}_`) || mp.endsWith(`_${normalizedProvider}`);
        });
        return { models: filtered.map((m) => {
          const cleanId = m.value || m.id || (typeof m.name === 'string' ? m.name.split(' | ')[0].trim() : m.name);
          return { id: cleanId, name: cleanId, display_name: m.display_name || cleanId, provider: m.provider, context_window: m.context_window };
        }) };
      }
    } catch {}
    return { models: [], error: direct.error || 'No models found' };
  });

  ipcMain.handle('getAvailableImageModels', async (event, currentPath) => {
    log('[Main Process] getAvailableImageModels called for path:', currentPath);
    if (!currentPath) {
        log('Error: getAvailableImageModels called without currentPath');
        return { models: [], error: 'Current path is required to fetch image models.' };
    }
    try {
        const url = `${BACKEND_URL}/api/image_models?currentPath=${encodeURIComponent(currentPath)}`;
        log('Fetching image models from:', url);

        const response = await fetch(url);

        if (!response.ok) {
            const errorText = await response.text();
            log(`Error fetching image models: ${response.status} ${response.statusText} - ${errorText}`);
            throw new Error(`HTTP error ${response.status}: ${errorText}`);
        }

        const data = await response.json();

        if (!Array.isArray(data.models)) {
            log('Warning: Backend /api/image_models did not return an array for data.models. Initializing as empty array.');
            data.models = [];
        }

        log('Received image models:', data.models?.length);

        return data;
    } catch (err) {
        log('Error in getAvailableImageModels handler:', err);
        return { models: [], error: err.message || 'Failed to fetch image models from backend' };
    }
  });

  ipcMain.handle('generate_images', async (event, { prompt, n, model, provider, attachments, baseFilename='image_gen_', currentPath='~/.incognide/images', workspacePath, width, height, customModelPath }) => {
    currentPath = expandTilde(currentPath);
    log(`[Main Process] Image gen request: n=${n} prompt="${prompt}" model="${model}" provider=${provider}`);

    if (!prompt) return { error: 'Prompt cannot be empty' };
    if (!model || !provider) return { error: 'Image model and provider must be selected.' };

    const needsLocalVenv = provider === 'diffusers' || !!customModelPath;

    if (!needsLocalVenv) {
      try {
        const apiUrl = `${BACKEND_URL}/api/generate_images`;
        const response = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, n, model, provider, attachments, baseFilename, currentPath }),
        });
        if (!response.ok) {
          const errorBody = await response.json().catch(() => ({}));
          return { error: errorBody.error || `HTTP error! status: ${response.status}` };
        }
        const data = await response.json();
        if (data.error) return { error: data.error };
        return { images: data.images, filenames: data.filenames, generation_id: data.generation_id };
      } catch (error) {
        log('Error generating images via backend:', error);
        return { error: error.message || 'Image generation failed' };
      }
    }

    const outputDir = expandTilde(currentPath);

    const python = await resolveWorkspacePython(workspacePath);
    if (!python) {
      return { error: 'No Python environment configured for this workspace. Open Team Management → Python Env and create a venv with diffusers + torch installed.' };
    }

    const payload = {
      prompt,
      n,
      model,
      provider,
      attachments,
      base_filename: baseFilename,
      output_dir: outputDir,
      width,
      height,
      custom_model_path: customModelPath,
    };

    const result = await shellOutImageGen(python, payload);
    if (!result.success) {
      log('Image generation (shell-out) failed:', result.error);
      return { error: result.error };
    }

    const paths = result.paths || [];
    const filenames = paths.map(p => path.basename(p));
    return { images: paths.map(p => `file://${p}`), filenames, generation_id: generateId() };
  });

  ipcMain.handle('deleteMessage', async (_, { conversationId, messageId }) => {
    try {
      const db = new sqlite3.Database(dbPath);

      const deleteMessageQuery = `
        DELETE FROM conversation_history
        WHERE conversation_id = ?
        AND message_id = ?
      `;

      let rowsAffected = 0;
      await new Promise((resolve, reject) => {
        db.run(deleteMessageQuery, [conversationId, messageId], function(err) {
          if (err) {
            reject(err);
          } else {
            rowsAffected = this.changes;
            log(`[DB] Deleted message ${messageId} from conversation ${conversationId}. Rows affected: ${this.changes}`);
            resolve();
          }
        });
      });

      if (rowsAffected > 0) {
        const deleteAttachmentsQuery = 'DELETE FROM message_attachments WHERE message_id = ?';
        await new Promise((resolve) => {
          db.run(deleteAttachmentsQuery, [messageId], function(err) {
            if (err) {
              log(`[DB] Warning: Failed to delete attachments for message ${messageId}:`, err.message);
            }
            resolve();
          });
        });
      }

      db.close();

      return { success: rowsAffected > 0, rowsAffected };
    } catch (err) {
      console.error('Error deleting message:', err);
      return { success: false, error: err.message, rowsAffected: 0 };
    }
  });

  ipcMain.handle('saveMessage', async (_, message) => {
    const query = `
      INSERT OR REPLACE INTO conversation_history
      (message_id, parent_message_id, branch_id, timestamp, role, content, conversation_id, directory_path,
       model, provider, npc, team, reasoning_content, tool_calls, tool_results,
       params, input_tokens, output_tokens, cost, execution_mode,
       device_id, device_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const params = [
      message.message_id,
      message.parent_message_id || null,
      message.branch_id || null,
      message.timestamp,
      message.role,
      message.content,
      message.conversation_id,
      message.directory_path,
      message.model || null,
      message.provider || null,
      message.npc || null,
      message.team || null,
      message.reasoning_content || null,
      message.tool_calls ? JSON.stringify(message.tool_calls) : null,
      message.tool_results ? JSON.stringify(message.tool_results) : null,
      message.params ? JSON.stringify(message.params) : null,
      message.input_tokens || null,
      message.output_tokens || null,
      message.cost || null,
      message.execution_mode,
      message.device_id || null,
      message.device_name || null,
    ];
    const operation = () => new Promise((resolve, reject) => {
      const db = getSharedDb();
      db.run(query, params, function(err) {
        if (err) reject(err);
        else resolve({ lastID: this.lastID, changes: this.changes });
      });
    });
    try {
      await withRetry(operation, 5, 50);
      return { success: true };
    } catch (err) {
      console.error('[saveMessage] Error saving message:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('generative-fill', async (event, params) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/generative_fill`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(params)
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Generative fill failed');
        }

        return await response.json();
    } catch (error) {
        console.error('Generative fill error:', error);
        return { error: error.message };
    }
  });

  const streamAbortControllers = new Map();

  ipcMain.handle('interruptStream', async (event, streamIdToInterrupt) => {
    log(`[Main Process] Received request to interrupt stream: ${streamIdToInterrupt}`);

    let backendAck = false;
    try {
      const response = await fetch(`${BACKEND_URL}/api/interrupt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ streamId: streamIdToInterrupt }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        log(`[Main Process] Backend failed to acknowledge interruption: ${errorText}`);
      } else {
        const result = await response.json();
        log(`[Main Process] Backend response to interruption:`, result.message);
        backendAck = true;
      }
    } catch (error) {
      console.error('[Main Process] Error sending interrupt request to backend:', error);
    } finally {
      const controller = streamAbortControllers.get(streamIdToInterrupt);
      if (controller) {
        try { controller.abort(); } catch {}
        streamAbortControllers.delete(streamIdToInterrupt);
      }
      if (activeStreams.has(streamIdToInterrupt)) {
          const entry = activeStreams.get(streamIdToInterrupt);
          if (entry && entry.stream && typeof entry.stream.destroy === 'function') {
              try { entry.stream.destroy(); } catch (e) {}
          }
          if (entry && entry.sender && !entry.sender.isDestroyed()) {
              try {
                  entry.sender.send('stream-complete', { streamId: streamIdToInterrupt });
              } catch (e) {}
          }
          if (entry && entry.conversationId) activeConversations.delete(entry.conversationId);
          activeStreams.delete(streamIdToInterrupt);
      }
    }

    return { success: true, backendAck };
  });

  ipcMain.handle('permission:respond', async (event, { request_id, decision }) => {
    log(`[Main Process] Permission decision for ${request_id}: ${decision}`);
    try {
      const response = await fetch(`${BACKEND_URL}/api/permission_response`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ request_id, decision }),
      });
      if (!response.ok) {
        const errorText = await response.text();
        return { success: false, error: errorText };
      }
      return { success: true };
    } catch (error) {
      console.error('[Main Process] Error sending permission decision:', error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('wait-for-screenshot', async (event, screenshotPath) => {
    const maxAttempts = 20;
    const delay = 500;

    for (let i = 0; i < maxAttempts; i++) {
      try {
        await fsPromises.access(screenshotPath);
        const stats = await fsPromises.stat(screenshotPath);
        if (stats.size > 0) {
          return true;
        }
      } catch (err) {

      }
      await new Promise(resolve => setTimeout(resolve, delay));
    }
    return false;
  });

  ipcMain.handle('get_attachment_response', async (_, attachmentData, messages) => {
    try {
      const response = await fetch(`${BACKEND_URL}/api/get_attachment_response`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          attachments: attachmentData,
          messages: messages
        }),
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || `HTTP error! status: ${response.status}`);
      }
      return result;
    } catch (err) {
      console.error('Error handling attachment response:', err);
      throw err;
    }
  });

  ipcMain.handle('executeCommandStream', async (event, data) => {
    const currentStreamId = data.streamId || generateId();
    log(`[Main Process] executeCommandStream: Starting stream with ID: ${currentStreamId}`);

    try {
      const customProviders = await getCustomProviders();
      let model = data.model;
      let provider = data.provider;
      let apiUrlOverride = null;
      let apiKeyOverride = null;

      // Check custom_providers.yaml first, then models.yaml
      let providerConfig = customProviders[provider];
      if (!providerConfig) {
        try {
          const userModelsRaw = await fsPromises
            .readFile(path.join(INCOGNIDE_HOME, 'models.yaml'), 'utf8')
            .catch(() => null);
          if (userModelsRaw) {
            const parsedUser = yaml.load(userModelsRaw) || {};
            const userProviders = Array.isArray(parsedUser.providers) ? parsedUser.providers : [];
            const match = userProviders.find(p => String(p?.name || p?.provider || '').trim().toLowerCase() === String(provider || '').trim().toLowerCase());
            if (match) {
              providerConfig = {
                base_url: match.api_url || match.base_url,
                api_key: match.api_key,
                api_key_var: match.api_key_var,
              };
            }
          }
        } catch (e) {
          log('[Main Process] Error checking models.yaml for provider config:', e.message);
        }
      }

      if (providerConfig) {
        let apiKey = providerConfig.api_key;
        if (!apiKey && providerConfig.api_key_var) {
          apiKey = process.env[providerConfig.api_key_var] || findApiKeyInShellConfigs(providerConfig.api_key_var);
        }
        apiUrlOverride = providerConfig.base_url || providerConfig.api_url || null;
        apiKeyOverride = apiKey || 'not-needed';
        // Strip provider prefix from model value if present
        const prefix = `${data.provider}/`;
        if (model && model.startsWith(prefix)) {
          model = model.slice(prefix.length);
        }
        log(`[Main Process] Provider '${data.provider}' resolved to endpoint: ${apiUrlOverride}`);
      } else if (data.api_url) {
        apiUrlOverride = data.api_url;
        apiKeyOverride = data.api_key || 'not-needed';
      } else if (provider === 'llamacpp') {
        apiUrlOverride = 'http://localhost:9931/v1';
        apiKeyOverride = 'not-needed';
        const prefix = `${data.provider}/`;
        if (model && model.startsWith(prefix)) {
          model = model.slice(prefix.length);
        }
        log(`[Main Process] llamacpp defaulting to endpoint: ${apiUrlOverride}`);
      }

      // OrcaRouter is a first-class provider, resolved from the single
      // credential seam rather than from a custom-provider entry. Both the
      // pasted-key adapter and the PKCE adapter land in the same store, so this
      // path does not care which one was used.
      if ((provider || '').toLowerCase() === ORCAROUTER_PROVIDER) {
        const record = await resolveOrcaCredential();

        if (!record || !record.key) {
          // Not signed in: return the actionable message instead of issuing an
          // unauthenticated request that would surface a bare 401 downstream.
          event.sender.send('stream-error', {
            streamId: currentStreamId,
            error: 'OrcaRouter is not connected. Add an API key or sign in with OrcaRouter.',
          });
          return { error: 'OrcaRouter is not connected.', streamId: currentStreamId };
        }

        if (record.needsReauth) {
          event.sender.send('stream-error', {
            streamId: currentStreamId,
            error: 'Your OrcaRouter credential was revoked or rejected. Reconnect to continue.',
          });
          return { error: 'OrcaRouter credential requires reauthentication.', streamId: currentStreamId };
        }

        apiKeyOverride = record.key;
        apiUrlOverride = describeOrcaRouter(process.env).apiBase;
        // OrcaRouter keeps the vendor/model namespace verbatim; only the
        // `orcarouter/` provider prefix added by the selector is removed.
        const orcaPrefix = `${data.provider}/`;
        if (model && model.startsWith(orcaPrefix)) {
          model = model.slice(orcaPrefix.length);
        }
        log(`[Main Process] OrcaRouter resolved to ${apiUrlOverride} (credential source: ${record.source})`);
      }

      // Load registered teams from frontend config to pass to backend
      let registeredTeams = [];
      try {
        const teamsContent = await fsPromises.readFile(path.join(INCOGNIDE_HOME, 'teams.yaml'), 'utf8');
        const teamsParsed = yaml.load(teamsContent);
        for (const teamPath of Object.values(teamsParsed?.teams || {})) {
          const tp = String(teamPath || '').replace(/^~(?=\/|$)/, os.homedir());
          if (tp) registeredTeams.push(tp);
        }
      } catch {}

      // Include the project team for the current workspace so the backend can resolve project NPCs
      if (data.currentPath) {
        const projectTeamPath = path.resolve(data.currentPath, 'npc_team');
        try {
          await fsPromises.access(projectTeamPath);
          if (!registeredTeams.includes(projectTeamPath)) {
            registeredTeams.unshift(projectTeamPath);
          }
        } catch {}
      }

      // Load conversation history from local DB to pass explicitly to backend
      let conversationMessages = [];
      if (data.conversationId) {
        try {
          const msgRows = await new Promise((resolve, reject) => {
            const db = new sqlite3.Database(dbPath);
            const query = `
              SELECT id, message_id, parent_message_id, role, content, timestamp, tool_calls, tool_results,
                     model, provider, npc, input_tokens, output_tokens, cost, execution_mode
              FROM conversation_history
              WHERE conversation_id = ?
              ORDER BY timestamp ASC, id ASC
            `;
            db.all(query, [data.conversationId], (err, rows) => {
              db.close();
              if (err) reject(err);
              else resolve(rows || []);
            });
          });

          conversationMessages = msgRows.map(row => {
            const msg = {
              id: row.message_id,
              rowId: row.id,
              parent_message_id: row.parent_message_id,
              role: row.role,
              content: row.content,
              timestamp: row.timestamp,
              model: row.model,
              provider: row.provider,
              npc: row.npc,
              input_tokens: row.input_tokens,
              output_tokens: row.output_tokens,
              cost: row.cost ? parseFloat(row.cost) : 0,
              executionMode: row.execution_mode,
            };

            if (row.role === 'tool' && row.content) {
              try {
                const parsed = JSON.parse(row.content);
                if (parsed && typeof parsed === 'object') {
                  if (parsed.tool_call_id !== undefined) msg.tool_call_id = parsed.tool_call_id;
                  if (parsed.tool_name !== undefined) msg.name = parsed.tool_name;
                  if (parsed.content !== undefined) msg.content = parsed.content;
                }
              } catch (e) {}
            }

            if (row.tool_calls) {
              try {
                const raw = JSON.parse(row.tool_calls);
                if (Array.isArray(raw)) {
                  msg.tool_calls = raw.map(tc => {
                    if (tc && typeof tc === 'object' && tc.function && typeof tc.function === 'object') {
                      return tc;
                    }
                    return {
                      id: tc.id || '',
                      type: 'function',
                      function: {
                        name: tc.function_name || '',
                        arguments: tc.arguments || '{}',
                      },
                    };
                  });
                }
              } catch (e) {}
            }

            return msg;
          });
        } catch (loadErr) {
          console.error('[Main Process] Error loading conversation messages:', loadErr);
        }
        // If the conversation has been compressed, the model sees only the
        // latest summary and messages that descend from it via parent_message_id.
        if (data.conversationId) {
          try {
            conversationMessages = applyCompression(conversationMessages);
          } catch (compErr) {
            console.error('[Compression] Failed to apply compression:', compErr);
          }
        }
      }

      const commandstr = data.commandstr || '';

      const payload = {
        streamId: currentStreamId,
        commandstr,
        currentPath: data.currentPath,
        conversationId: data.conversationId,
        ...(data.windowId ? { windowId: data.windowId } : {}),
        ...(Array.isArray(data.paneSnapshot) ? { paneSnapshot: data.paneSnapshot } : {}),
        ...(model ? { model } : {}),
        ...(provider ? { provider } : {}),
        npc: data.npc,
        npcSource: data.npcSource || 'global',
        attachments: data.attachments || [],
        executionMode: data.executionMode || 'chat',
        isResend: data.isRerun || false,
        jinxes: data.jinxes || [],
        tools: data.tools || [],
        ...(Array.isArray(data.mcpServerPaths) ? { mcpServerPaths: data.mcpServerPaths.filter(p => p && p !== '__npc__') } : {}),
        ...(Array.isArray(data.selectedMcpTools) ? { selectedMcpTools: data.selectedMcpTools } : {}),
        registered_teams: registeredTeams,
        messages: conversationMessages,
        __debug_registered_teams: registeredTeams,

        userMessageId: data.userMessageId,
        assistantMessageId: data.assistantMessageId,

        temperature: data.temperature,
        top_p: data.top_p,
        top_k: data.top_k,
        max_tokens: data.max_tokens,

        disableThinking: data.disableThinking || false,
        maxAgentIterations: data.maxAgentIterations,
        customProviders,
        extractMemories: data.extractMemories !== false,
      };

      try {
        const shouldExtract = await ctx.getEffectiveExtractMemories?.(data.currentPath);
        if (shouldExtract !== undefined) {
          payload.extractMemories = data.extractMemories === false ? false : shouldExtract;
        }
      } catch (err) {
        log('[Chat] Could not read index location extract setting:', err.message);
      }

      if (apiUrlOverride) {
        payload.api_url = apiUrlOverride;
        payload.api_key = apiKeyOverride;
      }

      const controller = new AbortController();
      streamAbortControllers.set(currentStreamId, controller);
      try {
        const response = await fetch(`${BACKEND_URL}/api/stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        log(`[Main Process] Backend response status for streamId ${currentStreamId}: ${response.status}`);
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`HTTP error! Status: ${response.status}. Body: ${errorText}`);
        }

        const stream = response.body;
        if (!stream) {
          streamAbortControllers.delete(currentStreamId);
          event.sender.send('stream-error', { streamId: currentStreamId, error: 'Backend returned no stream data.' });
          return { error: 'Backend returned no stream data.', streamId: currentStreamId };
        }

        activeStreams.set(currentStreamId, {
          stream,
          sender: event.sender,
          conversationId: data.conversationId || null,
          windowId: data.windowId || null,
          assistantMessageId: data.assistantMessageId || null,
          buffer: [],
          pendingCompletion: null,
          disconnectedAt: null,
        });
        ensureSenderCleanup(event.sender);
        if (data.conversationId) activeConversations.set(data.conversationId, currentStreamId);

        (function(capturedStreamId) {
          const removeEntry = () => {
            const e = activeStreams.get(capturedStreamId);
            if (e && e.conversationId) activeConversations.delete(e.conversationId);
            activeStreams.delete(capturedStreamId);
            streamAbortControllers.delete(capturedStreamId);
          };

          const liveSender = () => {
            const e = activeStreams.get(capturedStreamId);
            return e && e.sender && !e.sender.isDestroyed() ? e.sender : null;
          };

          stream.on('data', (chunk) => {
            const e = activeStreams.get(capturedStreamId);
            if (!e) return;
            const sender = e.sender && !e.sender.isDestroyed() ? e.sender : null;
            if (!sender) {
              // Renderer gone (reload / pane closed) but backend still generating.
              // Buffer for re-attach instead of killing the backend pipe.
              if (!e.disconnectedAt) e.disconnectedAt = Date.now();
              e.buffer.push(chunk.toString());
              if (e.buffer.length > STREAM_BUFFER_CAP) {
                e.buffer.shift();
                log(`[Main Process] Stream ${capturedStreamId} buffer capped at ${STREAM_BUFFER_CAP} (overflow dropping oldest).`);
              }
              return;
            }
            e.disconnectedAt = null;
            try {
              sender.send('stream-data', {
                streamId: capturedStreamId,
                chunk: chunk.toString()
              });
            } catch {
              // Renderer started reloading mid-send; detach and buffer this chunk.
              e.sender = null;
              if (!e.disconnectedAt) e.disconnectedAt = Date.now();
              e.buffer.push(chunk.toString());
              if (e.buffer.length > STREAM_BUFFER_CAP) {
                e.buffer.shift();
                log(`[Main Process] Stream ${capturedStreamId} buffer capped at ${STREAM_BUFFER_CAP} (overflow dropping oldest).`);
              }
            }
          });

          let streamCompleteSent = false;
          const sendStreamComplete = () => {
            if (streamCompleteSent) return;
            streamCompleteSent = true;
            const sender = liveSender();
            if (sender) {
              sender.send('stream-complete', { streamId: capturedStreamId });
              removeEntry();
            } else {
              // No live renderer: keep the entry so a later re-attach can deliver completion.
              const e = activeStreams.get(capturedStreamId);
              if (e) e.pendingCompletion = { type: 'complete' };
              log(`[Main Process] Stream ${capturedStreamId} ended while renderer disconnected; holding for re-attach.`);
            }
          };

          stream.on('end', () => {
            log(`[Main Process] Stream ${capturedStreamId} ended from backend.`);
            sendStreamComplete();
          });

          stream.on('close', () => {
            if (activeStreams.has(capturedStreamId)) {
              log(`[Main Process] Stream ${capturedStreamId} closed without end.`);
              sendStreamComplete();
            }
          });

          stream.on('error', (err) => {
            log(`[Main Process] Stream ${capturedStreamId} error:`, err.message);
            const sender = liveSender();
            if (sender) {
              const categorized = categorizeBackendError(err);
              sender.send('stream-error', {
                streamId: capturedStreamId,
                error: categorized.userMessage,
                category: categorized.category,
                suggestion: categorized.suggestion,
                original: categorized.original,
              });
              removeEntry();
            } else {
              const e = activeStreams.get(capturedStreamId);
              if (e) {
                const categorized = categorizeBackendError(err);
                e.pendingCompletion = {
                  type: 'error',
                  error: categorized.userMessage,
                  category: categorized.category,
                  suggestion: categorized.suggestion,
                  original: categorized.original,
                };
              }
              log(`[Main Process] Stream ${capturedStreamId} errored while renderer disconnected; holding for re-attach.`);
            }
          });
        })(currentStreamId);

        return { streamId: currentStreamId };
      } catch (err) {
        log(`[Main Process] Error setting up stream ${currentStreamId}:`, err.message);
        streamAbortControllers.delete(currentStreamId);
        const categorized = categorizeBackendError(err);
        if (event.sender && !event.sender.isDestroyed()) {
            event.sender.send('stream-error', {
              streamId: currentStreamId,
              error: categorized.userMessage,
              category: categorized.category,
              suggestion: categorized.suggestion,
              original: categorized.original,
            });
        }
        return { error: categorized.userMessage, streamId: currentStreamId };
      }
    } catch (outerErr) {
      log(`[Main Process] Unhandled stream setup error:`, outerErr.message);
    }
  });

  // Re-attach step 1: a reloaded renderer asks "is a stream still running for this
  // conversation?" Returns the streamId + assistantMessageId so the renderer can
  // re-register its streamId->pane mapping and re-mark the rehydrated message streaming.
  // Does NOT swap the sender yet — keeps buffering so live chunks don't race the mapping.
  ipcMain.handle('attachActiveStream', async (event, conversationId) => {
    if (!conversationId) return { active: false };
    const streamId = activeConversations.get(conversationId);
    if (!streamId) return { active: false };
    const entry = activeStreams.get(streamId);
    if (!entry) {
      activeConversations.delete(conversationId);
      return { active: false };
    }
    return {
      active: true,
      streamId,
      assistantMessageId: entry.assistantMessageId || null,
    };
  });

  // Re-attach step 2: the renderer has registered the streamId->pane mapping and marked
  // the message streaming, so it is now safe to deliver. Swap the sender to the new
  // renderer, drain the disconnect buffer as stream-data events, then forward any
  // pending completion/error.
  ipcMain.handle('resumeStreamDrain', async (event, streamId) => {
    const entry = activeStreams.get(streamId);
    if (!entry) return { ok: false };
    if (event.sender.isDestroyed()) return { ok: false };
    entry.sender = event.sender;
    entry.disconnectedAt = null;
    ensureSenderCleanup(event.sender);

    // Drain buffered chunks (post-disconnect output) through the normal stream-data path.
    if (entry.buffer && entry.buffer.length) {
      for (const chunk of entry.buffer) {
        if (entry.sender.isDestroyed()) break;
        entry.sender.send('stream-data', { streamId, chunk });
      }
      entry.buffer = [];
    }

    // If the backend already finished/errored while we were disconnected, deliver it now.
    if (entry.pendingCompletion) {
      const pc = entry.pendingCompletion;
      entry.pendingCompletion = null;
      if (!entry.sender.isDestroyed()) {
        if (pc.type === 'complete') {
          entry.sender.send('stream-complete', { streamId });
        } else if (pc.type === 'error') {
          entry.sender.send('stream-error', {
            streamId,
            error: pc.error,
            category: pc.category,
            suggestion: pc.suggestion,
            original: pc.original,
          });
        }
      }
      if (entry.conversationId) activeConversations.delete(entry.conversationId);
      activeStreams.delete(streamId);
    }
    return { ok: true };
  });

  ipcMain.handle('executeCommand', async (event, data) => {
    const currentStreamId = generateId();
    log(`[Main Process] executeCommand: Starting. streamId: ${currentStreamId}`);

    try {
        const apiUrl = `${BACKEND_URL}/api/execute`;
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                commandstr: data.commandstr,
                currentPath: data.currentPath,
                conversationId: data.conversationId,
                model: data.model,
                provider: data.provider,
                npc: data.npc,
                npcSource: data.npcSource || 'global',
                attachments: data.attachments || []
            })
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`HTTP error! Status: ${response.status}. Body: ${errorText}`);
        }

        const stream = response.body;
        if (!stream) {
            throw new Error('Backend returned no stream data.');
        }

        activeStreams.set(currentStreamId, { stream, eventSender: event.sender });
        ensureSenderCleanup(event.sender);

        stream.on('data', (chunk) => {
            if (event.sender.isDestroyed()) {
                stream.destroy();
                activeStreams.delete(currentStreamId);
                return;
            }
            event.sender.send('stream-data', {
                streamId: currentStreamId,
                chunk: chunk.toString()
            });
        });

        let streamCompleteSent2 = false;
        const sendStreamComplete2 = () => {
          if (streamCompleteSent2) return;
          streamCompleteSent2 = true;
          if (!event.sender.isDestroyed()) {
            event.sender.send('stream-complete', { streamId: currentStreamId });
          }
          activeStreams.delete(currentStreamId);
        };

        stream.on('end', () => {
            sendStreamComplete2();
        });

        stream.on('close', () => {
            if (activeStreams.has(currentStreamId)) {
                sendStreamComplete2();
            }
        });

        stream.on('error', (err) => {
            if (!event.sender.isDestroyed()) {
                const categorized = categorizeBackendError(err);
                event.sender.send('stream-error', {
                    streamId: currentStreamId,
                    error: categorized.userMessage,
                    category: categorized.category,
                    suggestion: categorized.suggestion,
                    original: categorized.original,
                });
            }
            activeStreams.delete(currentStreamId);
        });

        return { streamId: currentStreamId };

    } catch (err) {
        const categorized = categorizeBackendError(err);
        if (event.sender && !event.sender.isDestroyed()) {
            event.sender.send('stream-error', {
                streamId: currentStreamId,
                error: categorized.userMessage,
                category: categorized.category,
                suggestion: categorized.suggestion,
                original: categorized.original,
            });
        }
        return { error: categorized.userMessage, streamId: currentStreamId };
    }
  });

  ipcMain.handle('get-attachment', async (event, attachmentId) => {
    const response = await fetch(`${BACKEND_URL}/api/attachment/${attachmentId}`);
    return response.json();
  });

  ipcMain.handle('get-message-attachments', async (event, messageId) => {
    const response = await fetch(`${BACKEND_URL}/api/attachments/${messageId}`);
    return response.json();
  });

  ipcMain.handle('get-usage-stats', async () => {
    console.log('[IPC] get-usage-stats handler STARTED');
    try {
      const conversationQuery = `SELECT COUNT(DISTINCT conversation_id) as total FROM conversation_history;`;
      const messagesQuery = `SELECT COUNT(*) as total FROM conversation_history WHERE role = 'user' OR role = 'assistant';`;
      const modelsQuery = `SELECT model, COUNT(*) as count FROM conversation_history WHERE model IS NOT NULL AND model != '' GROUP BY model ORDER BY count DESC LIMIT 5;`;
      const npcsQuery = `SELECT npc, COUNT(*) as count FROM conversation_history WHERE npc IS NOT NULL AND npc != '' GROUP BY npc ORDER BY count DESC LIMIT 5;`;

      const [convResult] = await dbQuery(conversationQuery);
      const [msgResult] = await dbQuery(messagesQuery);
      const topModels = await dbQuery(modelsQuery);
      const topNPCs = await dbQuery(npcsQuery);

      console.log('[IPC] get-usage-stats returning:', {
        totalConversations: convResult?.total || 0,
        totalMessages: msgResult?.total || 0,
        topModels,
        topNPCs
      });

      return {
        stats: {
          totalConversations: convResult?.total || 0,
          totalMessages: msgResult?.total || 0,
          topModels,
          topNPCs
        },
        error: null
      };
    } catch (err) {
      console.error('[IPC] get-usage-stats ERROR:', err);
      return { stats: null, error: err.message };
    }
  });

  ipcMain.handle('getActivityData', async (event, { period }) => {
    try {
      let dateModifier = '-30 days';
      if (period === '7d') dateModifier = '-7 days';
      if (period === '90d') dateModifier = '-90 days';

      const query = `
        SELECT
          strftime('%Y-%m-%d', timestamp) as date,
          COUNT(*) as count
        FROM conversation_history
        WHERE timestamp >= strftime('%Y-%m-%d %H:%M:%S', 'now', ?)
        GROUP BY date
        ORDER BY date ASC;
      `;

      const rows = await dbQuery(query, [dateModifier]);
      return { data: rows, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  });

  ipcMain.handle('getHistogramData', async () => {
    try {
      const query = `
        SELECT
          CASE
            WHEN LENGTH(content) BETWEEN 0 AND 50 THEN '0-50'
            WHEN LENGTH(content) BETWEEN 51 AND 200 THEN '51-200'
            WHEN LENGTH(content) BETWEEN 201 AND 500 THEN '201-500'
            WHEN LENGTH(content) BETWEEN 501 AND 1000 THEN '501-1000'
            ELSE '1000+'
          END as bin,
          COUNT(*) as count
        FROM conversation_history
        WHERE role = 'user' OR role = 'assistant'
        GROUP BY bin
        ORDER BY MIN(LENGTH(content));
      `;
      const rows = await dbQuery(query);
      return { data: rows, error: null };
    } catch (err) {
      return { data: null, error: err.message };
    }
  });

  ipcMain.handle('getConversations', async (_, path_) => {
    try {
      try {
        await fsPromises.access(path_);
      } catch (err) {
        console.error('Directory does not exist or is not accessible:', path_);
        return { conversations: [], error: 'Directory not accessible' };
      }

      const normalizedPath = path_.replace(/\\/g, '/').replace(/\/+$/, '');

      const rows = await new Promise((resolve, reject) => {
        const db = new sqlite3.Database(dbPath);
        const query = `
          SELECT
            conversation_id as id,
            MIN(timestamp) as timestamp,
            MAX(timestamp) as last_message_timestamp,
            (SELECT content FROM conversation_history AS c2 WHERE c2.conversation_id = conversation_history.conversation_id AND c2.role = 'user' ORDER BY timestamp DESC, id DESC LIMIT 1) as preview,
            GROUP_CONCAT(DISTINCT CASE WHEN npc IS NOT NULL AND npc != '' THEN npc END) as npcs,
            GROUP_CONCAT(DISTINCT CASE WHEN model IS NOT NULL AND model != '' THEN model END) as models,
            GROUP_CONCAT(DISTINCT CASE WHEN provider IS NOT NULL AND provider != '' THEN provider END) as providers,
            (SELECT npc FROM conversation_history AS c2 WHERE c2.conversation_id = conversation_history.conversation_id AND c2.npc IS NOT NULL AND c2.npc != '' ORDER BY timestamp DESC, id DESC LIMIT 1) as npc,
            (SELECT model FROM conversation_history AS c2 WHERE c2.conversation_id = conversation_history.conversation_id AND c2.model IS NOT NULL AND c2.model != '' ORDER BY timestamp DESC, id DESC LIMIT 1) as model,
            (SELECT provider FROM conversation_history AS c2 WHERE c2.conversation_id = conversation_history.conversation_id AND c2.provider IS NOT NULL AND c2.provider != '' ORDER BY timestamp DESC, id DESC LIMIT 1) as provider,
            MAX(execution_mode) as execution_mode,
            MAX(CASE WHEN tool_calls IS NOT NULL AND tool_calls != '' AND tool_calls != '[]' THEN 1 ELSE 0 END) as has_tool_calls
          FROM conversation_history
          WHERE REPLACE(RTRIM(directory_path, '/\\'), '\\', '/') = ?
          GROUP BY conversation_id
          ORDER BY MAX(timestamp) DESC
        `;
        db.all(query, [normalizedPath], (err, rows) => {
          db.close();
          if (err) reject(err);
          else resolve(rows || []);
        });
      });

      const conversations = rows.map(row => ({
        id: row.id,
        timestamp: row.timestamp,
        last_message_timestamp: row.last_message_timestamp,
        preview: row.preview && row.preview.length > 100 ? row.preview.slice(0, 100) + '...' : row.preview,
        npcs: (row.npcs || '').split(',').filter(Boolean),
        models: (row.models || '').split(',').filter(Boolean),
        providers: (row.providers || '').split(',').filter(Boolean),
        execution_mode: row.execution_mode || (row.has_tool_calls ? 'tool_agent' : 'chat'),
        npc: row.npc || (row.npcs || '').split(',')[0] || '',
        model: row.model || (row.models || '').split(',')[0] || '',
        provider: row.provider || (row.providers || '').split(',')[0] || '',
      }));

      return { conversations, error: null };
    } catch (err) {
      console.error('Error getting conversations:', err);
      return {
        error: err.message,
        conversations: []
      };
    }
  });

  ipcMain.handle('checkServerConnection', async () => {
    try {
      const response = await fetch(`${BACKEND_URL}/api/status`);
      if (!response.ok) return { error: 'Server not responding properly' };
      return await response.json();
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('getConversationsInDirectory', async (_, directoryPath) => {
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
      db.all(query, [directoryPath], (err, rows) => {
        db.close();
        if (err) reject(err);
        else resolve(rows);
      });
    });
  });

  ipcMain.handle('getConversationMessages', async (_, conversationId) => {
    return new Promise((resolve, reject) => {
      const db = getSharedDb();
      const query = `
        SELECT
            ch.id,
            ch.message_id,
            ch.parent_message_id,
            ch.timestamp,
            ch.role,
            ch.content,
            ch.conversation_id,
            ch.directory_path,
            ch.model,
            ch.provider,
            ch.npc,
            ch.team,
            ch.reasoning_content,
            ch.tool_calls,
            ch.tool_results,
            ch.input_tokens,
            ch.output_tokens,
            ch.cost,
            json_group_array(
                json_object(
                    'id', ma.id,
                    'name', ma.attachment_name,
                    'path', ma.file_path,
                    'type', ma.attachment_type,
                    'size', ma.attachment_size,
                    'timestamp', ma.upload_timestamp
                )
            ) FILTER (WHERE ma.id IS NOT NULL) AS attachments_json
        FROM
            conversation_history ch
        LEFT JOIN
            message_attachments ma ON ch.message_id = ma.message_id
        WHERE
            ch.conversation_id = ?
        GROUP BY
            ch.id
        ORDER BY
            ch.timestamp ASC, ch.id ASC;
      `;

      db.all(query, [conversationId], async (err, rows) => {
        if (err) {
            return reject(err);
        }

        const messages = rows.map(row => {
            let attachments = [];
            if (row.attachments_json) {
                try {
                    const parsedAttachments = JSON.parse(row.attachments_json);
                    attachments = parsedAttachments.filter(att => att && att.id !== null);
                } catch (e) {
                    attachments = [];
                }
            }

            let content = row.content;
            if (typeof content === 'string' && content.startsWith('[')) {
                try {
                    content = JSON.parse(content);
                } catch (e) {

                }
            }

            let toolCalls = null;
            let toolResults = null;
            if (row.tool_calls) {
                try {
                    toolCalls = JSON.parse(row.tool_calls);
                } catch (e) {}
            }
            if (row.tool_results) {
                try {
                    toolResults = JSON.parse(row.tool_results);
                } catch (e) {}
            }
            // Normalize reloaded tool calls so the UI always has a valid shape.
            if (Array.isArray(toolCalls)) {
                const resultById = new Map();
                if (Array.isArray(toolResults)) {
                    for (const tr of toolResults) {
                        if (tr?.tool_call_id) {
                            resultById.set(tr.tool_call_id, tr.content || tr.result || '');
                        }
                    }
                }
                toolCalls = toolCalls.map((tc) => {
                    if (!tc || typeof tc !== 'object') {
                        return { id: '', type: 'function', function: { name: 'unknown', arguments: '{}' }, status: 'complete', result_preview: '' };
                    }
                    const name = tc.function?.name || tc.function_name || tc.name || 'unknown';
                    let args = tc.function?.arguments;
                    if (args === undefined || args === null) {
                        args = tc.arguments || tc.args || '{}';
                    }
                    if (typeof args === 'object') {
                        args = JSON.stringify(args);
                    }
                    const id = tc.id || '';
                    let status = tc.status;
                    let result_preview = tc.result_preview || tc.result || tc.error || resultById.get(id) || '';
                    // A reloaded conversation is no longer streaming, so any call
                    // still marked running was orphaned. Mark it errored unless we
                    // have explicit evidence it completed.
                    if (status === 'running') {
                        status = 'error';
                        if (!result_preview) result_preview = 'Stream ended before tool reported a result';
                    } else if (!status || (status !== 'complete' && status !== 'error')) {
                        status = resultById.has(id) ? 'complete' : 'complete';
                    }
                    return {
                        id,
                        type: tc.type || 'function',
                        function: { name, arguments: args },
                        status,
                        result_preview
                    };
                });
            }

            const newRow = {
                ...row,
                attachments,
                content,
                reasoningContent: row.reasoning_content,
                toolCalls,
                toolResults,
                input_tokens: row.input_tokens || 0,
                output_tokens: row.output_tokens || 0,
                cost: row.cost ? parseFloat(row.cost) : null,
                contentParts: null,
            };
            delete newRow.attachments_json;
            delete newRow.reasoning_content;
            delete newRow.tool_calls;
            delete newRow.tool_results;
            return newRow;
        });

        resolve(messages);
      });
    });
  });

  // -------------------------------------------------------- compression IPC

  ipcMain.handle('compressConversation', async (_, opts = {}) => {
    const { conversationId, currentPath, model, provider, npc, instructions, executionMode } = opts;
    if (!conversationId) return { error: 'conversationId is required' };

    try {
      const rows = await new Promise((resolve, reject) => {
        const db = getSharedDb();
        db.all(
          `SELECT id, message_id, parent_message_id, role, content, timestamp
           FROM conversation_history
           WHERE conversation_id = ?
           ORDER BY id ASC`,
          [conversationId],
          (e, r) => { e ? reject(e) : resolve(r || []); }
        );
      });

      // If a compression summary already exists, only summarize messages after it.
      let afterSummary = rows;
      const latestSummary = rows.filter((r) => r.role === 'user' && r.parent_message_id).pop();
      if (latestSummary) {
        afterSummary = rows.filter((r) => r.id > latestSummary.id);
      }

      const toCompress = afterSummary.filter((r) => r.role === 'user' || r.role === 'assistant');
      if (toCompress.length === 0) {
        return { success: true, messagesCompressed: 0, summary: '', summaryMessageId: null };
      }

      const parentMessageId = toCompress[toCompress.length - 1].message_id;

      const messagesForBreathe = toCompress.map((m) => ({
        role: m.role,
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
      }));

      let summary = '';
      try {
        const resp = await fetch(`${BACKEND_URL}/api/conversation/compress`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Current-Path': currentPath || os.homedir(),
          },
          body: JSON.stringify({
            messages: messagesForBreathe,
            ...(model ? { model } : {}),
            ...(provider ? { provider } : {}),
            ...(npc ? { npc } : {}),
            ...(currentPath ? { currentPath } : {}),
            ...(instructions ? { context: instructions } : {}),
          }),
          signal: AbortSignal.timeout(180000),
        });
        if (!resp.ok) {
          const t = await resp.text();
          return { error: `Summarization failed: HTTP ${resp.status} ${String(t).slice(0, 200)}` };
        }
        const data = await resp.json();
        summary = data?.output || data?.messages?.[0]?.content || '';
      } catch (e) {
        return { error: `Summarization failed: ${e.message}` };
      }

      if (!summary.trim()) return { error: 'Summarization returned empty output.' };

      // Remove any previous compression summary rows for this conversation.
      await new Promise((resolve, reject) => {
        const db = getSharedDb();
        db.run(
          `DELETE FROM conversation_history WHERE conversation_id = ? AND role = 'user' AND parent_message_id IS NOT NULL`,
          [conversationId],
          (e) => { e ? reject(e) : resolve(); }
        );
      });

      const summaryMessageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
      const asText = (c) => (typeof c === 'string' ? c : JSON.stringify(c));
      const tokensBefore = toCompress.reduce(
        (n, m) => n + Math.ceil(asText(m.content).length / 4), 0);
      const tokensAfter = Math.ceil(summary.length / 4);

      await new Promise((resolve, reject) => {
        const db = getSharedDb();
        db.run(
          `INSERT INTO conversation_history
             (message_id, parent_message_id, role, content, conversation_id, directory_path, model, provider, npc,
              execution_mode, input_tokens, output_tokens, cost, timestamp)
           VALUES (?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, ?)`,
          [summaryMessageId, parentMessageId, summary, conversationId, currentPath || null, model || null, provider || null, npc || null, executionMode || 'chat', new Date().toISOString()],
          (e) => { e ? reject(e) : resolve(); }
        );
      });

      return {
        success: true,
        summary,
        summaryMessageId,
        parentMessageId,
        messagesCompressed: toCompress.length,
        tokensBefore,
        tokensAfter,
      };
    } catch (e) {
      return { error: `Compression failed: ${e.message}` };
    }
  });

  ipcMain.handle('getDefaultConfig', () => {

    console.log('CONFIG:', DEFAULT_CONFIG);
    return DEFAULT_CONFIG;

  });

  ipcMain.handle('getProjectCtx', async (_, currentPath) => {
    const yaml = require('js-yaml');
    let result = { model: null, provider: null, npc: null };

    const rcEnv = parseIncogniderc();

    try {
      const npcTeamDir = path.join(currentPath, 'npc_team');
      if (fs.existsSync(npcTeamDir)) {
        const ctxFiles = fs.readdirSync(npcTeamDir).filter(f => f.endsWith('.ctx'));
        if (ctxFiles.length > 0) {
          const ctxData = yaml.load(fs.readFileSync(path.join(npcTeamDir, ctxFiles[0]), 'utf-8')) || {};
          if (ctxData.model) result.model = ctxData.model;
          if (ctxData.provider) result.provider = ctxData.provider;
          if (ctxData.npc) result.npc = ctxData.npc;
        }
      }
    } catch (e) {
      console.log('Error reading project ctx:', e.message);
    }

    if (!result.model) {
      try {
        const globalCtx = path.join(os.homedir(), '.incognide', 'npc_team', 'incognide.ctx');
        if (fs.existsSync(globalCtx)) {
          const ctxData = yaml.load(fs.readFileSync(globalCtx, 'utf-8')) || {};
          if (ctxData.model) result.model = ctxData.model;
          if (ctxData.provider) result.provider = ctxData.provider;
          if (ctxData.npc) result.npc = ctxData.npc;
        }
      } catch (e) {
        console.log('Error reading global ctx:', e.message);
      }
    }

    if (!result.model) {
      result.model = process.env.INCOGNIDE_CHAT_MODEL || rcEnv.INCOGNIDE_CHAT_MODEL || null;
    }
    if (!result.provider) {
      result.provider = process.env.INCOGNIDE_CHAT_PROVIDER || rcEnv.INCOGNIDE_CHAT_PROVIDER || null;
    }

    console.log('getProjectCtx result:', result);
    return JSON.parse(JSON.stringify(result));
  });

  ipcMain.handle('getWorkingDirectory', () => {

    return DEFAULT_CONFIG.baseDir;
  });

  ipcMain.handle('setWorkingDirectory', async (_, dir) => {

    try {
      const normalizedDir = path.normalize(dir);
      const baseDir = DEFAULT_CONFIG.baseDir;
      if (!normalizedDir.startsWith(baseDir)) {
        console.log('Attempted to access directory above base:', normalizedDir);
        return baseDir;
      }
      await fsPromises.access(normalizedDir);
      return normalizedDir;
    } catch (err) {
      console.error('Error in setWorkingDirectory:', err);
      throw err;
    }
  });

  ipcMain.handle('text-predict', async (event, data) => {
    const currentStreamId = data.streamId || generateId();
    log(`[Main] text-predict: Starting stream ${currentStreamId}`);

    try {
      const apiUrl = `${BACKEND_URL}/api/text_predict`;

      const payload = {
        streamId: currentStreamId,
        text_content: data.text_content,
        cursor_position: data.cursor_position,
        currentPath: data.currentPath,
        model: data.model,
        provider: data.provider,
        context_type: data.context_type,
        file_path: data.file_path
      };

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      log(`[Main] Backend status ${response.status} for stream ${currentStreamId}`);

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`HTTP ${response.status}: ${errorText}`);
      }

      const stream = response.body;
      if (!stream) {
        event.sender.send('stream-error', {
          streamId: currentStreamId,
          error: 'No stream body returned from backend.'
        });
        return { error: 'No stream body', streamId: currentStreamId };
      }

      activeStreams.set(currentStreamId, { stream, eventSender: event.sender });
      ensureSenderCleanup(event.sender);

      (function(capturedStreamId) {
        let streamCompleteSent3 = false;
        const sendStreamComplete3 = () => {
          if (streamCompleteSent3) return;
          streamCompleteSent3 = true;
          if (!event.sender.isDestroyed()) {
            event.sender.send('stream-complete', { streamId: capturedStreamId });
          }
          activeStreams.delete(capturedStreamId);
        };

        stream.on('data', (chunk) => {
          if (event.sender.isDestroyed()) {
            stream.destroy();
            activeStreams.delete(capturedStreamId);
            return;
          }
          event.sender.send('stream-data', {
            streamId: capturedStreamId,
            chunk: chunk.toString()
          });
        });

        stream.on('end', () => {
          log(`[Main] Stream ${capturedStreamId} ended.`);
          sendStreamComplete3();
        });

        stream.on('close', () => {
          if (activeStreams.has(capturedStreamId)) {
            log(`[Main] Stream ${capturedStreamId} closed without end.`);
            sendStreamComplete3();
          }
        });

        stream.on('error', err => {
          log(`[Main] Stream ${capturedStreamId} error: ${err.message}`);
          if (!event.sender.isDestroyed()) {
            event.sender.send('stream-error', {
              streamId: capturedStreamId,
              error: err.message
            });
          }
          activeStreams.delete(capturedStreamId);
        });
      })(currentStreamId);

      return { streamId: currentStreamId };

    } catch (err) {
      log(`[Main] Error setting up text prediction stream ${currentStreamId}:`, err.message);
      if (event.sender && !event.sender.isDestroyed()) {
        event.sender.send('stream-error', {
          streamId: currentStreamId,
          error: err.message
        });
      }
      return { error: err.message, streamId: currentStreamId };
    }
  });

  ipcMain.handle('deleteConversation', async (_, conversationId) => {
    try {
      const db = new sqlite3.Database(dbPath);
      const deleteQuery = 'DELETE FROM conversation_history WHERE conversation_id = ?';
      await new Promise((resolve, reject) => {
        db.run(deleteQuery, [conversationId], (err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
      db.close();
      return { success: true };
    } catch (err) {
      console.error('Error deleting conversation:', err);
      throw err;
    }
  });

  ipcMain.handle('createConversation', async (_, { title, model, provider }) => {
    try {
      const conversationId = Date.now().toString();
      return {
        id: conversationId,
        title: title || 'New Conversation',
        model: model || DEFAULT_CONFIG.model,
        provider: provider || DEFAULT_CONFIG.provider,
        created: new Date().toISOString(),
        messages: []
      };
    } catch (err) {
      console.error('Error creating conversation:', err);
      throw err;
    }
  });

  ipcMain.handle('openExternal', async (_, url) => {
    try {
      await shell.openExternal(url);
      return { success: true };
    } catch (error) {
      console.error('Error opening external URL:', error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('executeCode', async (_, { code, workingDir }) => {
    try {
      const pythonPath = getBackendPythonPath();

      return new Promise((resolve) => {
        const proc = spawn(pythonPath, ['-c', code], {
          cwd: workingDir || process.cwd(),
          env: { ...process.env },
          timeout: 60000
        });

        let stdout = '';
        let stderr = '';

        proc.stdout.on('data', (data) => {
          stdout += data.toString();
        });

        proc.stderr.on('data', (data) => {
          stderr += data.toString();
        });

        proc.on('close', (exitCode) => {
          if (exitCode === 0) {
            resolve({ output: stdout, error: null });
          } else {
            resolve({ output: stdout, error: stderr || `Process exited with code ${exitCode}` });
          }
        });

        proc.on('error', (err) => {
          resolve({ output: null, error: err.message });
        });
      });
    } catch (err) {
      console.error('Error executing code:', err);
      return { output: null, error: err.message };
    }
  });

  ipcMain.handle('get-last-used-in-directory', async (event, path_) => {
    if (!path_) return { model: null, npc: null, error: 'Path is required' };
    const normalizedPath = path_.replace(/\\/g, '/').replace(/\/+$/, '');
    return new Promise((resolve, reject) => {
      const db = new sqlite3.Database(dbPath);
      const sql = `
        SELECT model, npc
        FROM conversation_history
        WHERE REPLACE(RTRIM(directory_path, '/\\'), '\\', '/') = ?
          AND model IS NOT NULL AND npc IS NOT NULL
          AND model != '' AND npc != ''
        ORDER BY timestamp DESC, id DESC
        LIMIT 1
      `;
      db.get(sql, [normalizedPath], (err, row) => {
        db.close();
        if (err) return resolve({ model: null, npc: null, error: err.message });
        resolve(row ? { model: row.model, npc: row.npc } : { model: null, npc: null });
      });
    });
  });

  ipcMain.handle('get-last-used-in-conversation', async (event, conversationId) => {
    if (!conversationId) return { model: null, npc: null, error: 'Conversation ID is required' };
    return new Promise((resolve, reject) => {
      const db = new sqlite3.Database(dbPath);
      const sql = `
        SELECT model, npc
        FROM conversation_history
        WHERE conversation_id = ?
          AND model IS NOT NULL AND npc IS NOT NULL
          AND model != '' AND npc != ''
        ORDER BY timestamp DESC, id DESC
        LIMIT 1
      `;
      db.get(sql, [conversationId], (err, row) => {
        db.close();
        if (err) return resolve({ model: null, npc: null, error: err.message });
        resolve(row ? { model: row.model, npc: row.npc } : { model: null, npc: null });
      });
    });
  });

  ipcMain.handle('search-conversations', async (event, { query, limit = 20 }) => {
    if (!query) return { conversations: [] };
    return new Promise((resolve, reject) => {
      const db = new sqlite3.Database(dbPath);
      const pattern = `%${query}%`;
      const sql = `
        SELECT DISTINCT conversation_id,
               MIN(timestamp) as start_time,
               MAX(timestamp) as last_message_timestamp,
               GROUP_CONCAT(DISTINCT CASE WHEN npc IS NOT NULL AND npc != '' THEN npc END) as npcs
        FROM conversation_history
        WHERE content LIKE ?
        GROUP BY conversation_id
        ORDER BY MAX(timestamp) DESC
        LIMIT ?
      `;
      db.all(sql, [pattern, limit], (err, rows) => {
        if (err) {
          db.close();
          return resolve({ conversations: [], error: err.message });
        }
        const conversations = [];
        let pending = rows.length;
        if (pending === 0) {
          db.close();
          return resolve({ conversations: [] });
        }
        for (const row of rows) {
          db.get(
            `SELECT content FROM conversation_history WHERE conversation_id = ? AND content LIKE ? LIMIT 1`,
            [row.conversation_id, pattern],
            (err2, snippetRow) => {
              let preview = '';
              if (snippetRow && snippetRow.content) {
                const content = snippetRow.content;
                const idx = content.toLowerCase().indexOf(query.toLowerCase());
                const start = Math.max(0, idx - 40);
                const end = Math.min(content.length, idx + query.length + 40);
                preview = (start > 0 ? '...' : '') + content.slice(start, end) + (end < content.length ? '...' : '');
              }
              conversations.push({
                id: row.conversation_id,
                timestamp: row.start_time,
                last_message_timestamp: row.last_message_timestamp,
                preview,
                title: preview ? preview.slice(0, 50) : row.conversation_id.slice(0, 20),
                npc: (row.npcs || '').split(',')[0] || '',
              });
              pending--;
              if (pending === 0) {
                db.close();
                resolve({ conversations, error: null });
              }
            }
          );
        }
      });
    });
  });

  // ---- End sync handlers ----
}

/**
 * Fetch available models from a provider's OpenAI-compatible /models endpoint.
 * Handles OpenRouter specially, and supports custom base URLs without requiring
 * an API key (common for local LLM endpoints).
 */
async function fetchProviderModels({ provider, baseUrl, apiKeyVar }) {
  const normalizedProvider = (provider || '').toLowerCase();

  if (normalizedProvider === 'openrouter') {
    try {
      const apiKey = apiKeyVar ? (process.env[apiKeyVar] || '') : (process.env.OPENROUTER_API_KEY || '');
      const headers = {};
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
      const res = await fetch('https://openrouter.ai/api/v1/models', {
        headers,
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const data = await res.json();
        const models = (data.data || []).map((m) => ({
          id: m.id,
          name: m.name || m.id,
          provider: 'openrouter',
          description: m.description,
          pricing: m.pricing,
          context_length: m.context_length,
        }));
        return { models };
      }
    } catch (err) {
      console.log('[fetchProviderModels] OpenRouter direct fetch failed:', err.message);
    }
  }

  if (baseUrl) {
    try {
      const isTrustedRouter = normalizedProvider === 'trustedrouter';
      const isNodecode = normalizedProvider === 'nodecode';
      const cleanUrl = String(baseUrl).replace(/\/+$/, '');
      const modelsUrl = cleanUrl.endsWith('/models') ? cleanUrl : `${cleanUrl}/models`;
      // The official Infron catalog is public. Keep custom endpoints on the usual path.
      const isInfronCatalog = normalizedProvider === 'infron' && modelsUrl === 'https://llm.onerouter.pro/v1/models';
      const apiKey = !isInfronCatalog && apiKeyVar ? (process.env[apiKeyVar] || '') : '';
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
      if (isTrustedRouter) headers['X-Title'] = 'Incognide';
      const res = await fetch(modelsUrl, {
        headers,
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const data = await res.json();
        const allModels = data.data || data.models || [];
        if (isInfronCatalog) {
          const hasText = (items) => Array.isArray(items) && items.some((item) =>
            typeof item === 'string' && item.toLowerCase() === 'text');
          const ids = new Set();
          for (const model of Array.isArray(allModels) ? allModels : []) {
            if (model?.category_type !== 'LLM' || model.deprecated !== false || model.is_display_only !== false) continue;
            if (!Array.isArray(model.supported_endpoint_types) || !model.supported_endpoint_types.includes('openai')) continue;
            if (!hasText(model.input_modalities) || !hasText(model.output_modalities)) continue;
            // Gemini image variants also advertise text in this catalog.
            const id = typeof model.id === 'string' ? model.id.trim() : '';
            if (id && !/^google\/gemini-.*-image(?:-|$)/i.test(id)) ids.add(id);
          }
          // Model Manager saves the name, so keep the full vendor/model ID.
          return { models: Array.from(ids, (id) => ({ id, name: id, provider: normalizedProvider })) };
        }
        // TrustedRouter's list also has embedding, image and audio models.
        const sourceList = isTrustedRouter
          ? allModels.filter((m) => m?.trustedrouter?.supports_chat === true)
          : allModels;
        // Infer's /models also lists image and video generation models
        // (relay.kind ending in _generation), which cannot answer chat.
        const chatList = normalizedProvider === 'infer'
          ? sourceList.filter((m) => !String(m?.relay?.kind || '').endsWith('_generation'))
          // Nodecode's /models also lists an image model and a classifier.
          : isNodecode
            ? sourceList.filter((m) => m?.kind === 'chat' && m.id !== 'nodecode-decide-v1')
            : sourceList;
        const models = chatList.map((m) => ({
          id: m.id || m.name || m,
          // Model Manager saves `name` as the model, and TrustedRouter's and Nodecode's are display labels.
          name: ((isTrustedRouter || isNodecode) && m.id) || m.name || m.id || m,
          provider: normalizedProvider,
        }));
        return { models };
      }
      const errText = await res.text();
      return { models: [], error: `HTTP ${res.status}: ${errText.slice(0, 200)}` };
    } catch (err) {
      console.log('[fetchProviderModels] Direct fetch failed:', err.message);
    }
  }

  return { models: [] };
}

module.exports = { register, fetchProviderModels };
