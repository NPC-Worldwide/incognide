import React, { useState, useMemo, useEffect } from 'react';
import { MessageSquare, Bot, Search, X, ChevronLeft, ChevronRight, ChevronDown, Users, Zap, FileCode, Server, CircleDot, Circle, Settings2, Brain, Check, Lightbulb, Activity } from 'lucide-react';

interface RightSidebarProps {
    collapsed: boolean;
    setCollapsed: (v: boolean) => void;
    width: number;
    setWidth: (v: number) => void;
    isResizing: boolean;
    setIsResizing: (v: boolean) => void;
    directoryConversations: any[];
    activeConversationId: string | null;
    currentPath: string;
    availableNPCs?: any[];
    currentNPC?: string;
    setCurrentNPC?: (v: string) => void;
    jinxesToDisplay?: any[];
    availableModels?: any[];
    availableProviders?: string[];
    createNewConversation?: (opts?: { contentType?: 'chat' | 'agent'; npc?: string; model?: string }) => void;
    onConversationSelect?: (id: string) => void;
    refreshConversations?: () => void;
    createTeamManagementPane?: (opts?: { npcName?: string; tab?: string }) => void;
    onNpcSave?: (npc: any, changes: { model?: string; provider?: string; jinxes?: any[] }) => Promise<void> | void;
    onOpenFile?: (path: string) => void;
    predictiveTextEnabled?: boolean;
    onTogglePredictiveText?: () => void;
    predictiveTextModel?: string | null;
    predictiveTextProvider?: string | null;
    predictiveTextDelay?: number;
    onPredictiveTextSettingsChange?: (settings: { model?: string | null; provider?: string | null; delay?: number }) => void;
    bottomBarHeight?: number;
}

const CopilotSettingsPanel: React.FC<{
    model: string | null;
    provider: string | null;
    delay: number;
    availableModels?: any[];
    onSave: (model: string | null, provider: string | null, delay: number) => void;
}> = ({ model: propModel, provider: propProvider, delay: propDelay, availableModels, onSave }) => {
    const [localModel, setLocalModel] = useState(propModel || '');
    const [localDelay, setLocalDelay] = useState(propDelay);

    useEffect(() => { setLocalModel(propModel || ''); }, [propModel]);
    useEffect(() => { setLocalDelay(propDelay); }, [propDelay]);

    const options = useMemo(() => {
        const base = [...(availableModels || [])];
        if (propModel && !base.some((m: any) => m.value === propModel)) {
            base.unshift({ value: propModel, display_name: `${propModel} (saved)`, provider: propProvider || null });
        }
        return base;
    }, [availableModels, propModel, propProvider]);

    const dirty = localModel !== (propModel || '') || localDelay !== propDelay;

    const selectedModelObj = options.find((m: any) => m.value === localModel);

    return (
        <div className="px-2 pb-2 space-y-1.5">
            <div className="flex items-center gap-1.5">
                <span className="text-[10px] theme-text-muted w-14 shrink-0">Model</span>
                <select
                    value={localModel}
                    onChange={(e) => setLocalModel(e.target.value)}
                    className="flex-1 text-[10px] theme-bg-tertiary theme-border border rounded px-1 py-0.5 theme-text-primary"
                >
                    <option value="">—</option>
                    {options.map((m: any) => (
                        <option key={m.value} value={m.value}>{m.display_name || m.value}</option>
                    ))}
                </select>
            </div>
            <div className="flex items-center gap-1.5">
                <span className="text-[10px] theme-text-muted w-14 shrink-0">Delay ms</span>
                <input
                    type="number"
                    value={localDelay}
                    onChange={(e) => setLocalDelay(parseInt(e.target.value) || 250)}
                    className="flex-1 theme-input text-[10px] py-0.5 px-1 w-16"
                />
            </div>
            {dirty && (
                <button
                    onClick={() => onSave(localModel || null, selectedModelObj?.provider || propProvider || null, localDelay)}
                    className="w-full text-[10px] py-1 bg-violet-600 hover:bg-violet-500 text-white rounded"
                >
                    Save
                </button>
            )}
        </div>
    );
};

const SectionHeader: React.FC<{
    label: string;
    color: 'green' | 'indigo' | 'amber' | 'teal';
    count?: number;
    collapsed: boolean;
    onToggle: () => void;
    actions?: React.ReactNode;
    leftActions?: React.ReactNode;
    draggable?: boolean;
    onDragStart?: (e: React.DragEvent) => void;
    onDragEnd?: (e: React.DragEvent) => void;
    isDragging?: boolean;
    isDropTarget?: boolean;
}> = ({ label, color, count, collapsed, onToggle, actions, leftActions, draggable, onDragStart, onDragEnd, isDragging, isDropTarget }) => {
    const grad = color === 'green'
        ? 'from-green-800/40 to-emerald-700/35'
        : color === 'indigo'
            ? 'from-indigo-800/40 to-violet-700/35'
            : color === 'teal'
                ? 'from-teal-800/40 to-cyan-700/35'
                : 'from-amber-800/40 to-orange-700/35';
    return (
        <div
            draggable={draggable}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onClick={onToggle}
            className={`flex items-center w-full py-2 bg-gradient-to-r ${grad} cursor-pointer theme-hover ${isDragging ? 'opacity-50' : ''} ${isDropTarget ? 'ring-2 ring-white/40' : ''}`}
        >
            {leftActions && (
                <div className="flex items-center" onClick={(e) => e.stopPropagation()}>
                    {leftActions}
                </div>
            )}
            <div className="flex-1" />
            <div className="flex items-center gap-1 min-w-0 justify-end">
                {typeof count === 'number' && (
                    <span className="text-[9px] theme-text-muted">{count}</span>
                )}
                <span className="text-[11px] font-semibold theme-text-primary truncate">{label}</span>
                <ChevronRight size={12} className={`transform transition-transform theme-text-muted ${collapsed ? '' : 'rotate-90'}`} />
            </div>
            {actions && (
                <div className="flex items-center" onClick={(e) => e.stopPropagation()}>
                    {actions}
                </div>
            )}
        </div>
    );
};

