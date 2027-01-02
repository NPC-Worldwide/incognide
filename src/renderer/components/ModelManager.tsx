import React, { useState, useEffect, useRef, useMemo } from "react";
import { DownloadCloud, Trash2, MessageSquare, Send, X, ChevronRight, RefreshCw, Plus, Globe, FileCode } from "lucide-react";
import { Card, Button, Input } from "npcts";
import OrcaRouterConfig from './OrcaRouterConfig';

const isMac = navigator.platform.toLowerCase().includes('mac') || navigator.userAgent.toLowerCase().includes('mac');

const LOCAL_PROVIDERS: Record<string, any> = {
    gguf: { name: 'GGUF/GGML', description: 'Direct model files (no server)', defaultPort: null, docsUrl: 'https://huggingface.co/docs/hub/gguf', color: 'text-orange-400', bgColor: 'bg-orange-600', local: true },
    llamacpp: { name: 'llama.cpp Server', description: 'C++ inference server', defaultPort: 9931, docsUrl: 'https://github.com/ggerganov/llama.cpp', color: 'text-green-400', bgColor: 'bg-green-600', local: true },
    lmstudio: { name: 'LM Studio', description: 'Desktop local LLM runner', defaultPort: 1234, docsUrl: 'https://lmstudio.ai', color: 'text-purple-400', bgColor: 'bg-purple-600', local: true },
    ollama: { name: 'Ollama', description: 'Local LLM server', defaultPort: 11434, docsUrl: 'https://ollama.ai', color: 'text-blue-400', bgColor: 'bg-blue-600', local: true },
    ...(isMac ? { omlx: { name: 'OMLX', description: 'Apple Silicon optimized', defaultPort: 8000, docsUrl: 'https://github.com/jundot/omlx', color: 'text-pink-400', bgColor: 'bg-pink-600', local: true } } : {}),
};

