import React, { useCallback, useState, useEffect, useRef } from 'react';
import { BACKEND_URL } from '../config';
import { goUpDirectory as goUpDirectoryApi, readDirectoryStructure, renameFile } from '../api/fileSystem';
import { Code2, FileText, FileJson, BarChart3, File } from 'lucide-react';
import { executeStudioAction, StudioContext } from '../studioActions';
import { getPaneTitle } from '../studioActions/paneActions';
import yaml from 'js-yaml';

const preprocessJinja = (content: string) =>
    content.replace(/(?<!["'])\{\{[^{}]*\}\}(?!["'])/g, (match) => `"${match}"`);

const visibleMessageSlice = (allMessages: any[], count: number) => {
    if (!Array.isArray(allMessages) || allMessages.length === 0) return [];
    let lastMarkerIdx = -1;
    for (let i = allMessages.length - 1; i >= 0; i--) {
        const m = allMessages[i];
        const isCompressionMarker = m?.isCompression || m?.isCompressionIndicator || (m?.role === 'user' && !!m?.parent_message_id);
        if (isCompressionMarker) {
            lastMarkerIdx = i;
            break;
        }
    }
    if (lastMarkerIdx === -1) return allMessages.slice(-count);
    const naturalStart = Math.max(0, allMessages.length - count);
    if (lastMarkerIdx >= naturalStart) return allMessages.slice(-count);
    return [allMessages[lastMarkerIdx], ...allMessages.slice(-Math.max(1, count - 1))];
};

export interface StreamingToolCall {
    id?: string;
    internalId?: string;
    index?: number;
    type?: string;
    function?: { name?: string; arguments?: string };
    name?: string;
    args?: any;
    status?: string;
    result_preview?: string;
}

function normalizeStreamingToolCall(tc: any): StreamingToolCall {
    const args = tc.args ?? tc.function?.arguments;
    return {
        id: tc.id,
        internalId: tc.internalId,
        index: typeof tc.index === 'number' ? tc.index : undefined,
        type: tc.type || 'function',
        function: {
            name: tc.function?.name || tc.name || '',
            arguments: (() => {
                if (args) {
                    return typeof args === 'object' ? JSON.stringify(args, null, 2) : String(args);
                }
                return tc.function?.arguments || '';
            })()
        },
        status: tc.status,
        result_preview: tc.result_preview || tc.result || tc.error || ''
    };
}

export function mergeToolCalls(existing: StreamingToolCall[], incoming: StreamingToolCall[]): StreamingToolCall[] {
    const argsMatch = (a: string, b: string) => {
        if (a === b) return true;
        try {
            return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
        } catch {
            return false;
        }
    };
    const merged: StreamingToolCall[] = existing.map((tc) => ({ ...tc }));

    for (const raw of incoming) {
        const tc = normalizeStreamingToolCall(raw);
        const index = tc.index;
        const id = tc.id || '';
        const funcName = tc.function?.name || '';

        let idx = -1;

        // 1. Match by index when provided (OpenAI-style deltas).
        if (typeof index === 'number' && index >= 0) {
            while (merged.length <= index) {
                merged.push({
                    id: '',
                    internalId: generateId(),
                    type: 'function',
                    function: { name: '', arguments: '' },
                    status: undefined
                });
            }
            idx = index;
        }

        // 2. If no index match, match by id. Prefer incomplete entries, but if
        //    the only id match is a completed/errored call, this is likely the
        //    provider reusing the same id for a new call. In that case fall back
        //    to the most recent incomplete entry with the same function name.
        if (idx < 0 && id) {
            idx = merged.findIndex((mtc) => mtc.id === id && mtc.status !== 'complete' && mtc.status !== 'error');
            if (idx < 0) {
                const idMatchesFinished = merged.some((mtc) => mtc.id === id && (mtc.status === 'complete' || mtc.status === 'error'));
                if (idMatchesFinished && funcName) {
                    for (let i = merged.length - 1; i >= 0; i--) {
                        if (merged[i].function?.name === funcName && merged[i].status !== 'complete' && merged[i].status !== 'error') {
                            idx = i;
                            break;
                        }
                    }
                }
            }
        }

        // 3. No id and no index: try to attach to a recent id-less incomplete
        //    call with the same function name (for providers that omit ids on
        //    argument deltas).
        if (idx < 0 && !id && funcName) {
            for (let i = merged.length - 1; i >= 0; i--) {
                if (
                    merged[i].function?.name === funcName &&
                    merged[i].status !== 'complete' &&
                    merged[i].status !== 'error' &&
                    !merged[i].id
                ) {
                    idx = i;
                    break;
                }
            }
        }

        if (idx >= 0) {
            const existingTc = merged[idx];
            const newArgs = tc.function?.arguments || '';
            const existingArgs = existingTc.function?.arguments || '';
            // OpenAI-style deltas use index to identify a call and arrive in pieces.
            // When matched by index, always accumulate argument chunks. For id/name
            // matches, replace if the new args look like a complete resend (new starts
            // with existing); otherwise accumulate as an incremental chunk.
            const matchedByIndex = typeof tc.index === 'number' && tc.index >= 0;
            const isCompleteResend = !matchedByIndex && existingArgs && (newArgs.startsWith(existingArgs) || argsMatch(existingArgs, newArgs));
            const argumentsValue = matchedByIndex
                ? existingArgs + newArgs
                : isCompleteResend
                    ? newArgs
                    : existingArgs + newArgs;
            merged[idx] = {
                ...existingTc,
                ...tc,
                id: id || existingTc.id || `tc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                internalId: existingTc.internalId || generateId(),
                function: {
                    name: tc.function?.name || existingTc.function?.name || '',
                    arguments: argumentsValue
                }
            };
        } else {
            let finalId = id;
            if (finalId && merged.some((mtc) => mtc.id === finalId)) {
                finalId = `${finalId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            } else if (!finalId) {
                finalId = `tc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            }
            merged.push({ ...tc, id: finalId, internalId: tc.internalId || generateId() });
        }
    }

    return merged;
}

export const refreshMessageIdentity = (allMessages: any[], msg: any) => {
    const idx = allMessages.indexOf(msg);
    if (idx < 0) return msg;
    const next = { ...msg };
    allMessages[idx] = next;
    return next;
};

export const loadTeamCtxFromPath = async (teamPath: string): Promise<any> => {
    try {
        const items = await (window as any).api.readDirectory(teamPath);
        const ctxFile = (items || []).find((item: any) => item.name && item.name.endsWith('.ctx'))?.name;
        if (!ctxFile) return null;
        const result = await (window as any).api.readFileContent(`${teamPath}/${ctxFile}`);
        const raw = typeof result === 'string' ? result : result?.content;
        if (!raw) return null;
        const ctx = yaml.load(preprocessJinja(raw)) || {};
        return ctx;
    } catch {
        return null;
    }
};

export const findProviderForModelFromCtx = (ctx: any, modelValue: string): string | null => {
    if (!ctx || !Array.isArray(ctx.providers)) return null;
    for (const prov of ctx.providers) {
        const pKey = prov?.name || prov?.provider || '';
        if (!pKey) continue;
        if (prov.model === modelValue) return pKey;
        if (Array.isArray(prov.models) && prov.models.includes(modelValue)) return pKey;
    }
    return null;
};

export const triggerAutoTTS = async (text: string) => {
    if (!text?.trim()) return;

    try {

        let engine = 'kokoro';
        let voice = 'af_heart';
        try {
            const stored = localStorage.getItem('incognide_ttsSettings');
            if (stored) {
                const settings = JSON.parse(stored);
                if (settings.engine) engine = settings.engine;
                if (settings.voice) voice = settings.voice;
            }
        } catch (err) {}

        console.log(`[Voice] Triggering auto-TTS with ${engine}/${voice}`);

        const response = await fetch(`${BACKEND_URL}/api/audio/tts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text, engine, voice })
        });

        if (!response.ok) {
            console.error('[Voice] TTS request failed:', await response.text());
            return;
        }

        const result = await response.json();
        if (result.audio) {
            const format = result.format || 'mp3';
            const mimeType = format === 'wav' ? 'audio/wav' : 'audio/mp3';
            const audio = new Audio(`data:${mimeType};base64,${result.audio}`);
            await audio.play();
        }
    } catch (err) {
        console.error('[Voice] Auto-TTS error:', err);
    }
};

export const convertFileToBase64 = (file: File) => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {

            resolve({
                dataUrl: reader.result,
                base64: reader.result.split(',')[1]
            });
        };
        reader.onerror = (error) => reject(error);
        reader.readAsDataURL(file);
    });
};

export const normalizePath = (path: string | null | undefined) => {
    if (!path) return '';
    let normalizedPath = path.replace(/\\/g, '/');
    if (normalizedPath.endsWith('/') && normalizedPath.length > 1) {
        normalizedPath = normalizedPath.slice(0, -1);
    }
    return normalizedPath;
};

export const getFileName = (filePath: string | null | undefined): string => {
    if (!filePath) return '';
    return filePath.replace(/\\/g, '/').split('/').pop() || '';
};

export const getParentPath = (filePath: string | null | undefined): string => {
    if (!filePath) return '';
    const normalized = filePath.replace(/\\/g, '/');
    return normalized.split('/').slice(0, -1).join('/') || '/';
};

export const generateId = () => Math.random().toString(36).substr(2, 9);