const RightSidebar: React.FC<RightSidebarProps> = ({
    collapsed,
    setCollapsed,
    width,
    setWidth,
    isResizing,
    setIsResizing,
    directoryConversations,
    activeConversationId,
    currentPath,
    availableNPCs,
    currentNPC,
    setCurrentNPC,
    jinxesToDisplay,
    availableModels,
    availableProviders,
    createNewConversation,
    onConversationSelect,
    refreshConversations,
    createTeamManagementPane,
    onNpcSave,
    onOpenFile,
    predictiveTextEnabled,
    onTogglePredictiveText,
    predictiveTextModel,
    predictiveTextProvider,
    predictiveTextDelay,
    onPredictiveTextSettingsChange,
    bottomBarHeight = 48,
}) => {
    const [expandedNpcs, setExpandedNpcs] = useState<Set<string>>(new Set());
    const [copilotSettingsOpen, setCopilotSettingsOpen] = useState(false);
    const toggleNpcExpanded = (key: string) => {
        setExpandedNpcs(prev => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key); else next.add(key);
            return next;
        });
    };
    const [convosCollapsed, setConvosCollapsed] = useState(() => {
        try { return localStorage.getItem('incognide_rs_convosCollapsed') === 'true'; } catch { return false; }
    });
    const [agentRunsCollapsed, setAgentRunsCollapsed] = useState(() => {
        try { return localStorage.getItem('incognide_rs_agentRunsCollapsed') === 'true'; } catch { return true; }
    });
    const [npcsCollapsed, setNpcsCollapsed] = useState(() => {
        try { return localStorage.getItem('incognide_rs_npcsCollapsed') === 'true'; } catch { return false; }
    });
    const [activityCollapsed, setActivityCollapsed] = useState(() => {
        try {
            const stored = localStorage.getItem('incognide_rs_activityCollapsed');
            return stored === null ? false : stored !== 'false';
        } catch { return false; }
    });
    const [activityEnabled, setActivityEnabled] = useState(false);
    const [activitySuggestion, setActivitySuggestion] = useState<any>(null);
    const [activityLoading, setActivityLoading] = useState(false);
    const [activityError, setActivityError] = useState<string | null>(null);

    React.useEffect(() => { try { localStorage.setItem('incognide_rs_convosCollapsed', String(convosCollapsed)); } catch {} }, [convosCollapsed]);
    React.useEffect(() => { try { localStorage.setItem('incognide_rs_agentRunsCollapsed', String(agentRunsCollapsed)); } catch {} }, [agentRunsCollapsed]);
    React.useEffect(() => { try { localStorage.setItem('incognide_rs_npcsCollapsed', String(npcsCollapsed)); } catch {} }, [npcsCollapsed]);
    React.useEffect(() => { try { localStorage.setItem('incognide_rs_activityCollapsed', String(activityCollapsed)); } catch {} }, [activityCollapsed]);

    const loadActivitySuggestion = async () => {
        if (!activityEnabled || activityCollapsed) return;
        setActivityLoading(true);
        setActivityError(null);
        try {
            const res = await (window as any).api?.getActivityPredictions?.();
            const top = res?.predictions?.find((p: any) => p.type === 'suggestion');
            setActivitySuggestion(top || null);
            // A prediction with no suggestion is a failure worth showing, not an
            // empty panel: otherwise the user cannot tell "nothing yet" from "it broke".
            setActivityError(!top ? (res?.predictionError || 'No suggestion returned') : null);
        } catch (err: any) {
            console.error('RightSidebar activity suggestion failed:', err);
            setActivityError(err?.message || 'prediction failed');
            setActivitySuggestion(null);
        }
        setActivityLoading(false);
    };

    React.useEffect(() => {
        (async () => {
            try {
                const settings = await (window as any).api?.loadGlobalSettings?.();
                const enabled = settings?.global_settings?.is_activity_intelligence_enabled === true || settings?.global_settings?.INCOGNIDE_ACTIVITY_INTELLIGENCE_ENABLED === 'true' || settings?.global_settings?.INCOGNIDE_ACTIVITY_INTELLIGENCE_ENABLED === '1';
                setActivityEnabled(enabled);
            } catch {}
        })();
    }, []);

    React.useEffect(() => {
        loadActivitySuggestion();
    }, [activityEnabled, activityCollapsed]);

    // A prediction logged from another window (Manager, or the scheduled daemon
    // job) makes the suggestion here stale. Refresh when that happens.
    React.useEffect(() => {
        if (!activityEnabled) return;
        const unsubscribe = (window as any).api?.onActivityPredictionUpdated?.(() => {
            if (!activityCollapsed) loadActivitySuggestion();
        });
        return () => unsubscribe?.();
    }, [activityEnabled, activityCollapsed]);

    const [rightSectionOrder, setRightSectionOrder] = useState<string[]>(() => {
        try {
            const stored = localStorage.getItem('incognide_rightSectionOrder');
            if (stored) {
                const parsed = JSON.parse(stored);
                const required = ['conversations', 'agent-runs', 'personas', 'activity-intelligence'];
                const filtered = parsed.filter((s: string) => required.includes(s));
                for (const s of required) { if (!filtered.includes(s)) filtered.push(s); }
                return filtered;
            }
        } catch {}
        return ['conversations', 'agent-runs', 'personas', 'activity-intelligence'];
    });
    React.useEffect(() => { try { localStorage.setItem('incognide_rightSectionOrder', JSON.stringify(rightSectionOrder)); } catch {} }, [rightSectionOrder]);
    const [draggedRightSection, setDraggedRightSection] = useState<string | null>(null);
    const [dropTargetRightSection, setDropTargetRightSection] = useState<string | null>(null);
    const handleRightSectionDragStart = (id: string) => (e: React.DragEvent) => {
        setDraggedRightSection(id);
        e.dataTransfer.effectAllowed = 'move';
    };
    const handleRightSectionDragEnd = () => {
        setDraggedRightSection(null);
        setDropTargetRightSection(null);
    };
    const handleRightSectionsDragOver = (e: React.DragEvent) => {
        if (!draggedRightSection) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const container = e.currentTarget as HTMLElement;
        const sections = container.querySelectorAll('[data-section-id]');
        const y = e.clientY;
        let targetSection: string | null = null;
        sections.forEach((section) => {
            const rect = section.getBoundingClientRect();
            if (y >= rect.top && y <= rect.bottom) {
                targetSection = section.getAttribute('data-section-id');
            }
        });
        if (!targetSection && sections.length > 0) {
            const lastRect = sections[sections.length - 1].getBoundingClientRect();
            if (y > lastRect.bottom) targetSection = sections[sections.length - 1].getAttribute('data-section-id');
            else if (y < sections[0].getBoundingClientRect().top) targetSection = sections[0].getAttribute('data-section-id');
        }
        if (targetSection && targetSection !== draggedRightSection) {
            setDropTargetRightSection(targetSection);
        }
    };
    const handleRightSectionsDrop = (e: React.DragEvent) => {
        e.preventDefault();
        if (!draggedRightSection || !dropTargetRightSection || draggedRightSection === dropTargetRightSection) {
            setDraggedRightSection(null);
            setDropTargetRightSection(null);
            return;
        }
        setRightSectionOrder(prev => {
            const next = [...prev];
            const draggedIndex = next.indexOf(draggedRightSection);
            const targetIndex = next.indexOf(dropTargetRightSection);
            if (draggedIndex === -1 || targetIndex === -1) return prev;
            next.splice(draggedIndex, 1);
            next.splice(targetIndex, 0, draggedRightSection);
            return next;
        });
        setDraggedRightSection(null);
        setDropTargetRightSection(null);
    };

    const [convoSearch, setConvoSearch] = useState('');
    const [agentSearch, setAgentSearch] = useState('');
    const [npcSearch, setNpcSearch] = useState('');
    const [convoGroupBy, setConvoGroupBy] = useState<'time' | 'npc' | 'model' | 'none'>('time');
    const [agentGroupBy, setAgentGroupBy] = useState<'time' | 'npc' | 'model' | 'none'>('time');

    const chatConvos = useMemo(() => {
        const base = (directoryConversations || []).filter((c: any) => c.execution_mode === 'chat');
        if (!convoSearch.trim()) return base;
        const q = convoSearch.toLowerCase();
        return base.filter((c: any) =>
            c.title?.toLowerCase().includes(q) ||
            c.preview?.toLowerCase().includes(q) ||
            c.id?.toLowerCase().includes(q)
        );
    }, [directoryConversations, convoSearch]);

    const agentConvos = useMemo(() => {
        const base = (directoryConversations || []).filter((c: any) => c.execution_mode === 'tool_agent');
        if (!agentSearch.trim()) return base;
        const q = agentSearch.toLowerCase();
        return base.filter((c: any) =>
            c.title?.toLowerCase().includes(q) ||
            c.preview?.toLowerCase().includes(q) ||
            c.id?.toLowerCase().includes(q)
        );
    }, [directoryConversations, agentSearch]);

    const groupConvos = (list: any[], groupBy: 'time' | 'npc' | 'model' | 'none') => {
        if (groupBy === 'none') return { All: list };
        if (groupBy === 'npc') {
            return list.reduce((acc: any, c: any) => {
                const k = c.npc || 'Unknown';
                (acc[k] = acc[k] || []).push(c);
                return acc;
            }, {});
        }
        if (groupBy === 'model') {
            return list.reduce((acc: any, c: any) => {
                const k = c.model || 'Unknown';
                (acc[k] = acc[k] || []).push(c);
                return acc;
            }, {});
        }
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const weekAgo = new Date(today); weekAgo.setDate(weekAgo.getDate() - 7);
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        return list.reduce((acc: any, c: any) => {
            const t = c.timestamp ? new Date(c.timestamp) : null;
            let k = 'Older';
            if (t) {
                if (t >= today) k = 'Today';
                else if (t >= weekAgo) k = 'This Week';
                else if (t >= monthStart) k = 'This Month';
                else k = t.toLocaleString('default', { month: 'short', year: 'numeric' });
            }
            (acc[k] = acc[k] || []).push(c);
            return acc;
        }, {});
    };

    const groupedConvos = useMemo(() => groupConvos(chatConvos, convoGroupBy), [chatConvos, convoGroupBy]);
    const groupedAgentRuns = useMemo(() => groupConvos(agentConvos, agentGroupBy), [agentConvos, agentGroupBy]);

    const filteredNpcs = useMemo(() => {
        if (!npcSearch.trim()) return availableNPCs || [];
        const q = npcSearch.toLowerCase();
        return (availableNPCs || []).filter((n: any) =>
            n.display_name?.toLowerCase().includes(q) ||
            n.value?.toLowerCase().includes(q)
        );
    }, [availableNPCs, npcSearch]);

    const [registeredTeams, setRegisteredTeams] = useState<Record<string, string>>({});

    useEffect(() => {
        (async () => {
            try {
                const data = await (window as any).api.teamsRead();
                if (data?.teams) setRegisteredTeams(data.teams);
            } catch {}
        })();
    }, []);

    const groupedNpcs = useMemo(() => {
        let currentTeamKey: string | null = null;
        if (currentPath) {
            for (const [key, teamPath] of Object.entries(registeredTeams)) {
                if (typeof teamPath === 'string' && currentPath.startsWith(teamPath)) {
                    currentTeamKey = key;
                    break;
                }
            }
        }
        const otherTeams = Object.keys(registeredTeams).filter(k => k !== currentTeamKey);
        const teamOrder = currentTeamKey
            ? ['project', currentTeamKey, ...otherTeams]
            : ['project', ...Object.keys(registeredTeams)];
        const teamLabels: Record<string, string> = { project: 'Project', ...Object.fromEntries(Object.entries(registeredTeams).map(([k, v]: [string, string]) => [k, k])) };
        if (currentTeamKey && currentTeamKey !== 'project') {
            teamLabels[currentTeamKey] = (teamLabels[currentTeamKey] || currentTeamKey) + ' (current)';
        }
        const buckets: Record<string, any[]> = {};
        (filteredNpcs || []).forEach((n: any) => {
            const team = n.team || (n.source === 'project' ? 'project' : n.source || 'unknown');
            (buckets[team] = buckets[team] || []).push(n);
        });
        const ordered: Array<[string, any[]]> = [];
        teamOrder.forEach(k => { if (buckets[k]?.length) ordered.push([teamLabels[k] || k, buckets[k]]); delete buckets[k]; });
        Object.entries(buckets).forEach(([k, v]) => ordered.push([teamLabels[k] || k, v]));
        return ordered;
    }, [filteredNpcs, registeredTeams, currentPath]);

    const [expandedTeams, setExpandedTeams] = useState<Set<string>>(() => new Set(['Project', 'Incognide']));
    const toggleTeam = (key: string) => {
        setExpandedTeams(prev => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key); else next.add(key);
            return next;
        });
    };


    if (collapsed) {
        return (
            <div
                className="w-1 hover:w-4 flex items-center justify-center cursor-pointer theme-bg-primary border-l theme-border transition-all group flex-shrink-0"
                onClick={() => setCollapsed(false)}
                title="Show right sidebar"
            >
                <ChevronLeft size={10} className="opacity-0 group-hover:opacity-60" />
            </div>
        );
    }

    return (
        <div
            className="flex-shrink-0 theme-bg-primary border-l theme-border flex flex-col overflow-hidden relative"
            style={{ width: `${width}px`, minWidth: `${width}px`, maxWidth: `${width}px` }}
        >
            <div
                className="absolute top-0 bottom-0 left-0 w-1 cursor-col-resize hover:bg-blue-500 transition-colors z-10"
                onMouseDown={(e) => { e.preventDefault(); setIsResizing(true); }}
                style={{ backgroundColor: isResizing ? '#3b82f6' : 'transparent' }}
            />

            <div
                className="flex-1 flex flex-col min-h-0"
                onDragOver={handleRightSectionsDragOver}
                onDragLeave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropTargetRightSection(null); }}
                onDrop={handleRightSectionsDrop}
            >
            <div data-section-id="conversations" data-tutorial="conversations" className="flex flex-col min-h-0 transition-all duration-150" style={{ order: rightSectionOrder.indexOf('conversations'), flex: convosCollapsed ? '0 0 auto' : 2, overflow: 'hidden' }}>
            <SectionHeader
                label="Conversations"
                color="green"
                collapsed={convosCollapsed}
                onToggle={() => setConvosCollapsed(!convosCollapsed)}
                draggable
                onDragStart={handleRightSectionDragStart('conversations')}
                onDragEnd={handleRightSectionDragEnd}
                isDragging={draggedRightSection === 'conversations'}
                isDropTarget={dropTargetRightSection === 'conversations' && draggedRightSection !== 'conversations'}
                leftActions={
                    <button
                        data-tutorial="new-chat-button"
                        onClick={() => createNewConversation?.()}
                        className="flex items-center justify-center w-8 py-4 -my-4 hover:bg-green-500/30 text-green-300"
                        title="New Chat"
                    >
                        <MessageSquare size={14} />
                    </button>
                }
            />
            {!convosCollapsed && (
                <div className="flex flex-col min-h-0 border-b theme-border" style={{ flex: 1, overflow: 'hidden' }}>
                    <div className="px-2 py-1.5 border-b theme-border flex-shrink-0">
                        <div className="relative">
                            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 theme-text-muted" />
                            <input
                                type="text"
                                value={convoSearch}
                                onChange={(e) => setConvoSearch(e.target.value)}
                                placeholder="Search conversations..."
                                className="w-full theme-bg-tertiary theme-border border rounded pl-7 pr-6 py-1 text-[11px] theme-text-primary placeholder:opacity-50 focus:outline-none focus:border-green-500/50"
                            />
                            {convoSearch && (
                                <button onClick={() => setConvoSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 theme-text-muted hover:theme-text-primary">
                                    <X size={10} />
                                </button>
                            )}
                        </div>
                    </div>
                    <div className="flex items-center gap-1 px-2 py-1 border-b theme-border text-[9px] flex-shrink-0">
                        <span className="theme-text-muted">Group:</span>
                        {(['time', 'npc', 'model', 'none'] as const).map(g => (
                            <button
                                key={g}
                                onClick={() => setConvoGroupBy(g)}
                                className={`px-1.5 py-0.5 rounded ${convoGroupBy === g ? 'bg-green-500/20 text-green-400' : 'theme-text-muted hover:theme-text-primary'}`}
                            >
                                {g === 'time' ? 'Time' : g === 'npc' ? 'NPC' : g === 'model' ? 'Model' : 'None'}
                            </button>
                        ))}
                    </div>
                    <div className="flex-1 overflow-y-auto min-h-0">
                        {Object.entries(groupedConvos).map(([group, convs]: [string, any]) => (
                            <div key={group}>
                                <div className="px-2 py-1 text-[10px] uppercase theme-text-muted bg-black/20 sticky top-0 flex items-center justify-between">
                                    <span>{group}</span>
                                    <span>{convs.length}</span>
                                </div>
                                {convs.map((c: any) => {
                                    const isActive = c.id === activeConversationId;
                                    return (
                                        <button
                                            key={c.id}
                                            onClick={() => onConversationSelect?.(c.id)}
                                            className={`w-full text-left px-2 py-1.5 flex items-start gap-2 border-b theme-border transition-colors ${isActive ? 'bg-green-500/10 border-l-2 border-l-green-500' : 'hover:bg-white/5'}`}
                                        >
                                            <MessageSquare size={12} className={`mt-0.5 flex-shrink-0 ${isActive ? 'text-green-400' : 'theme-text-muted'}`} />
                                            <div className="flex-1 min-w-0">
                                                <div className="text-[11px] truncate theme-text-primary">{c.title || 'Untitled'}</div>
                                                {c.preview && c.preview !== 'No content' && (
                                                    <div className="text-[9px] truncate theme-text-muted">{c.preview}</div>
                                                )}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        ))}
                        {chatConvos.length === 0 && (
                            <div className="px-2 py-4 text-[11px] theme-text-muted text-center italic">
                                {convoSearch ? `No matches for "${convoSearch}"` : 'No conversations yet'}
                            </div>
                        )}
                    </div>
                </div>
            )}
            </div>

            <div data-section-id="agent-runs" data-tutorial="agent-runs" className="flex flex-col min-h-0 transition-all duration-150" style={{ order: rightSectionOrder.indexOf('agent-runs'), flex: agentRunsCollapsed ? '0 0 auto' : 2, overflow: 'hidden' }}>
            <SectionHeader
                label="Agent Runs"
                color="amber"
                collapsed={agentRunsCollapsed}
                onToggle={() => setAgentRunsCollapsed(!agentRunsCollapsed)}
                draggable
                onDragStart={handleRightSectionDragStart('agent-runs')}
                onDragEnd={handleRightSectionDragEnd}
                isDragging={draggedRightSection === 'agent-runs'}
                isDropTarget={dropTargetRightSection === 'agent-runs' && draggedRightSection !== 'agent-runs'}
                leftActions={
                    <button
                        data-tutorial="new-agent-button"
                        onClick={() => createNewConversation?.({ contentType: 'agent' })}
                        className="flex items-center justify-center w-8 py-4 -my-4 hover:bg-amber-500/30 text-amber-300"
                        title="New Agent"
                    >
                        <Bot size={14} />
                    </button>
                }
            />
            {!agentRunsCollapsed && (
                <div className="flex flex-col min-h-0 border-b theme-border" style={{ flex: 1, overflow: 'hidden' }}>
                    <div className="px-2 py-1.5 border-b theme-border flex-shrink-0">
                        <div className="relative">
                            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 theme-text-muted" />
                            <input
                                type="text"
                                value={agentSearch}
                                onChange={(e) => setAgentSearch(e.target.value)}
                                placeholder="Search agent runs..."
                                className="w-full theme-bg-tertiary theme-border border rounded pl-7 pr-6 py-1 text-[11px] theme-text-primary placeholder:opacity-50 focus:outline-none focus:border-amber-500/50"
                            />
                            {agentSearch && (
                                <button onClick={() => setAgentSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 theme-text-muted hover:theme-text-primary">
                                    <X size={10} />
                                </button>
                            )}
                        </div>
                    </div>
                    <div className="flex items-center gap-1 px-2 py-1 border-b theme-border text-[9px] flex-shrink-0">
                        <span className="theme-text-muted">Group:</span>
                        {(['time', 'npc', 'model', 'none'] as const).map(g => (
                            <button
                                key={g}
                                onClick={() => setAgentGroupBy(g)}
                                className={`px-1.5 py-0.5 rounded ${agentGroupBy === g ? 'bg-amber-500/20 text-amber-400' : 'theme-text-muted hover:theme-text-primary'}`}
                            >
                                {g === 'time' ? 'Time' : g === 'npc' ? 'NPC' : g === 'model' ? 'Model' : 'None'}
                            </button>
                        ))}
                    </div>
                    <div className="flex-1 overflow-y-auto min-h-0">
                        {Object.entries(groupedAgentRuns).map(([group, convs]: [string, any]) => (
                            <div key={group}>
                                <div className="px-2 py-1 text-[10px] uppercase theme-text-muted bg-black/20 sticky top-0 flex items-center justify-between">
                                    <span>{group}</span>
                                    <span>{convs.length}</span>
                                </div>
                                {convs.map((c: any) => {
                                    const isActive = c.id === activeConversationId;
                                    return (
                                        <button
                                            key={c.id}
                                            onClick={() => onConversationSelect?.(c.id)}
                                            className={`w-full text-left px-2 py-1.5 flex items-start gap-2 border-b theme-border transition-colors ${isActive ? 'bg-amber-500/10 border-l-2 border-l-amber-500' : 'hover:bg-white/5'}`}
                                        >
                                            <Bot size={12} className={`mt-0.5 flex-shrink-0 ${isActive ? 'text-amber-400' : 'theme-text-muted'}`} />
                                            <div className="flex-1 min-w-0">
                                                <div className="text-[11px] truncate theme-text-primary">{c.title || 'Untitled'}</div>
                                                {c.preview && c.preview !== 'No content' && (
                                                    <div className="text-[9px] truncate theme-text-muted">{c.preview}</div>
                                                )}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        ))}
                        {agentConvos.length === 0 && (
                            <div className="px-2 py-4 text-[11px] theme-text-muted text-center italic">
                                {agentSearch ? `No matches for "${agentSearch}"` : 'No agent runs yet'}
                            </div>
                        )}
                    </div>
                </div>
            )}
            </div>

            <div data-section-id="personas" data-tutorial="npcs-section" className="flex flex-col min-h-0 transition-all duration-150" style={{ order: rightSectionOrder.indexOf('personas'), flex: npcsCollapsed ? '0 0 auto' : 1, overflow: 'hidden' }}>
            <SectionHeader
                label="Personas"
                color="indigo"
                count={filteredNpcs.length}
                collapsed={npcsCollapsed}
                onToggle={() => setNpcsCollapsed(!npcsCollapsed)}
                draggable
                onDragStart={handleRightSectionDragStart('personas')}
                onDragEnd={handleRightSectionDragEnd}
                isDragging={draggedRightSection === 'personas'}
                isDropTarget={dropTargetRightSection === 'personas' && draggedRightSection !== 'personas'}
                leftActions={
                    createTeamManagementPane ? (
                        <button
                            onClick={() => createTeamManagementPane()}
                            className="flex items-center justify-center w-8 py-4 -my-4 hover:bg-indigo-500/30 text-indigo-300"
                            title="Team Management"
                        >
                            <Users size={14} />
                        </button>
                    ) : null
                }
            />
            {!npcsCollapsed && (
                <div className="flex flex-col min-h-0 border-b theme-border" style={{ flex: 1, overflow: 'hidden' }}>
                    <div className="px-2 py-1.5 border-b theme-border flex-shrink-0">
                        <div className="relative">
                            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 theme-text-muted" />
                            <input
                                type="text"
                                value={npcSearch}
                                onChange={(e) => setNpcSearch(e.target.value)}
                                placeholder="Search personas..."
                                className="w-full theme-bg-tertiary theme-border border rounded pl-7 pr-6 py-1 text-[11px] theme-text-primary placeholder:opacity-50 focus:outline-none focus:border-indigo-500/50"
                            />
                            {npcSearch && (
                                <button onClick={() => setNpcSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 theme-text-muted hover:theme-text-primary">
                                    <X size={10} />
                                </button>
                            )}
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto min-h-0">
                        {groupedNpcs.map(([teamLabel, npcs]: [string, any[]]) => {
                            const tExpanded = expandedTeams.has(teamLabel) || !!npcSearch.trim();
                            return (
                                <div key={teamLabel}>
                                    <div
                                        className="px-2 py-1 text-[10px] theme-text-muted bg-black/20 flex items-center gap-1 cursor-pointer hover:bg-white/5"
                                        onClick={() => toggleTeam(teamLabel)}
                                    >
                                        <ChevronRight size={10} className={`transform transition-transform flex-shrink-0 ${tExpanded ? 'rotate-90' : ''}`} />
                                        <span className="truncate flex-1 uppercase">{teamLabel}</span>
                                        <span className="flex-shrink-0">{npcs.length}</span>
                                    </div>
                                    {tExpanded && npcs.map((npc: any) => {
                            const isActive = npc.value === currentNPC;
                            const src = npc.source === 'project' ? '📁' : npc.source === 'global' ? '🌐' : '';
                            const ext = npc.source_ext || '.npc';
                            const key = `${npc.source}-${npc.value}`;
                            const expanded = expandedNpcs.has(key);
                            return (
                                <div key={key} className={`border-b theme-border ${isActive ? 'bg-indigo-500/10 border-l-2 border-l-indigo-500' : ''}`}>
                                    <div
                                        className="flex items-center gap-1 px-2 py-1.5 hover:bg-white/5 cursor-pointer"
                                        onClick={() => { toggleNpcExpanded(key); setCurrentNPC?.(npc.value); }}
                                    >
                                        <ChevronRight size={10} className={`transform transition-transform theme-text-muted flex-shrink-0 ${expanded ? 'rotate-90' : ''}`} />
                                        <Bot size={12} className={`flex-shrink-0 ${isActive ? 'text-indigo-400' : 'theme-text-muted'}`} />
                                        <span className="text-[11px] truncate theme-text-primary flex-1">{npc.name || npc.value}</span>
                                        <button
                                            onClick={(e) => { e.stopPropagation(); setCurrentNPC?.(npc.value); createNewConversation?.({ contentType: 'chat', npc: npc.value } as any); }}
                                            className="p-0.5 rounded hover:bg-green-500/20 text-green-400 flex-shrink-0"
                                            title={`New chat with ${npc.name || npc.value}`}
                                        >
                                            <MessageSquare size={11} />
                                        </button>
                                        <button
                                            onClick={(e) => { e.stopPropagation(); setCurrentNPC?.(npc.value); createNewConversation?.({ contentType: 'agent', npc: npc.value } as any); }}
                                            className="p-0.5 rounded hover:bg-amber-500/20 text-amber-400 flex-shrink-0"
                                            title={`New agent with ${npc.name || npc.value}`}
                                        >
                                            <Bot size={11} />
                                        </button>
                                        <button
                                            onClick={(e) => { e.stopPropagation(); createTeamManagementPane?.({ npcName: npc.value, tab: 'npcs' }); }}
                                            className="p-0.5 rounded hover:bg-indigo-500/20 text-indigo-400 flex-shrink-0"
                                            title={`Open ${npc.name || npc.value} in editor`}
                                        >
                                            <Users size={11} />
                                        </button>
                                        {npc.source_path && onOpenFile && (
                                            <button
                                                onClick={(e) => { e.stopPropagation(); onOpenFile(npc.source_path); }}
                                                className="p-0.5 rounded hover:bg-white/10 theme-text-muted hover:theme-text-primary flex-shrink-0"
                                                title={`Open ${npc.source_path}`}
                                            >
                                                <FileCode size={11} />
                                            </button>
                                        )}
                                        <span className={`text-[9px] px-1 rounded flex-shrink-0 ${ext === '.md' ? 'bg-blue-500/20 text-blue-300' : 'bg-indigo-500/20 text-indigo-300'}`} title={npc.source_path || ''}>
                                            {ext}
                                        </span>
                                    </div>
                                    {expanded && (
                                        <div className="px-3 pb-2 pt-1 space-y-1.5 bg-black/10" onClick={(e) => e.stopPropagation()}>
                                            {npc.primary_directive && (
                                                <div className="text-[10px] theme-text-muted whitespace-pre-wrap max-h-24 overflow-y-auto">
                                                    {npc.primary_directive.length > 300 ? npc.primary_directive.slice(0, 300) + '…' : npc.primary_directive}
                                                </div>
                                            )}
                                            <div className="flex items-center gap-1">
                                                <label className="text-[9px] theme-text-muted w-14">Model:</label>
                                                <select
                                                    value={npc.model || ''}
                                                    onChange={(e) => onNpcSave?.(npc, { model: e.target.value })}
                                                    className="flex-1 text-[10px] theme-bg-tertiary theme-border border rounded px-1 py-0.5 theme-text-primary"
                                                >
                                                    <option value="">(inherit)</option>
                                                    {(availableModels || []).map((m: any) => (
                                                        <option key={m.value} value={m.value}>{m.display_name || m.value}</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div className="flex items-center gap-1">
                                                <label className="text-[9px] theme-text-muted w-14">Provider:</label>
                                                <select
                                                    value={npc.provider || ''}
                                                    onChange={(e) => onNpcSave?.(npc, { provider: e.target.value })}
                                                    className="flex-1 text-[10px] theme-bg-tertiary theme-border border rounded px-1 py-0.5 theme-text-primary"
                                                >
                                                    <option value="">(inherit)</option>
                                                    {(availableProviders || []).map((p: string) => (
                                                        <option key={p} value={p}>{p}</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div className="text-[10px]">
                                                <div className="theme-text-muted mb-0.5">Jinxes ({(npc.jinxes || []).length}):</div>
                                                <div className="flex flex-wrap gap-1 mb-1">
                                                    {(npc.jinxes || []).map((j: any, i: number) => {
                                                        const jName = typeof j === 'string' ? j : (j?.name || '?');
                                                        return (
                                                            <span key={i} className="inline-flex items-center gap-0.5 pl-1 pr-0.5 bg-amber-500/10 text-amber-300 rounded text-[9px]">
                                                                {jName}
                                                                <button
                                                                    onClick={() => {
                                                                        const next = (npc.jinxes || []).filter((_: any, idx: number) => idx !== i);
                                                                        onNpcSave?.(npc, { jinxes: next });
                                                                    }}
                                                                    className="text-amber-300 hover:text-red-400"
                                                                    title={`Remove ${jName}`}
                                                                >
                                                                    <X size={8} />
                                                                </button>
                                                            </span>
                                                        );
                                                    })}
                                                </div>
                                                <select
                                                    value=""
                                                    onChange={(e) => {
                                                        const v = e.target.value;
                                                        if (!v) return;
                                                        const cur = (npc.jinxes || []).map((j: any) => typeof j === 'string' ? j : (j?.name || ''));
                                                        if (cur.includes(v)) return;
                                                        onNpcSave?.(npc, { jinxes: [...cur, v] });
                                                    }}
                                                    className="w-full text-[10px] theme-bg-tertiary theme-border border rounded px-1 py-0.5 theme-text-primary"
                                                >
                                                    <option value="">+ add jinx…</option>
                                                    {(jinxesToDisplay || []).map((j: any) => {
                                                        const cur = (npc.jinxes || []).map((x: any) => typeof x === 'string' ? x : (x?.name || ''));
                                                        if (cur.includes(j.name)) return null;
                                                        return <option key={`${j.origin || ''}-${j.name}`} value={j.name}>{j.name}{j.group ? ` (${j.group})` : ''}</option>;
                                                    })}
                                                </select>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                                </div>
                            );
                        })}
                        {filteredNpcs.length === 0 && (
                            <div className="px-2 py-4 text-[11px] theme-text-muted text-center italic">
                                {npcSearch ? `No matches for "${npcSearch}"` : 'No personas'}
                            </div>
                        )}
                    </div>
                </div>
            )}
            </div>

            <div data-section-id="activity-intelligence" data-activity-intelligence className="flex flex-col min-h-0 transition-all duration-150" style={{ order: rightSectionOrder.indexOf('activity-intelligence'), flex: activityCollapsed ? '0 0 auto' : 1, overflow: 'hidden' }}>
              <SectionHeader
                label="Activity"
                color="teal"
                collapsed={activityCollapsed}
                onToggle={() => setActivityCollapsed(!activityCollapsed)}
                draggable
                onDragStart={handleRightSectionDragStart('activity-intelligence')}
                onDragEnd={handleRightSectionDragEnd}
                isDragging={draggedRightSection === 'activity-intelligence'}
                isDropTarget={dropTargetRightSection === 'activity-intelligence' && draggedRightSection !== 'activity-intelligence'}
                leftActions={
                  <button
                    onClick={() => loadActivitySuggestion()}
                    disabled={activityLoading || !activityEnabled}
                    className="flex items-center justify-center w-8 py-4 -my-4 hover:bg-teal-500/30 text-teal-300 disabled:opacity-40"
                    title="Refresh suggestion"
                  >
                    <Zap size={14} className={activityLoading ? 'animate-spin' : ''} />
                  </button>
                }
                actions={
                  <button
                    onClick={() => setActivityCollapsed(!activityCollapsed)}
                    className="p-1 rounded theme-text-muted hover:theme-text-primary"
                    title={activityEnabled ? 'Activity Intelligence on' : 'Activity Intelligence off'}
                  >
                    {activityEnabled ? <Brain size={14} className="text-teal-400" /> : <Brain size={14} />}
                  </button>
                }
              />
              {!activityCollapsed && activityEnabled && (
                <div className="flex flex-col min-h-0 border-b theme-border" style={{ flex: 1, overflow: 'hidden' }}>
                  <div className="flex-1 overflow-y-auto min-h-0 p-2">
                    {activitySuggestion ? (
                      <div className="theme-bg-tertiary border theme-border rounded p-2">
                        <div className="flex items-center gap-1.5 theme-text-muted text-[9px] mb-1">
                          <Lightbulb size={10} /> Next suggestion
                        </div>
                        <div className="text-[11px] font-medium theme-text-primary break-words">{activitySuggestion.title}</div>
                        {activitySuggestion.description && (
                          <div className="text-[10px] theme-text-muted mt-0.5">{activitySuggestion.description}</div>
                        )}
                        <button
                          onClick={() => (window as any).api?.executeActivitySuggestion?.({
                            action: activitySuggestion.predictedAction,
                            target: activitySuggestion.target || null,
                          })}
                          className="mt-2 w-full inline-flex items-center justify-center gap-1 px-2 py-1 rounded text-[10px] bg-teal-600/20 text-teal-400 hover:bg-teal-600/30"
                          title={activitySuggestion.targetDescription
                            ? `Go to ${activitySuggestion.targetDescription}`
                            : 'No specific target resolved'}
                        >
                          <Check size={10} />{' '}
                          {`Accept${activitySuggestion.targetDescription ? ` \u00b7 ${activitySuggestion.targetDescription}` : ''}`}
                        </button>
                        {activitySuggestion.top3 && activitySuggestion.top3.length > 0 && (
                          <div className="mt-2 space-y-0.5">
                            <div className="text-[9px] uppercase theme-text-muted">Runner-ups</div>
                            {activitySuggestion.top3.map((t: any, i: number) => (
                              <button
                                key={i}
                                onClick={() => (window as any).api?.executeActivitySuggestion?.({
                                  action: t.action,
                                  target: t.target || null,
                                })}
                                className="w-full flex items-center justify-between gap-1 text-[10px] px-1.5 py-0.5 rounded hover:theme-bg-secondary"
                                title={t.targetDescription || t.action || ''}
                              >
                                <span className="theme-text-primary truncate">
                                  {t.action?.replace(/:/g, ' · ').replace(/_/g, ' ')}
                                  {t.targetDescription && (
                                    <span className="theme-text-muted"> → {t.targetDescription}</span>
                                  )}
                                </span>
                                <span className="theme-text-muted flex-shrink-0">{(t.probability * 100).toFixed(0)}%</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : activityLoading ? (
                      <div className="text-[11px] theme-text-muted text-center py-4">Loading…</div>
                    ) : activityError ? (
                      /waiting for new activity/i.test(activityError) ? (
                        // Anti-repeat working as intended, not a failure.
                        <div className="text-[10px] theme-text-muted bg-black/20 border theme-border rounded px-1.5 py-1 break-words">
                          Nothing new to suggest yet.
                        </div>
                      ) : (
                        <div className="text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded px-1.5 py-1 break-words">
                          {activityError}
                        </div>
                      )
                    ) : (
                      <div className="text-[11px] theme-text-muted text-center py-4">No suggestion yet.</div>
                    )}
                    {!activityEnabled && (
                      <div className="text-[11px] theme-text-muted text-center py-4">Activity Intelligence is off.</div>
                    )}
                  </div>
                </div>
              )}
              {!activityCollapsed && !activityEnabled && (
                <div className="px-2 py-4 text-[11px] theme-text-muted text-center italic">Activity Intelligence is off. Enable it in Manager → Activity.</div>
              )}
            </div>

            </div>

            <div className="border-t theme-border">
                <div className="flex items-center justify-between px-2 py-1 hover:bg-white/5">
                    <div
                        className="flex items-center gap-1.5 cursor-pointer"
                        onClick={() => onTogglePredictiveText?.()}
                    >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="9" />
                            <circle cx="12" cy="12" r="3" />
                            <line x1="12" y1="3" x2="12" y2="6" />
                            <line x1="12" y1="18" x2="12" y2="21" />
                            <line x1="3" y1="12" x2="6" y2="12" />
                            <line x1="18" y1="12" x2="21" y2="12" />
                        </svg>
                        <span className="text-[11px] theme-text-muted">Predictive Text</span>
                    </div>
                    <div className="flex items-center gap-1">
                        <button
                            onClick={() => setCopilotSettingsOpen(!copilotSettingsOpen)}
                            className="p-0.5 hover:bg-white/10 rounded theme-text-muted hover:theme-text-primary"
                            title="Copilot settings"
                        >
                            <Settings2 size={11} />
                        </button>
                        <input
                            type="checkbox"
                            checked={!!predictiveTextEnabled}
                            onChange={() => onTogglePredictiveText?.()}
                            className="w-3.5 h-3.5 accent-violet-500 cursor-pointer"
                        />
                    </div>
                </div>
                {copilotSettingsOpen && (
                    <CopilotSettingsPanel
                        model={predictiveTextModel}
                        provider={predictiveTextProvider}
                        delay={predictiveTextDelay ?? 250}
                        availableModels={availableModels}
                        onSave={(m, p, d) => onPredictiveTextSettingsChange?.({ model: m, provider: p, delay: d })}
                    />
                )}
            </div>

            <div className="border-t theme-border">
                <div className="grid grid-cols-1 divide-x theme-border" style={{ height: bottomBarHeight }}>
                    <button
                        onClick={() => setCollapsed(true)}
                        className="flex items-center justify-center hover:bg-teal-500/20 transition-all p-3"
                        title="Collapse right sidebar"
                    >
                        <ChevronRight size={18} className="text-gray-600 dark:text-gray-400" />
                    </button>
                </div>
            </div>

        </div>
    );
};

export default RightSidebar;