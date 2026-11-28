import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, GitBranch, RotateCcw, Cherry, AlertTriangle, Globe, Trash2, Search, X } from 'lucide-react';
import GitForestPanel from './GitForestPanel';

interface GitPaneProps {
    nodeId: string;
    currentPath: string;
    openFileDiffPane: (filePath: string, status: string) => void;
}

const GitPane: React.FC<GitPaneProps> = ({ nodeId, currentPath, openFileDiffPane }) => {
    const [activeTab, setActiveTab] = useState<'status' | 'diff' | 'branches' | 'history'>('status');
    const [gitStatus, setGitStatus] = useState<any>(null);
    const [gitDiffContent, setGitDiffContent] = useState<{ staged: string; unstaged: string } | null>(null);
    const [gitBranches, setGitBranches] = useState<any>(null);
    const [gitCommitHistory, setGitCommitHistory] = useState<any[]>([]);
    const [gitCommitMessage, setGitCommitMessage] = useState('');
    const [gitNewBranchName, setGitNewBranchName] = useState('');
    const [gitSelectedCommit, setGitSelectedCommit] = useState<any>(null);
    const [gitError, setGitError] = useState<string | null>(null);
    const [gitLoading, setGitLoading] = useState(false);
    const [noUpstreamPrompt, setNoUpstreamPrompt] = useState<{ branch: string; command: string } | null>(null);
    const [pushRejectedPrompt, setPushRejectedPrompt] = useState(false);
    const [showForest, setShowForest] = useState(false);
    const [resetConfirm, setResetConfirm] = useState<{ hash: string; mode: 'soft' | 'mixed' | 'hard' } | null>(null);
    const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    const [cherryPickSource, setCherryPickSource] = useState<string | null>(null);
    const [cherryPickSourceCommits, setCherryPickSourceCommits] = useState<any[]>([]);
    const [branchFilter, setBranchFilter] = useState('');
    const [checkoutByName, setCheckoutByName] = useState('');

    const api = (window as any).api;

    const showFeedback = (type: 'success' | 'error', message: string) => {
        setActionFeedback({ type, message });
        setTimeout(() => setActionFeedback(null), 3000);
    };

    const loadGitStatus = useCallback(async () => {
        if (!currentPath) return;
        try {
            const result = await api?.gitStatus?.(currentPath);
            setGitStatus(result);
            setGitError(null);
        } catch (err: any) {
            setGitError(err.message);
        }
    }, [currentPath]);

    const loadGitDiff = useCallback(async () => {
        if (!currentPath) return;
        try {
            const result = await api?.gitDiffAll?.(currentPath);
            setGitDiffContent(result);
        } catch (err: any) {
            setGitError(err.message);
        }
    }, [currentPath]);

    const loadGitBranches = useCallback(async () => {
        if (!currentPath) return;
        try {
            const result = await api?.gitBranches?.(currentPath);
            setGitBranches(result);
        } catch (err: any) {
            setGitError(err.message);
        }
    }, [currentPath]);

    const loadGitHistory = useCallback(async () => {
        if (!currentPath) return;
        try {
            const result = await api?.gitLog?.(currentPath);
            setGitCommitHistory(result?.commits || []);
        } catch (err: any) {
            setGitError(err.message);
        }
    }, [currentPath]);

    const loadCommitDetails = useCallback(async (hash: string) => {
        if (!currentPath) return;
        try {
            const result = await api?.gitShowCommit?.(currentPath, hash);
            setGitSelectedCommit(result);
        } catch (err: any) {
            setGitError(err.message);
        }
    }, [currentPath]);

    const gitStageFile = useCallback(async (file: string) => {
        setGitLoading(true);
        try {
            await api?.gitStageFile?.(currentPath, file);
            await loadGitStatus();
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus]);

    const gitDiscardFile = useCallback(async (file: string) => {
        setGitLoading(true);
        try {
            await api?.gitDiscardFile?.(currentPath, file);
            await loadGitStatus();
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus]);

    const gitUnstageFile = useCallback(async (file: string) => {
        setGitLoading(true);
        try {
            await api?.gitUnstageFile?.(currentPath, file);
            await loadGitStatus();
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus]);

    const gitCommitChanges = useCallback(async () => {
        if (!gitCommitMessage.trim()) return;
        setGitLoading(true);
        try {
            await api?.gitCommit?.(currentPath, gitCommitMessage.trim());
            setGitCommitMessage('');
            await loadGitStatus();
        } catch (err: any) {
            setGitError(err.message);
        } finally { setGitLoading(false); }
    }, [currentPath, gitCommitMessage, loadGitStatus]);

    const gitPushChanges = useCallback(async () => {
        setGitLoading(true);
        try {
            const result = await api?.gitPush?.(currentPath);
            if (result?.error?.includes('no upstream') || result?.noUpstream) {
                const branch = gitStatus?.branch || 'main';
                setNoUpstreamPrompt({ branch, command: `git push -u origin ${branch}` });
            } else if (result?.error?.includes('rejected') || result?.rejected) {
                setPushRejectedPrompt(true);
            }
            await loadGitStatus();
        } catch (err: any) {
            if (err.message?.includes('no upstream')) {
                const branch = gitStatus?.branch || 'main';
                setNoUpstreamPrompt({ branch, command: `git push -u origin ${branch}` });
            } else {
                setGitError(err.message);
            }
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus, gitStatus]);

    const gitPullChanges = useCallback(async () => {
        setGitLoading(true);
        try {
            await api?.gitPull?.(currentPath);
            await loadGitStatus();
        } catch (err: any) {
            setGitError(err.message);
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus]);

    const gitCreateBranch = useCallback(async () => {
        if (!gitNewBranchName.trim()) return;
        setGitLoading(true);
        try {
            await api?.gitCreateBranch?.(currentPath, gitNewBranchName);
            setGitNewBranchName('');
            await loadGitBranches();
        } catch (err: any) {
            setGitError(err.message);
        } finally { setGitLoading(false); }
    }, [currentPath, gitNewBranchName, loadGitBranches]);

    const gitCheckoutBranch = useCallback(async (branch: string) => {
        setGitLoading(true);
        try {
            await api?.gitCheckout?.(currentPath, branch);
            await loadGitStatus();
            await loadGitBranches();
        } catch (err: any) {
            setGitError(err.message);
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus, loadGitBranches]);

    const gitDeleteBranch = useCallback(async (branch: string) => {
        setGitLoading(true);
        try {
            await api?.gitDeleteBranch?.(currentPath, branch);
            await loadGitBranches();
        } catch (err: any) {
            setGitError(err.message);
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitBranches]);

    const gitPushWithUpstream = useCallback(async () => {
        setGitLoading(true);
        try {
            await api?.gitPushSetUpstream?.(currentPath, noUpstreamPrompt?.branch);
            setNoUpstreamPrompt(null);
            await loadGitStatus();
        } catch (err: any) {
            setGitError(err.message);
        } finally { setGitLoading(false); }
    }, [currentPath, noUpstreamPrompt, loadGitStatus]);

    const gitEnableAutoSetupRemote = useCallback(async () => {
        setGitLoading(true);
        try {
            await api?.gitSetAutoSetupRemote?.();
            await api?.gitPush?.(currentPath);
            setNoUpstreamPrompt(null);
            await loadGitStatus();
        } catch (err: any) {
            setGitError(err.message);
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus]);

    const gitPullAndPush = useCallback(async () => {
        setGitLoading(true);
        try {
            await api?.gitPull?.(currentPath);
            await api?.gitPush?.(currentPath);
            setPushRejectedPrompt(false);
            await loadGitStatus();
        } catch (err: any) {
            setGitError(err.message);
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus]);

    const gitCherryPick = useCallback(async (hash: string) => {
        setGitLoading(true);
        try {
            const result = await api?.gitCherryPick?.(currentPath, hash);
            await loadGitStatus();
            await loadGitHistory();
            return result;
        } catch (err: any) {
            return { error: err.message };
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus, loadGitHistory]);

    const gitCherryPickAbort = useCallback(async () => {
        try { await api?.gitCherryPickAbort?.(currentPath); await loadGitStatus(); } catch {}
    }, [currentPath, loadGitStatus]);

    const gitCherryPickContinue = useCallback(async () => {
        try { await api?.gitCherryPickContinue?.(currentPath); await loadGitStatus(); await loadGitHistory(); } catch {}
    }, [currentPath, loadGitStatus, loadGitHistory]);

    const gitRevertCommit = useCallback(async (hash: string) => {
        setGitLoading(true);
        try {
            const result = await api?.gitRevert?.(currentPath, hash);
            await loadGitStatus();
            await loadGitHistory();
            return result;
        } catch (err: any) {
            return { error: err.message };
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus, loadGitHistory]);

    const gitResetToCommit = useCallback(async (hash: string, mode: 'soft' | 'mixed' | 'hard' = 'mixed') => {
        setGitLoading(true);
        try {
            const result = await api?.gitResetToCommit?.(currentPath, hash, mode);
            await loadGitStatus();
            await loadGitHistory();
            return result;
        } catch (err: any) {
            return { error: err.message };
        } finally { setGitLoading(false); }
    }, [currentPath, loadGitStatus, loadGitHistory]);

    const gitLogBranch = useCallback(async (branchName: string) => {
        try {
            const result = await api?.gitLogBranch?.(currentPath, branchName);
            return result?.commits || [];
        } catch { return []; }
    }, [currentPath]);

    useEffect(() => {
        loadGitStatus();
    }, [loadGitStatus]);

    const handleTabClick = (tab: 'status' | 'diff' | 'branches' | 'history') => {
        setShowForest(false);
        setActiveTab(tab);
        if (tab === 'status') loadGitStatus();
        if (tab === 'diff') loadGitDiff();
        if (tab === 'branches') loadGitBranches();
        if (tab === 'history') { loadGitHistory(); loadGitBranches(); }
    };

    const handleCherryPick = async (hash: string) => {
        const result = await gitCherryPick(hash);
        if (result?.success) {
            showFeedback('success', `Cherry-picked ${hash.slice(0, 7)}`);
        } else if (result?.conflict) {
            showFeedback('error', 'Cherry-pick has conflicts — resolve them, then continue or abort.');
        } else {
            showFeedback('error', result?.error || 'Cherry-pick failed');
        }
    };

    const handleRevert = async (hash: string) => {
        const result = await gitRevertCommit(hash);
        if (result?.success) showFeedback('success', `Reverted ${hash.slice(0, 7)}`);
        else showFeedback('error', result?.error || 'Revert failed');
    };

    const handleReset = async () => {
        if (!resetConfirm) return;
        const result = await gitResetToCommit(resetConfirm.hash, resetConfirm.mode);
        if (result?.success) showFeedback('success', `Reset (${resetConfirm.mode}) to ${resetConfirm.hash.slice(0, 7)}`);
        else showFeedback('error', result?.error || 'Reset failed');
        setResetConfirm(null);
    };

    const loadBranchForCherryPick = async (branchName: string) => {
        setCherryPickSource(branchName);
        const commits = await gitLogBranch(branchName);
        setCherryPickSourceCommits(commits);
    };

    return (
        <div className="flex flex-col h-full theme-bg-primary overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b theme-border">
                <div className="flex items-center gap-3">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-purple-400">
                        <line x1="6" y1="3" x2="6" y2="15"></line>
                        <circle cx="18" cy="6" r="3"></circle>
                        <circle cx="6" cy="18" r="3"></circle>
                        <path d="M18 9a9 9 0 0 1-9 9"></path>
                    </svg>
                    <h2 className="text-lg font-semibold theme-text-primary">Git</h2>
                    {gitStatus?.branch && <span className="text-sm theme-text-muted">({gitStatus.branch})</span>}
                </div>
                <button onClick={() => loadGitStatus()} data-ai-element="git-refresh" className="p-2 theme-hover rounded-lg" title="Refresh">
                    <RefreshCw size={16} />
                </button>
            </div>

            <div className="flex border-b theme-border px-4">
                {(['status', 'diff', 'branches', 'history'] as const).map(tab => (
                    <button
                        key={tab}
                        data-ai-element={`git-tab:${tab}`}
                        onClick={() => handleTabClick(tab)}
                        className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                            !showForest && activeTab === tab
                                ? 'border-purple-500 text-purple-400'
                                : 'border-transparent theme-text-muted hover:theme-text-primary'
                        }`}
                    >
                        {tab.charAt(0).toUpperCase() + tab.slice(1)}
                    </button>
                ))}
            </div>

            <div className="flex-1 overflow-auto p-4">
                {showForest ? (
                    <GitForestPanel currentPath={currentPath} />
                ) : !gitStatus ? (
                    <div className="text-center theme-text-muted py-8">No git repository in this directory</div>
                ) : activeTab === 'status' ? (

                    <div className="space-y-4">
                        <div className="flex items-center gap-4 text-sm">
                            <span className="theme-text-primary font-medium">Branch: {gitStatus.branch}</span>
                            {gitStatus.ahead > 0 && <span className="text-green-400">↑{gitStatus.ahead} ahead</span>}
                            {gitStatus.behind > 0 && <span className="text-yellow-400">↓{gitStatus.behind} behind</span>}
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="theme-bg-secondary rounded-lg p-3">
                                <h3 className="text-sm font-medium text-yellow-400 mb-2">Unstaged ({(gitStatus.unstaged || []).length + (gitStatus.untracked || []).length})</h3>
                                <div className="space-y-1 max-h-48 overflow-y-auto">
                                    {(gitStatus.unstaged || []).length + (gitStatus.untracked || []).length === 0 ? (
                                        <div className="text-xs theme-text-muted">No changes</div>
                                    ) : [...(gitStatus.unstaged || []), ...(gitStatus.untracked || [])].map((file: any) => (
                                        <div key={`${file.path}-${file.statusCode}`} className="flex items-center justify-between text-xs group">
                                            <div className="flex items-center gap-1.5 truncate flex-1 min-w-0">
                                                <span className={`font-mono font-bold flex-shrink-0 w-3 text-center ${
                                                    file.statusCode === 'M' ? 'text-yellow-400' :
                                                    file.statusCode === 'D' ? 'text-red-400' :
                                                    file.statusCode === '?' ? 'text-gray-400' :
                                                    'text-gray-400'
                                                }`} title={file.status}>{file.statusCode}</span>
                                                <button
                                                    onClick={() => openFileDiffPane(file.path, file.status || 'modified')}
                                                    className={`truncate text-left hover:underline ${file.isUntracked ? 'text-gray-400' : 'text-yellow-300'}`}
                                                    title={`${file.status} — Click to view diff`}
                                                >
                                                    {file.path}
                                                </button>
                                            </div>
                                            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 flex-shrink-0">
                                                <button onClick={() => gitStageFile(file.path)} data-ai-element="stage-file" className="text-green-400 hover:text-green-300 px-1.5" title="Stage file">Stage</button>
                                                {file.isUntracked ? (
                                                    <button
                                                        onClick={() => { if (confirm(`Delete untracked file "${file.path}"? This cannot be undone.`)) api?.gitRmUntracked?.(currentPath, file.path).then(loadGitStatus); }}
                                                        className="text-pink-400 hover:text-pink-300 px-1.5 flex items-center gap-1"
                                                        title="Delete untracked file"
                                                    >
                                                        <Trash2 size={12} /> Delete
                                                    </button>
                                                ) : (
                                                    <button onClick={() => { if (confirm(`Discard changes to ${file.path}?`)) gitDiscardFile(file.path); }} data-ai-element={`discard-file:${file.path}`} className="text-red-400 hover:text-red-300 px-1.5" title="Discard changes">Discard</button>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div className="theme-bg-secondary rounded-lg p-3">
                                <h3 className="text-sm font-medium text-green-400 mb-2">Staged ({(gitStatus.staged || []).length})</h3>
                                <div className="space-y-1 max-h-48 overflow-y-auto">
                                    {(gitStatus.staged || []).length === 0 ? (
                                        <div className="text-xs theme-text-muted">No staged files</div>
                                    ) : (gitStatus.staged || []).map((file: any) => (
                                        <div key={`${file.path}-${file.statusCode}`} className="flex items-center justify-between text-xs group">
                                            <div className="flex items-center gap-1.5 truncate flex-1 min-w-0">
                                                <span className={`font-mono font-bold flex-shrink-0 w-3 text-center ${
                                                    file.statusCode === 'M' ? 'text-yellow-400' :
                                                    file.statusCode === 'A' ? 'text-green-400' :
                                                    file.statusCode === 'D' ? 'text-red-400' :
                                                    file.statusCode === 'R' ? 'text-blue-400' :
                                                    file.statusCode === 'C' ? 'text-cyan-400' :
                                                    'text-gray-400'
                                                }`} title={file.status}>{file.statusCode}</span>
                                                <button
                                                    onClick={() => openFileDiffPane(file.path, file.status || 'staged')}
                                                    className="text-green-300 truncate text-left hover:underline"
                                                    title={`${file.status} — Click to view diff`}
                                                >
                                                    {file.path}
                                                </button>
                                            </div>
                                            <button onClick={() => gitUnstageFile(file.path)} data-ai-element="unstage-file" className="text-red-400 hover:text-red-300 px-2 opacity-0 group-hover:opacity-100 flex-shrink-0">Unstage</button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>

                        <div className="theme-bg-secondary rounded-lg p-3">
                            <h3 className="text-sm font-medium theme-text-primary mb-2">Commit</h3>
                            <textarea
                                value={gitCommitMessage}
                                onChange={(e) => setGitCommitMessage(e.target.value)}
                                placeholder="Commit message..."
                                className="w-full px-3 py-2 text-sm theme-bg-primary border theme-border rounded-lg resize-none h-20"
                            />
                            <div className="flex gap-2 mt-2">
                                <button onClick={gitCommitChanges} data-ai-element="commit" disabled={!gitCommitMessage.trim() || (gitStatus.staged || []).length === 0} className="px-3 py-1.5 text-xs bg-green-600 hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg">Commit</button>
                                <button onClick={gitPushChanges} data-ai-element="push" className="px-3 py-1.5 text-xs bg-blue-600 hover:bg-blue-500 rounded-lg">Push</button>
                                <button onClick={gitPullChanges} data-ai-element="pull" className="px-3 py-1.5 text-xs bg-purple-600 hover:bg-purple-500 rounded-lg">Pull</button>
                            </div>
                        </div>
                    </div>
                ) : activeTab === 'diff' ? (

                    <div className="space-y-2">
                        {gitDiffContent ? (
                            <pre className="text-xs font-mono whitespace-pre-wrap theme-bg-secondary p-3 rounded-lg overflow-auto max-h-[60vh]">
                                {(gitDiffContent.staged + '\n' + gitDiffContent.unstaged).split('\n').map((line, i) => (
                                    <div key={i} className={
                                        line.startsWith('+') && !line.startsWith('+++') ? 'text-green-400' :
                                        line.startsWith('-') && !line.startsWith('---') ? 'text-red-400' :
                                        line.startsWith('@@') ? 'text-blue-400' :
                                        'theme-text-muted'
                                    }>{line}</div>
                                ))}
                            </pre>
                        ) : (
                            <div className="text-center theme-text-muted py-8">No diff available</div>
                        )}
                    </div>
                ) : activeTab === 'branches' ? (
                    (() => {
                        const filter = branchFilter.toLowerCase();
                        const localBranches = (gitBranches?.all || [])
                            .filter((b: string) => !b.startsWith('remotes/'))
                            .filter((b: string) => b.toLowerCase().includes(filter));
                        const filteredRemoteBranches = (gitBranches?.all || [])
                            .filter((b: string) => b.startsWith('remotes/'))
                            .filter((b: string) => b.toLowerCase().includes(filter));

                        return (
                            <div className="space-y-4">
                                <div className="flex gap-2">
                                    <input type="text" placeholder="New branch name..." value={gitNewBranchName} onChange={(e) => setGitNewBranchName(e.target.value)} className="flex-1 px-3 py-2 text-sm theme-bg-secondary border theme-border rounded-lg" />
                                    <button onClick={gitCreateBranch} data-ai-element="create-branch" disabled={!gitNewBranchName.trim()} className="px-4 py-2 text-sm bg-purple-600 hover:bg-purple-500 disabled:opacity-50 rounded-lg">Create</button>
                                </div>

                        <div className="flex gap-2">
                            <div className="relative flex-1">
                                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
                                <input
                                    type="text"
                                    placeholder="Filter branches..."
                                    value={branchFilter}
                                    onChange={(e) => setBranchFilter(e.target.value)}
                                    className="w-full pl-9 pr-8 py-2 text-sm theme-bg-secondary border theme-border rounded-lg"
                                />
                                {branchFilter && (
                                    <button
                                        onClick={() => setBranchFilter('')}
                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300"
                                    >
                                        <X size={14} />
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="flex gap-2">
                            <input
                                type="text"
                                placeholder="Checkout branch by name..."
                                value={checkoutByName}
                                onChange={(e) => setCheckoutByName(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && checkoutByName.trim() && gitCheckoutBranch(checkoutByName.trim())}
                                className="flex-1 px-3 py-2 text-sm theme-bg-secondary border theme-border rounded-lg"
                            />
                            <button
                                onClick={() => checkoutByName.trim() && gitCheckoutBranch(checkoutByName.trim())}
                                disabled={!checkoutByName.trim() || gitLoading}
                                className="px-4 py-2 text-sm bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg"
                            >
                                Checkout
                            </button>
                        </div>

                        <div>
                            <div className="text-xs font-medium theme-text-muted mb-2 flex items-center gap-2">
                                <span>Local Branches</span>
                                <span className="text-purple-400">({localBranches.length})</span>
                            </div>
                            <div className="space-y-1 max-h-48 overflow-y-auto">
                                {localBranches.length === 0 ? (
                                    <div className="text-xs theme-text-muted">No local branches match</div>
                                ) : localBranches.map((branch: string) => (
                                    <div key={branch} className={`flex items-center justify-between p-2 rounded text-sm group ${branch === gitBranches.current ? 'bg-purple-900/30 border border-purple-500/30' : 'hover:bg-white/5'}`}>
                                        <div className="flex items-center gap-2">
                                            {branch === gitBranches.current && <span className="text-purple-400">●</span>}
                                            <span className={branch === gitBranches.current ? 'text-purple-400 font-medium' : 'theme-text-primary'}>{branch}</span>
                                        </div>
                                        {branch !== gitBranches.current && (
                                            <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                                                <button onClick={() => gitCheckoutBranch(branch)} className="text-xs text-blue-400 hover:text-blue-300 px-2 py-0.5 rounded hover:bg-blue-900/30">Checkout</button>
                                                <button onClick={() => gitDeleteBranch(branch)} className="text-xs text-red-400 hover:text-red-300 px-2 py-0.5 rounded hover:bg-red-900/30">Delete</button>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>

                        {filteredRemoteBranches.length > 0 && (
                            <div>
                                <div className="text-xs font-medium theme-text-muted mb-2 flex items-center gap-2">
                                    <span>Remote Branches</span>
                                    <span className="text-orange-400">({filteredRemoteBranches.length})</span>
                                </div>
                                <div className="space-y-1 max-h-48 overflow-y-auto">
                                    {filteredRemoteBranches.map((branch: string) => (
                                        <div key={branch} className="flex items-center justify-between p-2 rounded text-sm group hover:bg-white/5">
                                            <span className="theme-text-muted text-xs">{branch.replace('remotes/', '')}</span>
                                            <button onClick={() => gitCheckoutBranch(branch.replace('remotes/origin/', ''))} className="text-xs text-blue-400 hover:text-blue-300 opacity-0 group-hover:opacity-100">Checkout</button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                        {gitError && <div className="text-red-500 text-xs mt-2">{gitError}</div>}
                        {noUpstreamPrompt && (
                            <div className="mt-2 p-2 bg-amber-900/30 border border-amber-600/50 rounded text-xs">
                                <div className="text-amber-400 mb-2">Branch has no upstream. Push to origin/{noUpstreamPrompt.branch}?</div>
                                <div className="flex gap-2">
                                    <button onClick={gitPushWithUpstream} disabled={gitLoading} className="px-2 py-1 bg-blue-600 hover:bg-blue-500 rounded text-white text-[10px]">Push</button>
                                    <button onClick={gitEnableAutoSetupRemote} disabled={gitLoading} className="px-2 py-1 bg-green-600 hover:bg-green-500 rounded text-white text-[10px]" title="Sets git config push.autoSetupRemote true">Always Auto-Push</button>
                                    <button onClick={() => setNoUpstreamPrompt(null)} className="px-2 py-1 bg-gray-600 hover:bg-gray-500 rounded text-white text-[10px]">Cancel</button>
                                </div>
                            </div>
                        )}
                        {pushRejectedPrompt && (
                            <div className="mt-2 p-2 bg-amber-900/30 border border-amber-600/50 rounded text-xs">
                                <div className="text-amber-400 mb-2">Push rejected — remote has new commits. Pull first to integrate?</div>
                                <div className="flex gap-2">
                                    <button onClick={gitPullAndPush} disabled={gitLoading} className="px-2 py-1 bg-blue-600 hover:bg-blue-500 rounded text-white text-[10px]">Pull & Push</button>
                                    <button onClick={() => setPushRejectedPrompt(false)} className="px-2 py-1 bg-gray-600 hover:bg-gray-500 rounded text-white text-[10px]">Cancel</button>
                                </div>
                            </div>
                        )}
                    </div>
                );
            })()
                ) : activeTab === 'history' ? (

                    <div className="flex flex-col gap-3 h-full min-h-[400px]">
                        {actionFeedback && (
                            <div className={`px-3 py-2 rounded text-xs flex items-center gap-2 ${actionFeedback.type === 'success' ? 'bg-green-900/40 text-green-400 border border-green-500/30' : 'bg-red-900/40 text-red-400 border border-red-500/30'}`}>
                                {actionFeedback.type === 'error' && <AlertTriangle size={12} />}
                                {actionFeedback.message}
                                {actionFeedback.type === 'error' && actionFeedback.message.includes('conflict') && (
                                    <div className="flex gap-2 ml-auto">
                                        <button onClick={gitCherryPickContinue} className="px-2 py-0.5 bg-green-600 hover:bg-green-500 rounded text-white text-[10px]">Continue</button>
                                        <button onClick={gitCherryPickAbort} className="px-2 py-0.5 bg-red-600 hover:bg-red-500 rounded text-white text-[10px]">Abort</button>
                                    </div>
                                )}
                            </div>
                        )}

                        {resetConfirm && (
                            <div className="px-3 py-2 rounded text-xs bg-amber-900/40 border border-amber-500/30">
                                <div className="flex items-center gap-2 text-amber-400 mb-2">
                                    <AlertTriangle size={12} />
                                    Reset to <span className="font-mono">{resetConfirm.hash.slice(0, 7)}</span> ({resetConfirm.mode})?
                                    {resetConfirm.mode === 'hard' && <span className="text-red-400 font-medium">This will discard all changes!</span>}
                                </div>
                                <div className="flex items-center gap-2">
                                    <select value={resetConfirm.mode} onChange={(e) => setResetConfirm({ ...resetConfirm, mode: e.target.value as 'soft' | 'mixed' | 'hard' })} className="text-[10px] px-1.5 py-0.5 theme-bg-primary border theme-border rounded">
                                        <option value="soft">Soft (keep staged)</option>
                                        <option value="mixed">Mixed (unstage, keep files)</option>
                                        <option value="hard">Hard (discard everything)</option>
                                    </select>
                                    <button onClick={handleReset} className={`px-2 py-0.5 rounded text-white text-[10px] ${resetConfirm.mode === 'hard' ? 'bg-red-600 hover:bg-red-500' : 'bg-amber-600 hover:bg-amber-500'}`}>Confirm Reset</button>
                                    <button onClick={() => setResetConfirm(null)} className="px-2 py-0.5 bg-gray-600 hover:bg-gray-500 rounded text-white text-[10px]">Cancel</button>
                                </div>
                            </div>
                        )}

                        <div className="theme-bg-secondary rounded-lg p-2">
                            <div className="flex items-center gap-2">
                                <span className="text-xs font-medium theme-text-muted flex items-center gap-1">
                                    <Cherry size={11} className="text-pink-400" /> Cherry-pick from:
                                </span>
                                <select
                                    value={cherryPickSource || ''}
                                    onChange={(e) => e.target.value ? loadBranchForCherryPick(e.target.value) : (setCherryPickSource(null), setCherryPickSourceCommits([]))}
                                    className="text-xs px-2 py-1 theme-bg-primary border theme-border rounded flex-1"
                                >
                                    <option value="">Current branch</option>
                                    {gitBranches?.all?.filter((b: string) => !b.startsWith('remotes/') && b !== gitBranches.current).map((b: string) => (
                                        <option key={b} value={b}>{b}</option>
                                    ))}
                                </select>
                            </div>
                            {cherryPickSource && cherryPickSourceCommits.length > 0 && (
                                <div className="mt-2 max-h-32 overflow-y-auto space-y-1">
                                    {cherryPickSourceCommits.map((commit: any) => (
                                        <div key={commit.hash} className="flex items-center justify-between text-xs p-1.5 rounded hover:bg-white/5 group">
                                            <div className="flex-1 min-w-0">
                                                <span className="text-purple-400 font-mono mr-2">{commit.hash?.slice(0, 7)}</span>
                                                <span className="theme-text-primary truncate">{commit.message}</span>
                                            </div>
                                            <button onClick={() => handleCherryPick(commit.hash)} disabled={gitLoading} className="flex-shrink-0 px-2 py-0.5 text-[10px] bg-pink-600 hover:bg-pink-500 disabled:opacity-50 rounded text-white opacity-0 group-hover:opacity-100" title="Cherry-pick this commit">Pick</button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="flex gap-4 flex-1 min-h-0">
                            <div className="w-1/2 theme-bg-secondary rounded-lg p-3 flex flex-col">
                                <div className="flex items-center justify-between mb-2">
                                    <span className="text-xs font-medium theme-text-muted">Commits</span>
                                    <button onClick={loadGitHistory} className="text-xs theme-text-muted hover:theme-text-primary"><RefreshCw size={12} /></button>
                                </div>
                                <div className="flex-1 overflow-y-auto space-y-1">
                                    {gitCommitHistory?.length > 0 ? gitCommitHistory.map((commit: any, idx: number) => (
                                        <div key={commit.hash} className={`relative p-2 rounded text-xs hover:bg-white/5 transition-colors group ${gitSelectedCommit?.hash === commit.hash ? 'bg-purple-900/30 border border-purple-500/30' : ''}`}>
                                            <button onClick={() => loadCommitDetails(commit.hash)} className="w-full text-left">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-purple-400 font-mono">{commit.hash?.slice(0, 7)}</span>
                                                    <span className="theme-text-muted">{new Date(commit.date).toLocaleDateString()}</span>
                                                </div>
                                                <div className="theme-text-primary truncate mt-1 pr-20">{commit.message}</div>
                                                <div className="theme-text-muted mt-0.5">{commit.author_name || commit.author}</div>
                                            </button>
                                            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                                {idx > 0 && (
                                                    <>
                                                        <button onClick={(e) => { e.stopPropagation(); handleCherryPick(commit.hash); }} disabled={gitLoading} data-ai-element="cherry-pick" className="px-1.5 py-0.5 text-[10px] bg-pink-600/80 hover:bg-pink-500 disabled:opacity-50 rounded text-white" title="Cherry-pick">Pick</button>
                                                        <button onClick={(e) => { e.stopPropagation(); handleRevert(commit.hash); }} disabled={gitLoading} data-ai-element="revert-commit" className="px-1.5 py-0.5 text-[10px] bg-amber-600/80 hover:bg-amber-500 disabled:opacity-50 rounded text-white" title="Revert">Revert</button>
                                                        <button onClick={(e) => { e.stopPropagation(); setResetConfirm({ hash: commit.hash, mode: 'mixed' }); }} disabled={gitLoading} data-ai-element="reset-commit" className="px-1.5 py-0.5 text-[10px] bg-red-600/80 hover:bg-red-500 disabled:opacity-50 rounded text-white" title="Reset">Reset</button>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    )) : (
                                        <div className="text-center theme-text-muted py-4">No commits</div>
                                    )}
                                </div>
                            </div>

                            <div className="w-1/2 theme-bg-secondary rounded-lg p-3 flex flex-col">
                                <span className="text-xs font-medium theme-text-muted mb-2">Details</span>
                                {gitSelectedCommit ? (
                                    <div className="flex-1 overflow-y-auto">
                                        <div className="space-y-1 text-xs mb-3 pb-3 border-b theme-border">
                                            <div className="font-mono text-purple-400">{gitSelectedCommit.hash}</div>
                                            <div className="theme-text-primary">{gitSelectedCommit.author_name} &lt;{gitSelectedCommit.author_email}&gt;</div>
                                            <div className="theme-text-muted">{new Date(gitSelectedCommit.date).toLocaleString()}</div>
                                            <div className="theme-text-primary mt-2 whitespace-pre-wrap">{gitSelectedCommit.message}</div>
                                        </div>
                                        <div className="flex flex-wrap gap-1.5 mb-3 pb-3 border-b theme-border">
                                            <button onClick={() => handleCherryPick(gitSelectedCommit.hash)} disabled={gitLoading} className="flex items-center gap-1 px-2 py-1 text-[11px] bg-pink-600 hover:bg-pink-500 disabled:opacity-50 rounded text-white"><Cherry size={10} /> Cherry-pick</button>
                                            <button onClick={() => handleRevert(gitSelectedCommit.hash)} disabled={gitLoading} className="flex items-center gap-1 px-2 py-1 text-[11px] bg-amber-600 hover:bg-amber-500 disabled:opacity-50 rounded text-white"><RotateCcw size={10} /> Revert</button>
                                            <button onClick={() => setResetConfirm({ hash: gitSelectedCommit.hash, mode: 'mixed' })} disabled={gitLoading} className="flex items-center gap-1 px-2 py-1 text-[11px] bg-red-600 hover:bg-red-500 disabled:opacity-50 rounded text-white"><AlertTriangle size={10} /> Reset</button>
                                        </div>
                                        {gitSelectedCommit.diff && (
                                            <pre className="text-[10px] font-mono whitespace-pre-wrap overflow-auto">
                                                {gitSelectedCommit.diff.split('\n').map((line: string, i: number) => (
                                                    <div key={i} className={
                                                        line.startsWith('+') && !line.startsWith('+++') ? 'text-green-400' :
                                                        line.startsWith('-') && !line.startsWith('---') ? 'text-red-400' :
                                                        line.startsWith('@@') ? 'text-blue-400' :
                                                        'theme-text-muted'
                                                    }>{line}</div>
                                                ))}
                                            </pre>
                                        )}
                                    </div>
                                ) : (
                                    <div className="flex-1 flex items-center justify-center theme-text-muted text-xs">Select a commit</div>
                                )}
                            </div>
                        </div>
                    </div>
                ) : null}
            </div>
        </div>
    );
};

export default GitPane;