export const stripSourcePrefix = (name: string | undefined | null): string => {
    if (!name) return '';
    return name.replace(/^(project:|global:)/, '');
};

const ExtBadge = ({ label, color, bg }: { label: string; color: string; bg: string }) => (
    <span className="flex-shrink-0 inline-flex items-center justify-center rounded" style={{
        width: 16, height: 14, fontSize: label.length > 3 ? '6.5px' : '7.5px', fontWeight: 700,
        fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
        color, background: bg, letterSpacing: '-0.3px', lineHeight: 1,
    }}>
        {label}
    </span>
);

export const getFileIcon = (filename: string) => {
    const ext = filename.split('.').pop()?.toLowerCase() || '';
    const iconProps = { size: 12, className: "flex-shrink-0" };
    switch(ext) {
        case 'py': return <ExtBadge label="py" color="#60a5fa" bg="rgba(96,165,250,0.15)" />;
        case 'js': return <ExtBadge label="js" color="#facc15" bg="rgba(250,204,21,0.15)" />;
        case 'ts': return <ExtBadge label="ts" color="#3b82f6" bg="rgba(59,130,246,0.15)" />;
        case 'tsx': return <ExtBadge label="tsx" color="#38bdf8" bg="rgba(56,189,248,0.12)" />;
        case 'jsx': return <ExtBadge label="jsx" color="#fbbf24" bg="rgba(251,191,36,0.12)" />;
        case 'md': return <ExtBadge label="md" color="#4ade80" bg="rgba(74,222,128,0.12)" />;
        case 'json': return <ExtBadge label="{}" color="#fb923c" bg="rgba(251,146,60,0.15)" />;
        case 'csv': return <ExtBadge label="csv" color="#22c55e" bg="rgba(34,197,94,0.12)" />;
        case 'xlsx': case 'xls': return <ExtBadge label="xls" color="#22c55e" bg="rgba(34,197,94,0.15)" />;
        case 'docx': case 'doc': return <ExtBadge label="doc" color="#3b82f6" bg="rgba(59,130,246,0.15)" />;
        case 'pdf': return <ExtBadge label="pdf" color="#f87171" bg="rgba(248,113,113,0.15)" />;
        case 'pptx': case 'ppt': return <ExtBadge label="ppt" color="#f97316" bg="rgba(249,115,22,0.15)" />;
        case 'html': return <ExtBadge label="htm" color="#f472b6" bg="rgba(244,114,182,0.12)" />;
        case 'css': return <ExtBadge label="css" color="#a78bfa" bg="rgba(167,139,250,0.12)" />;
        case 'yaml': case 'yml': return <ExtBadge label="yml" color="#f9a8d4" bg="rgba(249,168,212,0.12)" />;
        case 'sh': case 'bash': case 'zsh': return <ExtBadge label="sh" color="#a3e635" bg="rgba(163,230,53,0.12)" />;
        case 'sql': return <ExtBadge label="sql" color="#38bdf8" bg="rgba(56,189,248,0.12)" />;
        case 'rs': return <ExtBadge label="rs" color="#fb923c" bg="rgba(251,146,60,0.12)" />;
        case 'go': return <ExtBadge label="go" color="#22d3ee" bg="rgba(34,211,238,0.12)" />;
        case 'c': case 'h': return <ExtBadge label={ext} color="#60a5fa" bg="rgba(96,165,250,0.12)" />;
        case 'cpp': case 'cc': case 'hpp': return <ExtBadge label="c++" color="#818cf8" bg="rgba(129,140,248,0.12)" />;
        case 'java': return <ExtBadge label="java" color="#f97316" bg="rgba(249,115,22,0.12)" />;
        case 'rb': return <ExtBadge label="rb" color="#f87171" bg="rgba(248,113,113,0.12)" />;
        case 'ipynb': return <ExtBadge label="nb" color="#f97316" bg="rgba(249,115,22,0.15)" />;
        case 'exp': return <ExtBadge label="exp" color="#c084fc" bg="rgba(192,132,252,0.15)" />;
        case 'png': case 'jpg': case 'jpeg': case 'gif': case 'svg': case 'webp':
            return <ExtBadge label={ext.slice(0, 3)} color="#e879f9" bg="rgba(232,121,249,0.12)" />;
        case 'stl': return <ExtBadge label="stl" color="#22d3ee" bg="rgba(34,211,238,0.12)" />;
        case 'tex': case 'latex': case 'sty': case 'cls': case 'bib':
            return <span className="flex-shrink-0 inline-flex items-center justify-center rounded" style={{
                width: 16, height: 14, fontSize: '7.5px', fontWeight: 800,
                fontFamily: '"CMU Serif", "Computer Modern", Georgia, serif',
                color: '#4ade80', background: 'rgba(74,222,128,0.12)',
                letterSpacing: '-0.5px', lineHeight: 1,
            }}>
                T<span style={{ fontSize: '6px', verticalAlign: 'sub', marginLeft: '-0.5px' }}>E</span>X
            </span>;

        default: return <File {...iconProps}
            className={`${iconProps.className} text-gray-400`} />;
    }
};

const getRootDomain = (hostname: string): string => {
    const parts = hostname.split('.');

    const multiPartTlds = ['co.uk', 'com.au', 'co.nz', 'co.jp', 'co.kr', 'com.br', 'co.in', 'org.uk', 'ac.uk', 'gov.uk'];
    if (parts.length >= 3) {
        const lastTwo = parts.slice(-2).join('.');
        if (multiPartTlds.includes(lastTwo)) {
            return parts.slice(-3).join('.');
        }
    }
    return parts.length >= 2 ? parts.slice(-2).join('.') : hostname;
};

export const useLoadWebsiteHistory = (
    currentPath: string | null,
    setWebsiteHistory: (history: any[]) => void,
    setCommonSites: (sites: any[]) => void
) => {
    return useCallback(async () => {
    if (!currentPath) return;
    try {
        const response = await window.api.getBrowserHistory(currentPath);
        if (response?.history) {
            setWebsiteHistory(response.history);

            const domainGroups = new Map<string, {
                rootDomain: string;
                totalCount: number;
                favicon: string;
                subdomains: Map<string, { hostname: string; count: number; lastVisited: string; favicon: string }>;
            }>();

            const domainPathSegments = new Map<string, Set<string>>();
            response.history.forEach((item: any) => {
                try {
                    const url = new URL(item.url);
                    const root = getRootDomain(url.hostname);
                    const seg = url.pathname.split('/').filter(Boolean)[0] || '';
                    if (!domainPathSegments.has(root)) domainPathSegments.set(root, new Set());
                    if (seg) domainPathSegments.get(root)!.add(seg);
                } catch {}
            });

            response.history.forEach((item: any) => {
                try {
                    const url = new URL(item.url);
                    const hostname = url.hostname;
                    const root = getRootDomain(hostname);

                    if (!domainGroups.has(root)) {
                        domainGroups.set(root, {
                            rootDomain: root,
                            totalCount: 0,
                            favicon: `https://www.google.com/s2/favicons?domain=${root}&sz=32`,
                            subdomains: new Map()
                        });
                    }
                    const group = domainGroups.get(root)!;
                    group.totalCount++;

                    const pathSegments = domainPathSegments.get(root);
                    const seg = url.pathname.split('/').filter(Boolean)[0] || '';
                    const hasMultiplePaths = pathSegments && pathSegments.size > 1;
                    const subKey = (hasMultiplePaths && seg) ? `${hostname}/${seg}` : hostname;
                    const displayName = (hasMultiplePaths && seg) ? `${hostname}/${seg}` : hostname;

                    if (!group.subdomains.has(subKey)) {
                        group.subdomains.set(subKey, {
                            hostname: displayName,
                            count: 0,
                            lastVisited: item.timestamp,
                            favicon: `https://www.google.com/s2/favicons?domain=${hostname}&sz=32`
                        });
                    }
                    const sub = group.subdomains.get(subKey)!;
                    sub.count++;
                    if (new Date(item.timestamp) > new Date(sub.lastVisited)) {
                        sub.lastVisited = item.timestamp;
                    }
                } catch {}
            });

            const common = Array.from(domainGroups.values())
                .sort((a, b) => b.totalCount - a.totalCount)
                .slice(0, 15)
                .map(g => ({
                    rootDomain: g.rootDomain,
                    totalCount: g.totalCount,
                    favicon: g.favicon,
                    subdomains: Array.from(g.subdomains.values()).sort((a, b) => b.count - a.count)
                }));
            setCommonSites(common);
        }
    } catch (err) {
        console.error('Error loading website history:', err);
    }
}, [currentPath, setWebsiteHistory, setCommonSites]);
};

export const handleBrowserCopyText = (
    browserContextMenu: any,
    setBrowserContextMenu: (menu: any) => void
) => {
    if (browserContextMenu.selectedText) {
        navigator.clipboard.writeText(browserContextMenu.selectedText);
    }

    window.api.browserSetVisibility({ viewId: browserContextMenu.viewId, visible: true });
    setBrowserContextMenu({ isOpen: false, x: 0, y: 0, selectedText: '', viewId: null });
};

export const handleBrowserAddToChat = (
    browserContextMenu: any,
    setBrowserContextMenu: (menu: any) => void,
    setInput: (input: string | ((prev: string) => string)) => void
) => {
    if (browserContextMenu.selectedText) {
        const citation = `[From ${browserContextMenu.pageTitle || 'webpage'}](${browserContextMenu.currentUrl})\n\n> ${browserContextMenu.selectedText}`;
        setInput(prev => `${prev}${prev ? '\n\n' : ''}${citation}`);
    }

    setBrowserContextMenu({
        isOpen: false, x: 0, y: 0,
        selectedText: '', viewId: null,
        currentUrl: '', pageTitle: ''
    });
};

