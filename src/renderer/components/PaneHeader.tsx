import React, { useCallback, useRef, useEffect } from 'react';
import { Check, Play, X, Maximize2, Minimize2, ChevronDown } from 'lucide-react';

export interface HeaderContentProps {
    icon?: React.ReactNode;
    title?: string;
    filePath?: string;
    fileChanged?: boolean;
    isRenaming?: boolean;
    editedFileName?: string;
    setEditedFileName?: (name: string) => void;
    onConfirmRename?: () => void;
    onCancelRename?: () => void;
    onStartRename?: () => void;
    onRunScript?: (path: string) => void;
    children?: React.ReactNode;
}

export const PaneHeader = React.memo(({
    nodeId,
    icon,
    title,
    children,

    headerContent,

    headerHeight,
    findNodePath,
    rootLayoutNode,
    setDraggedItem,
    setPaneContextMenu,
    fileChanged,
    onSave,
    onStartRename,
    isRenaming,
    editedFileName,
    setEditedFileName,
    onConfirmRename,
    onCancelRename,
    filePath,
    onRunScript,
    hasMultipleTabs,
    onClose,
    onToggleZen,
    isZenMode,

    hideZenButton,
    hideCloseButton,

    topBarCollapsed,
    onExpandTopBar,

    zoomControls
}) => {
    const isPythonFile = filePath?.endsWith('.py');
    const nodePath = findNodePath?.(rootLayoutNode, nodeId);
    const inputRef = useRef(null);

    useEffect(() => {
        if (isRenaming && inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
        }
    }, [isRenaming]);

    const handleKeyDown = useCallback((e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            onConfirmRename?.();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancelRename?.();
        }
    }, [onConfirmRename, onCancelRename]);

    const defaultContent = (
        <div style={{ flex: '1 1 0', width: 0, minWidth: 0, overflow: 'hidden', display: 'flex', alignItems: 'center', padding: '4px 8px', gap: '8px' }}>
            <span style={{ flexShrink: 0 }}>{icon}</span>

            {isRenaming ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: '1 1 0', minWidth: 0 }}>
                    <input
                        ref={inputRef}
                        type="text"
                        defaultValue={editedFileName}
                        onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                const newName = inputRef.current?.value || '';
                                setEditedFileName?.(newName);
                                onConfirmRename?.(newName);
                            } else if (e.key === 'Escape') {
                                e.preventDefault();
                                onCancelRename?.();
                            }
                        }}
                        onBlur={(e) => {
                            const related = e.relatedTarget as HTMLElement;
                            if (related?.closest?.('[data-rename-confirm]')) return;
                            onCancelRename?.();
                        }}
                        className="px-1 py-0.5 text-xs theme-bg-tertiary theme-border border rounded outline-none focus:ring-1 focus:ring-blue-500"
                        style={{ flex: 1, minWidth: 0 }}
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                    />
                    <button
                        data-rename-confirm
                        onClick={(e) => { e.stopPropagation(); const n = inputRef.current?.value || ''; setEditedFileName?.(n); onConfirmRename?.(n); }}
                        onMouseDown={(e) => e.preventDefault()}
                        className="p-0.5 theme-hover rounded text-green-400 flex-shrink-0"
                    >
                        <Check size={12} />
                    </button>
                </div>
            ) : (
                <span
                    style={{
                        flex: '0 1 auto',
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        fontWeight: 600
                    }}
                    title="Double-click to rename"
                    onDoubleClick={(e) => {
                        e.stopPropagation();
                        console.log('[RENAME] double-click fired, onStartRename:', !!onStartRename);
                        if (onStartRename) {
                            onStartRename();
                        }
                    }}
                >
                    {title}{fileChanged ? ' *' : ''}
                </span>
            )}

            <div style={{ flex: '1 1 0', width: 0, minWidth: 0, overflow: 'hidden', display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'flex-end' }}>
                {children}

                {isPythonFile && onRunScript && (
                    <button
                        onClick={(e) => { e.stopPropagation(); onRunScript(filePath); }}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="p-1 theme-hover rounded-full"
                        title="Run Python script"
                        data-ai-element="run-script"
                        style={{ flexShrink: 0 }}
                    >
                        <Play size={14} className="text-green-400" />
                    </button>
                )}
            </div>
        </div>
    );

    return (
        <div
            draggable={!isRenaming}
            onDoubleClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                console.log('[RENAME] outer div double-click, onStartRename:', !!onStartRename);
                if (onStartRename && !isRenaming) onStartRename();
            }}
            onDragStart={(e) => {
                if (isRenaming) {
                    e.preventDefault();
                    return;
                }
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('application/json', JSON.stringify({ type: 'pane', id: nodeId, nodePath }));
                setTimeout(() => {
                    setDraggedItem?.({ type: 'pane', id: nodeId, nodePath });
                }, 0);
            }}
            onDragEnd={() => setDraggedItem?.(null)}
            onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setPaneContextMenu?.({
                    isOpen: true,
                    x: e.clientX,
                    y: e.clientY,
                    nodeId,
                    nodePath
                });
            }}
            style={{
                display: 'flex',
                alignItems: 'center',
                width: '100%',
                minWidth: 0,
                maxWidth: '100%',
                minHeight: headerHeight || '32px',
                borderBottom: '1px solid var(--border-color, #374151)',
                fontSize: '12px',
                flexShrink: 0,
                cursor: 'move',
                boxSizing: 'border-box'
            }}
            className="theme-bg-secondary theme-border theme-text-muted"
        >
            {!hideZenButton && (
                <button
                    onClick={(e) => { e.stopPropagation(); onToggleZen?.(); }}
                    onMouseDown={(e) => e.stopPropagation()}
                    className={`p-1.5 theme-hover rounded flex-shrink-0 ${isZenMode ? 'text-blue-400' : 'text-gray-400 hover:text-blue-400'}`}
                    title={isZenMode ? "Exit zen mode (Esc)" : "Enter zen mode"}
                    data-ai-element={isZenMode ? "exit-zen" : "enter-zen"}
                >
                    {isZenMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
            )}

            {headerContent || defaultContent}

            {zoomControls && (
                <div className="flex items-center gap-1 px-1">{zoomControls}</div>
            )}

            {!headerContent && topBarCollapsed && onExpandTopBar && (
                <button
                    onClick={(e) => { e.stopPropagation(); onExpandTopBar(); }}
                    onMouseDown={(e) => e.stopPropagation()}
                    className="p-1.5 theme-hover rounded flex-shrink-0 text-gray-400 hover:text-blue-400"
                    title="Show top bar"
                    data-ai-element="show-top-bar"
                >
                    <ChevronDown size={14} />
                </button>
            )}

            {!hideCloseButton && (
                isZenMode ? (
                    // In zen mode the close affordance must exit zen, never destroy the
                    // pane: the pane still exists behind the overlay and closing it here
                    // would lose the user's content.
                    <button
                        onClick={(e) => { e.stopPropagation(); onToggleZen?.(); }}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="p-1.5 theme-hover rounded flex-shrink-0 text-blue-400 hover:text-blue-300"
                        title="Exit zen mode (Esc)"
                        data-ai-element="exit-zen"
                    >
                        <Minimize2 size={14} />
                    </button>
                ) : (
                    <button
                        onClick={(e) => { e.stopPropagation(); onClose?.(); }}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="p-1.5 theme-hover rounded flex-shrink-0 text-gray-400 hover:text-red-400"
                        title="Close pane"
                        data-ai-element="close-pane"
                    >
                        <X size={14} />
                    </button>
                )
            )}
        </div>
    );
});

export default PaneHeader;