export const API_PROVIDER_META: Record<string, { name: string; color: string; bgColor: string; docsUrl: string; defaultModel?: string; baseUrl?: string }> = {
    api_route: { name: 'API Route', color: 'text-teal-400', bgColor: 'bg-teal-600', docsUrl: 'https://api-route.com', defaultModel: 'gpt-6.1-sol' },
    aigrow: { name: 'AIGROW', color: 'text-violet-300', bgColor: 'bg-violet-600', docsUrl: 'https://aigrow.gg/ai-api/guide', defaultModel: 'claude-haiku-5.5' },
    anthropic: { name: 'Anthropic', color: 'text-amber-400', bgColor: 'bg-amber-600', docsUrl: 'https://docs.anthropic.com/en/docs/about-claude/models', defaultModel: 'claude-sonnet-4' },
    atlara: { name: 'Atlara', color: 'text-teal-300', bgColor: 'bg-teal-600', docsUrl: 'https://cloud.atlara.ai/docs', defaultModel: 'DeepSeek-V4.1-Flash' },        
    atlascloud: { name: 'Atlas Cloud', color: 'text-sky-400', bgColor: 'bg-sky-600', docsUrl: 'https://www.atlascloud.ai/docs', defaultModel: 'deepseek-ai/deepseek-v4-flash' },
    bf16: { name: 'bf16.ai', color: 'text-emerald-300', bgColor: 'bg-emerald-700', docsUrl: 'https://bf16.ai/docs', defaultModel: 'deepseek/deepseek-v4.1-flash-uncensored' },
    cheapaimodel: { name: 'cheapaimodel', color: 'text-orange-300', bgColor: 'bg-orange-500', docsUrl: 'https://cheapaimodel.ai/docs', defaultModel: 'deepseek-v4-1-flash' },
    cheaperinference: { name: 'Cheaper Inference', color: 'text-emerald-400', bgColor: 'bg-emerald-600', docsUrl: 'https://cheaperinference.com/docs', defaultModel: 'gpt-5.4-mini' },
    deepseek: { name: 'DeepSeek', color: 'text-cyan-400', bgColor: 'bg-cyan-600', docsUrl: 'https://api-docs.deepseek.com/', defaultModel: 'deepseek-chat' },
    demonroute: { name: 'DemonRoute', color: 'text-red-400', bgColor: 'bg-red-600', docsUrl: 'https://demonroute.com/docs', defaultModel: 'hermes-3-llama-3-1-70b' },
    gemini: { name: 'Gemini', color: 'text-blue-400', bgColor: 'bg-blue-600', docsUrl: 'https://ai.google.dev/gemini-api/docs/models', defaultModel: 'gemini-2.5-flash' },
    groq: { name: 'Groq', color: 'text-orange-400', bgColor: 'bg-orange-600', docsUrl: 'https://console.groq.com/docs/models', defaultModel: 'llama-3.3-70b-versatile' },
    hopscotch: { name: 'Hopscotch', color: 'text-lime-300', bgColor: 'bg-lime-700', docsUrl: 'https://docs.hopscotchlabs.ai/integrations/overview', defaultModel: 'z-ai/glm-5.3' },
    impact_relay: { name: 'Impact Relay', color: 'text-rose-400', bgColor: 'bg-rose-600', docsUrl: 'https://impact-relay.com/docs', defaultModel: 'deepseek-v4.1-flash-free' },
    infer: { name: 'Infer', color: 'text-sky-300', bgColor: 'bg-sky-700', docsUrl: 'https://infer.flow7.org/docs', defaultModel: 'infer/gpt-6.2-sol:low-cost' },
    infron: { name: 'Infron', color: 'text-blue-300', bgColor: 'bg-blue-700', docsUrl: 'https://infron.ai/docs/frameworks-and-integrations/openai-sdk', defaultModel: 'openai/gpt-4o-mini', baseUrl: 'https://llm.onerouter.pro/v1' },
    mistral: { name: 'Mistral', color: 'text-indigo-400', bgColor: 'bg-indigo-600', docsUrl: 'https://docs.mistral.ai/getting-started/models/models_overview/', defaultModel: 'mistral-large-latest' },
    moonshot: { name: 'Moonshot', color: 'text-pink-400', bgColor: 'bg-pink-600', docsUrl: 'https://platform.moonshot.cn/docs/intro', defaultModel: 'moonshot-v1-8k' },
    nodecode: { name: 'Nodecode', color: 'text-slate-300', bgColor: 'bg-slate-700', docsUrl: 'https://nodecode.ai/docs/cyber', defaultModel: 'nodecode-cyber-v1' },
    onomeo: { name: 'onomeo', color: 'text-yellow-300', bgColor: 'bg-yellow-600', docsUrl: 'https://onomeo.com/integrations', defaultModel: 'deepseek-v4.1-flash' },
    openai: { name: 'OpenAI', color: 'text-green-400', bgColor: 'bg-green-600', docsUrl: 'https://platform.openai.com/docs/models', defaultModel: 'gpt-4o' },
    openrouter: { name: 'OpenRouter', color: 'text-violet-400', bgColor: 'bg-violet-600', docsUrl: 'https://openrouter.ai/models', defaultModel: 'openai/gpt-4o' },
    orcarouter: { name: 'OrcaRouter', color: 'text-cyan-300', bgColor: 'bg-cyan-600', docsUrl: 'https://www.orcarouter.ai', defaultModel: 'orcarouter/auto' },
    perplexity: { name: 'Perplexity', color: 'text-sky-400', bgColor: 'bg-sky-600', docsUrl: 'https://docs.perplexity.ai/', defaultModel: 'sonar-pro' },
    requesty: { name: 'Requesty', color: 'text-rose-400', bgColor: 'bg-rose-600', docsUrl: 'https://docs.requesty.ai', defaultModel: 'openai/gpt-4o-mini' },
    standardcompute: { name: 'Standard Compute', color: 'text-lime-400', bgColor: 'bg-lime-600', docsUrl: 'https://standardcompute.com', defaultModel: 'StandardCompute' },
    straitly: { name: 'Straitly', color: 'text-sky-300', bgColor: 'bg-sky-700', docsUrl: 'https://straitly.ai/docs', defaultModel: 'openai/gpt-4o-mini' },
    runcrate: { name: 'Runcrate', color: 'text-blue-400', bgColor: 'bg-blue-700', docsUrl: 'https://runcrate.ai/docs/models/overview', defaultModel: 'deepseek-ai/DeepSeek-V4.1-Flash' },
    synap: { name: 'Synap', color: 'text-fuchsia-400', bgColor: 'bg-fuchsia-600', docsUrl: 'https://synap402.com', defaultModel: 'synap-v1' },
    together: { name: 'Together', color: 'text-teal-400', bgColor: 'bg-teal-600', docsUrl: 'https://docs.together.ai/docs/models', defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo' },
    trustedrouter: { name: 'TrustedRouter', color: 'text-cyan-300', bgColor: 'bg-cyan-700', docsUrl: 'https://trustedrouter.com/docs?utm_source=incognide', defaultModel: 'deepseek/deepseek-v4-flash' },
    uberllm: { name: 'MartLLM', color: 'text-indigo-300', bgColor: 'bg-indigo-700', docsUrl: 'https://martllm.com/docs/quickstart', defaultModel: 'deepseek/deepseek-v4-flash' },
    worldrouter: { name: 'WorldRouter', color: 'text-amber-300', bgColor: 'bg-amber-600', docsUrl: 'https://worldrouter.ai/docs/quickstart', defaultModel: 'claude-sonnet-5-5' },
    xai: { name: 'xAI', color: 'text-gray-300', bgColor: 'bg-gray-600', docsUrl: 'https://docs.x.ai/', defaultModel: 'grok-3' },
};

const ModelList = ({ models, activeProvider, isDeleting, onDelete, onStartChat }: any) => {
    if (!models.length) return <p className="text-gray-500 text-center py-3 text-xs">No models found</p>;

    return (
        <div className="overflow-y-auto max-h-48 border border-gray-700 rounded divide-y divide-gray-700/50">
            {models.map((model: any, idx: number) => {
                const name = model.name || model.id || model.filename || model;
                const source = model.source || model.provider || '';
                const modelPath = model.path || '';
                const isLocal = LOCAL_PROVIDERS[activeProvider];
                const key = model.path || model.id || `${name}-${idx}`;
                return (
                    <div key={key} className="flex items-center gap-2 px-2 py-1.5 hover:bg-gray-800/50 group">
                        <span className="text-xs text-white truncate flex-1 font-mono">{name}</span>
                        {source && <span className="text-[9px] px-1 py-0.5 rounded bg-gray-700 text-gray-400 flex-shrink-0">{source}</span>}
                        {model.size > 0 && <span className="text-[10px] text-gray-500 flex-shrink-0">{(model.size / 1e9).toFixed(1)}GB</span>}
                        <>
                            <button onClick={() => {
                                const chatProvider = activeProvider === 'gguf' || activeProvider === 'ggml' ? 'llamacpp' : activeProvider;
                                onStartChat?.(modelPath || name, chatProvider);
                            }}
                                className="p-0.5 text-gray-500 hover:text-purple-400 opacity-0 group-hover:opacity-100 transition-opacity" title="New chat">
                                <MessageSquare size={11} />
                            </button>
                            {isLocal && activeProvider === 'ollama' && (
                                <button onClick={() => onDelete(name)} disabled={isDeleting === name}
                                    className="p-0.5 text-gray-600 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity disabled:opacity-30">
                                    {isDeleting === name ? '…' : <Trash2 size={11} />}
                                </button>
                            )}
                        </>
                    </div>
                );
            })}
        </div>
    );
};

const ModelManager = ({ onStartChat, onOpenModelsYaml }: { onStartChat?: (model: string, provider: string) => void; onOpenModelsYaml?: () => void } = {}) => {
    const [providerStatuses, setProviderStatuses] = useState<Record<string, string>>({
        gguf: 'ready', llamacpp: 'checking', lmstudio: 'checking',
        ollama: 'checking', ...(isMac ? { omlx: 'checking' } : {})
    });
    const [providerModels, setProviderModels] = useState<Record<string, any[]>>({
        gguf: [], llamacpp: [], lmstudio: [], ollama: [],
        ...(isMac ? { omlx: [] } : {})
    });
    const [ggufDirectory, setGgufDirectory] = useState('');
    const [scannedDirectories, setScannedDirectories] = useState<string[]>([]);
    const [pullModelName, setPullModelName] = useState('');
    const [pullProgress, setPullProgress] = useState<any>(null);
    const [isPulling, setIsPulling] = useState(false);
    const [isDeleting, setIsDeleting] = useState<any>(null);
    const [isScanning, setIsScanning] = useState(false);
    const [hfModelUrl, setHfModelUrl] = useState('');
    const [hfDownloadProgress, setHfDownloadProgress] = useState<any>(null);
    const [isDownloadingHf, setIsDownloadingHf] = useState(false);
    const [hfSearchQuery, setHfSearchQuery] = useState('');
    const [hfSearchResults, setHfSearchResults] = useState<any[]>([]);
    const [isSearchingHf, setIsSearchingHf] = useState(false);
    const [selectedHfRepo, setSelectedHfRepo] = useState<any>(null);
    const [hfRepoFiles, setHfRepoFiles] = useState<any[]>([]);
    const [isLoadingFiles, setIsLoadingFiles] = useState(false);

    const [detectedProviders, setDetectedProviders] = useState<any[]>([]);
    const [customProviders, setCustomProviders] = useState<Record<string, any>>({});
    const [userModelsConfig, setUserModelsConfig] = useState<{ providers: any[] }>({ providers: [] });
    const [apiModels, setApiModels] = useState<Record<string, any[]>>({});
    const [apiLoading, setApiLoading] = useState<Record<string, boolean>>({});
    const [apiErrors, setApiErrors] = useState<Record<string, string>>({});
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const [showAddProvider, setShowAddProvider] = useState(false);
    const [newProviderName, setNewProviderName] = useState('');
    const [newProviderUrl, setNewProviderUrl] = useState('');
    const [newProviderKeyVar, setNewProviderKeyVar] = useState('');

    const fetchModelsForProvider = async (provider: string) => {
        if (provider === 'ollama') {
            const result = await window.api.getLocalOllamaModels();
            if (result && !result.error) setProviderModels(prev => ({ ...prev, ollama: result.models || [] }));
        } else if (provider === 'gguf') {
            const result = await window.api.scanGgufModels?.(ggufDirectory || null);
            if (result && !result.error) {
                setProviderModels(prev => ({ ...prev, gguf: result.models || [] }));
                if (result.scannedDirectories) setScannedDirectories(result.scannedDirectories);
            }
        } else {
            const result = await window.api.scanLocalModels?.(provider);
            if (result && !result.error) setProviderModels(prev => ({ ...prev, [provider]: result.models || [] }));
        }
    };

    const fetchApiModels = async (providerKey: string, baseUrl: string, apiKeyVar: string) => {
        setApiLoading(prev => ({ ...prev, [providerKey]: true }));
        setApiErrors(prev => ({ ...prev, [providerKey]: '' }));
        try {
            const result = await (window as any).api.getProviderModels({ provider: providerKey, baseUrl, apiKeyVar });
            if (result.error) {
                setApiErrors(prev => ({ ...prev, [providerKey]: result.error }));
                setApiModels(prev => ({ ...prev, [providerKey]: [] }));
            } else {
                setApiModels(prev => ({ ...prev, [providerKey]: result.models || [] }));
            }
        } catch (err: any) {
            setApiErrors(prev => ({ ...prev, [providerKey]: err.message || 'Failed to fetch' }));
        } finally {
            setApiLoading(prev => ({ ...prev, [providerKey]: false }));
        }
    };

    const checkAllStatuses = async () => {
        const ollamaStatus = await window.api.checkOllamaStatus();
        const ollamaStatusStr = ollamaStatus?.running ? 'running' : (ollamaStatus?.installed === false ? 'not_found' : 'not_running');
        setProviderStatuses(prev => ({ ...prev, ollama: ollamaStatusStr }));
        if (ollamaStatusStr === 'running') fetchModelsForProvider('ollama');

        let llamacppStatus: string = 'not_found';
        for (const provider of ['lmstudio', 'llamacpp', ...(isMac ? ['omlx'] : [])]) {
            try {
                const status = await window.api.getLocalModelStatus?.(provider);
                const s = status?.running ? 'running' : (status?.installed ? 'not_running' : 'not_found');
                if (provider === 'llamacpp') llamacppStatus = s;
                setProviderStatuses(prev => ({ ...prev, [provider]: s }));
                if (status?.running) fetchModelsForProvider(provider);
            } catch {
                if (provider === 'llamacpp') llamacppStatus = 'not_found';
                setProviderStatuses(prev => ({ ...prev, [provider]: 'not_found' }));
            }
        }
        setProviderStatuses(prev => ({ ...prev, gguf: 'ready' }));
    };

    const loadUserModels = async () => {
        try {
            const result = await (window as any).api.userModelsLoad();
            if (result?.config) setUserModelsConfig(result.config);
        } catch {}
    };

    const loadApiProviders = async () => {
        try {
            const detected = await (window as any).api?.detectProviderKeys?.();
            if (Array.isArray(detected)) setDetectedProviders(detected);
        } catch {}
        try {
            const cpData = await (window as any).api.customProvidersRead();
            if (cpData?.providers) setCustomProviders(cpData.providers);
        } catch {}
    };

    const handleAddCustomProvider = async () => {
        if (!newProviderName.trim() || !newProviderUrl.trim()) return;
        const name = newProviderName.toLowerCase();
        const apiKeyVar = newProviderKeyVar || `${name.toUpperCase()}_API_KEY`;
        const updated = {
            ...customProviders,
            [name]: {
                base_url: newProviderUrl,
                api_key_var: apiKeyVar,
            },
        };
        await (window as any).api.customProvidersWrite(updated);
        setCustomProviders(updated);
        setNewProviderName(''); setNewProviderUrl(''); setNewProviderKeyVar('');
        setShowAddProvider(false);
        loadApiProviders();
    };

    const KNOWN_PROVIDERS = useMemo(() => new Set([
        'openai', 'anthropic', 'gemini', 'openrouter', 'deepseek', 'groq', 'moonshot',
        'mistral', 'together', 'xai', 'perplexity', 'ollama', 'lmstudio', 'llamacpp',
    ]), []);

    const handleAddDetectedToUserModels = async (p: any) => {
        try {
            const isKnown = KNOWN_PROVIDERS.has(p.key);
            const options: any = isKnown ? {} : {
                ...(p.baseUrl ? { apiUrl: p.baseUrl } : {}),
                ...(p.apiKeyVar ? { apiKeyVar: p.apiKeyVar } : {}),
            };
            // Always discover the real model list. An empty result is a valid
            // answer: models.yaml providers with an empty `models` array are
            // re-scanned at runtime by the model selector.
            const normalize = (list: any): string[] =>
                (Array.isArray(list) ? list : [])
                    .map((m: any) => (typeof m === 'string' ? m : (m?.id || m?.value || m?.filename || m?.name)))
                    .map((s: any) => (typeof s === 'string' ? s.split(' | ')[0].trim() : ''))
                    .filter(Boolean);
            let models: string[] = [];
            if (p.local) {
                if (p.key === 'ollama') {
                    const result = await window.api.getLocalOllamaModels();
                    models = normalize(result?.models);
                } else {
                    const result = await (window as any).api.scanLocalModels?.(p.key);
                    models = normalize(result?.models);
                }
            }
            if (models.length === 0) {
                try {
                    const result = await (window as any).api.getProviderModels?.({
                        provider: p.key,
                        baseUrl: p.baseUrl,
                        apiKeyVar: p.apiKeyVar,
                    });
                    models = normalize(result?.models);
                } catch {}
            }
            await (window as any).api.userModelsUpdate({
                providerName: p.key,
                models,
                options,
            });
            loadUserModels();
        } catch (err: any) {
            console.error('[ModelManager] add detected provider failed:', err.message);
        }
    };

    useEffect(() => {
        checkAllStatuses();
        loadUserModels();
        loadApiProviders();
        const cleanupProgress = window.api.onOllamaPullProgress((progress: any) => setPullProgress(progress));
        const cleanupComplete = window.api.onOllamaPullComplete(() => {
            setIsPulling(false);
            setPullProgress({ status: 'Success!', details: 'Model installed.' });
            setTimeout(() => { setPullProgress(null); setPullModelName(''); fetchModelsForProvider('ollama'); }, 2000);
        });
        const cleanupError = window.api.onOllamaPullError((error: any) => { setIsPulling(false); setPullProgress({ status: 'Error', details: error }); });
        return () => { cleanupProgress(); cleanupComplete(); cleanupError(); };
    }, []);

    const { configuredProviders, suggestedProviders, detectedLocalProviders } = useMemo(() => {
        const seen = new Set<string>();
        const configured: Array<{ key: string; name: string; baseUrl: string; apiKeyVar: string; local: boolean; custom?: boolean; color: string; bgColor: string; description?: string; docsUrl?: string; defaultPort?: number | null; source: 'local' | 'models.yaml' | 'custom' }> = [];

        for (const prov of userModelsConfig.providers || []) {
            const key = (prov.name || '').toLowerCase();
            if (!key || seen.has(key)) continue;
            seen.add(key);
            const local = LOCAL_PROVIDERS[key];
            const meta = API_PROVIDER_META[key];
            configured.push({
                key,
                name: local?.name || meta?.name || key.charAt(0).toUpperCase() + key.slice(1),
                baseUrl: prov.api_url || meta?.baseUrl || local?.docsUrl || meta?.docsUrl || '',
                apiKeyVar: prov.api_key_var || `${key.toUpperCase()}_API_KEY`,
                local: !!local,
                color: local?.color || meta?.color || 'text-cyan-400',
                bgColor: local?.bgColor || meta?.bgColor || 'bg-cyan-600',
                description: local?.description,
                docsUrl: local?.docsUrl || meta?.docsUrl,
                defaultPort: local?.defaultPort,
                source: 'models.yaml',
            });
        }

        for (const [name, config] of Object.entries(customProviders)) {
            const key = name.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            const local = LOCAL_PROVIDERS[key];
            configured.push({
                key,
                name: local?.name || name.charAt(0).toUpperCase() + name.slice(1),
                baseUrl: (config as any).base_url || local?.docsUrl || '',
                apiKeyVar: (config as any).api_key_var || '',
                local: !!local,
                custom: true,
                color: local?.color || 'text-cyan-400',
                bgColor: local?.bgColor || 'bg-cyan-600',
                description: local?.description,
                docsUrl: local?.docsUrl,
                defaultPort: local?.defaultPort,
                source: 'custom',
            });
        }

        const suggested: Array<{ key: string; name: string; baseUrl: string; apiKeyVar: string; color: string; bgColor: string; docsUrl?: string }> = [];
        for (const d of detectedProviders) {
            const key = d.provider.toLowerCase();
            if (seen.has(key) || LOCAL_PROVIDERS[key]) continue;
            const meta = API_PROVIDER_META[key];
            suggested.push({
                key,
                name: meta?.name || key.charAt(0).toUpperCase() + key.slice(1),
                baseUrl: d.baseUrl,
                apiKeyVar: d.envVar,
                color: meta?.color || 'text-cyan-400',
                bgColor: meta?.bgColor || 'bg-cyan-600',
                docsUrl: meta?.docsUrl,
            });
        }

        const detectedLocal: Array<{ key: string; name: string; status: string; color: string; bgColor: string; description?: string; docsUrl?: string; defaultPort?: number | null; local: boolean }> = [];
        for (const [key, info] of Object.entries(LOCAL_PROVIDERS)) {
            if (seen.has(key)) continue;
            const status = providerStatuses[key];
            if (!status || status === 'not_found') continue;
            detectedLocal.push({
                key,
                name: info.name,
                status,
                color: info.color,
                bgColor: info.bgColor,
                description: info.description,
                docsUrl: info.docsUrl,
                defaultPort: info.defaultPort,
                local: true,
            });
        }

        configured.sort((a, b) => a.name.localeCompare(b.name));
        suggested.sort((a, b) => a.name.localeCompare(b.name));
        detectedLocal.sort((a, b) => a.name.localeCompare(b.name));
        return { configuredProviders: configured, suggestedProviders: suggested, detectedLocalProviders: detectedLocal };
    }, [detectedProviders, customProviders, userModelsConfig, providerStatuses]);

    const toggleExpand = (key: string) => {
        setExpanded(prev => {
            const next = !prev[key];
            if (next && !providerModels[key] && !apiModels[key] && !apiLoading[key]) {
                const local = LOCAL_PROVIDERS[key];
                if (local) {
                    fetchModelsForProvider(key);
                } else {
                    const p = configuredProviders.find(a => a.key === key);
                    if (p && p.baseUrl) fetchApiModels(key, p.baseUrl, p.apiKeyVar);
                }
            }
            return { ...prev, [key]: next };
        });
    };

    const handlePullModel = async () => {
        if (!pullModelName.trim() || isPulling) return;
        setIsPulling(true);
        setPullProgress({ status: 'Starting download...' });
        await window.api.pullOllamaModel({ model: pullModelName });
    };

    const handleDeleteModel = async (modelName: string) => {
        if (isDeleting) return;
        setIsDeleting(modelName);
        await window.api.deleteOllamaModel({ model: modelName });
        fetchModelsForProvider('ollama');
        setIsDeleting(null);
    };

    const handleScanModels = async () => { setIsScanning(true); await fetchModelsForProvider('ollama'); setIsScanning(false); };

    const handleSearchHf = async () => {
        if (!hfSearchQuery.trim() || isSearchingHf) return;
        setIsSearchingHf(true); setSelectedHfRepo(null); setHfRepoFiles([]);
        try {
            const result = await (window as any).api.searchHfModels?.({ query: hfSearchQuery, limit: 20 });
            setHfSearchResults(result?.error ? [] : (result?.models || []));
        } catch { setHfSearchResults([]); }
        finally { setIsSearchingHf(false); }
    };

    const handleSelectHfRepo = async (repoId: string) => {
        setSelectedHfRepo(repoId); setIsLoadingFiles(true);
        try {
            const result = await (window as any).api.listHfFiles?.({ repoId });
            setHfRepoFiles(result?.error ? [] : (result?.files || []));
        } catch { setHfRepoFiles([]); }
        finally { setIsLoadingFiles(false); }
    };

    const statusColor = (s: string) => s === 'running' || s === 'ready' ? 'bg-green-400' : s === 'checking' ? 'bg-yellow-400 animate-pulse' : s === 'not_running' ? 'bg-yellow-600' : 'bg-red-400';
    const statusLabel = (s: string) => s === 'running' ? 'Running' : s === 'ready' ? 'Ready' : s === 'checking' ? 'Checking...' : s === 'not_running' ? 'Not Running' : 'Not Found';

    return (
        <div className="space-y-3 h-full overflow-y-auto">
            <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold theme-text-secondary">All Providers</h4>
                <div className="flex items-center gap-2">
                    <button onClick={() => setShowAddProvider(!showAddProvider)}
                        className="text-[10px] px-2 py-1 rounded bg-cyan-700 hover:bg-cyan-600 text-white flex items-center gap-1">
                        <Plus size={10} /> Add Provider
                    </button>
                    <button onClick={() => onOpenModelsYaml?.()}
                        className="text-[10px] px-2 py-1 rounded bg-white/5 hover:bg-white/10 theme-text-secondary flex items-center gap-1">
                        <FileCode size={10} /> Edit models.yaml
                    </button>
                </div>
            </div>

            {showAddProvider && (
                <div className="theme-bg-tertiary p-3 rounded-lg border theme-border space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                        <div>
                            <label className="text-[10px] theme-text-muted block mb-0.5">Name</label>
                            <input value={newProviderName} onChange={e => setNewProviderName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                                placeholder="myllm" className="w-full theme-input text-xs" />
                        </div>
                        <div>
                            <label className="text-[10px] theme-text-muted block mb-0.5">Base URL</label>
                            <input value={newProviderUrl} onChange={e => setNewProviderUrl(e.target.value)}
                                placeholder="https://api.example.com/v1" className="w-full theme-input text-xs" />
                        </div>
                        <div>
                            <label className="text-[10px] theme-text-muted block mb-0.5">API Key Env Var</label>
                            <input value={newProviderKeyVar} onChange={e => setNewProviderKeyVar(e.target.value)}
                                placeholder="MYLLM_API_KEY" className="w-full theme-input text-xs" />
                        </div>
                    </div>
                    <div className="flex gap-2 justify-end">
                        <button onClick={() => setShowAddProvider(false)} className="text-xs px-2 py-1 theme-text-muted hover:theme-text-primary">Cancel</button>
                        <button onClick={handleAddCustomProvider} disabled={!newProviderName.trim() || !newProviderUrl.trim()}
                            className="text-xs px-2 py-1 rounded bg-cyan-700 hover:bg-cyan-600 text-white disabled:opacity-40">Save</button>
                    </div>
                </div>
            )}

            {configuredProviders.map(p => {
                const isExpanded = expanded[p.key];
                const isLocal = p.local;
                const status = isLocal ? providerStatuses[p.key] : undefined;
                const models = isLocal ? (providerModels[p.key] || []) : (apiModels[p.key] || []);
                const error = isLocal ? undefined : apiErrors[p.key];
                const loading = isLocal ? false : apiLoading[p.key];

                return (
                    <div key={p.key} className="border theme-border rounded-lg overflow-hidden">
                        <button
                            onClick={() => toggleExpand(p.key)}
                            className="w-full flex items-center gap-2 px-3 py-2 hover:bg-white/5 transition-colors text-left"
                        >
                            <ChevronRight size={14} className={`theme-text-muted transition-transform flex-shrink-0 ${isExpanded ? 'rotate-90' : ''}`} />
                            <span className={`w-2 h-2 rounded-full flex-shrink-0 ${p.bgColor}`} />
                            <span className={`text-sm font-medium flex-1 ${p.color}`}>{p.name}</span>
                            {p.source === 'models.yaml' && <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-900/50 text-blue-300">models.yaml</span>}
                            {p.source === 'custom' && <span className="text-[9px] px-1.5 py-0.5 rounded bg-gray-700 text-gray-400">custom</span>}
                            {p.apiKeyVar && <span className="text-[9px] theme-text-muted font-mono">{p.apiKeyVar}</span>}
                            {isLocal && <span className={`text-[9px] px-1.5 py-0.5 rounded ${status === 'running' || status === 'ready' ? 'bg-green-900/50 text-green-300' : status === 'not_running' ? 'bg-yellow-900/50 text-yellow-300' : status === 'checking' ? 'bg-yellow-900/50 text-yellow-300 animate-pulse' : 'bg-red-900/50 text-red-300'}`}>{statusLabel(status || '')}</span>}
                            {models.length > 0 && <span className="text-[10px] theme-text-muted">{models.length}</span>}
                            {loading && <span className="text-[10px] theme-text-muted animate-pulse">loading</span>}
                        </button>

                        {isExpanded && (
                            <div className="border-t theme-border bg-black/10 px-3 py-2 space-y-2">
                                {isLocal && (
                                    <>
                                        <div className="flex items-center justify-between">
                                            <p className="text-[10px] theme-text-muted">{p.description}</p>
                                            <div className="flex items-center gap-1">
                                                {p.defaultPort && <span className="text-[9px] theme-text-muted">Port {p.defaultPort}</span>}
                                                {status === 'not_running' && p.key !== 'gguf' && (
                                                    <button onClick={async () => {
                                                        setProviderStatuses(prev => ({ ...prev, [p.key]: 'checking' }));
                                                        const res = await (window as any).api.startLocalProvider?.(p.key);
                                                        if (res && !res.success) alert(res.error || 'Failed to start');
                                                        setTimeout(() => checkAllStatuses(), 1500);
                                                    }} className="text-[10px] px-1.5 py-0.5 rounded bg-green-700 hover:bg-green-600 text-white">Start</button>
                                                )}
                                                {status === 'running' && p.key !== 'gguf' && (
                                                    <button onClick={async () => {
                                                        const res = await (window as any).api.stopLocalProvider?.(p.key);
                                                        if (res && !res.success) alert(res.error || 'Failed to stop');
                                                        setTimeout(() => checkAllStatuses(), 1000);
                                                    }} className="text-[10px] px-1.5 py-0.5 rounded bg-red-700 hover:bg-red-600 text-white">Stop</button>
                                                )}
                                                {p.docsUrl && <a href={p.docsUrl} target="_blank" rel="noopener noreferrer" className="text-[10px] text-cyan-400 hover:text-cyan-300">Docs</a>}
                                            </div>
                                        </div>

                                        {p.key === 'ollama' && status === 'running' && (
                                            <div className="flex gap-1.5">
                                                <input value={pullModelName} onChange={e => setPullModelName(e.target.value)}
                                                    onKeyDown={e => e.key === 'Enter' && handlePullModel()}
                                                    placeholder="model name" disabled={isPulling}
                                                    className="flex-1 theme-input text-xs" />
                                                <button onClick={handlePullModel} disabled={isPulling || !pullModelName.trim()}
                                                    className="text-[10px] px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40">
                                                    {isPulling ? 'Pulling...' : 'Pull'}
                                                </button>
                                            </div>
                                        )}
                                        {isPulling && pullProgress && p.key === 'ollama' && (
                                            <div className="text-xs theme-text-muted">
                                                <span className="font-medium">{pullProgress.status}</span>
                                                {pullProgress.details && <span className="ml-1 font-mono">{pullProgress.details}</span>}
                                                {pullProgress.percent && (
                                                    <div className="w-full bg-gray-600 rounded-full h-1.5 mt-1">
                                                        <div className="bg-blue-500 h-1.5 rounded-full transition-all" style={{ width: `${pullProgress.percent}%` }} />
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {p.key === 'gguf' && (
                                            <div className="space-y-2">
                                                <div className="flex gap-1.5">
                                                    <button onClick={async () => {
                                                        const result = await window.api.browseGgufFile?.();
                                                        if (result?.success && result.model) {
                                                            setProviderModels(prev => ({ ...prev, gguf: [...(prev.gguf || []).filter(m => m.path !== result.model.path), result.model] }));
                                                        }
                                                    }} className="text-[10px] px-2 py-1 rounded bg-orange-600 hover:bg-orange-500 text-white">Browse GGUF File...</button>
                                                    <button onClick={() => fetchModelsForProvider('gguf')} disabled={isScanning}
                                                        className="text-[10px] px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 text-white disabled:opacity-40">
                                                        {isScanning ? 'Scanning...' : 'Scan'}
                                                    </button>
                                                </div>
                                                <details className="text-[10px]">
                                                    <summary className="theme-text-muted cursor-pointer">Search HuggingFace for GGUF models</summary>
                                                    <div className="flex gap-1.5 mt-1.5">
                                                        <input value={hfSearchQuery} onChange={e => setHfSearchQuery(e.target.value)}
                                                            onKeyDown={e => e.key === 'Enter' && handleSearchHf()}
                                                            placeholder="Search: llama, qwen, phi..." className="flex-1 theme-input text-[10px]" />
                                                        <button onClick={handleSearchHf} disabled={isSearchingHf || !hfSearchQuery.trim()}
                                                            className="text-[10px] px-2 py-1 rounded bg-orange-600 hover:bg-orange-500 text-white disabled:opacity-40">
                                                            {isSearchingHf ? '...' : 'Search'}
                                                        </button>
                                                    </div>
                                                    {hfSearchResults.length > 0 && (
                                                        <div className="max-h-32 overflow-y-auto mt-1 border border-gray-700 rounded p-1">
                                                            {hfSearchResults.map((repo: any) => (
                                                                <button key={repo.id} onClick={() => handleSelectHfRepo(repo.id)}
                                                                    className={`w-full text-left px-1.5 py-1 rounded text-[10px] ${selectedHfRepo === repo.id ? 'bg-orange-600 text-white' : 'hover:bg-gray-700 text-gray-300'}`}>
                                                                    {repo.id} <span className="text-gray-500">↓{repo.downloads?.toLocaleString()}</span>
                                                                </button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </details>
                                                {hfDownloadProgress && (
                                                    <div className="text-[10px] theme-text-muted">
                                                        <span className="font-medium">{hfDownloadProgress.status}</span>
                                                        {hfDownloadProgress.details && <span className="ml-1 font-mono">{hfDownloadProgress.details}</span>}
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </>
                                )}

                                {p.key === 'orcarouter' && (
                                    <OrcaRouterConfig
                                        capability="chat"
                                        inputModalities={['text']}
                                        onModelsChanged={() => fetchApiModels(p.key, p.baseUrl, p.apiKeyVar)}
                                    />
                                )}

                                {!isLocal && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-[10px] theme-text-muted truncate max-w-[70%]">{p.baseUrl}</span>
                                        <button onClick={() => fetchApiModels(p.key, p.baseUrl, p.apiKeyVar)} disabled={loading}
                                            className="text-[10px] px-1.5 py-0.5 rounded bg-gray-700 hover:bg-gray-600 theme-text-primary flex items-center gap-1 disabled:opacity-40">
                                            <RefreshCw size={9} /> Refresh
                                        </button>
                                    </div>
                                )}

                                {error && <p className="text-[10px] text-red-400">{error}</p>}

                                {models.length > 0 ? (
                                    <ModelList models={models} activeProvider={p.key} isDeleting={isDeleting} onDelete={handleDeleteModel} onStartChat={onStartChat} />
                                ) : !loading && !error && (
                                    <p className="text-[10px] theme-text-muted text-center py-2">
                                        {isLocal ? (status === 'running' ? 'No models found. Try scanning.' : 'Provider not running.') : 'Click Refresh to load models.'}
                                    </p>
                                )}
                            </div>
                        )}
                    </div>
                );
            })}

            {suggestedProviders.length > 0 && (
                <div className="space-y-2 pt-2 border-t theme-border">
                    <h4 className="text-xs font-semibold theme-text-secondary">Detected API keys</h4>
                    {suggestedProviders.map(p => (
                        <div key={p.key} className="flex items-center justify-between px-3 py-2 rounded bg-white/5 border theme-border">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${p.bgColor}`} />
                                <span className={`text-sm font-medium ${p.color}`}>{p.name}</span>
                                <span className="text-[9px] theme-text-muted font-mono truncate">{p.apiKeyVar}</span>
                            </div>
                            <button
                                onClick={() => handleAddDetectedToUserModels(p)}
                                className="text-[10px] px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1 transition-colors"
                            >
                                <Plus size={10} /> Add to models.yaml
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {detectedLocalProviders.length > 0 && (
                <div className="space-y-2 pt-2 border-t theme-border">
                    <h4 className="text-xs font-semibold theme-text-secondary">Detected local providers</h4>
                    {detectedLocalProviders.map(p => (
                        <div key={p.key} className="flex items-center justify-between px-3 py-2 rounded bg-white/5 border theme-border">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${p.bgColor}`} />
                                <span className={`text-sm font-medium ${p.color}`}>{p.name}</span>
                                <span className={`text-[9px] px-1.5 py-0.5 rounded ${p.status === 'running' || p.status === 'ready' ? 'bg-green-900/50 text-green-300' : p.status === 'not_running' ? 'bg-yellow-900/50 text-yellow-300' : 'bg-yellow-900/50 text-yellow-300 animate-pulse'}`}>
                                    {statusLabel(p.status)}
                                </span>
                            </div>
                            <button
                                onClick={() => handleAddDetectedToUserModels(p)}
                                className="text-[10px] px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1 transition-colors"
                            >
                                <Plus size={10} /> Add to models.yaml
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {configuredProviders.length === 0 && suggestedProviders.length === 0 && detectedLocalProviders.length === 0 && (
                <div className="text-center py-8 theme-text-muted text-sm">
                    <Globe size={24} className="mx-auto mb-2 opacity-50" />
                    <p>No providers configured.</p>
                    <p className="text-xs mt-1">Add providers to models.yaml, set API keys, or start a local model server.</p>
                </div>
            )}
        </div>
    );
};

export default ModelManager;