export const handleBrowserAiAction = (
    action: string,
    browserContextMenu: any,
    setBrowserContextMenu: (menu: any) => void,
    setInput: (input: string) => void
) => {
    const { selectedText, viewId } = browserContextMenu;
    if (!selectedText) return;

    let prompt = '';
    switch(action) {
        case 'summarize':
            prompt = `Please summarize the following text from a website:\n\n---\n${selectedText}\n---`;
            break;
        case 'explain':
            prompt = `Please explain the key points of the following text from a website:\n\n---\n${selectedText}\n---`;
            break;
    }
    setInput(prompt);

    setBrowserContextMenu({ isOpen: false, x: 0, y: 0, selectedText: '', viewId: null });
};

export const npcValueFor = (teamPath: string, npcName: string) => `${teamPath}/${npcName}`;

export const resolveNpcBySelection = (npcs: any[], selection: string | null | undefined) => {
    if (!selection) return null;
    return npcs.find((n: any) => n.value === selection) || npcs.find((n: any) => n.name === selection) || null;
};

export const npcBareName = (selection: string | null | undefined) =>
    (selection || '').replace(/^(project:|global:)/, '').split('/').pop() || null;

export const npcSelectionToName = (npcs: any[], selection: string | null | undefined) => {
    const resolved = resolveNpcBySelection(npcs, selection);
    if (resolved?.name) return resolved.name;
    return npcBareName(selection);
};

const npcToolsDataCache = new Map<string, { mtimeMs: number | null; data: any }>();
const npcToolsInflight = new Map<string, Promise<any>>();

export const npcTeamPathsFor = (npcs: any[]) =>
    [...new Set((npcs || []).map((n: any) => n.teamPath).filter(Boolean))] as string[];

export const getNpcFileMtime = async (npc: any): Promise<number | null> => {
    if (!npc?.source_path) return null;
    try {
        const stats = await (window as any).api?.getFileStats?.(npc.source_path);
        return stats?.mtimeMs ?? null;
    } catch {
        return null;
    }
};

export const getNpcToolsCached = async (
    npc: any,
    bareName: string,
    teamPaths: string[],
    currentPath: string | null
): Promise<any> => {
    const key = npc?.value || bareName;
    if (!key) return { npc_tools: [] };
    const inflight = npcToolsInflight.get(key);
    if (inflight) return inflight;
    const promise = (async () => {
        const mtimeMs = await getNpcFileMtime(npc);
        const cached = npcToolsDataCache.get(key);
        if (cached && cached.mtimeMs === mtimeMs) return cached.data;
        const url = `${BACKEND_URL}/api/npc_tools?npc=${encodeURIComponent(bareName)}&registered_teams=${encodeURIComponent(teamPaths.join(','))}&currentPath=${encodeURIComponent(currentPath || '')}`;
        const res = await fetch(url);
        const data = await res.json();
        if (!data?.error) npcToolsDataCache.set(key, { mtimeMs, data });
        return data;
    })().finally(() => { npcToolsInflight.delete(key); });
    npcToolsInflight.set(key, promise);
    return promise;
};

export const preloadNpcTools = (npcs: any[], currentPath: string | null) => {
    const teamPaths = npcTeamPathsFor(npcs);
    for (const npc of npcs || []) {
        const bareName = npc?.name;
        if (!bareName) continue;
        getNpcToolsCached(npc, bareName, teamPaths, currentPath).catch(() => {});
    }
};

export const loadAvailableNPCs = async (
    currentPath: string | null,
    setNpcsLoading: (loading: boolean) => void,
    setNpcsError: (error: string | null) => void,
    setAvailableNPCs: (npcs: any[]) => void
) => {
    const pathToUse = currentPath || '~';
    setNpcsLoading(true);
    setNpcsError(null);
    try {
        const projectTeamPath = normalizePath(`${pathToUse}/npc_team`);
        const teamFetches: Promise<any>[] = [
            window.api.getNPCTeamProject(pathToUse),
        ];
        const teamKeys: string[] = ['project'];
        const teamPaths: Record<string, string> = { project: projectTeamPath };

        try {
            const teamsData = await window.api.teamsRead();
            if (teamsData?.teams) {
                for (const [key, teamPath] of Object.entries(teamsData.teams)) {
                    const resolvedPath = normalizePath(String(teamPath || '').replace(/^~(?=\/|$)/, (window as any).api?.getHomeDir?.() || '/home/user'));
                    // Skip registered teams that point to the same directory as the current project team
                    if (resolvedPath === projectTeamPath) continue;
                    teamKeys.push(key);
                    teamPaths[key] = resolvedPath;
                    teamFetches.push(window.api.getNPCTeamFromPath(key));
                }
            }
        } catch {
        }

        const results = await Promise.allSettled(teamFetches);

        const combinedNPCs: any[] = [];
        const teamConfigs: Record<string, any> = {};
        results.forEach((result, idx) => {
            const teamKey = teamKeys[idx];
            const value = result.status === 'fulfilled' ? result.value : {};
            const npcs = value.npcs || [];
            if (value.teamConfig) {
                teamConfigs[teamKey] = value.teamConfig;
            }
            npcs.forEach((npc: any) => {
                combinedNPCs.push({
                    ...npc,
                    value: npcValueFor(teamPaths[teamKey] || '', npc.name),
                    display_name: `${npc.name} | ${teamKey === 'project' ? 'Project' : (npc.team_name || teamKey)}`,
                    source: teamKey === 'project' ? 'project' : 'global',
                    team: teamKey,
                    teamPath: teamPaths[teamKey] || '',
                    _teamConfig: value.teamConfig,
                });
            });
        });

        setAvailableNPCs(combinedNPCs);
        return { npcs: combinedNPCs, teamConfigs };
    } catch (err: any) {
        console.error('Error fetching NPCs:', err);
        setNpcsError(err.message);
        setAvailableNPCs([]);
        return { npcs: [], teamConfigs: {} };
    } finally {
        setNpcsLoading(false);
    }
};

export const hashContext = (contexts: any[]) => {
    const contentString = contexts
        .map(ctx => {
            if (ctx.type === 'pane_inventory') {
                return `pane_inventory:${(ctx.panes || []).map((p: any) => `${p.paneId}:${p.type}:${p.title}:${p.contentId || p.url || ''}`).join(',')}`;
            }
            return `${ctx.type}:${ctx.path || ctx.url}:${ctx.content?.substring(0, 100)}`;
        })
        .join('|');

    const bytes = new TextEncoder().encode(contentString);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
};

export const gatherWorkspaceContext = (
    contentDataRef: React.MutableRefObject<any>,
    contextFiles?: any[],
    excludedPaneIds?: Set<string>,
    windowId?: string,
    currentPath?: string,
    activePaneId?: string
) => {
    const contexts: any[] = [];

    const panes: any[] = [];
    Object.entries(contentDataRef.current).forEach(([paneId, paneData]: [string, any]) => {
        if (excludedPaneIds && excludedPaneIds.has(paneId)) return;
        if (!paneData?.contentType) return;
        panes.push({
            paneId,
            type: paneData.contentType,
            title: getPaneTitle(paneData),
            contentId: paneData.contentId || null,
            url: paneData.browserUrl || null,
            shellType: paneData.shellType || null,
        });
    });
    if (panes.length > 0) {
        contexts.push({
            type: 'pane_inventory',
            panes,
            windowId: windowId || null,
            currentPath: currentPath || null,
            activePaneId: activePaneId || null,
        });
    }

    Object.entries(contentDataRef.current).forEach(([paneId, paneData]: [string, any]) => {
        if (excludedPaneIds && excludedPaneIds.has(paneId)) return;
        if (!paneData?.contentType) return;

        const title = getPaneTitle(paneData);
        const baseContext: any = {
            paneId,
            type: paneData.contentType,
            title,
            contentId: paneData.contentId || null,
        };

        const fileContentTypes = ['editor', 'latex', 'csv', 'notebook', 'docx', 'pptx', 'exp'];
        if (fileContentTypes.includes(paneData.contentType) && (paneData.fileContent || paneData.contentId)) {
            contexts.push({
                ...baseContext,
                type: 'file',
                path: paneData.contentId,
                content: paneData.fileContent || '',
                source: 'open-pane'
            });
        } else if (paneData.contentType === 'image' && paneData.contentId) {
            contexts.push({
                ...baseContext,
                type: 'image',
                path: paneData.contentId,
                source: 'open-pane'
            });
        } else if (paneData.contentType === 'browser' && paneData.browserUrl) {
            contexts.push({
                ...baseContext,
                type: 'browser',
                url: paneData.browserUrl,
                viewId: paneData.contentId
            });
        } else if (paneData.contentType === 'pdf' && paneData.contentId) {
            contexts.push({
                ...baseContext,
                type: 'pdf',
                path: paneData.contentId
            });
        } else if (paneData.contentType === 'terminal' && paneData.getTerminalContext) {
            try {
                const terminalOutput = paneData.getTerminalContext();
                contexts.push({
                    ...baseContext,
                    type: 'terminal',
                    content: terminalOutput || '',
                    shellType: paneData.shellType || 'system'
                });
            } catch (err) {
                console.warn('Failed to get terminal context:', err);
            }
        } else if (['chat', 'agent'].includes(paneData.contentType)) {
            contexts.push({
                ...baseContext,
                npc: paneData.npc || null,
                model: paneData.model || null,
                source: 'open-pane'
            });
        } else {
            contexts.push({
                ...baseContext,
                source: 'open-pane'
            });
        }
    });

    if (contextFiles && contextFiles.length > 0) {
        contextFiles.forEach((file: any) => {
            const alreadyIncluded = contexts.some(ctx => ctx.type === 'file' && ctx.path === file.path);
            if (!alreadyIncluded && file.content) {
                contexts.push({
                    type: 'file',
                    path: file.path,
                    content: file.content,
                    source: file.source || 'context-panel'
                });
            }
        });
    }

    return contexts;
};

