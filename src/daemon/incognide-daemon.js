#!/usr/bin/env node
const http = require('http');
const path = require('path');
const fs = require('fs');
const ActivityIntelligence = require('../ipc/activityIntelligence');

// Node 18+ exposes fetch globally; fall back for older runtimes.
const fetchFn = (() => {
  if (typeof fetch === 'function') return fetch;
  try { return require('node-fetch'); } catch { return null; }
})();
const os = require('os');
const { spawn } = require('child_process');
const cron = require('node-cron');
const sqlite3 = require('sqlite3');
let yaml;
try { yaml = require('js-yaml'); } catch {}

const INCOGNIDE_HOME = (() => {
  const env = process.env.INCOGNIDE_HOME;
  if (env) return env.replace(/^~/, os.homedir());
  try {
    const rcPath = path.join(os.homedir(), '.incogniderc');
    if (fs.existsSync(rcPath)) {
      const content = fs.readFileSync(rcPath, 'utf8');
      const m = content.match(/^(?:export\s+)?INCOGNIDE_HOME=(.*)$/m);
      if (m) {
        let val = m[1].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
        if (val.startsWith('~')) val = val.replace('~', os.homedir());
        if (val) return val;
      }
    }
  } catch {}
  return path.join(os.homedir(), '.incognide');
})();

const DB_PATH = process.env.INCOGNIDE_DB_PATH || path.join(os.homedir(), '.incognide', 'history.db');

function readTeamDefaults(workspacePath) {
  if (!workspacePath || !yaml) return {};
  try {
    const ctxPath = path.join(workspacePath, '.ctx');
    if (!fs.existsSync(ctxPath)) return {};
    const raw = fs.readFileSync(ctxPath, 'utf8');
    const data = yaml.load(raw) || {};
    return {
      model: data.default_model || null,
      provider: data.default_provider || null,
    };
  } catch {
    return {};
  }
}

const JOBS_LOG_DIR = path.join(INCOGNIDE_HOME, 'jobs');
const FINETUNE_JOBS_DIR = path.join(INCOGNIDE_HOME, 'finetune_jobs');
const HEARTBEAT_INTERVAL_MS = 30_000;
const PID = process.pid;

let db;
let server;
let port;
const scheduledTasks = new Map();
const jobDefinitions = new Map();

function dbAll(query, params = []) {
  return new Promise((resolve, reject) => {
    db.all(query, params, (err, rows) => {
      if (err) reject(err); else resolve(rows);
    });
  });
}

