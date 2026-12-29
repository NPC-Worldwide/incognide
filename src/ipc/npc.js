const path = require('path');
const fs = require('fs');
const fsPromises = require('fs/promises');
const os = require('os');
const crypto = require('crypto');
const fetch = require('node-fetch');
const yaml = require('js-yaml');
const nunjucks = require('nunjucks');

function hashFile(filePath) {
  try {
    const content = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(content).digest('hex');
  } catch { return null; }
}

function hashBuffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function register(ctx) {
  const { ipcMain, getMainWindow, callBackendApi, BACKEND_URL, log, generateId, activeStreams, appDir, dbQuery, INCOGNIDE_HOME: ctxIncognideHome } = ctx;

  const INCOGNIDE_HOME = ctxIncognideHome || path.join(os.homedir(), '.incognide');
  const INCOGNIDE_TEAM_PATH = path.join(INCOGNIDE_HOME, 'npc_team');
  const senderReloadCleanups = new WeakMap();

  function cleanupStreamsForSender(sender) {
    for (const [streamId, entry] of activeStreams.entries()) {
      if (entry.eventSender !== sender) continue;
      try {
        if (entry.stream && typeof entry.stream.destroy === 'function') {
          entry.stream.destroy();
        }
      } catch {}
      activeStreams.delete(streamId);
      log(`[Main Process] Cleaned up NPC stream ${streamId} because renderer reloaded or was destroyed.`);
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

  (async () => {
    const destBase = INCOGNIDE_TEAM_PATH;
    const manifestPath = path.join(destBase, '.deploy_manifest.json');
    try {
      await fsPromises.mkdir(destBase, { recursive: true });

      let manifest = {};
      try {
        manifest = JSON.parse(await fsPromises.readFile(manifestPath, 'utf8'));
      } catch {  }

      const newManifest = { ...manifest };
      const skippedFiles = [];

      const smartCopyRecursive = async (src, dest, relBase = '') => {
        const stat = await fsPromises.stat(src);
        if (stat.isDirectory()) {
          await fsPromises.mkdir(dest, { recursive: true });
          const entries = await fsPromises.readdir(src);
          for (const entry of entries) {
            await smartCopyRecursive(path.join(src, entry), path.join(dest, entry), relBase ? `${relBase}/${entry}` : entry);
          }
        } else {
          const relPath = relBase;
          const srcContent = await fsPromises.readFile(src);
          const srcHash = hashBuffer(srcContent);

          if (fs.existsSync(dest)) {
            const localHash = hashFile(dest);
            const lastDeployedHash = manifest[relPath];

            if (localHash === srcHash) {
              newManifest[relPath] = srcHash;
            } else if (lastDeployedHash && localHash !== lastDeployedHash) {
              skippedFiles.push(relPath);
              newManifest[relPath] = lastDeployedHash;
            } else if (!lastDeployedHash && localHash !== srcHash) {
              skippedFiles.push(relPath);
            } else {
              await fsPromises.copyFile(src, dest);
              await fsPromises.chmod(dest, 0o644);
              newManifest[relPath] = srcHash;
            }
          } else {
            await fsPromises.copyFile(src, dest);
            await fsPromises.chmod(dest, 0o644);
            newManifest[relPath] = srcHash;
          }
        }
      };

      const npcTeamSrc = path.join(appDir, 'npc_team');
      if (fs.existsSync(npcTeamSrc)) {
        await smartCopyRecursive(npcTeamSrc, destBase);

        const collectSourceFiles = async (dir, relBase = '') => {
          const result = new Set();
          if (!fs.existsSync(dir)) return result;
          const entries = await fsPromises.readdir(dir);
          for (const entry of entries) {
            const full = path.join(dir, entry);
            const rel = relBase ? `${relBase}/${entry}` : entry;
            const stat = await fsPromises.stat(full);
            if (stat.isDirectory()) {
              const sub = await collectSourceFiles(full, rel);
              sub.forEach(s => result.add(s));
            } else {
              result.add(rel);
            }
          }
          return result;
        };
        const sourceFiles = await collectSourceFiles(npcTeamSrc);
        const cleanRemovedFiles = async (dir, relBase = '') => {
          if (!fs.existsSync(dir)) return;
          const entries = await fsPromises.readdir(dir);
          for (const entry of entries) {
            if (entry === '.deploy_manifest.json' || entry === '.git') continue;
            const full = path.join(dir, entry);
            const rel = relBase ? `${relBase}/${entry}` : entry;
            const stat = await fsPromises.stat(full);
            if (stat.isDirectory()) {
              await cleanRemovedFiles(full, rel);
              const remaining = await fsPromises.readdir(full);
              if (remaining.length === 0) await fsPromises.rmdir(full);
            } else if (!sourceFiles.has(rel)) {
              const lastDeployedHash = manifest[rel];
              const localHash = hashFile(full);
              if (lastDeployedHash && localHash === lastDeployedHash) {
                await fsPromises.unlink(full);
                delete newManifest[rel];
                log(`[NPC] Removed stale deployed file: ${rel}`);
              }
            }
          }
        };
        await cleanRemovedFiles(destBase);

        log(`[NPC] Smart-deployed incognide npc_team to ${destBase}`);
      }

      await fsPromises.writeFile(manifestPath, JSON.stringify(newManifest, null, 2));

      if (skippedFiles.length > 0) {
        log(`[NPC] Skipped ${skippedFiles.length} user-modified files: ${skippedFiles.join(', ')}`);
      }
    } catch (e) {
      console.warn('[NPC] Failed to deploy incognide npc_team:', e.message);
    }
  })();

  ipcMain.handle('getAvailableJinxes', async (event, { currentPath, npc }) => {
    try {
        const params = new URLSearchParams();
        if (currentPath) params.append('currentPath', currentPath);
        if (npc) params.append('npc', npc);

        const url = `${BACKEND_URL}/api/jinxes/available?${params.toString()}`;
        log('Fetching available jinxes from:', url);

        const response = await fetch(url);
        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`HTTP error ${response.status}: ${errorText}`);
        }

        const data = await response.json();
        log('Received jinxes:', data.jinxes?.length);
        return data;
    } catch (err) {
        log('Error in getAvailableJinxes handler:', err);
        return { jinxes: [], error: err.message };
    }
  });

  ipcMain.handle('executeJinx', async (event, data) => {
    const currentStreamId = data.streamId || generateId();
    log(`[Main Process] executeJinx: Starting stream with ID: ${currentStreamId}`);

    try {
        const apiUrl = `${BACKEND_URL}/api/jinx/execute`;

        const payload = {
            streamId: currentStreamId,
            jinxName: data.jinxName,
            jinxArgs: data.jinxArgs || [],
            currentPath: data.currentPath,
            conversationId: data.conversationId,
            model: data.model,
            provider: data.provider,
            npc: data.npc,
            npcSource: data.npcSource || 'global',
        };

        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        log(`[Main Process] Backend response status for jinx ${data.jinxName}: ${response.status}`);
        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`HTTP error! Status: ${response.status}. Body: ${errorText}`);
        }

        const stream = response.body;
        if (!stream) {
            event.sender.send('stream-error', {
                streamId: currentStreamId,
                error: 'Backend returned no stream data for jinx execution.'
            });
            return { error: 'Backend returned no stream data.', streamId: currentStreamId };
        }

        activeStreams.set(currentStreamId, {
            stream,
            eventSender: event.sender,
            conversationId: data.conversationId || null,
            windowId: data.windowId || null,
        });
        ensureSenderCleanup(event.sender);

        (function(capturedStreamId) {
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
                log(`[Main Process] Jinx stream ${capturedStreamId} ended.`);
                if (!event.sender.isDestroyed()) {
                    event.sender.send('stream-complete', { streamId: capturedStreamId });
                }
                activeStreams.delete(capturedStreamId);
            });

            stream.on('error', (err) => {
                log(`[Main Process] Jinx stream ${capturedStreamId} error:`, err.message);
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
        log(`[Main Process] Error setting up jinx stream ${currentStreamId}:`, err.message);
        if (event.sender && !event.sender.isDestroyed()) {
            event.sender.send('stream-error', {
                streamId: currentStreamId,
                error: `Failed to execute jinx: ${err.message}`
            });
        }
        return { error: `Failed to execute jinx: ${err.message}`, streamId: currentStreamId };
    }
  });

  async function readJinxesFromDir(dirPath, source) {
    const jinxes = [];
    async function scan(dir, prefix) {
      try {
        const entries = await fsPromises.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            await scan(fullPath, relPath);
          } else if (entry.name.endsWith('.jinx')) {
            try {
              const content = await fsPromises.readFile(fullPath, 'utf8');
              const parsed = yaml.load(content);
              if (parsed && parsed.jinx_name) {
                jinxes.push({
                  name: parsed.jinx_name,
                  description: parsed.description || '',
                  path: relPath.replace(/\.jinx$/, '').replace(/\\/g, '/'),
                  source_path: fullPath,
                  source,
                });
              }
            } catch {}
          }
        }
      } catch {}
    }
    try {
      const jinxDir = path.join(dirPath, 'jinxes');
      await scan(jinxDir, '');
    } catch {}
    return jinxes;
  }

  ipcMain.handle('get-jinxes-team', async (event, teamKey) => {
    try {
      if (!teamKey || typeof teamKey !== 'string') {
        return { jinxes: [], error: 'No team key provided' };
      }
      const teamsPath = path.join(INCOGNIDE_HOME, 'teams.yaml');
      const content = await fsPromises.readFile(teamsPath, 'utf8');
      const parsed = yaml.load(content);
      const teams = parsed?.teams || {};
      const teamPath = teams[teamKey];
      if (!teamPath) {
        return { jinxes: [], error: `Team ${teamKey} not registered` };
      }
      const resolvedPath = String(teamPath).replace(/^~(?=\/|$)/, os.homedir());
      const jinxes = await readJinxesFromDir(resolvedPath, teamKey);
      return { jinxes, error: null };
    } catch (err) {
      console.error('Error loading team jinxes:', err);
      return { jinxes: [], error: err.message };
    }
  });

  ipcMain.handle('get-jinxes-project', async (event, currentPath) => {
    try {
      const jinxes = await readJinxesFromDir(currentPath, 'project');
      return { jinxes, error: null };
    } catch (err) {
      console.error('Error loading project jinxes:', err);
      return { jinxes: [], error: err.message };
    }
  });

  ipcMain.handle('save-jinx', async (event, data) => {
    try {
      const jinx = data.jinx || {};
      let baseDir = data.currentPath || INCOGNIDE_TEAM_PATH;
      if (data.scope === 'global') {
        baseDir = INCOGNIDE_TEAM_PATH;
      } else if (data.globalPath) {
        try {
          const teamsPath = path.join(INCOGNIDE_HOME, 'teams.yaml');
          const content = await fsPromises.readFile(teamsPath, 'utf8');
          const parsed = yaml.load(content);
          const teams = parsed?.teams || {};
          if (teams[data.globalPath]) {
            baseDir = String(teams[data.globalPath]).replace(/^~(?=\/|$)/, os.homedir());
          }
        } catch {}
      }
      const jinxDir = path.join(baseDir, 'jinxes');
      await fsPromises.mkdir(jinxDir, { recursive: true });
      const jinxPath = jinx.path || jinx.name || 'untitled';
      const fileName = jinxPath.endsWith('.jinx') ? jinxPath : `${jinxPath}.jinx`;
      const filePath = path.join(jinxDir, fileName);
      if (fileName.includes('..') || fileName.includes('/')) {
        const subDir = path.dirname(filePath);
        await fsPromises.mkdir(subDir, { recursive: true });
      }
      const cleanJinx = {
        jinx_name: jinx.jinx_name || jinx.name || path.basename(jinxPath, '.jinx'),
        description: jinx.description || '',
        inputs: jinx.inputs || [],
        steps: jinx.steps || [],
      };
      const yamlContent = yaml.dump(cleanJinx, { lineWidth: -1 });
      await fsPromises.writeFile(filePath, yamlContent, 'utf8');
      return { success: true, path: filePath };
    } catch (err) {
      console.error('Error saving jinx:', err);
      return { error: err.message };
    }
  });

  ipcMain.handle('ingest-jinx', async (event, data) => {
    try {
      const url = data.url;
      if (!url) return { error: 'URL is required' };
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      let baseDir = data.currentPath || INCOGNIDE_TEAM_PATH;
      if (data.scope === 'global') {
        baseDir = INCOGNIDE_TEAM_PATH;
      } else if (data.scope === 'team' && data.globalPath) {
        try {
          const teamsPath = path.join(INCOGNIDE_HOME, 'teams.yaml');
          const content = await fsPromises.readFile(teamsPath, 'utf8');
          const parsed = yaml.load(content);
          const teams = parsed?.teams || {};
          if (teams[data.globalPath]) {
            baseDir = String(teams[data.globalPath]).replace(/^~(?=\/|$)/, os.homedir());
          }
        } catch {}
      }
      const jinxDir = path.join(baseDir, 'jinxes');
      await fsPromises.mkdir(jinxDir, { recursive: true });
      let fileName = 'imported.jinx';
      try {
        const parsedUrl = new URL(url);
        const base = path.basename(parsedUrl.pathname) || 'imported';
        fileName = base.endsWith('.jinx') ? base : `${base}.jinx`;
      } catch {}
      const filePath = path.join(jinxDir, fileName);
      await fsPromises.writeFile(filePath, text, 'utf8');
      return { success: true, path: filePath };
    } catch (err) {
      console.error('Error ingesting jinx:', err);
      return { error: err.message };
    }
  });

  ipcMain.handle('delete-jinx', async (event, data) => {
    try {
      const filePath = data.sourcePath;
      if (!filePath) return { error: 'sourcePath is required' };
      await fsPromises.unlink(filePath);
      return { success: true };
    } catch (err) {
      console.error('Error deleting jinx:', err);
      return { error: err.message };
    }
  });

  ipcMain.handle('import-npc-team', async (event, data) => {
    try {
      const response = await fetch(`${BACKEND_URL}/api/npc-team/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || `HTTP ${response.status}`);
      return json;
    } catch (err) {
      console.error('Error importing NPC team:', err);
      return { error: err.message };
    }
  });

  ipcMain.handle('get-jinxes-all-teams', async (event, currentPath) => {
    try {
      let registeredTeams = {};
      try {
        const teamsPath = path.join(INCOGNIDE_HOME, 'teams.yaml');
        const content = await fsPromises.readFile(teamsPath, 'utf8');
        const parsed = yaml.load(content);
        registeredTeams = parsed?.teams || {};
      } catch {}

      const response = {};

      if (currentPath) {
        const projectJinxes = await readJinxesFromDir(currentPath, 'project');
        response.project = projectJinxes.map(j => ({ ...j, team: 'project', scope: 'project' }));
      }

      for (const [teamKey, teamPathRaw] of Object.entries(registeredTeams)) {
        const teamPath = String(teamPathRaw || '').replace(/^~(?=\/|$)/, os.homedir());
        if (!teamPath) continue;
        const teamJinxes = await readJinxesFromDir(teamPath, teamKey);
        response[teamKey] = teamJinxes.map(j => ({ ...j, team: teamKey, scope: 'team' }));
      }

      return { ...response, error: null };
    } catch (err) {
      console.error('Error loading all teams jinxes:', err);
      return { project: [], error: err.message };
    }
  });

  function renderJinjaContent(content) {
    const env = new nunjucks.Environment();
    env.addGlobal('Jinx', (name) => name);
    try {
      return env.renderString(content, {});
    } catch (e) {
      return content;
    }
  }

  function updateFieldInYaml(content, field, newValue) {
    const lines = content.split('\n');
    const result = [];
    let inTargetBlock = false;
    let targetIndent = null;
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const match = line.match(/^(\s*)(\w+):\s*(.*)$/);
      if (match && match[2] === field) {
        inTargetBlock = true;
        targetIndent = match[1].length;
        result.push(`${match[1]}${field}:`);
        if (Array.isArray(newValue)) {
          for (const item of newValue) {
            result.push(`${match[1]}  - ${item}`);
          }
        } else if (typeof newValue === 'string' && newValue.includes('\n')) {
          result.push(`${match[1]}  |2`);
          for (const sub of newValue.split('\n')) {
            result.push(`${match[1]}  ${sub}`);
          }
        } else {
          result[result.length - 1] = `${match[1]}${field}: ${newValue}`;
        }
        i++;
        while (i < lines.length) {
          const next = lines[i];
          if (next.trim() === '') { i++; continue; }
          const indent = next.length - next.trimStart().length;
          if (indent <= targetIndent) break;
          i++;
        }
        inTargetBlock = false;
        continue;
      }
      result.push(line);
      i++;
    }
    return result.join('\n');
  }

  ipcMain.handle('save-npc', async (event, data) => {
    try {
        const npc = data.npc;
        if (!npc || !npc.name) {
            return { error: 'Invalid NPC data' };
        }
        const sourcePath = npc.source_path;
        if (!sourcePath) {
            return { error: 'source_path required' };
        }

        let originalContent = '';
        try {
          originalContent = await fsPromises.readFile(sourcePath, 'utf8');
        } catch {
        }

        if (!originalContent) {
          const cleanNpc = { ...npc };
          delete cleanNpc.source;
          delete cleanNpc.source_path;
          delete cleanNpc.source_ext;
          delete cleanNpc.team;
          if (Array.isArray(cleanNpc.jinxes)) {
            cleanNpc.jinxes = cleanNpc.jinxes.map(j => {
              if (typeof j === 'string' && /^[a-zA-Z0-9_]+$/.test(j)) {
                return `{{ Jinx('${j}') }}`;
              }
              return j;
            });
          }
          const yamlContent = yaml.dump(cleanNpc, { lineWidth: -1 });
          await fsPromises.writeFile(sourcePath, yamlContent, 'utf8');
          return { message: 'NPC saved successfully', error: null };
        }

        let content = originalContent;
        const rendered = renderJinjaContent(originalContent);
        const current = yaml.load(rendered) || {};

        const fieldsToUpdate = ['name', 'model', 'provider', 'api_url', 'api_key', 'primary_directive'];
        for (const field of fieldsToUpdate) {
          if (field in npc && npc[field] !== current[field]) {
            content = updateFieldInYaml(content, field, npc[field]);
          }
        }

        if ('jinxes' in npc && Array.isArray(npc.jinxes)) {
          const jinxValues = npc.jinxes.map(j => {
            if (typeof j === 'string' && /^[a-zA-Z0-9_]+$/.test(j)) {
              return `{{ Jinx('${j}') }}`;
            }
            return String(j);
          });
          content = updateFieldInYaml(content, 'jinxes', jinxValues);
        }

        await fsPromises.writeFile(sourcePath, content, 'utf8');
        return { message: 'NPC saved successfully', error: null };
    } catch (error) {
        return { error: error.message };
    }
  });

  const normalizeJinxes = (jinxes) => {
    if (!Array.isArray(jinxes)) return [];
    return jinxes.map(j => {
      if (typeof j === 'string') return j;
      if (typeof j === 'object' && j !== null) {
        const keys = Object.keys(j);
        for (const k of keys) {
          const match = k.match(/Jinx\(['"]([^'"]+)['"]\)/);
          if (match) return match[1];
        }
        if (keys.length === 1 && typeof keys[0] === 'string' && keys[0].length < 100) return keys[0];
        if (j.name) return j.name;
      }
      return String(j);
    }).filter(j => j && j !== '[object Object]');
  };

  const readNPCTeamFromDir = async (teamDir, source) => {
    try {
      const entries = await fsPromises.readdir(teamDir);
      const npcs = [];
      for (const entry of entries) {
        if (!entry.endsWith('.npc')) continue;
        try {
          const content = await fsPromises.readFile(path.join(teamDir, entry), 'utf8');
          const rendered = renderJinjaContent(content);
          const parsed = yaml.load(rendered);
          if (parsed && parsed.name) {
            npcs.push({
              ...parsed,
              jinxes: normalizeJinxes(parsed.jinxes),
              source,
              source_path: path.join(teamDir, entry),
              source_ext: '.npc',
              team: source,
              _original_content: content,
            });
          }
        } catch (e) {
        }
      }
      return npcs;
    } catch {
      return [];
    }
  };

  function preprocessJinja(content) {
    return content.replace(/(?<!["'])\{\{[^{}]*\}\}(?!["'])/g, (match) => `"${match}"`);
  }

  async function readTeamConfig(teamDir) {
    try {
      const files = await fsPromises.readdir(teamDir);
      const ctxFile = files.find(f => f.endsWith('.ctx'));
      if (!ctxFile) return null;
      const content = await fsPromises.readFile(path.join(teamDir, ctxFile), 'utf8');
      return yaml.load(preprocessJinja(content)) || null;
    } catch {
      return null;
    }
  }

  ipcMain.handle('get-npc-team-from-path', async (event, teamKey) => {
    try {
      if (!teamKey || typeof teamKey !== 'string') {
        return { npcs: [], teamConfig: null };
      }
      const teamsPath = path.join(INCOGNIDE_HOME, 'teams.yaml');
      const content = await fsPromises.readFile(teamsPath, 'utf8');
      const parsed = yaml.load(content);
      const teams = parsed?.teams || {};
      const teamPathRaw = teams[teamKey];
      if (!teamPathRaw) {
        return { npcs: [], teamConfig: null };
      }
      const resolvedPath = String(teamPathRaw).replace(/^~(?=\/|$)/, os.homedir());
      if (!resolvedPath || !fs.existsSync(resolvedPath)) {
        return { npcs: [], teamConfig: null };
      }
      const npcs = await readNPCTeamFromDir(resolvedPath, teamKey);
      const teamConfig = await readTeamConfig(resolvedPath);
      return { npcs, teamConfig };
    } catch (error) {
      console.error('Error reading NPC team from path:', error);
      return { npcs: [], teamConfig: null, error: error.message };
    }
  });

  ipcMain.handle('getNPCTeamProject', async (event, currentPath) => {
    try {
      if (!currentPath || typeof currentPath !== 'string') {
        throw new Error('Invalid currentPath provided');
      }
      const projectTeamDir = path.join(currentPath, 'npc_team');
      const npcs = await readNPCTeamFromDir(projectTeamDir, 'project');
      const teamConfig = await readTeamConfig(projectTeamDir);
      return { npcs, teamConfig };
    } catch (error) {
      console.error('Error reading NPC team:', error);
      return { npcs: [], teamConfig: null, error: error.message };
    }
  });

  ipcMain.handle('deploy-incognide-team', async () => {
    const destBase = INCOGNIDE_TEAM_PATH;
    const manifestPath = path.join(destBase, '.deploy_manifest.json');
    try {
      await fsPromises.mkdir(destBase, { recursive: true });
      const npcTeamSrc = path.join(appDir, 'npc_team');
      const newManifest = {};
      if (fs.existsSync(npcTeamSrc)) {
        const copyAndTrack = async (src, dest, relBase = '') => {
          const stat = await fsPromises.stat(src);
          if (stat.isDirectory()) {
            await fsPromises.mkdir(dest, { recursive: true });
            const entries = await fsPromises.readdir(src);
            for (const entry of entries) {
              await copyAndTrack(path.join(src, entry), path.join(dest, entry), relBase ? `${relBase}/${entry}` : entry);
            }
          } else {
            if (relBase.endsWith('.npc') && fs.existsSync(dest)) {
              newManifest[relBase] = hashFile(dest);
            } else {
              await fsPromises.copyFile(src, dest);
              newManifest[relBase] = hashFile(dest);
            }
          }
        };
        await copyAndTrack(npcTeamSrc, destBase);
        await fsPromises.writeFile(manifestPath, JSON.stringify(newManifest, null, 2));
        log(`[NPC] Force re-deployed incognide npc_team to ${destBase}`);
        return { success: true };
      }
      return { success: true };
    } catch (e) {
      return { error: e.message };
    }
  });

  ipcMain.handle('npc-team:compare-bundled', async () => {
    const destBase = INCOGNIDE_TEAM_PATH;
    const manifestPath = path.join(destBase, '.deploy_manifest.json');
    try {
      let manifest = {};
      try { manifest = JSON.parse(await fsPromises.readFile(manifestPath, 'utf8')); } catch {}

      const npcTeamSrc = path.join(appDir, 'npc_team');
      const mcpSrc = path.join(appDir, 'mcp_servers');
      const results = [];

      const bundledFiles = {};
      const collectBundled = async (src, relBase = '') => {
        if (!fs.existsSync(src)) return;
        const stat = await fsPromises.stat(src);
        if (stat.isDirectory()) {
          const entries = await fsPromises.readdir(src);
          for (const entry of entries) {
            await collectBundled(path.join(src, entry), relBase ? `${relBase}/${entry}` : entry);
          }
        } else {
          bundledFiles[relBase] = hashFile(src);
        }
      };
      await collectBundled(npcTeamSrc);
      const localFiles = {};
      const collectLocal = async (dir, relBase = '') => {
        if (!fs.existsSync(dir)) return;
        const entries = await fsPromises.readdir(dir);
        for (const entry of entries) {
          if (entry === '.deploy_manifest.json' || entry === '.git') continue;
          const fullPath = path.join(dir, entry);
          const stat = await fsPromises.stat(fullPath);
          const rel = relBase ? `${relBase}/${entry}` : entry;
          if (stat.isDirectory()) {
            await collectLocal(fullPath, rel);
          } else {
            localFiles[rel] = hashFile(fullPath);
          }
        }
      };
      await collectLocal(destBase);

      const allFiles = new Set([...Object.keys(bundledFiles), ...Object.keys(localFiles)]);
      for (const file of allFiles) {
        const bundledHash = bundledFiles[file];
        const localHash = localFiles[file];
        const lastDeployedHash = manifest[file];

        if (bundledHash && !localHash) {
          results.push({ file, status: 'new-from-app' });
        } else if (!bundledHash && localHash) {
          results.push({ file, status: 'local-only' });
        } else if (bundledHash === localHash) {
          results.push({ file, status: 'up-to-date' });
        } else {

          const userModified = lastDeployedHash && localHash !== lastDeployedHash;
          const appUpdated = lastDeployedHash && bundledHash !== lastDeployedHash;
          if (userModified && appUpdated) {
            results.push({ file, status: 'both-changed' });
          } else if (userModified) {
            results.push({ file, status: 'user-modified' });
          } else if (appUpdated || !lastDeployedHash) {
            results.push({ file, status: 'app-updated' });
          } else {
            results.push({ file, status: 'up-to-date' });
          }
        }
      }

      return { success: true, files: results };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('npc-team:accept-bundled', async (event, { filePath }) => {
    const destBase = INCOGNIDE_TEAM_PATH;
    const manifestPath = path.join(destBase, '.deploy_manifest.json');
    try {

      const npcTeamSrc = path.join(appDir, 'npc_team');
      let srcPath = path.join(npcTeamSrc, filePath);
      if (!fs.existsSync(srcPath)) {
        srcPath = path.join(appDir, 'mcp_servers', filePath);
      }
      if (!fs.existsSync(srcPath)) return { error: `Bundled file not found: ${filePath}` };

      const destPath = path.join(destBase, filePath);
      await fsPromises.mkdir(path.dirname(destPath), { recursive: true });
      await fsPromises.copyFile(srcPath, destPath);

      let manifest = {};
      try { manifest = JSON.parse(await fsPromises.readFile(manifestPath, 'utf8')); } catch {}
      manifest[filePath] = hashFile(destPath);
      await fsPromises.writeFile(manifestPath, JSON.stringify(manifest, null, 2));

      return { success: true };
    } catch (e) {
      return { error: e.message };
    }
  });

  ipcMain.handle('npc-team:bundled-diff', async (event, { filePath }) => {
    const destBase = INCOGNIDE_TEAM_PATH;
    try {
      const npcTeamSrc = path.join(appDir, 'npc_team');
      let srcPath = path.join(npcTeamSrc, filePath);
      if (!fs.existsSync(srcPath)) srcPath = path.join(appDir, 'mcp_servers', filePath);

      const localPath = path.join(destBase, filePath);
      const bundledContent = fs.existsSync(srcPath) ? await fsPromises.readFile(srcPath, 'utf8') : null;
      const localContent = fs.existsSync(localPath) ? await fsPromises.readFile(localPath, 'utf8') : null;

      return { success: true, bundledContent, localContent };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('npc-team:sync-status', async (event, globalPath) => {
    try {
      const teamPath = globalPath || 'incognide';
      const response = await fetch(`${BACKEND_URL}/api/npc-team/status?team_path=${teamPath}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (err) {
      return { status: 'unavailable', error: err.message };
    }
  });

  ipcMain.handle('npc-team:sync-init', async (event, globalPath) => {
    try {
      const teamPath = globalPath || 'incognide';
      const response = await fetch(`${BACKEND_URL}/api/npc-team/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ team_path: teamPath })
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('npc-team:sync-pull', async (event, globalPath) => {
    try {
      const teamPath = globalPath || 'incognide';
      const response = await fetch(`${BACKEND_URL}/api/npc-team/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ team_path: teamPath })
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('npc-team:sync-resolve', async (event, { filePath, resolution, content, globalPath }) => {
    try {
      const teamPath = globalPath || 'incognide';
      const response = await fetch(`${BACKEND_URL}/api/npc-team/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: filePath, resolution, content, team_path: teamPath })
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('npc-team:sync-commit', async (event, { message, globalPath }) => {
    try {
      const teamPath = globalPath || 'incognide';
      const response = await fetch(`${BACKEND_URL}/api/npc-team/commit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, team_path: teamPath })
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('npc-team:sync-diff', async (event, { filePath, globalPath }) => {
    try {
      const teamPath = globalPath || 'incognide';
      const params = `?team_path=${teamPath}${filePath ? `&file=${encodeURIComponent(filePath)}` : ''}`;
      const response = await fetch(`${BACKEND_URL}/api/npc-team/diff${params}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (err) {
      return { error: err.message };
    }
  });

  async function fetchCtxMcpServers(currentPath) {
    const servers = new Map();
    const addServer = (entry, origin) => {
      if (!entry) return;
      const isObj = typeof entry === 'object' && entry !== null;
      const serverPath = isObj ? entry.value : entry;
      if (serverPath && !servers.has(serverPath)) {
        const info = { serverPath, origin };
        if (isObj) {
          if (entry.env) info.env = entry.env;
          if (entry.name) info.name = entry.name;
          if (entry.id) info.id = entry.id;
        }
        servers.set(serverPath, info);
      }
    };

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
      const globalRes = await fetch(`${BACKEND_URL}/api/context/global`);
      const globalJson = await globalRes.json();
      (globalJson.context?.mcp_servers || []).forEach(s => addServer(s, 'global'));
    } catch (e) {
      console.warn('Failed to load global ctx for MCP servers', e.message);
    }

    if (currentPath) {
      try {
        const projRes = await fetch(`${BACKEND_URL}/api/context/project?path=${encodeURIComponent(currentPath)}`);
        const projJson = await projRes.json();
        (projJson.context?.mcp_servers || []).forEach(s => addServer(s, 'project'));
      } catch (e) {
        console.warn('Failed to load project ctx for MCP servers', e.message);
      }
    }

    try {
      const params = new URLSearchParams();
      if (currentPath) params.append('currentPath', currentPath);
      if (registeredTeamPaths.length) params.append('registered_teams', registeredTeamPaths.join(','));
      const teamRes = await fetch(`${BACKEND_URL}/api/npc_tools?${params.toString()}`);
      const teamJson = await teamRes.json();
      for (const srv of (teamJson.team_servers || [])) {
        const serverPath = srv.path || srv.url || '';
        if (serverPath && !servers.has(serverPath)) {
          const ctxLabel = srv.label || serverPath;
          servers.set(serverPath, {
            serverPath,
            origin: 'auto:team',
            name: ctxLabel,
          });
        }
      }
    } catch (e) {
      console.warn('Failed to load team servers from backend', e.message);
    }

    return Array.from(servers.values());
  }

  ipcMain.handle('mcp:getServers', async (event, { currentPath } = {}) => {
    try {
      const serverList = await fetchCtxMcpServers(currentPath);
      const statuses = [];
      for (const serverInfo of serverList) {
        const { serverPath, origin, env, name, id } = serverInfo;
        try {
          const statusRes = await fetch(`${BACKEND_URL}/api/mcp/server/status?serverPath=${encodeURIComponent(serverPath)}${currentPath ? `&currentPath=${encodeURIComponent(currentPath)}` : ''}`);
          const statusJson = await statusRes.json();
          statuses.push({
            serverPath, origin, name, id, env,
            status: statusJson.status || (statusJson.running ? 'running' : 'unknown'),
            pid: statusJson.pid,
            details: statusJson,
          });
        } catch (err) {
          statuses.push({ serverPath, origin, name, id, env, status: 'error', error: err.message });
        }
      }
      return { servers: statuses, error: null };
    } catch (err) {
      console.error('Error in mcp:getServers', err);
      return { servers: [], error: err.message };
    }
  });

  ipcMain.handle('mcp:getServersForSidebar', async (event, currentPath) => {
    try {
      const ctxServers = await fetchCtxMcpServers(currentPath);
      const servers = ctxServers
        .map(s => ({
        id: s.id || s.serverPath,
        name: s.name || s.serverPath,
        command: s.serverPath,
        origin: s.origin,
        status: 'unknown',
      }));

      let registeredTeams = {};
      try {
        const teamsContent = await fsPromises.readFile(path.join(INCOGNIDE_HOME, 'teams.yaml'), 'utf8');
        const teamsParsed = yaml.load(teamsContent);
        registeredTeams = teamsParsed?.teams || {};
      } catch {}

      for (const [key, teamPathRaw] of Object.entries(registeredTeams)) {
        const teamPath = String(teamPathRaw || '').replace(/^~(?=\/|$)/, os.homedir());
        if (!teamPath) continue;

        try {
          const entries = await fsPromises.readdir(teamPath);
          const mcpFiles = entries.filter(f =>
            f === '.mcp.json' || f === '.mcp_servers.json' || f === 'mcp_servers.json'
          );
          for (const mcpFile of mcpFiles) {
            try {
              const content = await fsPromises.readFile(path.join(teamPath, mcpFile), 'utf8');
              const parsed = JSON.parse(content);
              const mcpServers = parsed.mcpServers || parsed.mcp_servers || {};
              for (const [srvName, srvConfig] of Object.entries(mcpServers)) {
                const cfg = srvConfig;
                const command = [cfg.command, ...(cfg.args || [])].join(' ');
                servers.push({
                  id: `${key}:${srvName}`,
                  name: srvName,
                  command,
                  origin: key,
                  status: 'unknown',
                  env: cfg.env || {},
                });
              }
            } catch {}
          }
        } catch {}
      }

      return { servers, error: null };
    } catch (err) {
      console.error('Error in mcp:getServersForSidebar', err);
      return { servers: [], error: err.message };
    }
  });

  ipcMain.handle('mcp:startServer', async (event, { serverPath, currentPath, envVars } = {}) => {
    try {
      const res = await fetch(`${BACKEND_URL}/api/mcp/server/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverPath, currentPath, envVars })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      return { result: json, error: null };
    } catch (err) {
      console.error('Error starting MCP server', err);
      return { error: err.message };
    }
  });

  ipcMain.handle('mcp:stopServer', async (event, { serverPath } = {}) => {
    try {
      const res = await fetch(`${BACKEND_URL}/api/mcp/server/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverPath })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      return { result: json, error: null };
    } catch (err) {
      console.error('Error stopping MCP server', err);
      return { error: err.message };
    }
  });

  ipcMain.handle('mcp:status', async (event, { serverPath, currentPath } = {}) => {
    try {
      const res = await fetch(`${BACKEND_URL}/api/mcp/server/status?serverPath=${encodeURIComponent(serverPath || '')}${currentPath ? `&currentPath=${encodeURIComponent(currentPath)}` : ''}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      return { status: json, error: null };
    } catch (err) {
      console.error('Error fetching MCP server status', err);
      return { error: err.message };
    }
  });

  const mcpToolsInFlight = new Map();
  ipcMain.handle('mcp:listTools', async (event, { serverPath, conversationId, npc, selected, currentPath } = {}) => {
    if (!serverPath) return { tools: [], error: null };
    const params = new URLSearchParams();
    if (serverPath) params.append('mcpServerPath', serverPath);
    if (conversationId) params.append('conversationId', conversationId);
    if (npc) params.append('npc', npc);
    if (currentPath) params.append('currentPath', currentPath);
    if (selected && selected.length) params.append('selected', selected.join(','));
    const cacheKey = params.toString();
    if (mcpToolsInFlight.has(cacheKey)) {
      return mcpToolsInFlight.get(cacheKey);
    }
    const promise = (async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/api/mcp_tools?${cacheKey}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        return { tools: json.tools || [], error: null };
      } catch (err) {
        console.error('Error listing MCP tools', err);
        return { tools: [], error: err.message };
      } finally {
        mcpToolsInFlight.delete(cacheKey);
      }
    })();
    mcpToolsInFlight.set(cacheKey, promise);
    return promise;
  });

  ipcMain.handle('mcp:addIntegration', async (event, { integrationId, serverScript, envVars, name } = {}) => {
    try {

      const incognideDir = ctx.INCOGNIDE_HOME || path.join(os.homedir(), '.incognide');
      const mcpServersDir = path.join(incognideDir, 'mcp_servers');

      await fsPromises.mkdir(mcpServersDir, { recursive: true });

      const sourcePath = path.join(appDir, 'mcp_servers', serverScript);
      const destPath = path.join(mcpServersDir, serverScript);

      if (!fs.existsSync(sourcePath)) {
        return { error: `MCP server script not found: ${serverScript}` };
      }

      await fsPromises.copyFile(sourcePath, destPath);
      console.log(`[MCP] Copied ${serverScript} to ${destPath}`);

      const serverPath = destPath;

      let globalContext = {};
      const globalCtxPath = path.join(incognideDir, '.ctx');
      try {
        const ctxContent = await fsPromises.readFile(globalCtxPath, 'utf-8');
        globalContext = JSON.parse(ctxContent);
      } catch (e) {

        globalContext = {};
      }

      if (!globalContext.mcp_servers) {
        globalContext.mcp_servers = [];
      }

      const existingIndex = globalContext.mcp_servers.findIndex(s => {
        if (typeof s === 'string') return s === serverPath;
        return s.value === serverPath || s.id === integrationId;
      });

      const serverEntry = {
        id: integrationId,
        name: name,
        value: serverPath,
        env: envVars || {}
      };

      if (existingIndex >= 0) {

        globalContext.mcp_servers[existingIndex] = serverEntry;
      } else {

        globalContext.mcp_servers.push(serverEntry);
      }

      await fsPromises.writeFile(globalCtxPath, JSON.stringify(globalContext, null, 2), 'utf-8');
      console.log(`[MCP] Added ${name} integration to global context`);

      try {
        await fetch(`${BACKEND_URL}/api/context/reload`, { method: 'POST' });
      } catch (e) {

      }

      return { success: true, serverPath, error: null };
    } catch (err) {
      console.error('Error adding MCP integration', err);
      return { error: err.message };
    }
  });

  function buildStoreParams(storePaths) {
    const params = new URLSearchParams();
    if (storePaths && storePaths.length) {
      for (const sp of storePaths) params.append('storePaths', sp);
    }
    return params;
  }

  ipcMain.handle('kg:getGraphData', async (event, { storePaths }) => {
    const params = buildStoreParams(storePaths);
    return await callBackendApi(`${BACKEND_URL}/api/kg/graph?${params.toString()}`);
  });

  ipcMain.handle('kg:listGenerations', async () => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/generations`);
  });

  ipcMain.handle('kg:getNetworkStats', async (event, { storePaths }) => {
    const params = buildStoreParams(storePaths);
    return await callBackendApi(`${BACKEND_URL}/api/kg/network-stats?${params.toString()}`);
  });

  ipcMain.handle('kg:getCooccurrenceNetwork', async (event, { storePaths, minCooccurrence = 2 }) => {
    const params = buildStoreParams(storePaths);
    params.append('min_cooccurrence', minCooccurrence);
    return await callBackendApi(`${BACKEND_URL}/api/kg/cooccurrence?${params.toString()}`);
  });

  ipcMain.handle('kg:getCentralityData', async (event, { storePaths }) => {
    const params = buildStoreParams(storePaths);
    return await callBackendApi(`${BACKEND_URL}/api/kg/centrality?${params.toString()}`);
  });

  ipcMain.handle('kg:triggerProcess', async (event, { type, storePaths }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ process_type: type, storePaths }),
    });
  });

  ipcMain.handle('kg:rollback', async (event, { storePaths }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/rollback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storePaths }),
    });
  });

  ipcMain.handle('kg:addNode', async (event, { nodeId, nodeType = 'concept', properties = {}, storePaths }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/node`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: nodeId, type: nodeType, properties, storePaths }),
    });
  });

  ipcMain.handle('kg:updateNode', async (event, { nodeId, properties, storePaths }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/node/${encodeURIComponent(nodeId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ properties, storePaths }),
    });
  });

  ipcMain.handle('kg:deleteNode', async (event, { nodeId, storePaths }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/node/${encodeURIComponent(nodeId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storePaths }),
    });
  });

  ipcMain.handle('kg:addEdge', async (event, { sourceId, targetId, edgeType = 'related_to', weight = 1, storePaths }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/edge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: sourceId, target: targetId, type: edgeType, weight, storePaths }),
    });
  });

  ipcMain.handle('kg:deleteEdge', async (event, { sourceId, targetId, storePaths }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/edge/${encodeURIComponent(sourceId)}/${encodeURIComponent(targetId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storePaths }),
    });
  });

  ipcMain.handle('kg:getFacts', async (event, { storePaths, limit, offset }) => {
    const params = buildStoreParams(storePaths);
    if (limit) params.append('limit', limit);
    if (offset) params.append('offset', offset);
    return await callBackendApi(`${BACKEND_URL}/api/kg/facts?${params.toString()}`);
  });

  ipcMain.handle('kg:getConcepts', async (event, { storePaths, limit }) => {
    const params = buildStoreParams(storePaths);
    if (limit) params.append('limit', limit);
    return await callBackendApi(`${BACKEND_URL}/api/kg/concepts?${params.toString()}`);
  });

  ipcMain.handle('kg:search:semantic', async (event, { q, storePaths, limit }) => {
    const params = new URLSearchParams();
    if (q) params.append('q', q);
    if (limit) params.append('limit', limit);
    if (storePaths && storePaths.length) {
      for (const sp of storePaths) params.append('storePaths', sp);
    }
    return await callBackendApi(`${BACKEND_URL}/api/kg/search/semantic?${params.toString()}`);
  });

  ipcMain.handle('kg:embed', async (event, { storePaths, batch_size }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storePaths, batch_size })
    });
  });

  ipcMain.handle('kg:ingest', async (event, { content, context, get_concepts, link_concepts_facts, storePaths }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, context, get_concepts, link_concepts_facts, storePaths })
    });
  });

  ipcMain.handle('kg:search', async (event, { q, storePaths, type, limit }) => {
    const params = new URLSearchParams();
    if (q) params.append('q', q);
    if (type) params.append('type', type);
    if (limit) params.append('limit', limit);
    if (storePaths && storePaths.length) {
      for (const sp of storePaths) params.append('storePaths', sp);
    }
    return await callBackendApi(`${BACKEND_URL}/api/kg/search?${params.toString()}`);
  });

  ipcMain.handle('kg:query', async (event, args) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args || {})
    });
  });

  ipcMain.handle('kg:population:list', async () => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/populations`);
  });

  ipcMain.handle('kg:population:create', async (event, args) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/population`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args || {})
    });
  });

  ipcMain.handle('kg:population:get', async (event, id) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/population/${encodeURIComponent(id)}`);
  });

  ipcMain.handle('kg:population:delete', async (event, id) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/population/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  });

  ipcMain.handle('kg:population:evolve', async (event, id) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/population/${encodeURIComponent(id)}/evolve`, {
      method: 'POST'
    });
  });

  ipcMain.handle('kg:individual:get', async (event, { populationId, individualId }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/population/${encodeURIComponent(populationId)}/individual/${encodeURIComponent(individualId)}`);
  });

  ipcMain.handle('kg:individual:updateGenome', async (event, { populationId, individualId, genome }) => {
    return await callBackendApi(`${BACKEND_URL}/api/kg/population/${encodeURIComponent(populationId)}/individual/${encodeURIComponent(individualId)}/genome`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(genome || {})
    });
  });

  ipcMain.handle('memory:search', async (event, { q, npc, team, directory_path, status, limit }) => {
    const params = new URLSearchParams();
    if (q) params.append('q', q);
    if (npc) params.append('npc', npc);
    if (team) params.append('team', team);
    if (directory_path) params.append('directory_path', directory_path);
    if (status) params.append('status', status);
    if (limit) params.append('limit', limit);
    return await callBackendApi(`${BACKEND_URL}/api/memory/search?${params.toString()}`);
  });

  ipcMain.handle('memory:pending', async (event, { npc, team, directory_path, limit }) => {
    const params = new URLSearchParams();
    if (npc) params.append('npc', npc);
    if (team) params.append('team', team);
    if (directory_path) params.append('directory_path', directory_path);
    if (limit) params.append('limit', limit);
    return await callBackendApi(`${BACKEND_URL}/api/memory/pending?${params.toString()}`);
  });

  ipcMain.handle('memory:scope', async (event, { npc, team, directory_path, status }) => {
    const params = new URLSearchParams();
    if (npc) params.append('npc', npc);
    if (team) params.append('team', team);
    if (directory_path) params.append('directory_path', directory_path);
    if (status) params.append('status', status);
    return await callBackendApi(`${BACKEND_URL}/api/memory/scope?${params.toString()}`);
  });

  ipcMain.handle('activity:log', async (event, data) => {
    try {
      await dbQuery(
        `INSERT INTO activity_log (activity_type, activity_data, directory_path, npc, device_id, session_id, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          data.type || 'unknown',
          JSON.stringify(data.data || {}),
          data.directoryPath || null,
          data.npc || null,
          data.deviceId || null,
          data.sessionId || null,
          new Date().toISOString()
        ]
      );
      return { success: true };
    } catch (err) { return { error: err.message }; }
  });

  ipcMain.handle('activity:log-batch', async (event, rows) => {
    try {
      const now = new Date().toISOString();
      const placeholders = [];
      const params = [];
      for (const data of (rows || [])) {
        placeholders.push('(?, ?, ?, ?, ?, ?, ?)');
        params.push(
          data.type || 'unknown',
          JSON.stringify(data.data || {}),
          data.directoryPath || null,
          data.npc || null,
          data.deviceId || null,
          data.sessionId || null,
          now
        );
      }
      if (placeholders.length === 0) return { success: true, count: 0 };
      await dbQuery(
        `INSERT INTO activity_log (activity_type, activity_data, directory_path, npc, device_id, session_id, timestamp) VALUES ${placeholders.join(', ')}`,
        params
      );
      return { success: true, count: rows.length };
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('activity:list', async (event, data = {}) => {
    try {
      const limit = data.limit || 100;
      const typeClause = data.type ? 'AND activity_type = ?' : '';
      const dirClause = data.directoryPath ? 'AND directory_path = ?' : '';
      const sessionClause = data.sessionId ? 'AND session_id = ?' : '';
      const params = [limit];
      if (data.type) params.unshift(data.type);
      if (data.directoryPath) params.unshift(data.directoryPath);
      if (data.sessionId) params.unshift(data.sessionId);
      const rows = await dbQuery(
        `SELECT * FROM activity_log WHERE 1=1 ${typeClause} ${dirClause} ${sessionClause} ORDER BY timestamp DESC LIMIT ?`,
        params
      );
      return { activities: rows };
    } catch (err) { return { error: err.message }; }
  });

  ipcMain.handle('autocomplete:log', async (event, data) => {
    try {
      await dbQuery(
        `INSERT INTO autocomplete_suggestions (timestamp, suggestion_type, input_context, suggestion, accepted, npc, model, provider, directory_path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          new Date().toISOString(),
          data.type || 'text',
          data.inputContext || '',
          data.suggestion || '',
          data.accepted ? 1 : 0,
          data.npc || null,
          data.model || null,
          data.provider || null,
          data.directoryPath || null
        ]
      );
      await dbQuery(
        `INSERT INTO autocomplete_training (suggestion_type, input_text, output_text, accepted, npc, model)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          data.type || 'text',
          data.inputContext || '',
          data.suggestion || '',
          data.accepted ? 1 : 0,
          data.npc || null,
          data.model || null
        ]
      );
      return { success: true };
    } catch (err) { return { error: err.message }; }
  });

  ipcMain.handle('autocomplete:stats', async (event, data = {}) => {
    try {
      const typeClause = data.type ? 'WHERE suggestion_type = ?' : '';
      const params = data.type ? [data.type] : [];
      const rows = await dbQuery(
        `SELECT suggestion_type,
                COUNT(*) as total,
                SUM(accepted) as accepted,
                COUNT(*) - SUM(accepted) as rejected
         FROM autocomplete_suggestions ${typeClause}
         GROUP BY suggestion_type`,
        params
      );
      return { stats: rows };
    } catch (err) { return { error: err.message }; }
  });

  ipcMain.handle('autocomplete:training', async (event, data = {}) => {
    try {
      const typeClause = data.type ? 'WHERE suggestion_type = ?' : '';
      const acceptedClause = data.acceptedOnly ? 'AND accepted = 1' : '';
      const params = [];
      if (data.type) params.push(data.type);
      const limit = data.limit || 1000;
      const rows = await dbQuery(
        `SELECT * FROM autocomplete_training WHERE 1=1 ${typeClause} ${acceptedClause} ORDER BY created_at DESC LIMIT ?`,
        [...params, limit]
      );
      return { data: rows, count: rows.length };
    } catch (err) { return { error: err.message }; }
  });

  ipcMain.handle('knowledge:loadDirs', async (event, { dirs }) => {
    if (!dirs || !dirs.length) return { memories: [], knowledge: [], directory: null };
    const params = new URLSearchParams({ dirs: dirs.join(',') });
    const result = await callBackendApi(`${BACKEND_URL}/api/knowledge/load?${params.toString()}`);
    return JSON.parse(JSON.stringify(result ?? {}));
  });

  ipcMain.handle('knowledge:load', async (event, { currentPath }) => {
    const params = new URLSearchParams();
    if (currentPath) params.append('currentPath', currentPath);
    const result = await callBackendApi(`${BACKEND_URL}/api/knowledge/load?${params.toString()}`);
    return JSON.parse(JSON.stringify(result ?? {}));
  });

  ipcMain.handle('knowledge:search', async (event, { q, currentPath, limit }) => {
    const params = new URLSearchParams();
    if (q) params.append('q', q);
    if (currentPath) params.append('currentPath', currentPath);
    if (limit) params.append('limit', limit);
    return await callBackendApi(`${BACKEND_URL}/api/knowledge/search?${params.toString()}`);
  });

  ipcMain.handle('knowledge:memories', async (event, { currentPath, status, limit }) => {
    const params = new URLSearchParams();
    if (currentPath) params.append('currentPath', currentPath);
    if (status) params.append('status', status);
    if (limit) params.append('limit', limit);
    return await callBackendApi(`${BACKEND_URL}/api/knowledge/memories?${params.toString()}`);
  });

  ipcMain.handle('knowledge:links', async (event, { currentPath, mem_id }) => {
    const params = new URLSearchParams();
    if (currentPath) params.append('currentPath', currentPath);
    if (mem_id) params.append('mem_id', mem_id);
    return await callBackendApi(`${BACKEND_URL}/api/knowledge/links?${params.toString()}`);
  });

  ipcMain.handle('knowledge:link', async (event, { currentPath, from, to, relation, agent }) => {
    const response = await fetch(`${BACKEND_URL}/api/knowledge/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPath, from, to, relation, agent }),
    });
    return await response.json();
  });

  ipcMain.handle('knowledge:extract', async (event, { conversationText, conversationId, currentPath, model, provider, npc, team }) => {
    const response = await fetch(`${BACKEND_URL}/api/knowledge/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversation_text: conversationText,
        conversation_id: conversationId,
        currentPath,
        model,
        provider,
        npc,
        team,
      }),
    });
    return await response.json();
  });

  ipcMain.handle('knowledge:extractAndStore', async (event, { conversationText, conversationId, currentPath, model, provider, npc, team }) => {
    const response = await fetch(`${BACKEND_URL}/api/knowledge/extract-and-store`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversation_text: conversationText,
        conversation_id: conversationId,
        currentPath,
        model,
        provider,
        npc,
        team,
      }),
    });
    return await response.json();
  });

  ipcMain.handle('knowledge:context', async (event, { currentPath, max_memories }) => {
    const params = new URLSearchParams();
    if (currentPath) params.append('currentPath', currentPath);
    if (max_memories) params.append('max_memories', max_memories);
    return await callBackendApi(`${BACKEND_URL}/api/knowledge/context?${params.toString()}`);
  });

  ipcMain.handle('knowledge:all_memories', async (event, { limit }) => {
    const params = new URLSearchParams();
    if (limit) params.append('limit', limit);
    return await callBackendApi(`${BACKEND_URL}/api/knowledge/all_memories?${params.toString()}`);
  });

  ipcMain.handle('knowledge:all_search', async (event, { q, limit }) => {
    const params = new URLSearchParams();
    if (q) params.append('q', q);
    if (limit) params.append('limit', limit);
    return await callBackendApi(`${BACKEND_URL}/api/knowledge/all_search?${params.toString()}`);
  });

  ipcMain.handle('knowledge:memory_update', async (event, { currentPath, id, status, final_memory }) => {
    const response = await fetch(`${BACKEND_URL}/api/knowledge/memory/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPath, id, status, final_memory }),
    });
    return await response.json();
  });

  ipcMain.handle('knowledge:memory_delete', async (event, { currentPath, id }) => {
    const response = await fetch(`${BACKEND_URL}/api/knowledge/memory/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPath, id }),
    });
    return await response.json();
  });

  ipcMain.handle('memory:approve', async (event, { approvals }) => {
    try {
      const response = await fetch(`${BACKEND_URL}/api/memory/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approvals })
      });
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      console.error('[Main Process] Memory approve error:', error);
      return { error: error.message };
    }
  });

  ipcMain.handle('save-map', async (event, data) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/maps/save`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        return await response.json();
    } catch (err) {
        console.error('Error saving map:', err);
        return { error: err.message };
    }
  });

  ipcMain.handle('load-map', async (event, filePath) => {
    try {
        const response = await fetch(`${BACKEND_URL}/api/maps/load?path=${encodeURIComponent(filePath)}`);
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        return await response.json();
    } catch (err) {
        console.error('Error loading map:', err);
        return { error: err.message };
    }
  });

  async function findCtxFile(teamDir) {
    try {
      const files = await fsPromises.readdir(teamDir);
      const ctxFile = files.find(f => f.endsWith('.ctx'));
      if (ctxFile) return path.join(teamDir, ctxFile);
    } catch (e) {  }
    return null;
  }



  ipcMain.handle('get-project-context', async (event, path) => {
    if (!path) return { error: 'Path is required' };
    const url = `${BACKEND_URL}/api/context/project?path=${encodeURIComponent(path)}`;
    return await callBackendApi(url);
  });

  ipcMain.handle('save-project-context', async (event, { path, contextData }) => {
    if (!path) return { error: 'Path is required' };
    const url = `${BACKEND_URL}/api/context/project`;
    return await callBackendApi(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, context: contextData }),
    });
  });

  ipcMain.handle('init-project-team', async (event, projectPath) => {
    if (!projectPath) return { error: 'Path is required' };
    const url = `${BACKEND_URL}/api/context/project/init`;
    return await callBackendApi(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: projectPath }),
    });
  });

}

module.exports = { register };