export const useSwitchToPath = (
    windowId: string,
    currentPath: string | null,
    rootLayoutNode: any,
    serializeWorkspace: () => any,
    saveWorkspaceToStorage: (path: string, data: any) => void,
    setRootLayoutNode: (node: any) => void,
    setActiveContentPaneId: (id: string | null) => void,
    contentDataRef: React.MutableRefObject<any>,
    setActiveConversationId: (id: string | null) => void,
    setCurrentFile: (file: string | null) => void,
    setCurrentPath: (path: string) => void
) => {
    return useCallback(async (newPath: string) => {
        if (newPath === currentPath) return;

        try {
            const allWindows = await (window as any).api?.getAllWindowsInfo?.() || [];
            const normNew = newPath.replace(/\/+$/, '');
            const alreadyOpen = allWindows.find((w: any) =>
                w.folderPath && w.folderPath.replace(/\/+$/, '') === normNew
            );
            if (alreadyOpen) {
                await (window as any).api?.openNewWindow?.(newPath);
                return;
            }
        } catch {}

        console.log(`[Window ${windowId}] Switching from ${currentPath} to ${newPath}`);

        if (currentPath && rootLayoutNode) {
            const workspaceData = serializeWorkspace();
            if (workspaceData) {
                saveWorkspaceToStorage(currentPath, workspaceData);
                console.log(`[Window ${windowId}] Saved workspace for ${currentPath}`);
            }
        }

        setRootLayoutNode(null);
        setActiveContentPaneId(null);
        contentDataRef.current = {};
        setActiveConversationId(null);
        setCurrentFile(null);

        setCurrentPath(newPath);
    }, [windowId, currentPath, rootLayoutNode, serializeWorkspace, saveWorkspaceToStorage, setRootLayoutNode, setActiveContentPaneId, contentDataRef, setActiveConversationId, setCurrentFile, setCurrentPath]);
};

export const useDebounce = (value: any, delay: number) => {
    const [debouncedValue, setDebouncedValue] = useState(value);
    useEffect(() => {
        const handler = setTimeout(() => {
            setDebouncedValue(value);
        }, delay);
        return () => clearTimeout(handler);
    }, [value, delay]);
    return debouncedValue;
};

export const useAIEditModalStreamHandlers = (
    aiEditModal: any,
    setAiEditModal: (modal: any) => void,
    setPendingMemories: (memories: any) => void,
    setMemoryApprovalModal: (modal: any) => void,
    setError: (error: string) => void,
    parseAgenticResponse: (response: string, contexts: any[]) => any[],
    contentDataRef: React.MutableRefObject<any>
) => {
    return useEffect(() => {
        if (!aiEditModal.isOpen || !aiEditModal.isLoading) return;

        const currentStreamId = aiEditModal.streamId;

        const handleAIStreamData = (_: any, { streamId, chunk }: any) => {
            if (streamId !== currentStreamId) return;

            try {
                let content = '';
                if (typeof chunk === 'string') {
                    if (chunk.startsWith('data:')) {
                        const dataContent = chunk.replace(/^data:\s*/, '').trim();
                        if (dataContent === '[DONE]') {
                            return;
                        }
                        if (dataContent) {
                            const parsed = JSON.parse(dataContent);
                            if (parsed.type === 'memory_approval') {
                                setPendingMemories((prev: any) => [...prev, ...parsed.memories]);
                                setMemoryApprovalModal({
                                    isOpen: true,
                                    memories: parsed.memories
                                });
                                return;
                            }

                            content = parsed.choices?.[0]?.delta?.content || '';
                        }
                    } else {
                        content = chunk;
                    }
                } else if (chunk && chunk.choices) {
                    content = chunk.choices[0]?.delta?.content || '';
                }

                if (content) {
                    setAiEditModal((prev: any) => ({
                        ...prev,
                        aiResponse: (prev.aiResponse || '') + content
                    }));
                }
            } catch (err) {
                console.error('Error processing AI edit stream chunk:', err);
            }
        };

        const handleAIStreamComplete = async (_: any, { streamId }: any) => {
            if (streamId !== currentStreamId) return;

            setAiEditModal((prev: any) => ({
                ...prev,
                isLoading: false,
            }));

            const latestAiEditModal = aiEditModal;
            console.log('handleAIStreamComplete: Full AI Response for parsing:', latestAiEditModal.aiResponse);

            if (latestAiEditModal.type === 'agentic' && latestAiEditModal.aiResponse) {
                const contexts = gatherWorkspaceContext(contentDataRef).filter((c: any) => c.type === 'file');
                const proposedChanges = parseAgenticResponse(latestAiEditModal.aiResponse, contexts);

                setAiEditModal((prev: any) => ({
                    ...prev,
                    proposedChanges: proposedChanges,
                    showDiff: proposedChanges.length > 0,
                }));
                console.log('handleAIStreamComplete: Proposed changes set:', proposedChanges);
            }
        };

        const handleAIStreamError = (_: any, { streamId, error }: any) => {
            if (streamId !== currentStreamId) return;

            console.error('AI edit stream error:', error);
            setError(error);
            setAiEditModal((prev: any) => ({ ...prev, isLoading: false }));
        };

        const cleanupStreamData = window.api.onStreamData(handleAIStreamData);
        const cleanupStreamComplete = window.api.onStreamComplete(handleAIStreamComplete);
        const cleanupStreamError = window.api.onStreamError(handleAIStreamError);

        return () => {
            cleanupStreamData();
            cleanupStreamComplete();
            cleanupStreamError();
        };
    }, [aiEditModal.isOpen, aiEditModal.isLoading, aiEditModal.streamId, aiEditModal.aiResponse, setAiEditModal, setPendingMemories, setMemoryApprovalModal, setError, parseAgenticResponse, contentDataRef]);
};

export const handleMemoryDecision = async (
    memoryId: string,
    decision: string,
    setPendingMemories: (fn: (prev: any[]) => any[]) => void,
    setError: (error: string) => void,
    finalMemory: any = null
) => {
    try {
        await window.api.approveMemory({
            memory_id: memoryId,
            decision: decision,
            final_memory: finalMemory
        });

        setPendingMemories(prev => prev.filter(m => m.memory_id !== memoryId));
    } catch (err: any) {
        console.error('Error processing memory decision:', err);
        setError(err.message);
    }
};

export const handleBatchMemoryProcess = (
    memories: any[],
    decisions: Record<string, any>,
    handleMemoryDecisionFn: (memoryId: string, decision: string, finalMemory?: any) => Promise<void>,
    setMemoryApprovalModal: (modal: any) => void
) => {
    memories.forEach(memory => {
        const decision = decisions[memory.memory_id];
        if (decision) {
            handleMemoryDecisionFn(memory.memory_id, decision.decision, decision.final_memory);
        }
    });
    setMemoryApprovalModal({ isOpen: false, memories: [] });
};

export const toggleTheme = (setIsDarkMode: (fn: (prev: boolean) => boolean) => void) => {
    setIsDarkMode((prev) => {
        const next = !prev;
        localStorage.setItem('incognide_darkMode', next.toString());
        return next;
    });
};

export const loadDefaultPath = async (
    setCurrentPath: (path: string) => void,
    callback?: (path: string) => void
) => {
    try {
        const data = await window.api.loadGlobalSettings();
        const defaultFolder = data?.global_settings?.default_folder;
        if (defaultFolder) {
            setCurrentPath(defaultFolder);
            if (callback && typeof callback === 'function') {
                callback(defaultFolder);
            }
        }
        return defaultFolder;
    } catch (error) {
        console.error('Error loading default path:', error);
        return null;
    }
};