function dbRun(query, params = []) {
  return new Promise((resolve, reject) => {
    db.run(query, params, function(err) {
      if (err) reject(err); else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

async function heartbeat() {
  try {
    await dbRun(
      `INSERT INTO daemon_state (id, pid, port, started_at, last_heartbeat, status)
       VALUES (1, ?, ?, datetime('now'), datetime('now'), 'running')
       ON CONFLICT(id) DO UPDATE SET
         pid=excluded.pid,
         port=excluded.port,
         last_heartbeat=excluded.last_heartbeat,
         status=excluded.status`,
      [PID, port]
    );
  } catch (err) {
    console.error('[daemon] heartbeat failed:', err.message);
  }
}

async function loadJobs() {
  const rows = await dbAll(`SELECT * FROM scheduled_jobs WHERE enabled = 1`);
  const newIds = new Set();
  for (const row of rows) {
    newIds.add(row.id);
    const existing = jobDefinitions.get(row.id);
    if (existing && existing.updated_at === row.updated_at && scheduledTasks.has(row.id)) {
      continue;
    }
    if (scheduledTasks.has(row.id)) {
      scheduledTasks.get(row.id).stop();
      scheduledTasks.delete(row.id);
    }
    jobDefinitions.set(row.id, row);
    if (cron.validate(row.schedule)) {
      const task = cron.schedule(row.schedule, () => executeJob(row), { scheduled: true });
      scheduledTasks.set(row.id, task);
      console.log(`[daemon] Scheduled job "${row.name}" (${row.id}) with cron "${row.schedule}"`);
    } else {
      console.error(`[daemon] Invalid cron for job "${row.name}": ${row.schedule}`);
    }
  }
  for (const [id, task] of scheduledTasks.entries()) {
    if (!newIds.has(id)) {
      task.stop();
      scheduledTasks.delete(id);
      jobDefinitions.delete(id);
      console.log(`[daemon] Unscheduled job ${id}`);
    }
  }
}

function resolvePythonPath(workspacePath, pythonEnvConfig) {
  if (!pythonEnvConfig || !workspacePath) {
    return process.platform === 'win32' ? 'python' : 'python3';
  }
  const isWin = process.platform === 'win32';
  const pythonBin = isWin ? 'python.exe' : 'python';
  switch (pythonEnvConfig.type) {
    case 'venv':
    case 'uv': {
      const binDir = isWin ? 'Scripts' : 'bin';
      const venvPath = pythonEnvConfig.venvPath || '.venv';
      return path.join(workspacePath, venvPath, binDir, pythonBin);
    }
    case 'pyenv': {
      const pyenvRoot = process.env.PYENV_ROOT || path.join(os.homedir(), '.pyenv');
      return path.join(pyenvRoot, 'versions', pythonEnvConfig.pyenvVersion, 'bin', pythonBin);
    }
    case 'conda': {
      const condaRoot = pythonEnvConfig.condaRoot || path.join(os.homedir(), 'anaconda3');
      return path.join(condaRoot, 'envs', pythonEnvConfig.condaEnv, 'bin', pythonBin);
    }
    case 'custom':
      return pythonEnvConfig.customPath;
    case 'system':
    default:
      return isWin ? 'python' : 'python3';
  }
}

function resolveFinetuneHelper(scriptName) {
  const candidates = [
    path.join(INCOGNIDE_HOME, 'resources', scriptName),
    path.join(__dirname, '..', '..', 'resources', scriptName),
    path.join(__dirname, '..', '..', '..', 'resources', scriptName),
  ];
  return candidates.find(p => { try { return fs.existsSync(p); } catch { return false; } });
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

async function executeJob(row) {
  const startTime = Date.now();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jobLogDir = path.join(JOBS_LOG_DIR, row.id);
  try { fs.mkdirSync(jobLogDir, { recursive: true }); } catch {}
  const logFilePath = path.join(jobLogDir, `run_${timestamp}.log`);

  let status = 'success';
  let outputSummary = '';
  let durationMs = 0;

  try {
    if (row.job_type === 'jinx') {
      const result = await runJinxJob(row, logFilePath);
      status = result.status;
      outputSummary = result.outputSummary;
    } else if (row.job_type === 'finetune_instruction') {
      const result = await runFinetuneJob(row, 'run_finetune_instruction.py', logFilePath);
      status = result.status;
      outputSummary = result.outputSummary;
    } else if (row.job_type === 'finetune_diffusers') {
      const result = await runFinetuneJob(row, 'run_finetune_diffusers.py', logFilePath);
      status = result.status;
      outputSummary = result.outputSummary;
    } else if (row.job_type === 'inference') {
      const result = await runInferenceJob(row, logFilePath);
      status = result.status;
      outputSummary = result.outputSummary;
    } else if (row.job_type === 'activity_intelligence') {
      const result = await runActivityIntelligenceJob(row, logFilePath);
      status = result.status;
      outputSummary = result.outputSummary;
    } else if (row.job_type === 'autocomplete') {
      const result = await runAutocompleteJob(row, logFilePath);
      status = result.status;
      outputSummary = result.outputSummary;
    } else if (row.job_type === 'knowledge_graph') {
      const result = await runKnowledgeGraphJob(row, logFilePath);
      status = result.status;
      outputSummary = result.outputSummary;
    } else {
      status = 'unknown_type';
      outputSummary = `Unknown job type: ${row.job_type}`;
    }
  } catch (err) {
    status = 'error';
    outputSummary = String(err.message || err);
    try {
      fs.appendFileSync(logFilePath, `\n[ERROR] ${outputSummary}\n`);
    } catch {}
  } finally {
    durationMs = Date.now() - startTime;
  }

  try {
    await dbRun(
      `UPDATE scheduled_jobs SET last_run_at = datetime('now') WHERE id = ?`,
      [row.id]
    );
  } catch {}

  try {
    await dbRun(
      `INSERT INTO jinx_execution_log
       (jinx_name, npc_name, input_summary, output_summary, status, duration_ms, folder_path, job_id, job_type, log_file_path, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      [
        row.name,
        row.npc_name || null,
        row.command || row.payload || null,
        outputSummary.slice(0, 2000),
        status,
        durationMs,
        row.workspace_path || null,
        row.id,
        row.job_type,
        logFilePath,
      ]
    );
  } catch (err) {
    console.error('[daemon] Failed to write execution log:', err.message);
  }

  console.log(`[daemon] Job "${row.name}" (${row.id}) finished with status ${status} in ${durationMs}ms`);
}

async function runJinxJob(row, logFilePath) {
  const parts = (row.command || '').replace(/^\//, '').split(/\s+/);
  const jinxName = parts[0];
  const jinxArgs = parts.slice(1);
  if (!jinxName) {
    return { status: 'error', outputSummary: 'Empty command' };
  }

  const searchDirs = [
    path.join(os.homedir(), '.incognide', 'npc_team', 'jinxes'),
    path.join(INCOGNIDE_HOME, 'npc_team', 'jinxes'),
  ];
  let jinxFile = null;
  for (const dir of searchDirs) {
    const found = findJinxFile(dir, jinxName);
    if (found) { jinxFile = found; break; }
  }
  if (!jinxFile) {
    return { status: 'error', outputSummary: `Jinx '${jinxName}' not found` };
  }

  return new Promise((resolve) => {
    const child = spawn(jinxFile, jinxArgs, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('close', async (code) => {
      const out = stdout + (stderr ? '\n[STDERR]\n' + stderr : '');
      try {
        fs.writeFileSync(logFilePath, out);
      } catch {}
      resolve({
        status: code === 0 ? 'success' : 'failed',
        outputSummary: out.slice(0, 2000),
      });
    });
    child.on('error', (err) => {
      const msg = String(err.message || err);
      try { fs.writeFileSync(logFilePath, msg); } catch {}
      resolve({ status: 'error', outputSummary: msg });
    });
  });
}

async function runFinetuneJob(row, scriptName, logFilePath) {
  const payload = JSON.parse(row.payload || '{}');
  const workspacePath = row.workspace_path;
  const pythonEnvConfig = row.python_env_config ? JSON.parse(row.python_env_config) : null;
  const pythonPath = resolvePythonPath(workspacePath, pythonEnvConfig);
  const scriptPath = resolveFinetuneHelper(scriptName);

  if (!scriptPath) {
    return { status: 'error', outputSummary: `${scriptName} not found in resources` };
  }

  const jobId = `ft_${Date.now()}`;
  const jobDir = path.join(FINETUNE_JOBS_DIR, jobId);
  try { fs.mkdirSync(jobDir, { recursive: true }); } catch {}
  const statusFile = path.join(jobDir, 'status.json');
  const fullPayload = { ...payload, job_id: jobId, status_file: statusFile };

  try {
    fs.writeFileSync(statusFile, JSON.stringify({ status: 'running', job_id: jobId, start_time: new Date().toISOString() }));
  } catch {}

  return new Promise((resolve) => {
    const proc = spawn(pythonPath, [scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', d => { stdout += d; });
    proc.stderr.on('data', d => { stderr += d; });
    proc.on('close', (code) => {
      const out = stdout + (stderr ? '\n[STDERR]\n' + stderr : '');
      try {
        fs.writeFileSync(logFilePath, out);
        fs.writeFileSync(statusFile, JSON.stringify({ status: code === 0 ? 'completed' : 'failed', job_id: jobId, end_time: new Date().toISOString() }));
      } catch {}
      resolve({
        status: code === 0 ? 'success' : 'failed',
        outputSummary: out.slice(0, 2000),
      });
    });
    proc.on('error', (err) => {
      const msg = String(err.message || err);
      try { fs.writeFileSync(logFilePath, msg); } catch {}
      resolve({ status: 'error', outputSummary: msg });
    });
    try {
      proc.stdin.write(JSON.stringify(fullPayload));
      proc.stdin.end();
    } catch (err) {
      try { fs.writeFileSync(logFilePath, String(err.message || err)); } catch {}
    }
  });
}

async function runInferenceJob(row, logFilePath) {
  const cmd = row.command || '';
  if (!cmd) {
    return { status: 'error', outputSummary: 'Empty inference command' };
  }
  const isWin = process.platform === 'win32';
  const shell = isWin ? 'cmd.exe' : '/bin/sh';
  const arg = isWin ? ['/c', cmd] : ['-c', cmd];

  return new Promise((resolve) => {
    const child = spawn(shell, arg, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('close', (code) => {
      const out = stdout + (stderr ? '\n[STDERR]\n' + stderr : '');
      try { fs.writeFileSync(logFilePath, out); } catch {}
      resolve({
        status: code === 0 ? 'success' : 'failed',
        outputSummary: out.slice(0, 2000),
      });
    });
    child.on('error', (err) => {
      const msg = String(err.message || err);
      try { fs.writeFileSync(logFilePath, msg); } catch {}
      resolve({ status: 'error', outputSummary: msg });
    });
  });
}

/**
 * Read the activity decision settings the same way the IPC layer does, so a
 * scheduled run uses the model the user picked instead of the script defaults.
 */
function readActivitySettings() {
  const out = {
    enabled: false,
    provider: 'ollama',
    model: 'tev1:0.8b',
    apiKey: '',
    apiUrl: 'http://127.0.0.1:11434',
  };
  try {
    const rcPath = path.join(os.homedir(), '.incogniderc');
    const content = fs.readFileSync(rcPath, 'utf8');
    const settings = {};
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const stripped = trimmed.replace(/^export\s+/, '');
      const eq = stripped.indexOf('=');
      if (eq === -1) continue;
      const key = stripped.slice(0, eq).trim();
      let val = stripped.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      settings[key] = val;
    }
    out.enabled = settings.INCOGNIDE_ACTIVITY_INTELLIGENCE_ENABLED === 'true'
      || settings.INCOGNIDE_ACTIVITY_INTELLIGENCE_ENABLED === '1';
    out.provider = settings.INCOGNIDE_ACTIVITY_PROVIDER || out.provider;
    out.model = settings.INCOGNIDE_ACTIVITY_MODEL || out.model;
    out.apiKey = settings.INCOGNIDE_ACTIVITY_API_KEY || '';
    out.apiUrl = settings.INCOGNIDE_ACTIVITY_API_URL || out.apiUrl;
  } catch {}
  return out;
}

/** Recent activity events, newest last, from the tables this app writes. */
function readActivityEvents(dbPath, limit = 200) {
  return new Promise((resolve) => {
    let db;
    try {
      const sqlite3 = require('sqlite3');
      db = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY, (err) => {
        if (err) { resolve([]); return; }
        const events = [];
        db.all(
          `SELECT activity_type, activity_data, timestamp
             FROM activity_log ORDER BY timestamp DESC LIMIT ?`,
          [limit],
          (aErr, activityRows) => {
            if (!aErr && activityRows) {
              for (const r of activityRows) {
                let data = {};
                try { data = JSON.parse(r.activity_data || '{}'); } catch {}
                events.push({ type: r.activity_type, timestamp: r.timestamp, data });
              }
            }
            db.all(
              `SELECT title, url, MAX(last_visited) as timestamp
                 FROM browser_history GROUP BY url ORDER BY timestamp DESC LIMIT ?`,
              [limit],
              (bErr, browserRows) => {
                try { db.close(); } catch {}
                if (!bErr && browserRows) {
                  for (const r of browserRows) {
                    events.push({
                      type: 'website_visit',
                      timestamp: r.timestamp,
                      data: { url: r.url, title: r.title },
                    });
                  }
                }
                events.sort((x, y) =>
                  String(x.timestamp || '').localeCompare(String(y.timestamp || '')));
                resolve(events);
              }
            );
          }
        );
      });
    } catch {
      try { if (db) db.close(); } catch {}
      resolve([]);
    }
  });
}

/** Labels of recently shown suggestions, newest first. */
function readRecentSuggestedLabels(dbPath, limit = 12) {
  return new Promise((resolve) => {
    let db;
    try {
      const sqlite3 = require('sqlite3');
      db = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY, (err) => {
        if (err) { resolve([]); return; }
        db.all(
          `SELECT predicted_action FROM activity_prediction_log
            WHERE status = 'ok' AND predicted_action IS NOT NULL
            ORDER BY id DESC LIMIT ?`,
          [limit],
          (e, rows) => {
            try { db.close(); } catch {}
            if (e || !rows) { resolve([]); return; }
            resolve(rows.map(r => r.predicted_action).filter(Boolean));
          }
        );
      });
    } catch {
      try { if (db) db.close(); } catch {}
      resolve([]);
    }
  });
}

function logPrediction(dbPath, entry) {
  return new Promise((resolve) => {
    let db;
    try {
      const sqlite3 = require('sqlite3');
      db = new sqlite3.Database(dbPath, sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE, (err) => {
        if (err) { resolve(); return; }
        db.run(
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
           )`,
          () => {
            db.run(
              `INSERT INTO activity_prediction_log
               (created_at, provider, model, status, predicted_action, confidence, top_k, latency_ms, error, trigger)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                new Date().toISOString(),
                entry.provider || null,
                entry.model || null,
                entry.status,
                entry.predicted_action || null,
                typeof entry.confidence === 'number' ? entry.confidence : null,
                entry.top_k ? JSON.stringify(entry.top_k) : null,
                entry.latency_ms ?? null,
                entry.error || null,
                entry.trigger || 'scheduled',
              ],
              () => {
                db.run(
                  `DELETE FROM activity_prediction_log
                    WHERE id NOT IN (SELECT id FROM activity_prediction_log ORDER BY id DESC LIMIT 500)`,
                  () => { try { db.close(); } catch {} resolve(); }
                );
              }
            );
          }
        );
      });
    } catch {
      try { if (db) db.close(); } catch {}
      resolve();
    }
  });
}

/**
 * Predict the next action for the scheduled activity-intelligence job.
 *
 * Delegates to the npcpy backend instead of spawning a Python script: one code
 * path for every caller, and no interpreter to start per run.
 */
async function runActivityIntelligenceJob(row, logFilePath) {
  const payload = JSON.parse(row.payload || '{}');
  const started = Date.now();
  const activity = readActivitySettings();
  const provider = payload.provider || activity.provider;
  const model = payload.model || activity.model;
  const apiUrl = payload.apiUrl || activity.apiUrl;
  const apiKey = payload.apiKey || activity.apiKey;
  const dbPath = payload.dbPath || DB_PATH;
  const backendUrl = payload.backendUrl
    || process.env.INCOGNIDE_BACKEND_URL
    || 'http://127.0.0.1:5437';

  const finish = async (result) => {
    await logPrediction(dbPath, {
      provider, model,
      status: result.status,
      predicted_action: result.predicted_action,
      confidence: result.confidence,
      top_k: result.top_k,
      latency_ms: Date.now() - started,
      error: result.error,
      trigger: 'scheduled',
    });
    return {
      status: result.status === 'ok' ? 'success' : 'failed',
      outputSummary: JSON.stringify(result).slice(0, 2000),
    };
  };

  if (!activity.enabled) {
    return finish({ status: 'skipped', error: 'Activity Intelligence is disabled' });
  }

  if (!activity.enabled) {
    return finish({ status: 'skipped', error: 'Activity Intelligence is disabled' });
  }

  // Same domain rules as the interactive path: the daemon builds the prompt and
  // the choices from this app's activity tables, and the npcpy endpoint only
  // receives the prompt and returns a distribution.
  let events = [];
  let recentLabels = [];
  try {
    events = await readActivityEvents(dbPath);
    recentLabels = await readRecentSuggestedLabels(dbPath, 12);
  } catch (err) {
    return finish({ status: 'error', error: `could not read activity: ${err.message}` });
  }

  if (events.length < 2) {
    return finish({ status: 'error', error: 'Not enough activity history to predict.' });
  }

  const sole = ActivityIntelligence.soleCandidate(events, null, recentLabels);
  if (sole && sole.error) {
    return finish({ status: 'error', error: sole.error });
  }
  if (sole) {
    return finish({
      status: 'ok',
      predicted_action: sole.predictedAction,
      confidence: sole.confidence,
      top_k: sole.topK,
    });
  }

  const criteria = ActivityIntelligence.buildCriteria(events, null);
  if (!Object.keys(criteria).length) {
    return finish({ status: 'error', error: 'No actionable next step to suggest right now.' });
  }

  try {
    const resp = await fetchFn(`${backendUrl}/api/decision/choice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: ActivityIntelligence.buildState(events),
        instructions: ActivityIntelligence.INSTRUCTIONS,
        criteria,
        provider,
        model,
        api_url: apiUrl || undefined,
        api_key: apiKey || undefined,
      }),
    });
    const data = await resp.json();
    try { fs.writeFileSync(logFilePath, JSON.stringify(data, null, 2)); } catch {}

    if (!resp.ok || !data || data.error) {
      return finish({ status: 'error', error: (data && data.error) || `HTTP ${resp.status}` });
    }

    const ranked = ActivityIntelligence.rankChoice(
      data.probabilities || {}, events, null, recentLabels
    );
    if (ranked.error) {
      return finish({ status: 'error', error: ranked.error });
    }

    return finish({
      status: 'ok',
      predicted_action: ranked.predictedAction,
      confidence: ranked.confidence,
      top_k: ranked.topK,
    });
  } catch (err) {
    const msg = String(err.message || err);
    try { fs.writeFileSync(logFilePath, msg); } catch {}
    return finish({ status: 'error', error: msg });
  }
}

async function runAutocompleteJob(row, logFilePath) {
  const payload = JSON.parse(row.payload || '{}');
  const modelDir = path.join(INCOGNIDE_HOME, 'autocomplete_model');
  const scriptPath = path.resolve(__dirname, '..', 'autocomplete_model', 'autocomplete_predictor.py');

  if (!fs.existsSync(scriptPath)) {
    return { status: 'error', outputSummary: 'autocomplete_predictor.py not found' };
  }

  const pythonPath = process.platform === 'win32' ? 'python' : 'python3';
  const mode = payload.mode || 'incremental';
  const dbPath = payload.dbPath || DB_PATH;
  const baseRepoId = payload.baseRepoId || null;

  const args = [
    scriptPath,
    '--db-path', dbPath,
    '--model-dir', modelDir,
  ];
  if (baseRepoId) {
    args.push('--base-repo-id', baseRepoId);
  }
  if (mode === 'incremental') {
    args.push('incremental');
  } else {
    args.push('--epochs', String(payload.epochs || 50), '--lr', String(payload.lr || 0.001), 'train');
  }

  return new Promise((resolve) => {
    const proc = spawn(pythonPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', d => { stdout += d; });
    proc.stderr.on('data', d => { stderr += d; });
    proc.on('close', (code) => {
      const out = stdout + (stderr ? '\n[STDERR]\n' + stderr : '');
      try { fs.writeFileSync(logFilePath, out); } catch {}
      resolve({
        status: code === 0 ? 'success' : 'failed',
        outputSummary: out.slice(0, 2000),
      });
    });
    proc.on('error', (err) => {
      const msg = String(err.message || err);
      try { fs.writeFileSync(logFilePath, msg); } catch {}
      resolve({ status: 'error', outputSummary: msg });
    });
  });
}

async function runKnowledgeGraphJob(row, logFilePath) {
  const payload = JSON.parse(row.payload || '{}');
  const scriptPath = path.resolve(__dirname, '..', 'knowledge_graph', 'kg_evolver.py');

  if (!fs.existsSync(scriptPath)) {
    return { status: 'error', outputSummary: 'kg_evolver.py not found' };
  }

  const pythonPath = process.platform === 'win32' ? 'python' : 'python3';
  const args = [scriptPath];

  const hasStores = Array.isArray(payload.store_selections) && payload.store_selections.length > 0;
  const hasWorkspace = row.workspace_path || payload.workspace;

  if (hasStores || hasWorkspace) {
    if (hasStores) {
      args.push('--stores', JSON.stringify(payload.store_selections));
    }
    if (hasWorkspace) {
      args.push('--workspace', row.workspace_path || payload.workspace);
    }
    if (payload.include_memories !== false) args.push('--include-memories');
    if (payload.include_knowledge !== false) args.push('--include-knowledge');
    if (payload.full_rebuild) args.push('--full-rebuild');
    const teamDefaults = readTeamDefaults(row.workspace_path || payload.workspace);
    const model = payload.model || teamDefaults.model;
    const provider = payload.provider || teamDefaults.provider;
    if (model) args.push('--model', model);
    if (provider) args.push('--provider', provider);
  } else {
    const dbPath = payload.dbPath || DB_PATH;
    args.push('--db-path', dbPath);
    if (payload.full) args.push('--full');
  }
  args.push('evolve');

  return new Promise((resolve) => {
    const proc = spawn(pythonPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', d => { stdout += d; });
    proc.stderr.on('data', d => { stderr += d; });
    proc.on('close', (code) => {
      const out = stdout + (stderr ? '\n[STDERR]\n' + stderr : '');
      try { fs.writeFileSync(logFilePath, out); } catch {}
      resolve({
        status: code === 0 ? 'success' : 'failed',
        outputSummary: out.slice(0, 2000),
      });
    });
    proc.on('error', (err) => {
      const msg = String(err.message || err);
      try { fs.writeFileSync(logFilePath, msg); } catch {}
      resolve({ status: 'error', outputSummary: msg });
    });
  });
}

function startHttpServer() {
  server = http.createServer(async (req, res) => {
    const setJson = () => {
      res.setHeader('Content-Type', 'application/json');
    };

    if (req.method === 'GET' && req.url === '/health') {
      setJson();
      const jobCount = scheduledTasks.size;
      res.writeHead(200);
      res.end(JSON.stringify({ status: 'ok', pid: PID, port, jobs: jobCount }));
      return;
    }

    if (req.method === 'POST' && req.url === '/reload') {
      setJson();
      try {
        await loadJobs();
        res.writeHead(200);
        res.end(JSON.stringify({ status: 'reloaded', jobs: scheduledTasks.size }));
      } catch (err) {
        res.writeHead(500);
        res.end(JSON.stringify({ status: 'error', message: err.message }));
      }
      return;
    }

    if (req.method === 'POST' && req.url === '/run_now') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', async () => {
        setJson();
        try {
          const { jobId } = JSON.parse(body || '{}');
          if (!jobId) {
            res.writeHead(400);
            res.end(JSON.stringify({ status: 'error', message: 'Missing jobId' }));
            return;
          }
          const row = await dbAll(`SELECT * FROM scheduled_jobs WHERE id = ?`, [jobId]);
          if (!row.length) {
            res.writeHead(404);
            res.end(JSON.stringify({ status: 'error', message: 'Job not found' }));
            return;
          }
          executeJob(row[0]);
          res.writeHead(200);
          res.end(JSON.stringify({ status: 'started', jobId }));
        } catch (err) {
          res.writeHead(500);
          res.end(JSON.stringify({ status: 'error', message: err.message }));
        }
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/pause') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', async () => {
        setJson();
        try {
          const { jobId, paused } = JSON.parse(body || '{}');
          if (!jobId) {
            res.writeHead(400);
            res.end(JSON.stringify({ status: 'error', message: 'Missing jobId' }));
            return;
          }
          await dbRun(
            `UPDATE scheduled_jobs SET enabled = ?, updated_at = datetime('now') WHERE id = ?`,
            [paused ? 0 : 1, jobId]
          );
          await loadJobs();
          res.writeHead(200);
          res.end(JSON.stringify({ status: 'updated', jobId, enabled: paused ? 0 : 1 }));
        } catch (err) {
          res.writeHead(500);
          res.end(JSON.stringify({ status: 'error', message: err.message }));
        }
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/activity_intelligence/predict') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', async () => {
        setJson();
        try {
          const opts = JSON.parse(body || '{}');
          const activity = readActivitySettings();
          const backendUrl = opts.backendUrl
            || process.env.INCOGNIDE_BACKEND_URL
            || 'http://127.0.0.1:5437';
          const dbPath = opts.dbPath || DB_PATH;

          const events = await readActivityEvents(dbPath);
          const recentLabels = await readRecentSuggestedLabels(dbPath, 12);
          const criteria = ActivityIntelligence.buildCriteria(events, opts.openPanes || null);

          if (!Object.keys(criteria).length) {
            res.writeHead(200);
            res.end(JSON.stringify({ status: 'error', error: 'No actionable next step to suggest right now.' }));
            return;
          }

          const resp = await fetchFn(`${backendUrl}/api/decision/choice`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              state: ActivityIntelligence.buildState(events),
              instructions: ActivityIntelligence.INSTRUCTIONS,
              criteria,
              provider: opts.provider || activity.provider,
              model: opts.model || activity.model,
              api_url: opts.apiUrl || activity.apiUrl || undefined,
              api_key: opts.apiKey || activity.apiKey || undefined,
            }),
          });
          const data = await resp.json();

          if (!resp.ok || !data || data.error) {
            res.writeHead(502);
            res.end(JSON.stringify({ status: 'error', error: (data && data.error) || `HTTP ${resp.status}` }));
            return;
          }

          const ranked = ActivityIntelligence.rankChoice(
            data.probabilities || {}, events, opts.openPanes || null, recentLabels
          );
          res.writeHead(200);
          res.end(JSON.stringify(ranked.error
            ? { status: 'error', error: ranked.error }
            : {
                status: 'ok',
                predicted_action: ranked.predictedAction,
                confidence: ranked.confidence,
                target: ranked.target,
                targetDescription: ranked.targetDescription,
                top_k: ranked.topK,
              }));
        } catch (err) {
          res.writeHead(500);
          res.end(JSON.stringify({ status: 'error', message: err.message }));
        }
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/autocomplete/predict') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', async () => {
        setJson();
        try {
          const { context, maxLength } = JSON.parse(body || '{}');
          const _context = String(context || '');
          const _maxLength = Math.min(parseInt(maxLength || 20, 10), 100);
          const modelDir = path.join(INCOGNIDE_HOME, 'autocomplete_model');
          const scriptPath = path.resolve(__dirname, '..', 'autocomplete_model', 'autocomplete_predictor.py');
          if (!fs.existsSync(scriptPath)) {
            res.writeHead(500);
            res.end(JSON.stringify({ status: 'error', message: 'autocomplete_predictor.py not found' }));
            return;
          }
          const pythonPath = process.platform === 'win32' ? 'python' : 'python3';
          const proc = spawn(pythonPath, [
            scriptPath,
            '--model-dir', modelDir,
            '--context', _context,
            '--max-length', String(_maxLength),
            '--top-k', '1',
            'predict',
          ], { stdio: ['pipe', 'pipe', 'pipe'] });
          let stdout = '';
          let stderr = '';
          proc.stdout.on('data', d => { stdout += d; });
          proc.stderr.on('data', d => { stderr += d; });
          proc.on('close', (code) => {
            if (code !== 0) {
              res.writeHead(500);
              res.end(JSON.stringify({ status: 'error', message: stderr || 'Prediction failed' }));
              return;
            }
            try {
              const lines = stdout.trim().split('\n');
              const lastLine = lines.pop() || '{}';
              const result = JSON.parse(lastLine);
              res.writeHead(200);
              res.end(JSON.stringify({ status: 'ok', ...result }));
            } catch {
              res.writeHead(500);
              res.end(JSON.stringify({ status: 'error', message: 'Failed to parse prediction output' }));
            }
          });
          proc.on('error', (err) => {
            res.writeHead(500);
            res.end(JSON.stringify({ status: 'error', message: err.message }));
          });
        } catch (err) {
          res.writeHead(500);
          res.end(JSON.stringify({ status: 'error', message: err.message }));
        }
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/knowledge_graph/query') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', async () => {
        setJson();
        try {
          const { name, type, limit } = JSON.parse(body || '{}');
          const scriptPath = path.resolve(__dirname, '..', 'knowledge_graph', 'kg_evolver.py');
          if (!fs.existsSync(scriptPath)) {
            res.writeHead(500);
            res.end(JSON.stringify({ status: 'error', message: 'kg_evolver.py not found' }));
            return;
          }
          const pythonPath = process.platform === 'win32' ? 'python' : 'python3';
          const args = [scriptPath, '--db-path', DB_PATH, 'query', '--name', String(name || '')];
          if (type) args.push('--type', String(type));
          const proc = spawn(pythonPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
          let stdout = '';
          let stderr = '';
          proc.stdout.on('data', d => { stdout += d; });
          proc.stderr.on('data', d => { stderr += d; });
          proc.on('close', (code) => {
            if (code !== 0) {
              res.writeHead(500);
              res.end(JSON.stringify({ status: 'error', message: stderr || 'Query failed' }));
              return;
            }
            try {
              const lines = stdout.trim().split('\n');
              const lastLine = lines.pop() || '{}';
              const result = JSON.parse(lastLine);
              res.writeHead(200);
              res.end(JSON.stringify({ status: 'ok', result }));
            } catch {
              res.writeHead(500);
              res.end(JSON.stringify({ status: 'error', message: 'Failed to parse query output' }));
            }
          });
          proc.on('error', (err) => {
            res.writeHead(500);
            res.end(JSON.stringify({ status: 'error', message: err.message }));
          });
        } catch (err) {
          res.writeHead(500);
          res.end(JSON.stringify({ status: 'error', message: err.message }));
        }
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/knowledge_graph/search') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', async () => {
        setJson();
        try {
          const { keyword, head, relation, tail, limit } = JSON.parse(body || '{}');
          const scriptPath = path.resolve(__dirname, '..', 'knowledge_graph', 'kg_evolver.py');
          if (!fs.existsSync(scriptPath)) {
            res.writeHead(500);
            res.end(JSON.stringify({ status: 'error', message: 'kg_evolver.py not found' }));
            return;
          }
          const pythonPath = process.platform === 'win32' ? 'python' : 'python3';
          const args = [scriptPath, '--db-path', DB_PATH, 'search'];
          if (keyword) args.push('--keyword', String(keyword));
          if (head) args.push('--head', String(head));
          if (relation) args.push('--relation', String(relation));
          if (tail) args.push('--tail', String(tail));
          if (limit) args.push('--limit', String(limit));
          const proc = spawn(pythonPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
          let stdout = '';
          let stderr = '';
          proc.stdout.on('data', d => { stdout += d; });
          proc.stderr.on('data', d => { stderr += d; });
          proc.on('close', (code) => {
            if (code !== 0) {
              res.writeHead(500);
              res.end(JSON.stringify({ status: 'error', message: stderr || 'Search failed' }));
              return;
            }
            try {
              const lines = stdout.trim().split('\n');
              const lastLine = lines.pop() || '{}';
              const result = JSON.parse(lastLine);
              res.writeHead(200);
              res.end(JSON.stringify({ status: 'ok', result }));
            } catch {
              res.writeHead(500);
              res.end(JSON.stringify({ status: 'error', message: 'Failed to parse search output' }));
            }
          });
          proc.on('error', (err) => {
            res.writeHead(500);
            res.end(JSON.stringify({ status: 'error', message: err.message }));
          });
        } catch (err) {
          res.writeHead(500);
          res.end(JSON.stringify({ status: 'error', message: err.message }));
        }
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/knowledge_graph/graph') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', async () => {
        setJson();
        try {
          const { name, maxDepth, limit } = JSON.parse(body || '{}');
          const scriptPath = path.resolve(__dirname, '..', 'knowledge_graph', 'kg_evolver.py');
          if (!fs.existsSync(scriptPath)) {
            res.writeHead(500);
            res.end(JSON.stringify({ status: 'error', message: 'kg_evolver.py not found' }));
            return;
          }
          const pythonPath = process.platform === 'win32' ? 'python' : 'python3';
          const args = [scriptPath, '--db-path', DB_PATH, 'graph', '--name', String(name || '')];
          if (maxDepth) args.push('--max-depth', String(maxDepth));
          if (limit) args.push('--limit', String(limit));
          const proc = spawn(pythonPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
          let stdout = '';
          let stderr = '';
          proc.stdout.on('data', d => { stdout += d; });
          proc.stderr.on('data', d => { stderr += d; });
          proc.on('close', (code) => {
            if (code !== 0) {
              res.writeHead(500);
              res.end(JSON.stringify({ status: 'error', message: stderr || 'Graph query failed' }));
              return;
            }
            try {
              const lines = stdout.trim().split('\n');
              const lastLine = lines.pop() || '{}';
              const result = JSON.parse(lastLine);
              res.writeHead(200);
              res.end(JSON.stringify({ status: 'ok', result }));
            } catch {
              res.writeHead(500);
              res.end(JSON.stringify({ status: 'error', message: 'Failed to parse graph output' }));
            }
          });
          proc.on('error', (err) => {
            res.writeHead(500);
            res.end(JSON.stringify({ status: 'error', message: err.message }));
          });
        } catch (err) {
          res.writeHead(500);
          res.end(JSON.stringify({ status: 'error', message: err.message }));
        }
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/knowledge_graph/hybrid') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', async () => {
        setJson();
        try {
          const { keyword, limit } = JSON.parse(body || '{}');
          const scriptPath = path.resolve(__dirname, '..', 'knowledge_graph', 'kg_evolver.py');
          if (!fs.existsSync(scriptPath)) {
            res.writeHead(500);
            res.end(JSON.stringify({ status: 'error', message: 'kg_evolver.py not found' }));
            return;
          }
          const pythonPath = process.platform === 'win32' ? 'python' : 'python3';
          const args = [scriptPath, '--db-path', DB_PATH, 'hybrid', '--keyword', String(keyword || '')];
          if (limit) args.push('--limit', String(limit));
          const proc = spawn(pythonPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
          let stdout = '';
          let stderr = '';
          proc.stdout.on('data', d => { stdout += d; });
          proc.stderr.on('data', d => { stderr += d; });
          proc.on('close', (code) => {
            if (code !== 0) {
              res.writeHead(500);
              res.end(JSON.stringify({ status: 'error', message: stderr || 'Hybrid search failed' }));
              return;
            }
            try {
              const lines = stdout.trim().split('\n');
              const lastLine = lines.pop() || '{}';
              const result = JSON.parse(lastLine);
              res.writeHead(200);
              res.end(JSON.stringify({ status: 'ok', result }));
            } catch {
              res.writeHead(500);
              res.end(JSON.stringify({ status: 'error', message: 'Failed to parse hybrid output' }));
            }
          });
          proc.on('error', (err) => {
            res.writeHead(500);
            res.end(JSON.stringify({ status: 'error', message: err.message }));
          });
        } catch (err) {
          res.writeHead(500);
          res.end(JSON.stringify({ status: 'error', message: err.message }));
        }
      });
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ status: 'not_found' }));
  });

  server.listen(0, '127.0.0.1', async () => {
    port = server.address().port;
    console.log(`[daemon] HTTP control API on 127.0.0.1:${port}`);
    await heartbeat();
    await loadJobs();
  });
}

async function main() {
  try {
    fs.mkdirSync(JOBS_LOG_DIR, { recursive: true });
    fs.mkdirSync(FINETUNE_JOBS_DIR, { recursive: true });
  } catch {}

  db = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE, (err) => {
    if (err) {
      console.error('[daemon] DB connection failed:', err.message);
      process.exit(1);
    }
  });
  db.exec('PRAGMA busy_timeout = 10000;');

  startHttpServer();

  setInterval(async () => {
    await heartbeat();
  }, HEARTBEAT_INTERVAL_MS);

  const shutdown = () => {
    console.log('[daemon] Shutting down...');
    for (const task of scheduledTasks.values()) task.stop();
    scheduledTasks.clear();
    db.close(() => {
      server?.close(() => {
        process.exit(0);
      });
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main();