export const fetchModels = async (
    currentPath: string | null,
    setModelsLoading: (loading: boolean) => void,
    setModelsError: (error: string | null) => void,
    setAvailableModels: (models: any[]) => void
) => {
    const pathToUse = currentPath || '~';
    setModelsLoading(true);
    setModelsError(null);
    try {
        const response = await window.api.getAvailableModels(pathToUse);
        if (response?.models && Array.isArray(response.models)) {
            setAvailableModels(response.models);
            return response.models;
        } else {
            throw new Error(response?.error || "Invalid models response");
        }
    } catch (err: any) {
        console.error('Error fetching models:', err);
        setModelsError(err.message);
        setAvailableModels([]);
        return [];
    } finally {
        setModelsLoading(false);
    }
};
export const loadConversations = async (
    dirPath: string,
    activeConversationId: string | null,
    setDirectoryConversations: (conversations: any[]) => void,
    contentDataRef: React.MutableRefObject<any>,
    initialLoadComplete: React.MutableRefObject<boolean>,
    handleConversationSelect: (id: string) => Promise<void>,
    setError: (error: string) => void
) => {
    let currentActiveId = activeConversationId;
    try {
        const normalizedPath = normalizePath(dirPath);
        if (!normalizedPath) return;
        const response = await window.api.getConversations(normalizedPath);
        const formattedConversations = response?.conversations?.map((conv: any) => {
            const cleanPreview = typeof conv.preview === 'string'
                ? conv.preview.replace(/\s*<context>[\s\S]*?<\/context>\s*/g, '').trim()
                : (conv.preview || '');
            return {
                id: conv.id,
                title: cleanPreview?.split('\n')[0]?.substring(0, 30) || 'New Conversation',
                preview: cleanPreview || 'No content',
                timestamp: conv.timestamp || Date.now(),
                last_message_timestamp: conv.last_message_timestamp || conv.timestamp || Date.now(),
                execution_mode: conv.execution_mode,
                npc: conv.npc,
                model: conv.model,
            };
        }) || [];

        formattedConversations.sort((a: any, b: any) =>
            new Date(b.last_message_timestamp).getTime() - new Date(a.last_message_timestamp).getTime()
        );

        setDirectoryConversations(formattedConversations);

        const hasOpenConversation = Object.values(contentDataRef.current).some(
            (paneData: any) => paneData?.contentType === 'chat' && paneData?.contentId
        );

        const activeExists = formattedConversations.some((c: any) => c.id === currentActiveId);

        if (!activeExists && !hasOpenConversation && initialLoadComplete.current) {
            if (formattedConversations.length > 0) {
                await handleConversationSelect(formattedConversations[0].id);
            }
        } else if (!currentActiveId && !hasOpenConversation && formattedConversations.length > 0 && initialLoadComplete.current) {
            await handleConversationSelect(formattedConversations[0].id);
        } else {
            console.log('[LOAD_CONVOS] Preserving existing conversation selection');
        }

    } catch (err: any) {
        console.error('Error loading conversations:', err);
        setError(err.message);
        setDirectoryConversations([]);
    }
};
export const loadDirectoryStructure = async (
    dirPath: string,
    setFolderStructure: (structure: any) => void,
    loadConversationsFn: (path: string) => Promise<void>,
    setError: (error: string) => void
) => {
    try {
        if (!dirPath) {
            console.error('No directory path provided');
            return {};
        }
        const structureResult = await readDirectoryStructure(dirPath);
        if (structureResult && !structureResult.error) {
            setFolderStructure(structureResult);
        } else {
            console.error('Error loading structure:', structureResult?.error);
            setFolderStructure({ error: structureResult?.error || 'Failed' });
        }
        await loadConversationsFn(dirPath);
        return structureResult;
    } catch (err: any) {
        console.error('Error loading structure:', err);
        setError(err.message);
        setFolderStructure({ error: err.message });
        return { error: err.message };
    }
};

export const useHandleOpenFolderAsWorkspace = (
    currentPath: string | null,
    switchToPath: (path: string) => Promise<void>,
    setSidebarItemContextMenuPos: (pos: any) => void
) => {
    return useCallback(async (folderPath: string) => {
        if (folderPath === currentPath) {
            console.log("Already in this workspace, no need to switch!");
            setSidebarItemContextMenuPos(null);
            return;
        }
        console.log(`Opening folder as workspace: ${folderPath} 🔥`);
        await switchToPath(folderPath);
        setSidebarItemContextMenuPos(null);
    }, [currentPath, switchToPath, setSidebarItemContextMenuPos]);
};

export const goUpDirectory = async (
    currentPath: string | null,
    baseDir: string,
    switchToPath: (path: string) => Promise<void>,
    setError: (error: string) => void
) => {
    try {
        if (!currentPath || currentPath === baseDir) return;
        const newPath = await goUpDirectoryApi(currentPath);
        await switchToPath(newPath);
    } catch (err: any) {
        console.error('Error going up directory:', err);
        setError(err.message);
    }
};

export const usePaneAwareStreamListeners = (
    config: any,
    listenersAttached: React.MutableRefObject<boolean>,
    streamToPaneRef: React.MutableRefObject<Record<string, string>>,
    contentDataRef: React.MutableRefObject<any>,
    paneUpdateEmitter: EventTarget,
    setIsStreaming: (streaming: boolean) => void,
    setAiEditModal: (modal: any) => void,
    parseAgenticResponse: (content: string, contexts: any[]) => any[],
    getConversationStats: (messages: any[]) => any,
    refreshConversations: () => Promise<void>,
    studioContext?: StudioContext | null,
    currentPath?: string,
    onPermissionRequest?: (payload: any) => void
) => {
    const currentPathRef = useRef(currentPath);
    currentPathRef.current = currentPath;

    const studioContextRef = useRef(studioContext);
    studioContextRef.current = studioContext;

    const onPermissionRequestRef = useRef(onPermissionRequest);
    onPermissionRequestRef.current = onPermissionRequest;

    return useEffect(() => {
        if (!config?.stream || listenersAttached.current) {
            return;
        }

        const notifyPaneUpdate = (paneId: string) => {
            paneUpdateEmitter.dispatchEvent(new CustomEvent('pane-update', { detail: { paneId } }));
        };

        const saveAssistantMessage = (paneData: any, msg: any) => {
            const path = currentPathRef.current;
            const payload = {
                message_id: msg.id,
                parent_message_id: msg.parent_message_id || null,
                timestamp: msg.timestamp || new Date().toISOString(),
                role: msg.role === 'decision' ? 'decision' : 'assistant',
                content: msg.content,
                conversation_id: paneData.contentId,
                directory_path: path,
                model: msg.model,
                provider: msg.provider,
                npc: msg.npc,
                execution_mode: paneData.executionMode,
                input_tokens: msg.input_tokens,
                output_tokens: msg.output_tokens,
                cost: msg.cost,
                reasoning_content: msg.reasoningContent || null,
                tool_calls: msg.toolCalls || null,
            };
            (window as any).api.saveMessage(payload).catch((err: any) =>
                console.error('[ASSISTANT_AUTOSAVE] Failed to save assistant message:', err)
            );
        };

        const activeAssistantByStream: Record<string, any> = {};
        const studioExecutedIds = new Set<string>();

        const handleStreamData = (_: any, { streamId: incomingStreamId, chunk }: any) => {
            const targetPaneId = streamToPaneRef.current[incomingStreamId];
            if (!targetPaneId) {
                console.log('[STREAM_LISTENER] No targetPaneId for stream', incomingStreamId);
                return;
            }

            const paneData = contentDataRef.current[targetPaneId];
            if (!paneData || !paneData.chatMessages) {
                console.log('[STREAM_LISTENER] No paneData/chatMessages for', targetPaneId, 'paneData:', !!paneData);
                return;
            }

            const processEvent = (parsed: any, isDecisionFlag: boolean) => {
                let content = '', reasoningContent = '', toolCalls = null, isDecision = isDecisionFlag;
                let usage: { input_tokens: number; output_tokens: number; cost: number } | null = null;

                if (parsed.choices?.[0]?.delta) {
                    isDecision = parsed.choices[0].delta.role === 'decision';
                    content = parsed.choices[0].delta.content || '';
                    reasoningContent = parsed.choices[0].delta.reasoning_content || '';
                    const deltaToolCalls = parsed.choices[0].delta.tool_calls;
                    if (Array.isArray(deltaToolCalls) && deltaToolCalls.length > 0) {
                        toolCalls = deltaToolCalls;
                    }
                }

                if (parsed.type) {
                    const type = parsed.type;
                    if (type === 'progress') {
                        return { progress: parsed.message || 'Loading...' } as any;
                    } else if (type === 'usage') {
                        usage = {
                            input_tokens: parsed.input_tokens || 0,
                            output_tokens: parsed.output_tokens || 0,
                            cost: parsed.cost || 0
                        };
                    } else if (type === 'tool_execution_start' && Array.isArray(parsed.tool_calls)) {
                        toolCalls = parsed.tool_calls;
                    } else if ((type === 'tool_start' || type === 'tool_complete' || type === 'tool_result' || type === 'tool_error') && parsed.name) {
                        toolCalls = [{
                            id: parsed.id || '',
                            type: 'function',
                            function: {
                                name: parsed.name,
                                arguments: parsed.args ? (typeof parsed.args === 'object' ? JSON.stringify(parsed.args, null, 2) : String(parsed.args)) : ''
                            },
                            status: type === 'tool_error' ? 'error' : ((type === 'tool_complete' || type === 'tool_result') ? 'complete' : 'running'),
                            result_preview: parsed.result_preview || parsed.result || parsed.error || ''
                        }];
                    }
                } else if (!content && parsed.tool_calls) {
                    toolCalls = parsed.tool_calls;
                }

                return { content, reasoningContent, toolCalls, isDecision, usage };
            };

            try {
                let message = paneData.chatMessages.allMessages.find((m: any) => m.id === incomingStreamId);
                if (!message) {
                    const streamingSiblings = paneData.chatMessages.allMessages.filter((m: any) => m.streamId === incomingStreamId && m.isStreaming);
                    if (streamingSiblings.length > 0) {
                        message = streamingSiblings[streamingSiblings.length - 1];
                    }
                }
                if (!message) {
                    console.log('[STREAM_LISTENER] Message not found for stream', incomingStreamId, 'in pane', targetPaneId, 'allMessages count:', paneData.chatMessages.allMessages.length);
                    return;
                }
                let currentMsg = activeAssistantByStream[incomingStreamId] || message;
                if (!activeAssistantByStream[incomingStreamId]) {
                    activeAssistantByStream[incomingStreamId] = currentMsg;
                }
                if (!currentMsg.contentParts) {
                    currentMsg.contentParts = [];
                }
                currentMsg.lastStreamAt = Date.now();

                const hasNonReasoningContent = (m: any) => {
                    if (m.content) return true;
                    if (m.toolCalls?.length > 0) return true;
                    if (m.contentParts?.some((p: any) => p.type !== 'reasoning')) return true;
                    return false;
                };

                const rotateAssistantMessage = () => {
                    currentMsg.isStreaming = false;
                    refreshMessageIdentity(paneData.chatMessages.allMessages, currentMsg);
                    const nextId = generateId();
                    const nextMsg = {
                        id: nextId,
                        message_id: nextId,
                        role: 'assistant',
                        content: '',
                        reasoningContent: '',
                        toolCalls: [],
                        contentParts: [],
                        timestamp: new Date().toISOString(),
                        isStreaming: true,
                        streamId: incomingStreamId,
                        parent_message_id: currentMsg.parent_message_id,
                        model: currentMsg.model,
                        provider: currentMsg.provider,
                        npc: currentMsg.npc,
                        executionMode: paneData.executionMode,
                    };
                    paneData.chatMessages.allMessages.push(nextMsg);
                    activeAssistantByStream[incomingStreamId] = nextMsg;
                    currentMsg = nextMsg;
                };

                const appendText = (text: string) => {
                    if (!text) return;
                    if (currentMsg.toolCalls?.some((c: any) => c.status === 'complete' || c.status === 'error')) {
                        rotateAssistantMessage();
                    }
                    currentMsg.content = (currentMsg.content || '') + text;
                    const lastPart = currentMsg.contentParts[currentMsg.contentParts.length - 1];
                    if (lastPart && lastPart.type === 'text') {
                        lastPart.content += text;
                    } else {
                        currentMsg.contentParts.push({ type: 'text', content: text });
                    }
                    if (currentMsg.role === 'assistant' && currentMsg.isStreaming) {
                        saveAssistantMessage(paneData, currentMsg);
                    }
                };

                const appendReasoning = (text: string) => {
                    if (!text) return;
                    if (hasNonReasoningContent(currentMsg)) {
                        rotateAssistantMessage();
                    }
                    currentMsg.reasoningContent = (currentMsg.reasoningContent || '') + text;
                    const lastPart = currentMsg.contentParts[currentMsg.contentParts.length - 1];
                    if (lastPart && lastPart.type === 'reasoning') {
                        lastPart.content += text;
                    } else {
                        currentMsg.contentParts.push({ type: 'reasoning', content: text });
                    }
                    if (currentMsg.role === 'assistant' && currentMsg.isStreaming) {
                        saveAssistantMessage(paneData, currentMsg);
                    }
                };

                const finishStudioCall = (internalId: string, status: string, preview: string) => {
                    const liveMsg = paneData.chatMessages.allMessages.find((m: any) =>
                        m.toolCalls?.some((c: any) => c.internalId === internalId));
                    if (!liveMsg) return;
                    const liveCall = liveMsg.toolCalls.find((c: any) => c.internalId === internalId);
                    if (!liveCall || liveCall.status === 'complete' || liveCall.status === 'error') return;
                    liveCall.status = status;
                    liveCall.result_preview = preview;
                    const next = refreshMessageIdentity(paneData.chatMessages.allMessages, liveMsg);
                    paneData.chatMessages.messages = visibleMessageSlice(paneData.chatMessages.allMessages, paneData.chatMessages.displayedMessageCount || 20);
                    saveAssistantMessage(paneData, next);
                    notifyPaneUpdate(targetPaneId);
                };

                const appendToolCalls = (calls: any[]) => {
                    if (!calls || calls.length === 0) return;
                    const normalizedCalls = calls.map(normalizeStreamingToolCall);

                    const merged = mergeToolCalls(currentMsg.toolCalls || [], normalizedCalls);
                    currentMsg.toolCalls = merged;
                    const callKey = (c: any) => c?.internalId || c?.id || '';
                    const seenKeys = new Set(currentMsg.contentParts
                        .filter((p: any) => p?.type === 'tool_call')
                        .map((p: any) => callKey(p.call)));
                    const nextParts = currentMsg.contentParts.map((p: any) => {
                        if (p?.type !== 'tool_call') return p;
                        const updated = merged.find((tc: any) => tc.internalId && tc.internalId === p.call?.internalId)
                            || merged.find((tc: any) => callKey(tc) !== '' && callKey(tc) === callKey(p.call));
                        return updated ? { type: 'tool_call', call: updated } : p;
                    });
                    for (const tc of merged) {
                        if (callKey(tc) === '' || seenKeys.has(callKey(tc))) continue;
                        nextParts.push({ type: 'tool_call', call: tc });
                    }
                    currentMsg.contentParts = nextParts;

                    const currentStudioContext = studioContextRef.current;
                    if (currentStudioContext) {
                        for (const tc of merged) {
                            const funcName = tc.function?.name || '';
                            if (!funcName.startsWith('studio.')) continue;
                            if (!tc.internalId || studioExecutedIds.has(tc.internalId)) continue;
                            studioExecutedIds.add(tc.internalId);
                            const actionName = funcName.slice(7);
                            let args = {};
                            try {
                                args = JSON.parse(tc.function?.arguments || '{}');
                            } catch (e) {
                                console.warn('[STUDIO] Failed to parse arguments:', tc.function?.arguments);
                            }

                            const internalId = tc.internalId;
                            (async () => {
                                try {
                                    const result = await executeStudioAction(actionName, args, currentStudioContext);
                                    finishStudioCall(internalId, result.success ? 'complete' : 'error', JSON.stringify(result, null, 2));
                                } catch (err) {
                                    console.error(`[STUDIO] Action ${actionName} failed:`, err);
                                    finishStudioCall(internalId, 'error', `Error: ${err}`);
                                }
                            })();
                        }
                    }
                    if (currentMsg.role === 'assistant' && currentMsg.isStreaming) {
                        saveAssistantMessage(paneData, currentMsg);
                    }
                };

                const applyProgress = (progressText: string) => {
                    if (!progressText) return;
                    currentMsg.progressStatus = progressText;
                };

                const applyUsage = (u: any) => {
                    if (!u) return;
                    let inBase = 0, outBase = 0, costBase = 0;
                    for (const m of paneData.chatMessages.allMessages) {
                        if (m.streamId !== incomingStreamId) continue;
                        inBase += m.input_tokens || 0;
                        outBase += m.output_tokens || 0;
                        costBase += m.cost || 0;
                    }
                    currentMsg.input_tokens = (currentMsg.input_tokens || 0) + Math.max(0, (u.input_tokens || 0) - inBase);
                    currentMsg.output_tokens = (currentMsg.output_tokens || 0) + Math.max(0, (u.output_tokens || 0) - outBase);
                    currentMsg.cost = (currentMsg.cost || 0) + Math.max(0, (u.cost || 0) - costBase);
                    paneData.chatStats = getConversationStats(paneData.chatMessages.allMessages);
                    saveAssistantMessage(paneData, currentMsg);
                };

                if (typeof chunk === 'string') {
                    const events = chunk.split(/\n\n/).filter((e: string) => e.trim());
                    for (const event of events) {
                        const trimmedEvent = event.trim();
                        if (!trimmedEvent) continue;

                        if (trimmedEvent.startsWith('data:')) {
                            const dataContent = trimmedEvent.replace(/^data:\s*/, '').trim();
                            if (dataContent === '[DONE]') continue;
                            if (dataContent) {
                                try {
                                    const parsed = JSON.parse(dataContent);
                                    if (parsed.type === 'permission_request') {
                                        onPermissionRequestRef.current?.({ ...parsed, streamId: incomingStreamId, paneId: targetPaneId });
                                        continue;
                                    }
                                    if (parsed.type === 'message_stop' || parsed.type === 'interrupt') {
                                        handleStreamComplete(null, { streamId: incomingStreamId });
                                        continue;
                                    }
                                    const result = processEvent(parsed, currentMsg.role === 'decision');
                                    if (result.content) appendText(result.content);
                                    if (result.reasoningContent) appendReasoning(result.reasoningContent);
                                    if (result.progress) applyProgress(result.progress);
                                    if (result.toolCalls) {
                                        appendToolCalls(result.toolCalls);
                                    }
                                    if (result.isDecision) currentMsg.role = 'decision';
                                    if (result.usage) applyUsage(result.usage);
                                } catch (parseErr) {
                                    console.warn('[STREAM] Failed to parse data event:', dataContent, parseErr);
                                }
                            }
                        } else {
                            appendText(trimmedEvent);
                        }
                    }
                } else if (chunk?.choices) {
                    const isDecision = chunk.choices[0]?.delta?.role === 'decision';
                    if (isDecision) currentMsg.role = 'decision';
                    const content = chunk.choices[0]?.delta?.content || '';
                    const reasoningContent = chunk.choices[0]?.delta?.reasoning_content || '';
                    const toolCalls = chunk.choices[0]?.delta?.tool_calls || chunk.tool_calls || null;
                    if (content) appendText(content);
                    if (reasoningContent) appendReasoning(reasoningContent);
                    if (toolCalls) appendToolCalls(Array.isArray(toolCalls) ? toolCalls : []);
                } else if (chunk?.type) {
                    const type = chunk.type;
                    if (type === 'permission_request') {
                        onPermissionRequestRef.current?.({ ...chunk, streamId: incomingStreamId, paneId: targetPaneId });
                        return;
                    }
                    if (type === 'message_stop' || type === 'interrupt') {
                        handleStreamComplete(null, { streamId: incomingStreamId });
                        return;
                    }
                    if (type === 'usage') {
                        applyUsage({ input_tokens: chunk.input_tokens || 0, output_tokens: chunk.output_tokens || 0, cost: chunk.cost || 0 });
                        paneData.chatStats = getConversationStats(paneData.chatMessages.allMessages);
                    } else if (type === 'tool_execution_start' && Array.isArray(chunk.tool_calls)) {
                        appendToolCalls(chunk.tool_calls);
                    } else if ((type === 'tool_start' || type === 'tool_complete' || type === 'tool_result' || type === 'tool_error') && chunk.name) {
                        appendToolCalls([{
                            id: chunk.id || '',
                            type: 'function',
                            function: {
                                name: chunk.name,
                                arguments: chunk.args ? (typeof chunk.args === 'object' ? JSON.stringify(chunk.args, null, 2) : String(chunk.args)) : ''
                            },
                            status: type === 'tool_error' ? 'error' : ((type === 'tool_complete' || type === 'tool_result') ? 'complete' : 'running'),
                            result_preview: chunk.result_preview || chunk.result || chunk.error || ''
                        }]);
                    }
                }

                currentMsg = refreshMessageIdentity(paneData.chatMessages.allMessages, currentMsg);
                activeAssistantByStream[incomingStreamId] = currentMsg;
                paneData.chatMessages.messages = visibleMessageSlice(paneData.chatMessages.allMessages, paneData.chatMessages.displayedMessageCount || 20);
                notifyPaneUpdate(targetPaneId);
                if (currentMsg.role === 'assistant' && currentMsg.isStreaming && !currentMsg.content) {
                    saveAssistantMessage(paneData, currentMsg);
                }
            } catch (err) {
                console.error('[REACT] Error processing stream chunk:', err, 'Raw chunk:', chunk);
            }
        };

        const handleStreamComplete = async (_: any, { streamId: completedStreamId }: any = {}) => {
            const targetPaneId = streamToPaneRef.current[completedStreamId];
            if (targetPaneId) {
                const paneData = contentDataRef.current[targetPaneId];
                if (paneData?.chatMessages) {
                    const streamMessages = paneData.chatMessages.allMessages.filter((m: any) => m.streamId === completedStreamId);
                    if (streamMessages.length > 0) {
                        for (let i = 0; i < streamMessages.length; i++) {
                            const m = streamMessages[i];
                            m.isStreaming = false;
                            m.streamId = null;
                            markToolCallsInterrupted(m, 'Stream ended before tool reported a result');
                            streamMessages[i] = refreshMessageIdentity(paneData.chatMessages.allMessages, m);
                        }
                        const fullContent = streamMessages.map((m: any) => m.content || '').join('');

                        const recentUserMsgs = paneData.chatMessages.allMessages.filter((m: any) => m.role === 'user').slice(-3);
                        const wasAgentMode = recentUserMsgs.some((m: any) => m.executionMode === 'tool_agent');

                        if (wasAgentMode) {
                            const contexts = gatherWorkspaceContext(contentDataRef).filter((c: any) => c.type === 'file');
                            const proposedChanges = parseAgenticResponse(fullContent, contexts);

                            if (proposedChanges.length > 0) {
                                setAiEditModal({
                                    isOpen: true,
                                    type: 'agentic',
                                    proposedChanges: proposedChanges,
                                    isLoading: false,
                                    selectedText: '',
                                    selectionStart: 0,
                                    selectionEnd: 0,
                                    aiResponse: '',
                                    showDiff: false
                                });
                            } else {
                                console.warn('Agent mode but no changes detected. Response format may be wrong.');
                            }
                        }

                        const wasVoiceInput = recentUserMsgs.length > 0 && recentUserMsgs[recentUserMsgs.length - 1]?.wasVoiceInput;
                        if (wasVoiceInput && fullContent) {
                            triggerAutoTTS(fullContent);
                        }

                        for (const m of streamMessages) {
                            saveAssistantMessage(paneData, m);
                        }
                    }
                    paneData.chatStats = getConversationStats(paneData.chatMessages.allMessages);
                    if (paneData?.permissionRequests) {
                        paneData.permissionRequests = paneData.permissionRequests.filter((r: any) => r.streamId !== completedStreamId);
                    }
                    if (paneData?._closedWithActiveStream) {
                        delete contentDataRef.current[targetPaneId];
                    }
                }
                delete streamToPaneRef.current[completedStreamId];
            }

            if (Object.keys(streamToPaneRef.current).length === 0) {
                setIsStreaming(false);
            }

            if (targetPaneId) notifyPaneUpdate(targetPaneId);
            if (targetPaneId) (window as any).__incognideQueueDrain?.(targetPaneId);
            await refreshConversations();
        };

        const handleStreamError = (_: any, { streamId: errorStreamId, error }: any = {}) => {
            const targetPaneId = streamToPaneRef.current[errorStreamId];
            if (targetPaneId) {
                const paneData = contentDataRef.current[targetPaneId];
                if (paneData?.chatMessages) {
                    const streamMessages = paneData.chatMessages.allMessages.filter((m: any) => m.streamId === errorStreamId);
                    if (streamMessages.length > 0) {
                        const lastMsg = streamMessages[streamMessages.length - 1];
                        lastMsg.content += `\n\n[STREAM ERROR: ${error}]`;
                        lastMsg.type = 'error';
                        for (let i = 0; i < streamMessages.length; i++) {
                            const message = streamMessages[i];
                            message.isStreaming = false;
                            message.streamId = null;
                            markToolCallsInterrupted(message, `Stream error: ${error}`);
                            streamMessages[i] = refreshMessageIdentity(paneData.chatMessages.allMessages, message);
                            saveAssistantMessage(paneData, streamMessages[i]);
                        }
                    }
                }
                if (paneData?.permissionRequests) {
                    paneData.permissionRequests = paneData.permissionRequests.filter((r: any) => r.streamId !== errorStreamId);
                }
                if (paneData?._closedWithActiveStream) {
                    delete contentDataRef.current[targetPaneId];
                }
                delete streamToPaneRef.current[errorStreamId];
            }

            if (Object.keys(streamToPaneRef.current).length === 0) {
                setIsStreaming(false);
            }
            if (targetPaneId) notifyPaneUpdate(targetPaneId);
            if (targetPaneId) (window as any).__incognideQueueDrain?.(targetPaneId);
        };

        const cleanupStreamData = window.api.onStreamData(handleStreamData);
        const cleanupStreamComplete = window.api.onStreamComplete(handleStreamComplete);
        const cleanupStreamError = window.api.onStreamError(handleStreamError);

        const staleStreamInterval = setInterval(() => {
            const activeStreams = Object.keys(streamToPaneRef.current);
            if (activeStreams.length === 0) return;

            for (const streamId of activeStreams) {
                const targetPaneId = streamToPaneRef.current[streamId];
                if (!targetPaneId) continue;
                const paneData = contentDataRef.current[targetPaneId];
                if (!paneData?.chatMessages) continue;
                const streamMessages = paneData.chatMessages.allMessages.filter((m: any) => m.streamId === streamId);
                if (streamMessages.length === 0 || !streamMessages.some((m: any) => m.isStreaming)) {
                    delete streamToPaneRef.current[streamId];
                    continue;
                }

                const lastActivity = Math.max(...streamMessages.map((m: any) => m.lastStreamAt || new Date(m.timestamp).getTime()));
                const elapsed = Date.now() - lastActivity;

                if (elapsed > 300000) {
                    console.warn(`[STREAM] Stale stream detected: ${streamId} (${Math.round(elapsed/1000)}s). Marking as complete.`);
                    for (let i = 0; i < streamMessages.length; i++) {
                        const msg = streamMessages[i];
                        msg.isStreaming = false;
                        msg.streamId = null;
                        markToolCallsInterrupted(msg, 'Stream went stale before tool reported a result');
                        streamMessages[i] = refreshMessageIdentity(paneData.chatMessages.allMessages, msg);
                        saveAssistantMessage(paneData, streamMessages[i]);
                    }
                    delete streamToPaneRef.current[streamId];
                    if (Object.keys(streamToPaneRef.current).length === 0) {
                        setIsStreaming(false);
                    }
                    notifyPaneUpdate(targetPaneId);
                }
            }
        }, 30000);

        listenersAttached.current = true;

        return () => {
            cleanupStreamData();
            cleanupStreamComplete();
            cleanupStreamError();
            clearInterval(staleStreamInterval);
            listenersAttached.current = false;
        };
    }, [config, streamToPaneRef, contentDataRef, paneUpdateEmitter, setIsStreaming, setAiEditModal, parseAgenticResponse, getConversationStats, refreshConversations]);
};

export const useTrackLastActiveChatPane = (
    activeContentPaneId: string | null,
    contentDataRef: React.MutableRefObject<any>,
    setLastActiveChatPaneId: (id: string) => void
) => {
    return useEffect(() => {
        if (activeContentPaneId) {
            const paneData = contentDataRef.current[activeContentPaneId];
            if (paneData && paneData.contentType === 'chat') {
                setLastActiveChatPaneId(activeContentPaneId);
            }
        }
    }, [activeContentPaneId, contentDataRef, setLastActiveChatPaneId]);
};

// Flip every unresolved tool call on a message to a terminal 'error' state.
// Used when a stream ends without the tool reporting a result (interrupt/abort).
export const markToolCallsInterrupted = (msg: any, reason: string) => {
    if (Array.isArray(msg.toolCalls)) {
        for (const tc of msg.toolCalls) {
            if (tc.status !== 'complete' && tc.status !== 'error') {
                tc.status = 'error';
                tc.result_preview = tc.result_preview || reason;
            }
        }
    }
    if (Array.isArray(msg.contentParts)) {
        for (const part of msg.contentParts) {
            if (part.type === 'tool_call' && part.call?.status !== 'complete' && part.call?.status !== 'error') {
                part.call.status = 'error';
                part.call.result_preview = part.call.result_preview || reason;
            }
        }
    }
};

export const handleInterruptStream = async (
    targetPaneId: string | null,
    contentDataRef: React.MutableRefObject<any>,
    streamToPaneRef: React.MutableRefObject<Record<string, string>>,
    setIsStreaming: (streaming: boolean) => void,
    notifyPaneUpdate: (paneId: string) => void,
    currentPath?: string
) => {
    const paneData = contentDataRef.current[targetPaneId || ''];
    const clearPaneStreamingState = () => {
        if (!paneData?.chatMessages?.allMessages) return;
        const all = paneData.chatMessages.allMessages;
        for (const msg of all) {
            if (msg.isStreaming) {
                msg.isStreaming = false;
                msg.streamId = null;
                refreshMessageIdentity(all, msg);
            }
        }
    };

    const clearPermissionRequests = (streamId?: string) => {
        if (!paneData?.permissionRequests) return;
        if (streamId) {
            paneData.permissionRequests = paneData.permissionRequests.filter((r: any) => r.streamId !== streamId);
        } else {
            paneData.permissionRequests = [];
        }
    };

    if (!paneData || !paneData.chatMessages) {
        console.warn("Interrupt clicked but no chat pane found for", targetPaneId);

        // Fallback: interrupt the stream belonging to this pane (not an arbitrary one).
        const fallbackEntry = Object.entries(streamToPaneRef.current)
            .find(([, paneId]) => paneId === targetPaneId);
        const fallbackStreamId = fallbackEntry?.[0]
            ?? (Object.keys(streamToPaneRef.current).length === 1
                ? Object.keys(streamToPaneRef.current)[0]
                : undefined);
        if (fallbackStreamId) {
            try {
                await window.api.interruptStream(fallbackStreamId);
                console.log(`Fallback interrupt sent for stream: ${fallbackStreamId}`);
            } catch (error) {
                console.error(`Fallback interrupt failed for stream ${fallbackStreamId}:`, error);
            }
            delete streamToPaneRef.current[fallbackStreamId];
            if (Object.keys(streamToPaneRef.current).length === 0) {
                setIsStreaming(false);
            }
        }
        clearPermissionRequests(fallbackStreamId);
        clearPaneStreamingState();
        if (targetPaneId) notifyPaneUpdate(targetPaneId);
        return;
    }

    const streamingMessage = paneData.chatMessages.allMessages.find((m: any) => m.isStreaming);
    if (!streamingMessage || !streamingMessage.streamId) {
        console.warn("Interrupt clicked, but no streaming message found in the target pane.");

        const paneStreams = Object.entries(streamToPaneRef.current)
            .filter(([, paneId]) => paneId === targetPaneId)
            .map(([streamId]) => streamId);
        const anyStreamId = paneStreams[0]
            ?? (Object.keys(streamToPaneRef.current).length === 1
                ? Object.keys(streamToPaneRef.current)[0]
                : undefined);
        if (anyStreamId) {
            try {
                await window.api.interruptStream(anyStreamId);
                console.log(`Fallback interrupt sent for stream: ${anyStreamId}`);
            } catch (error) {
                console.error(`Fallback interrupt failed for stream ${anyStreamId}:`, error);
            }
            delete streamToPaneRef.current[anyStreamId];
        }
        if (Object.keys(streamToPaneRef.current).length === 0) {
            setIsStreaming(false);
        }
        clearPermissionRequests(anyStreamId);
        clearPaneStreamingState();
        if (targetPaneId) notifyPaneUpdate(targetPaneId);
        return;
    }

    const streamIdToInterrupt = streamingMessage.streamId;
    console.log(`[REACT] handleInterruptStream: Attempting to interrupt stream: ${streamIdToInterrupt}`);

    streamingMessage.content = (streamingMessage.content || '') + `\n\n[Stream Interrupted by User]`;
    streamingMessage.isStreaming = false;
    streamingMessage.streamId = null;
    markToolCallsInterrupted(streamingMessage, 'Interrupted by user');
    let liveInterrupted = refreshMessageIdentity(paneData.chatMessages.allMessages, streamingMessage);

    // Persist the interrupted state so it survives pane reloads.
    (window as any).api.saveMessage({
        message_id: streamingMessage.id,
        timestamp: streamingMessage.timestamp || new Date().toISOString(),
        role: 'assistant',
        content: streamingMessage.content,
        conversation_id: paneData.contentId,
        directory_path: currentPath,
        model: streamingMessage.model,
        provider: streamingMessage.provider,
        npc: streamingMessage.npc,
        execution_mode: paneData.executionMode,
        input_tokens: streamingMessage.input_tokens,
        output_tokens: streamingMessage.output_tokens,
        cost: streamingMessage.cost,
        reasoning_content: streamingMessage.reasoningContent || null,
        tool_calls: streamingMessage.toolCalls || null,
    }).catch((err: any) => console.error('[INTERRUPT] Failed to save interrupted message:', err));

    delete streamToPaneRef.current[streamIdToInterrupt];
    if (Object.keys(streamToPaneRef.current).length === 0) {
        setIsStreaming(false);
    }

    clearPermissionRequests(streamIdToInterrupt);
    clearPaneStreamingState();
    if (targetPaneId) notifyPaneUpdate(targetPaneId);

    try {
        await window.api.interruptStream(streamIdToInterrupt);
        console.log(`[REACT] handleInterruptStream: API call to interrupt stream ${streamIdToInterrupt} successful.`);
    } catch (error) {
        console.error(`[REACT] handleInterruptStream: API call to interrupt stream ${streamIdToInterrupt} failed:`, error);
        liveInterrupted.content += " [Interruption API call failed]";
        liveInterrupted = refreshMessageIdentity(paneData.chatMessages.allMessages, liveInterrupted);
        if (targetPaneId) notifyPaneUpdate(targetPaneId);
    }
    clearPaneStreamingState();
    if (targetPaneId) notifyPaneUpdate(targetPaneId);
};

export const handleRenameFile = async (
    nodeId: string,
    oldPath: string,
    editedFileName: string,
    setRenamingPaneId: (id: string | null) => void,
    contentDataRef: React.MutableRefObject<any>,
    loadDirectoryStructureFn: (path: string) => Promise<void>,
    currentPath: string | null,
    setRootLayoutNode: (fn: (prev: any) => any) => void,
    setError: (error: string) => void
) => {
    if (!editedFileName.trim() || editedFileName === getFileName(oldPath)) {
        setRenamingPaneId(null);
        return;
    }

    const dirPath = oldPath.substring(0, oldPath.lastIndexOf('/'));
    const newPath = `${dirPath}/${editedFileName}`;

    try {
        const response = await renameFile(oldPath, newPath);
        if (response?.error) throw new Error(response.error);

        if (contentDataRef.current[nodeId]) {
            contentDataRef.current[nodeId].contentId = newPath;
        }

        if (currentPath) {
            await loadDirectoryStructureFn(currentPath);
        }

        setRootLayoutNode(p => ({ ...p }));

    } catch (err: any) {
        console.error("Error renaming file:", err);
        setError(`Failed to rename: ${err.message}`);
    } finally {
        setRenamingPaneId(null);
    }
};
export const getThumbnailIcon = (fileName: string, fileType?: string) => {
    const ext = fileName.split('.').pop()?.toLowerCase() || '';
    const iconProps = { size: 20, className: "flex-shrink-0" };
    if (fileType?.startsWith('image/')) return null;
    switch(ext) {
        case 'pdf': return <FileText {...iconProps} className="text-red-500" />;
        case 'csv': case 'xlsx': case 'xls': return <BarChart3 {...iconProps} className="text-green-500" />;
        case 'json': return <FileJson {...iconProps} className="text-orange-400" />;
        default: return <File {...iconProps} className="text-gray-400" />;
    }
};

export const findNodeByPath = (node: any, path: number[]): any => {
    if (!node || !path) return null;
    let currentNode = node;
    for (const index of path) {
        if (currentNode && currentNode.children && currentNode.children[index]) {
            currentNode = currentNode.children[index];
        } else {
            return null;
        }
    }
    return currentNode;
};

export const findNodePath = (node: any, id: string, currentPath: number[] = []): number[] | null => {
    if (!node) return null;
    if (node.id === id) return currentPath;
    if (node.type === 'split') {
        for (let i = 0; i < node.children.length; i++) {
            const result = findNodePath(node.children[i], id, [...currentPath, i]);
            if (result) return result;
        }
    }
    return null;
};

