import { getFileName } from './utils';
import React, { useEffect, useRef, useState, memo, useCallback } from 'react';
import { ArrowLeft, ArrowRight, RotateCcw, Globe, Home, X, Plus, Settings, Trash2, Lock, GripVertical, Puzzle, Download, FolderOpen, Key, Eye, EyeOff, Shield, Check, Maximize2, Minimize2, Star, ChevronDown, Bookmark, History } from 'lucide-react';
const browserStateCache = new Map<string, {
    initialized: boolean;
    lastUrl: string;
}>();

// Exported for tests: produce the two CSP-safe wrappers used by browserEval.
export function wrapBrowserEvalCode(code: string): { expression: string; fallback: string } {
    const expression = code.trim().replace(/;\s*$/, '');
    return {
        expression: `(async () => { return ( ${expression} ); })()`,
        fallback: `(async () => {\n${code}\n})()`
    };
}

function getChromeUserAgent(): string {
    // Prefer the value the preload computed from the real Electron/Chromium
    // versions. `process` is unavailable in this isolated/sandboxed renderer,
    // so the old local fallback always produced a hardcoded Mac Chrome/120 UA
    // on every platform - which is exactly the kind of mismatch Google's
    // "browser or app may not be secure" check dislikes.
    const fromPreload = (window as any).api?.chromeUserAgent;
    if (typeof fromPreload === 'string' && fromPreload.includes('Chrome/')) {
        return fromPreload;
    }
    try {
        const chromeVersion = (process as any).versions?.chrome || '120.0.0.0';
        if (window.navigator.userAgent.includes('Win')) {
            return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
        }
        if (window.navigator.userAgent.includes('Mac')) {
            return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
        }
        return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
    } catch {
        return 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    }
}

const WebBrowserViewer = memo(({
    nodeId,
    contentDataRef,
    currentPath,
    setBrowserContextMenuPos,
    handleNewBrowserTab,
    setRootLayoutNode,
    findNodePath,
    rootLayoutNode,
    setDraggedItem,
    setPaneContextMenu,
    closeContentPane,
    performSplit,
    onToggleZen,
    isZenMode,
    hasTabBar,
    isPredictiveTextEnabled,
    onPredictiveTextRequest,
    onPredictiveTextAccept,
    onPredictiveTextDismiss
}) => {
    const webviewRef = useRef(null);
    const isZenModeRef = useRef(isZenMode);
    const onToggleZenRef = useRef(onToggleZen);
    isZenModeRef.current = isZenMode;
    onToggleZenRef.current = onToggleZen;
    const urlInputRef = useRef<HTMLInputElement>(null);
    const [currentUrl, setCurrentUrl] = useState('');
    const [urlInput, setUrlInput] = useState('');
    const [loading, setLoading] = useState(false);
    const [title, setTitle] = useState('Browser');
    const [canGoBack, setCanGoBack] = useState(false);
    const [canGoForward, setCanGoForward] = useState(false);
    const [error, setError] = useState(null);
    const [showSessionMenu, setShowSessionMenu] = useState(false);
    const [showExtensionsMenu, setShowExtensionsMenu] = useState(false);
    const [extensions, setExtensions] = useState([]);
    const [installedBrowsers, setInstalledBrowsers] = useState([]);
    const [importStatus, setImportStatus] = useState<{ importing: boolean; message?: string } | null>(null);
    const [isSecure, setIsSecure] = useState(false);

    const [showPasswordPrompt, setShowPasswordPrompt] = useState(false);
    const [pendingCredentials, setPendingCredentials] = useState<{ site: string; username: string; password: string } | null>(null);
    const [savedPasswords, setSavedPasswords] = useState<any[]>([]);
    const [showPasswordFill, setShowPasswordFill] = useState(false);
    const [showPasswordInPrompt, setShowPasswordInPrompt] = useState(false);
    const [showPasswordsMenu, setShowPasswordsMenu] = useState(false);
    const [allPasswords, setAllPasswords] = useState<any[]>([]);
    const [showPasswordValue, setShowPasswordValue] = useState<string | null>(null);
    const [showRefreshMenu, setShowRefreshMenu] = useState(false);
    const [showBrowserMenu, setShowBrowserMenu] = useState(false);
    const [showBookmarksMenu, setShowBookmarksMenu] = useState(false);
    const [bookmarks, setBookmarks] = useState<any[]>([]);
    const [bookmarksLoading, setBookmarksLoading] = useState(false);

    const [findText, setFindText] = useState('');
    const [showFindBar, setShowFindBar] = useState(false);
    const [findResults, setFindResults] = useState<{ activeMatchOrdinal: number; matches: number } | null>(null);
    const findInputRef = useRef<HTMLInputElement>(null);

    const [sitePermissions, setSitePermissions] = useState<Record<string, string[]>>(() => {
        try {
            return JSON.parse(localStorage.getItem('npc-browser-site-permissions') || '{}');
        } catch { return {}; }
    });
    const [showPermissionsMenu, setShowPermissionsMenu] = useState(false);

    const [navHistoryDropdown, setNavHistoryDropdown] = useState<'back' | 'forward' | null>(null);
    const navHistoryRef = useRef<string[]>([]);
    const navHistoryIndexRef = useRef(-1);
    const longPressTimerRef = useRef<any>(null);

    const [adBlockEnabled, setAdBlockEnabled] = useState(() => {
        return localStorage.getItem('npc-browser-adblock') !== 'false';
    });
    const [trackingProtection, setTrackingProtection] = useState(() => {
        return localStorage.getItem('npc-browser-tracking-protection') !== 'false';
    });

    const sessionModeKey = `npc-browser-session-mode`;
    const [sessionMode, setSessionMode] = useState<'global' | 'project'>(() => {

        const perPath = localStorage.getItem(`${sessionModeKey}-${currentPath}`);
        if (perPath === 'project') return 'project';
        const global = localStorage.getItem(sessionModeKey);
        return (global === 'project') ? 'project' : 'global';
    });

    const [webviewKey, setWebviewKey] = useState(0);

    useEffect(() => {
        const handler = (e: Event) => {
            const perPath = localStorage.getItem(`${sessionModeKey}-${currentPath}`);
            const newMode = perPath === 'project' ? 'project'
                : (localStorage.getItem(sessionModeKey) === 'project' ? 'project' : 'global');
            if (newMode !== sessionMode) {
                setSessionMode(newMode);
                hasInitializedRef.current = false;
                setWebviewKey(k => k + 1);
            }
        };
        window.addEventListener('browser-session-mode-changed', handler);
        return () => window.removeEventListener('browser-session-mode-changed', handler);
    }, [sessionMode, currentPath]);

    const [showCookieManager, setShowCookieManager] = useState(false);
    const [knownPartitions, setKnownPartitions] = useState<Array<{ partition: string; folderPath: string; lastUsed: number }>>([]);
    const [cookieDomains, setCookieDomains] = useState<string[]>([]);
    const [importStatusCookies, setImportStatusCookies] = useState<string | null>(null);

    const SEARCH_ENGINES = {
        sibiji: { name: 'Sibiji', url: 'https://sibiji.com/search?q=' },
        duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
        startpage: { name: 'Startpage', url: 'https://www.startpage.com/sp/search?query=' },
        google: { name: 'Google', url: 'https://www.google.com/search?q=' },
        perplexity: { name: 'Perplexity', url: 'https://www.perplexity.ai/search?q=' },
        brave: { name: 'Brave', url: 'https://search.brave.com/search?q=' },
    };
    const [searchEngine, setSearchEngine] = useState(() => {
        return localStorage.getItem('npc-browser-search-engine') || 'sibiji';
    });
    useEffect(() => {
        const onStorage = (e: StorageEvent) => {
            if (e.key === 'npc-browser-search-engine' && e.newValue) setSearchEngine(e.newValue);
        };
        window.addEventListener('storage', onStorage);
        const onCustom = (e: any) => { if (e.detail) setSearchEngine(e.detail); };
        window.addEventListener('search-engine-changed' as any, onCustom);
        return () => {
            window.removeEventListener('storage', onStorage);
            window.removeEventListener('search-engine-changed' as any, onCustom);
        };
    }, []);

    const isManualNavigationRef = useRef(false);
    const previousUrlRef = useRef<string | null>(null);
    const lastHistorySaveRef = useRef<string | null>(null);
    const historyDebounceRef = useRef<NodeJS.Timeout | null>(null);
    const hasInitializedRef = useRef(false);
    const lastKnownPaneUrlRef = useRef<string | null>(null);

    const currentTabIdRef = useRef<string | null>(null);

    const paneData = contentDataRef.current[nodeId];

    const homepageKey = currentPath ? `npc-browser-homepage:${currentPath}` : 'npc-browser-homepage:global';
    const promptedKey = currentPath ? `npc-browser-prompted:${currentPath}` : 'npc-browser-prompted:global';
    const getHomepage = () => localStorage.getItem(homepageKey) || localStorage.getItem('npc-browser-homepage:global') || '';
    const [showFirstRun, setShowFirstRun] = useState(() => {
        if (paneData?.browserUrl || paneData?.contentId) return false;
        return !localStorage.getItem(promptedKey);
    });
    const [firstRunHomepage, setFirstRunHomepage] = useState('https://sibiji.com');
    const [firstRunEngine, setFirstRunEngine] = useState(() => localStorage.getItem('npc-browser-search-engine') || 'sibiji');

    const initialUrlRef = useRef(paneData?.browserUrl || paneData?.contentId || getHomepage() || 'about:blank');

    const projectPartition = currentPath
        ? `project-${currentPath.replace(/[^a-zA-Z0-9]/g, '-').substring(0, 50)}`
        : 'default-browser-session';
    const viewId = sessionMode === 'global' ? 'browser-global' : projectPartition;

    useEffect(() => {
        if (contentDataRef.current[nodeId]) {

            contentDataRef.current[nodeId].getPageContent = async (options?: { maxChars?: number; includeInteractive?: boolean }) => {
                const webview = webviewRef.current;
                if (!webview) {
                    return {
                        success: false,
                        content: '',
                        url: currentUrl || '',
                        title: title || 'Browser',
                        error: 'Browser webview is not yet rendered'
                    };
                }

                const maxChars = options?.maxChars ?? 100000;
                const includeInteractive = options?.includeInteractive ?? true;

                try {
                    const result = await webview.executeJavaScript(`
                        (function() {
                            const maxChars = ${JSON.stringify(maxChars)};
                            const includeInteractive = ${JSON.stringify(includeInteractive)};

                            function cleanHtml() {
                                const root = document.documentElement.cloneNode(true);
                                const remove = root.querySelectorAll('script, style, link[rel="stylesheet"], noscript, iframe, svg, math, video, audio, canvas, embed, object');
                                remove.forEach(el => el.remove());
                                const all = root.querySelectorAll('*');
                                all.forEach(el => {
                                    const attrs = Array.from(el.attributes);
                                    attrs.forEach(attr => {
                                        const name = attr.name.toLowerCase();
                                        if (name.startsWith('on') || name === 'style' || name === 'srcset' || name === 'nonce') {
                                            el.removeAttribute(attr.name);
                                        }
                                    });
                                    if (el.childNodes.length === 0 && !['img', 'br', 'hr', 'input', 'meta', 'link'].includes(el.tagName.toLowerCase())) {
                                        // keep empty structural tags; they still matter
                                    }
                                });
                                return root.outerHTML;
                            }

                            function findDeep(root, predicate, depth = 0) {
                                if (depth > 6 || !root || root.nodeType !== 1) return null;
                                if (predicate(root)) return root;
                                let found = null;
                                if (root.shadowRoot) {
                                    for (const child of root.shadowRoot.querySelectorAll('*')) {
                                        found = findDeep(child, predicate, depth + 1);
                                        if (found) return found;
                                    }
                                }
                                for (const child of root.children) {
                                    found = findDeep(child, predicate, depth + 1);
                                    if (found) return found;
                                }
                                return null;
                            }

                            function findAllDeep(root, predicate, depth = 0, results = []) {
                                if (depth > 6 || !root || root.nodeType !== 1) return results;
                                if (predicate(root)) results.push(root);
                                if (root.shadowRoot) {
                                    for (const child of root.shadowRoot.querySelectorAll('*')) {
                                        findAllDeep(child, predicate, depth + 1, results);
                                    }
                                }
                                for (const child of root.children) {
                                    findAllDeep(child, predicate, depth + 1, results);
                                }
                                return results;
                            }

                            function isInteractive(el) {
                                if (!el) return false;
                                const tag = el.tagName;
                                const role = el.getAttribute('role');
                                const type = el.type;
                                if (tag === 'A' || tag === 'BUTTON' || tag === 'TEXTAREA') return true;
                                if (tag === 'INPUT' && ['submit', 'button', 'image', 'text', 'email', 'password', 'search', 'url'].includes(type)) return true;
                                if (role === 'button' || role === 'link' || role === 'menuitem' || role === 'textbox' || role === 'searchbox') return true;
                                if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') return true;
                                if (el.getAttribute('tabindex') === '0') return true;
                                if (el.className?.toString().toLowerCase().includes('button')) return true;
                                return false;
                            }

                            function getDirectText(el) {
                                return Array.from(el.childNodes)
                                    .filter(n => n.nodeType === 3)
                                    .map(n => n.textContent)
                                    .join('')
                                    .trim();
                            }

                            function summarizeElement(el, idx) {
                                const tag = el.tagName.toLowerCase();
                                const id = el.id || '';
                                const cls = (el.className?.toString() || '').split(/\\s+/).filter(Boolean).slice(0, 4).join(' ');
                                const text = getDirectText(el) || el.innerText?.trim() || '';
                                const ariaLabel = el.getAttribute('aria-label') || '';
                                const placeholder = el.placeholder || el.getAttribute('placeholder') || '';
                                const dataTestid = el.getAttribute('data-testid') || '';
                                const name = el.name || '';
                                const type = el.type || '';
                                const value = el.value || '';
                                const disabled = el.disabled || false;
                                let selector = '';
                                if (id) selector = '#' + CSS.escape(id);
                                else if (dataTestid) selector = '[data-testid="' + CSS.escape(dataTestid) + '"]';
                                else if (name) selector = tag + '[name="' + CSS.escape(name) + '"]';
                                else if (cls) selector = tag + '.' + CSS.escape(cls.split(' ')[0]);
                                else selector = tag;
                                return {
                                    index: idx,
                                    tag,
                                    id,
                                    class: cls,
                                    selector,
                                    text: text.slice(0, 200),
                                    ariaLabel,
                                    placeholder,
                                    dataTestid,
                                    name,
                                    type,
                                    value: String(value).slice(0, 200),
                                    disabled,
                                    hasShadow: !!el.shadowRoot
                                };
                            }

                            const html = cleanHtml();
                            let interactive = [];
                            if (includeInteractive) {
                                const elements = findAllDeep(document.body, isInteractive);
                                interactive = elements.slice(0, 200).map((el, i) => summarizeElement(el, i));
                            }

                            return {
                                html: html.substring(0, maxChars),
                                htmlTruncated: html.length > maxChars,
                                interactiveElements: interactive,
                                url: window.location.href,
                                title: document.title
                            };
                        })();
                    `);
                    return {
                        success: true,
                        content: result.html,
                        url: result.url || webview.getURL(),
                        title: result.title || webview.getTitle(),
                        htmlTruncated: result.htmlTruncated,
                        interactiveElements: result.interactiveElements
                    };
                } catch (err) {
                    console.error('[WebBrowser] Failed to get page content:', err);
                    return { success: false, content: '', url: currentUrl, title: title, error: err.message };
                }
            };

            contentDataRef.current[nodeId].browserClick = async (selector: string, options?: { text?: string; index?: number }) => {
                const webview = webviewRef.current;
                if (!webview) return { success: false, error: 'Webview not available' };

                try {
                    const result = await webview.executeJavaScript(`
                        (function() {
                            const selector = ${JSON.stringify(selector)};
                            const text = ${JSON.stringify(options?.text || null)};
                            const index = ${JSON.stringify(options?.index ?? 0)};

                            function findDeep(root, predicate, depth = 0) {
                                if (depth > 6 || !root || root.nodeType !== 1) return null;
                                if (predicate(root)) return root;
                                let found = null;
                                if (root.shadowRoot) {
                                    for (const child of root.shadowRoot.querySelectorAll('*')) {
                                        found = findDeep(child, predicate, depth + 1);
                                        if (found) return found;
                                    }
                                }
                                for (const child of root.children) {
                                    found = findDeep(child, predicate, depth + 1);
                                    if (found) return found;
                                }
                                return null;
                            }

                            function findAllDeep(root, predicate, depth = 0, results = []) {
                                if (depth > 6 || !root || root.nodeType !== 1) return results;
                                if (predicate(root)) results.push(root);
                                if (root.shadowRoot) {
                                    for (const child of root.shadowRoot.querySelectorAll('*')) {
                                        findAllDeep(child, predicate, depth + 1, results);
                                    }
                                }
                                for (const child of root.children) {
                                    findAllDeep(child, predicate, depth + 1, results);
                                }
                                return results;
                            }

                            function getClickableText(el) {
                                const directText = Array.from(el.childNodes)
                                    .filter(n => n.nodeType === 3)
                                    .map(n => n.textContent)
                                    .join('')
                                    .trim();
                                return directText || el.textContent?.trim() || '';
                            }

                            function isClickable(el) {
                                if (!el) return false;
                                const tag = el.tagName;
                                const role = el.getAttribute('role');
                                return tag === 'A' || tag === 'BUTTON' || tag === 'INPUT' &&
                                    (el.type === 'submit' || el.type === 'button' || el.type === 'image') ||
                                    role === 'button' || role === 'link' || role === 'menuitem' ||
                                    el.onclick || el.getAttribute('onclick') ||
                                    el.className?.toString().toLowerCase().includes('button') ||
                                    el.getAttribute('tabindex') === '0';
                            }

                            function textMatches(el, query) {
                                const q = query.toLowerCase();
                                const candidates = [
                                    getClickableText(el),
                                    el.getAttribute('aria-label'),
                                    el.getAttribute('title'),
                                    el.getAttribute('value'),
                                    el.getAttribute('placeholder'),
                                    el.getAttribute('data-testid')
                                ];
                                return candidates.some(c => c && c.toLowerCase().includes(q));
                            }

                            let elements = [];

                            if (selector) {
                                try {
                                    elements = findAllDeep(document.body, isClickable).filter(el => {
                                        let matchesSelector = false;
                                        try { matchesSelector = el.matches(selector); } catch {}
                                        return matchesSelector || textMatches(el, selector);
                                    });
                                } catch (e) {}
                            }

                            if (text) {
                                if (elements.length === 0) {
                                    elements = findAllDeep(document.body, el => isClickable(el) && textMatches(el, text));
                                } else {
                                    elements = elements.filter(el => textMatches(el, text));
                                }
                            }

                            if (elements.length === 0 && text) {
                                // Last resort: any element whose text matches (covers custom elements).
                                elements = findAllDeep(document.body, el => textMatches(el, text));
                            }

                            if (elements.length === 0) {
                                return { success: false, error: 'Element not found: ' + (selector || text) };
                            }

                            const element = elements[Math.min(index, elements.length - 1)];
                            element.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            element.focus();
                            element.click();

                            return {
                                success: true,
                                clicked: element.tagName + (element.id ? '#' + element.id : ''),
                                text: getClickableText(element).substring(0, 100)
                            };
                        })();
                    `);
                    return result;
                } catch (err) {
                    console.error('[WebBrowser] Click failed:', err);
                    return { success: false, error: err.message };
                }
            };

            contentDataRef.current[nodeId].browserType = async (selector: string, text: string, options?: { clear?: boolean; submit?: boolean }) => {
                const webview = webviewRef.current;
                if (!webview) return { success: false, error: 'Webview not available' };

                try {
                    const result = await webview.executeJavaScript(`
                        (async function() {
                            const selector = ${JSON.stringify(selector)};
                            const text = ${JSON.stringify(text)};
                            const clear = ${JSON.stringify(options?.clear ?? true)};
                            const submit = ${JSON.stringify(options?.submit ?? false)};

                            function findDeep(root, predicate, depth = 0) {
                                if (depth > 6 || !root || root.nodeType !== 1) return null;
                                if (predicate(root)) return root;
                                let found = null;
                                if (root.shadowRoot) {
                                    for (const child of root.shadowRoot.querySelectorAll('*')) {
                                        found = findDeep(child, predicate, depth + 1);
                                        if (found) return found;
                                    }
                                }
                                for (const child of root.children) {
                                    found = findDeep(child, predicate, depth + 1);
                                    if (found) return found;
                                }
                                return null;
                            }

                            function findAllDeep(root, predicate, depth = 0, results = []) {
                                if (depth > 6 || !root || root.nodeType !== 1) return results;
                                if (predicate(root)) results.push(root);
                                if (root.shadowRoot) {
                                    for (const child of root.shadowRoot.querySelectorAll('*')) {
                                        findAllDeep(child, predicate, depth + 1, results);
                                    }
                                }
                                for (const child of root.children) {
                                    findAllDeep(child, predicate, depth + 1, results);
                                }
                                return results;
                            }

                            function isEditable(el) {
                                if (!el) return false;
                                return el.tagName === 'TEXTAREA' ||
                                    el.tagName === 'INPUT' ||
                                    el.isContentEditable ||
                                    el.getAttribute('contenteditable') === 'true' ||
                                    el.getAttribute('role') === 'textbox';
                            }

                            function editableMatches(el, query) {
                                const q = query.toLowerCase();
                                const candidates = [
                                    el.placeholder,
                                    el.getAttribute('placeholder'),
                                    el.getAttribute('aria-label'),
                                    el.getAttribute('aria-placeholder'),
                                    el.name,
                                    el.id,
                                    el.getAttribute('data-testid'),
                                    el.className?.toString(),
                                    el.getAttribute('data-placeholder')
                                ];
                                return candidates.some(c => c && c.toLowerCase().includes(q));
                            }

                            function isCollapsedComposer(el) {
                                const tag = el.tagName.toLowerCase();
                                return tag.includes('composer') || tag.includes('textarea-input') ||
                                    el.getAttribute('data-testid') === 'trigger-button' ||
                                    el.className?.toString().toLowerCase().includes('composer');
                            }

                            // 1. Direct CSS selector, including shadow DOM search.
                            let element = null;
                            if (selector) {
                                try { element = document.querySelector(selector); } catch (e) {}
                                if (!element || !isEditable(element)) {
                                    element = findDeep(document.body, (el) => {
                                        try { return el.matches(selector); } catch { return false; }
                                    });
                                }
                            }

                            // 2. Match by label text / placeholder / aria-label / name / id / class.
                            if (!element || !isEditable(element)) {
                                const selectorLower = selector.toLowerCase();
                                element = findDeep(document.body, (el) => isEditable(el) && editableMatches(el, selectorLower));
                            }

                            // 3. Expand collapsed custom composers (Reddit, etc.) and find the real input.
                            if (!element) {
                                const queryLower = selector.toLowerCase();
                                const composerTriggers = ['comment', 'reply', 'post', 'message', 'search', 'join the conversation'];
                                if (composerTriggers.some(t => queryLower.includes(t))) {
                                    const composers = findAllDeep(document.body, isCollapsedComposer);
                                    for (const composer of composers) {
                                        composer.scrollIntoView({ block: 'center' });
                                        composer.click();
                                    }
                                    if (composers.length > 0) {
                                        await new Promise(r => setTimeout(r, 800));
                                        element = findDeep(document.body, (el) => isEditable(el) && editableMatches(el, queryLower));
                                        if (!element) element = findDeep(document.body, isEditable);
                                    }
                                }
                            }

                            if (!element) {
                                return { success: false, error: 'Input element not found: ' + selector };
                            }

                            element.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            element.focus();
                            element.click();
                            await new Promise(r => setTimeout(r, 300));

                            if (clear) {
                                if (element.isContentEditable) {
                                    element.innerHTML = '';
                                    element.textContent = '';
                                } else {
                                    element.value = '';
                                }
                                element.dispatchEvent(new Event('input', { bubbles: true }));
                            }

                            // Type the text character-by-character so the page sees realistic events.
                            if (element.isContentEditable) {
                                element.textContent = text;
                            } else {
                                element.value = text;
                            }

                            element.dispatchEvent(new Event('focus', { bubbles: true }));
                            for (let i = 0; i < text.length; i++) {
                                const ch = text[i];
                                const code = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
                                    ? 'Key' + ch.toUpperCase()
                                    : (ch >= '0' && ch <= '9')
                                        ? 'Digit' + ch
                                        : ch === ' '
                                            ? 'Space'
                                            : '';
                                const opts = { key: ch, bubbles: true };
                                if (code) opts.code = code;
                                element.dispatchEvent(new KeyboardEvent('keydown', opts));
                                element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
                                element.dispatchEvent(new KeyboardEvent('keyup', opts));
                            }
                            element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
                            element.dispatchEvent(new Event('change', { bubbles: true }));

                            if (submit) {
                                const form = element.closest('form');
                                if (form) {
                                    form.requestSubmit?.() || form.submit();
                                } else {
                                    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
                                    element.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', keyCode: 13, bubbles: true }));
                                }
                            }

                            return {
                                success: true,
                                element: element.tagName + (element.id ? '#' + element.id : ''),
                                typed: text.length + ' characters',
                                value: element.value || element.textContent || element.innerText || ''
                            };
                        })();
                    `);
                    return result;
                } catch (err) {
                    console.error('[WebBrowser] Type failed:', err);
                    return { success: false, error: err.message };
                }
            };

            contentDataRef.current[nodeId].browserScreenshot = async () => {
                const webview = webviewRef.current;
                if (!webview) return { success: false, error: 'Webview not available' };

                try {
                    const capture = webview.capturePage();
                    const timeout = new Promise((_, reject) =>
                        setTimeout(() => reject(new Error('Screenshot timed out after 10s')), 10000)
                    );
                    const image = await Promise.race([capture, timeout]);
                    const dataUrl = (image as any).toDataURL();
                    return {
                        success: true,
                        screenshot: dataUrl,
                        url: webview.getURL(),
                        title: webview.getTitle()
                    };
                } catch (err) {
                    console.error('[WebBrowser] Screenshot failed:', err);
                    return { success: false, error: err.message };
                }
            };

            contentDataRef.current[nodeId].triggerFind = () => {
                setShowFindBar(true);
                setTimeout(() => {
                    findInputRef.current?.focus();
                    findInputRef.current?.select();
                }, 50);
            };
            contentDataRef.current[nodeId].browserEval = async (code: string) => {
                const webview = webviewRef.current;
                if (!webview) return { success: false, error: 'Webview not available' };

                try {
                    // Avoid eval(...) because strict CSPs (Reddit, etc.) block it.
                    // For a bare expression like `document.body.innerText`, wrap it in
                    // a grouping operator so the IIFE returns the completion value.
                    // For statements/declarations this will syntax-error and we fall
                    // back to a plain async block-body IIFE.
                    const { expression, fallback } = wrapBrowserEvalCode(code);
                    try {
                        const result = await webview.executeJavaScript(expression);
                        return { success: true, result };
                    } catch (exprErr) {
                        const result = await webview.executeJavaScript(fallback);
                        console.warn('[WebBrowser] expression wrap failed, used block body:', exprErr);
                        return { success: true, result };
                    }
                } catch (err) {
                    console.error('[WebBrowser] Eval failed:', err);
                    return { success: false, error: err.message };
                }
            };

            contentDataRef.current[nodeId].navigateTo = async (url: string) => {
                const webview = webviewRef.current;
                if (!webview) return { success: false, error: 'Webview not available' };

                let finalUrl = url;
                if (!url.startsWith('http') && url !== 'about:blank') {
                    const isLocalhost = url.startsWith('localhost') || url.startsWith('127.0.0.1');
                    finalUrl = isLocalhost ? `http://${url}` : `https://${url}`;
                }

                webview.src = finalUrl;
                setCurrentUrl(finalUrl);
                setUrlInput(finalUrl === 'about:blank' ? '' : finalUrl);
                contentDataRef.current[nodeId].browserUrl = finalUrl;
                contentDataRef.current[nodeId].contentId = finalUrl;
                return { success: true, url: finalUrl };
            };

            contentDataRef.current[nodeId].browserBack = async () => {
                const webview = webviewRef.current;
                if (!webview) return { success: false, error: 'Webview not available' };
                webview.goBack();
                return { success: true, action: 'back' };
            };

            contentDataRef.current[nodeId].browserForward = async () => {
                const webview = webviewRef.current;
                if (!webview) return { success: false, error: 'Webview not available' };
                webview.goForward();
                return { success: true, action: 'forward' };
            };
        }
    });

    useEffect(() => {
        const paneData = contentDataRef.current[nodeId];
        if (paneData?.tabs && paneData.activeTabIndex !== undefined) {
            const activeTab = paneData.tabs[paneData.activeTabIndex];
            const newTabId = activeTab?.id || null;
            if (newTabId && newTabId !== currentTabIdRef.current) {
                currentTabIdRef.current = newTabId;
                const webview = webviewRef.current;
                if (webview && activeTab?.browserUrl && activeTab.browserUrl !== currentUrl) {
                    const url = activeTab.browserUrl;
                    setCurrentUrl(url);
                    setUrlInput(url === 'about:blank' ? '' : url);
                    setTitle(activeTab.browserTitle || 'New Tab');
                    webview.src = url;
                }
            } else {
                currentTabIdRef.current = newTabId;
            }
        } else {
            currentTabIdRef.current = null;
        }
    });

    useEffect(() => {
        const webview = webviewRef.current;
        if (!webview) return;

        if (!hasInitializedRef.current) {
            hasInitializedRef.current = true;
            const initialUrl = initialUrlRef.current;
            let urlToLoad = initialUrl;
            if (!initialUrl.startsWith('http') && initialUrl !== 'about:blank') {
                const isLocalhost = initialUrl.startsWith('localhost') || initialUrl.startsWith('127.0.0.1');
                urlToLoad = isLocalhost ? `http://${initialUrl}` : `https://${initialUrl}`;
            }

            setCurrentUrl(urlToLoad);
            setUrlInput(urlToLoad === 'about:blank' ? '' : urlToLoad);
            previousUrlRef.current = urlToLoad;
            lastHistorySaveRef.current = urlToLoad;
            webview.src = urlToLoad;

            if (urlToLoad === 'about:blank') {
                setTimeout(() => {
                    urlInputRef.current?.focus();
                    urlInputRef.current?.select();
                }, 100);
            }
        }

        const handleDidStartLoading = () => setLoading(true);
        const handleDidStopLoading = () => {
            setLoading(false);
            if (webview) {
                setCanGoBack(webview.canGoBack());
                setCanGoForward(webview.canGoForward());

                if (contentDataRef.current[nodeId]) {
                    contentDataRef.current[nodeId].browserTitle = webview.getTitle();
                }
            }
        };

        const handleDidNavigate = (e) => {

            if (e.isMainFrame === false) {
                return;
            }

            const url = e.url;

            if (url === previousUrlRef.current) {
                return;
            }

            const fromUrl = previousUrlRef.current;
            const navigationType = isManualNavigationRef.current ? 'manual' : 'click';

            setCurrentUrl(url);
            setUrlInput(url);
            setError(null);
            setIsSecure(url.startsWith('https://'));
            refreshBookmarkState();

            // Google writes marker cookies (__Host-GAPS, OTZ) on rrk=46 rejection.
            // Once present, they force every subsequent attempt straight to the
            // rejection page. Clear them when we land there, then retry once.
            try {
                const u = new URL(url);
                if (u.hostname.includes('accounts.google.com') && u.pathname.includes('/signin/rejected')) {
                    (window as any).api?.browserClearGoogleCookies?.({ partition: viewId }).then((result: any) => {
                        console.log('[Browser] Google cookie clear result:', result);
                        const continueUrl = u.searchParams.get('continue') || 'https://mail.google.com/mail';
                        const webview = webviewRef.current;
                        if (webview) {
                            webview.src = continueUrl;
                        }
                    }).catch((err: any) => {
                        console.error('[Browser] Failed to clear Google cookies:', err);
                    });
                }
            } catch {}

            try {
                window.dispatchEvent(new CustomEvent('incognide:webview-predict', { detail: { type: 'blur', paneId: nodeId, webviewElement: webviewRef.current } }));
            } catch {}

            if (url && url !== 'about:blank') {
                const hist = navHistoryRef.current;
                const idx = navHistoryIndexRef.current;
                if (idx < hist.length - 1) {
                    navHistoryRef.current = hist.slice(0, idx + 1);
                }
                navHistoryRef.current.push(url);
                navHistoryIndexRef.current = navHistoryRef.current.length - 1;
            }

            const isLocalhostCallback = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

            if (url && url !== 'about:blank' && url !== lastHistorySaveRef.current && !isLocalhostCallback) {

                if (historyDebounceRef.current) {
                    clearTimeout(historyDebounceRef.current);
                }

                historyDebounceRef.current = setTimeout(() => {

                    const currentWebviewUrl = webview?.getURL?.();
                    if (currentWebviewUrl && url === currentWebviewUrl) {
                        lastHistorySaveRef.current = url;
                        (window as any).api?.browserAddToHistory?.({
                            url,
                            title: webview.getTitle() || url,
                            folderPath: currentPath,
                            paneId: nodeId,
                            navigationType,
                            fromUrl
                        }).catch((err: any) => console.error('[Browser] History save error:', err));
                    }
                }, 2000);
            }

            previousUrlRef.current = url;
            isManualNavigationRef.current = false;

            if (contentDataRef.current[nodeId]) {
                contentDataRef.current[nodeId].browserUrl = url;

                lastKnownPaneUrlRef.current = url;

                const paneData = contentDataRef.current[nodeId];
                if (paneData?.tabs && currentTabIdRef.current) {

                    const tabToUpdate = paneData.tabs.find(t => t.id === currentTabIdRef.current);
                    if (tabToUpdate && tabToUpdate.contentType === 'browser') {
                        tabToUpdate.browserUrl = url;
                    }
                }
            }
        };

        const handlePageTitleUpdated = (e) => {
            const newTitle = e.title || 'Browser';
            setTitle(newTitle);

            if (contentDataRef.current[nodeId]) {
                contentDataRef.current[nodeId].browserTitle = newTitle;
                contentDataRef.current[nodeId].title = newTitle;

                const paneData = contentDataRef.current[nodeId];
                if (paneData?.tabs && currentTabIdRef.current) {
                    const tabToUpdate = paneData.tabs.find(t => t.id === currentTabIdRef.current);
                    if (tabToUpdate && tabToUpdate.contentType === 'browser') {
                        tabToUpdate.browserTitle = newTitle;
                    }
                }
                setRootLayoutNode(p => ({ ...p }));
            }

        };
        const handleDidFailLoad = (e) => {
            if (e.errorCode === -3 || e.isMainFrame === false) return;
            if (e.validatedURL && e.validatedURL.includes('accounts.google.com/RotateCookiesPage')) return;
            setLoading(false);
            setError(`Failed to load page (Error ${e.errorCode}: ${e.validatedURL})`);
        };

        const handleWebviewContextMenu = (e) => {
            e.preventDefault();
            setBrowserContextMenuPos({
                x: e.x,
                y: e.y,
                selectedText: '',
                viewId: nodeId
            });
        };

        const handleNewWindow = (e) => {
            e.preventDefault();
            const url = e.url;
            if (!url || url === 'about:blank') return;

            const isAuthFlow = url.includes('accounts.google.com') || url.includes('/oauth') ||
                url.includes('/auth') || url.includes('/login') || url.includes('/callback') ||
                url.includes('workos.com') || url.includes('/sso');
            if (isAuthFlow) {
                webview.src = url;
                return;
            }

            const shouldOpenInNewTab = e.disposition === 'background-tab' ||
                                       e.disposition === 'foreground-tab' ||
                                       e.disposition === 'new-window';

            if (shouldOpenInNewTab && handleNewBrowserTab) {
                handleNewBrowserTab(url, nodeId);
            } else {
                webview.src = url;
            }
        };

        const handlePermissionRequest = (e) => {

            try {
                const storedPerms = JSON.parse(localStorage.getItem('npc-browser-site-permissions') || '{}');
                const url = webview.getURL?.();
                let site = '';
                try {
                    site = new URL(url).hostname;
                } catch { site = url; }
                const sitePerms = storedPerms[site] || [];

                if (sitePerms.includes(e.permission)) {
                    e.request.allow();
                    return;
                }
            } catch {  }

            const defaultAllowed = ['clipboard-read', 'clipboard-write', 'notifications'];
            if (defaultAllowed.includes(e.permission)) {
                e.request.allow();
            } else {
                e.request.deny();
            }
        };

        webview.addEventListener('did-start-loading', handleDidStartLoading);
        webview.addEventListener('did-stop-loading', handleDidStopLoading);
        webview.addEventListener('did-navigate', handleDidNavigate);
        webview.addEventListener('did-navigate-in-page', handleDidNavigate);
        webview.addEventListener('page-title-updated', handlePageTitleUpdated);
        webview.addEventListener('did-fail-load', handleDidFailLoad);
        webview.addEventListener('new-window', handleNewWindow);

        return () => {

            if (historyDebounceRef.current) {
                clearTimeout(historyDebounceRef.current);
            }

            if (webview) {
                webview.removeEventListener('did-start-loading', handleDidStartLoading);
                webview.removeEventListener('did-stop-loading', handleDidStopLoading);
                webview.removeEventListener('did-navigate', handleDidNavigate);
                webview.removeEventListener('did-navigate-in-page', handleDidNavigate);
                webview.removeEventListener('page-title-updated', handlePageTitleUpdated);
                webview.removeEventListener('did-fail-load', handleDidFailLoad);
                webview.removeEventListener('new-window', handleNewWindow);

            }
        };

    }, [currentPath, viewId, nodeId, setBrowserContextMenuPos, setRootLayoutNode]);

    useEffect(() => {
        const webview = webviewRef.current as any;
        if (!webview) return;

        const openFindBar = () => {
            setShowFindBar(true);
            setTimeout(() => {
                findInputRef.current?.focus();
                findInputRef.current?.select();
            }, 50);
        };

        const handleBeforeInput = (e: any) => {
            const input = e.input || e.args?.[0] || e.detail;
            if (!input) return;
            if (input.type !== 'keyDown' && input.type) return;

            const isMod = input.control || input.meta;
            const key = (input.key || '').toLowerCase();

            // Escape while the webview has focus: a webview swallows it, so the
            // window-level capture listener never sees it. In zen mode this is the
            // only way out, so handle it here before the modifier early-return.
            if (key === 'escape' && isZenModeRef.current && onToggleZenRef.current) {
                if (e.preventDefault) e.preventDefault();
                onToggleZenRef.current();
                return;
            }

            if (!isMod) return;

            if (key === 'f') {
                if (e.preventDefault) e.preventDefault();
                openFindBar();
                return;
            }
            if (key === 'w') {
                if (e.preventDefault) e.preventDefault();
                return;
            }

            if (key === 'c' && !input.shift) {
                webview.copy();
                return;
            }
            if (key === 'x' && !input.shift) {
                webview.cut();
                return;
            }
            if (key === 'v' && !input.shift) {
                webview.paste();
                return;
            }
            if (key === 'a' && !input.shift) {
                webview.selectAll();
                return;
            }
        };
        webview.addEventListener('before-input-event', handleBeforeInput);

        const injectKeyboardHooks = () => {
            try {
                webview.executeJavaScript(`
                    if (!window.__incognideKeyboardHooks) {
                        window.__incognideKeyboardHooks = true;
                        document.addEventListener('keydown', function(e) {
                            if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
                                e.preventDefault();
                                e.stopPropagation();
                                console.log('__INCOGNIDE_CTRL_F__');
                            }
                        }, true);

                        document.addEventListener('keydown', function(e) {
                            if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
                            var key = e.key.toLowerCase();
                            if (key === 'c' && !e.shiftKey) {
                                document.execCommand('copy');
                            } else if (key === 'x' && !e.shiftKey) {
                                document.execCommand('cut');
                            } else if (key === 'v' && !e.shiftKey) {
                            } else if (key === 'a' && !e.shiftKey) {
                                document.execCommand('selectAll');
                            }
                        }, true);
                    }
                `).catch(() => {});
            } catch {}
        };

        const injectPredictiveTextHooks = () => {
            try {
                webview.executeJavaScript(`
                    (function() {
                        window.__incognidePaneId = ${JSON.stringify(nodeId)};
                        if (window.__incognidePredictiveHooks) return;
                        window.__incognidePredictiveHooks = true;

                        function isEditable(el) {
                            if (!el) return false;
                            if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return true;
                            return el.isContentEditable;
                        }

                        function getActiveInfo(el) {
                            let text = '';
                            let pos = 0;
                            let caretRect = null;
                            let elementRect = el.getBoundingClientRect();
                            if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
                                text = el.value || '';
                                pos = el.selectionStart || 0;
                                const mirror = document.createElement('div');
                                const style = window.getComputedStyle(el);
                                mirror.style.position = 'absolute';
                                mirror.style.whiteSpace = 'pre-wrap';
                                mirror.style.visibility = 'hidden';
                                mirror.style.font = style.font;
                                mirror.style.fontSize = style.fontSize;
                                mirror.style.fontFamily = style.fontFamily;
                                mirror.style.lineHeight = style.lineHeight;
                                mirror.style.padding = style.padding;
                                mirror.style.border = style.border;
                                mirror.style.boxSizing = style.boxSizing;
                                mirror.style.width = style.width;
                                mirror.textContent = text.slice(0, pos).replace(/\\s/g, '\\u00a0');
                                document.body.appendChild(mirror);
                                const rect = mirror.getBoundingClientRect();
                                caretRect = { left: rect.width, top: rect.top, right: rect.width, bottom: rect.bottom, width: 0, height: rect.height };
                                mirror.remove();
                            } else {
                                const sel = window.getSelection();
                                text = el.innerText || el.textContent || '';
                                if (sel && sel.rangeCount > 0) {
                                    const range = sel.getRangeAt(0);
                                    const rects = range.getClientRects();
                                    if (rects.length > 0) {
                                        const r = rects[rects.length - 1];
                                        caretRect = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
                                    }
                                    const pre = range.cloneRange();
                                    pre.selectNodeContents(el);
                                    pre.setEnd(range.endContainer, range.endOffset);
                                    pos = pre.toString().length;
                                }
                            }
                            if (!caretRect) {
                                caretRect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
                            }
                            return {
                                textContent: text,
                                cursorPosition: pos,
                                caretRect: caretRect,
                                elementRect: {
                                    left: elementRect.left,
                                    top: elementRect.top,
                                    right: elementRect.right,
                                    bottom: elementRect.bottom,
                                    width: elementRect.width,
                                    height: elementRect.height
                                }
                            };
                        }

                        function send(type, extra) {
                            try {
                                console.log('__INCOGNIDE_PREDICT__' + JSON.stringify(Object.assign({ type: type, paneId: window.__incognidePaneId }, extra)));
                            } catch {}
                        }

                        let activeEl = null;
                        let composing = false;

                        function onFocus(e) {
                            const target = e.target;
                            if (!isEditable(target)) return;
                            activeEl = target;
                            const info = getActiveInfo(target);
                            send('trigger', info);
                        }

                        function onInput(e) {
                            if (!activeEl || composing) return;
                            const info = getActiveInfo(activeEl);
                            send('trigger', info);
                        }

                        function onSelectionChange() {
                            if (!activeEl || composing) return;
                            const info = getActiveInfo(activeEl);
                            send('update-position', info);
                        }

                        function onBlur() {
                            if (!activeEl) return;
                            activeEl = null;
                            send('blur', {});
                        }

                        document.addEventListener('focusin', onFocus, true);
                        document.addEventListener('input', onInput, true);
                        document.addEventListener('selectionchange', onSelectionChange);
                        document.addEventListener('compositionstart', function() { composing = true; });
                        document.addEventListener('compositionend', function() { composing = false; if (activeEl) { const info = getActiveInfo(activeEl); send('trigger', info); } });
                        window.addEventListener('blur', onBlur);

                        window.__incognideAcceptSuggestion = function() {
                            const suggestion = window.__incognideSuggestion || '';
                            if (!suggestion || !activeEl) return false;
                            if (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') {
                                const start = activeEl.selectionStart || 0;
                                const end = activeEl.selectionEnd || start;
                                const before = activeEl.value.slice(0, start);
                                const after = activeEl.value.slice(end);
                                activeEl.value = before + suggestion + after;
                                const newPos = before.length + suggestion.length;
                                activeEl.selectionStart = newPos;
                                activeEl.selectionEnd = newPos;
                                activeEl.dispatchEvent(new Event('input', { bubbles: true }));
                            } else if (activeEl.isContentEditable) {
                                const sel = window.getSelection();
                                if (sel && sel.rangeCount > 0) {
                                    const range = sel.getRangeAt(0);
                                    range.deleteContents();
                                    range.insertNode(document.createTextNode(suggestion));
                                    range.collapse(false);
                                    sel.removeAllRanges();
                                    sel.addRange(range);
                                }
                            }
                            window.__incognideSuggestion = '';
                            window.__incognideHasSuggestion = false;
                            return true;
                        };

                        window.__incognideSetSuggestion = function(s) {
                            window.__incognideSuggestion = s || '';
                            window.__incognideHasSuggestion = !!s;
                        };

                        document.addEventListener('keydown', function(e) {
                            if (!activeEl) return;
                            if (e.key === 'Tab' && window.__incognideHasSuggestion) {
                                e.preventDefault();
                                e.stopPropagation();
                                send('accept', {});
                            } else if (e.key === 'Escape' && window.__incognideHasSuggestion) {
                                e.preventDefault();
                                e.stopPropagation();
                                send('dismiss', {});
                            }
                        }, true);
                    })();
                `).catch(() => {});
            } catch {}
        };

        const handleConsoleMessage = (e: any) => {
            const msg = e.message || '';
            if (msg === '__INCOGNIDE_CTRL_F__') {
                openFindBar();
                return;
            }
            if (msg.startsWith('__INCOGNIDE_PREDICT__')) {
                try {
                    const payload = JSON.parse(msg.slice('__INCOGNIDE_PREDICT__'.length));
                    const detail = { ...payload, webviewElement: webviewRef.current };
                    if (payload.type === 'trigger') {
                        detail.textContent = payload.textContent;
                        detail.cursorPosition = payload.cursorPosition;
                        detail.caretRect = payload.caretRect;
                        detail.elementRect = payload.elementRect;
                        detail.contextType = 'browser';
                    }
                    window.dispatchEvent(new CustomEvent('incognide:webview-predict', { detail }));
                } catch {}
                return;
            }
        };

        webview.addEventListener('dom-ready', injectKeyboardHooks);
        webview.addEventListener('dom-ready', injectPredictiveTextHooks);
        webview.addEventListener('console-message', handleConsoleMessage);

        return () => {
            webview.removeEventListener('before-input-event', handleBeforeInput);
            webview.removeEventListener('dom-ready', injectKeyboardHooks);
            webview.removeEventListener('dom-ready', injectPredictiveTextHooks);
            webview.removeEventListener('console-message', handleConsoleMessage);
        };
    }, []);

    useEffect(() => {
        const webview = webviewRef.current;
        const paneUrl = contentDataRef.current[nodeId]?.browserUrl;

        if (lastKnownPaneUrlRef.current === null) {
            lastKnownPaneUrlRef.current = paneUrl || null;
            return;
        }

        if (webview && paneUrl && hasInitializedRef.current && paneUrl !== lastKnownPaneUrlRef.current) {

            const currentWebviewUrl = webview.getURL?.() || '';

            let urlToLoad = paneUrl;
            if (!paneUrl.startsWith('http') && paneUrl !== 'about:blank') {
                const isLocalhost = paneUrl.startsWith('localhost') || paneUrl.startsWith('127.0.0.1');
                urlToLoad = isLocalhost ? `http://${paneUrl}` : `https://${paneUrl}`;
            }

            if (currentWebviewUrl !== urlToLoad && currentWebviewUrl !== paneUrl) {
                lastKnownPaneUrlRef.current = paneUrl;
                webview.src = urlToLoad;
            } else {

                lastKnownPaneUrlRef.current = paneUrl;
            }
        }
    });

    const handleNavigate = useCallback(() => {
        const input = urlInput.trim();
        if (!input) return;

        let finalUrl = input;

        const isUrl = input.startsWith('http://') ||
                      input.startsWith('https://') ||
                      input.startsWith('localhost') ||
                      (input.includes('.') && !input.includes(' '));

        if (isUrl) {

            if (!input.startsWith('http')) {
                const isLocalhost = input.startsWith('localhost') || input.startsWith('127.0.0.1');
                finalUrl = isLocalhost ? `http://${input}` : `https://${input}`;
            }
        } else {

            const engine = SEARCH_ENGINES[searchEngine] || SEARCH_ENGINES.duckduckgo;
            finalUrl = engine.url + encodeURIComponent(input);
        }

        isManualNavigationRef.current = true;
        if (webviewRef.current) webviewRef.current.src = finalUrl;
    }, [urlInput, searchEngine]);

    const handleBack = useCallback(() => webviewRef.current?.goBack(), []);
    const handleForward = useCallback(() => webviewRef.current?.goForward(), []);
    const handleRefresh = useCallback(() => webviewRef.current?.reload(), []);

    const [isBookmarked, setIsBookmarked] = useState(false);

    const refreshBookmarkState = useCallback(async () => {
        if (!currentUrl) { setIsBookmarked(false); return; }
        try {
            const result = await (window as any).api?.browserGetBookmarks?.({ folderPath: currentPath });
            if (result?.success) {
                const matches = result.bookmarks.some((bm: any) => bm.url === currentUrl && bm.folder_path === currentPath);
                setIsBookmarked(matches);
            }
        } catch (err) {
            console.error('[Browser] Failed to refresh bookmark state:', err);
        }
    }, [currentUrl, currentPath]);

    useEffect(() => { refreshBookmarkState(); }, [refreshBookmarkState]);

    const loadBookmarks = useCallback(async () => {
        if (!currentPath) return;
        setBookmarksLoading(true);
        try {
            const result = await (window as any).api?.browserGetBookmarks?.({ folderPath: currentPath });
            if (result?.success) {
                setBookmarks(result.bookmarks || []);
            }
        } catch (err) {
            console.error('[Browser] Failed to load bookmarks:', err);
        } finally {
            setBookmarksLoading(false);
        }
    }, [currentPath]);

    useEffect(() => {
        if (showBookmarksMenu) {
            loadBookmarks();
        }
    }, [showBookmarksMenu, loadBookmarks]);

    const handleToggleBookmark = useCallback(async () => {
        if (!currentUrl || currentUrl === 'about:blank') return;
        try {
            if (isBookmarked) {
                const result = await (window as any).api?.browserGetBookmarks?.({ folderPath: currentPath });
                if (result?.success) {
                    const match = result.bookmarks.find((bm: any) => bm.url === currentUrl && (bm.folder_path === currentPath || bm.is_global));
                    if (match) {
                        await (window as any).api?.browserDeleteBookmark?.({ bookmarkId: match.id });
                    }
                }
                setIsBookmarked(false);
            } else {
                await (window as any).api?.browserAddBookmark?.({
                    url: currentUrl,
                    title: title || currentUrl,
                    folderPath: currentPath,
                    isGlobal: false
                });
                setIsBookmarked(true);
            }
            loadBookmarks();
        } catch (err) {
            console.error('[Browser] Failed to toggle bookmark:', err);
        }
    }, [currentUrl, title, currentPath, isBookmarked, loadBookmarks]);

    const handleDeleteBookmark = useCallback(async (bookmarkId: number) => {
        try {
            await (window as any).api?.browserDeleteBookmark?.({ bookmarkId });
            loadBookmarks();
            refreshBookmarkState();
        } catch (err) {
            console.error('[Browser] Failed to delete bookmark:', err);
        }
    }, [loadBookmarks, refreshBookmarkState]);

    useEffect(() => {
        const api = (window as any).api;
        const offBack = api?.onBrowserSwipeBack?.(() => handleBack());
        const offForward = api?.onBrowserSwipeForward?.(() => handleForward());
        return () => { offBack?.(); offForward?.(); };
    }, [handleBack, handleForward]);

    useEffect(() => {
        const container = document.querySelector(`[data-pane-id="${nodeId}"]`);
        if (!container) return;

        let lastSwipeTime = 0;
        const handleSwipe = (e: WheelEvent) => {
            const now = Date.now();
            if (now - lastSwipeTime < 500) return;

            if (Math.abs(e.deltaX) > 30 && Math.abs(e.deltaY) < Math.abs(e.deltaX) * 0.5) {
                if (e.deltaX < -50 && webviewRef.current?.canGoBack()) {
                    lastSwipeTime = now;
                    webviewRef.current.goBack();
                } else if (e.deltaX > 50 && webviewRef.current?.canGoForward()) {
                    lastSwipeTime = now;
                    webviewRef.current.goForward();
                }
            }
        };

        container.addEventListener('wheel', handleSwipe as EventListener, { passive: true });
        return () => container.removeEventListener('wheel', handleSwipe as EventListener);
    }, [nodeId]);

    const handleFindInPage = useCallback((text: string, forward: boolean = true) => {
        const webview = webviewRef.current;
        if (!webview || !text) return;

        webview.findInPage(text, { forward, findNext: true });
    }, []);

    const handleStopFindInPage = useCallback(() => {
        const webview = webviewRef.current;
        if (!webview) return;

        webview.stopFindInPage('clearSelection');
        setShowFindBar(false);
        setFindText('');
        setFindResults(null);
    }, []);

    useEffect(() => {
        const webview = webviewRef.current;
        if (!webview) return;

        const handleFoundInPage = (e: any) => {
            if (e.result) {
                setFindResults({
                    activeMatchOrdinal: e.result.activeMatchOrdinal,
                    matches: e.result.matches
                });
            }
        };

        webview.addEventListener('found-in-page', handleFoundInPage);
        return () => webview.removeEventListener('found-in-page', handleFoundInPage);
    }, []);

    useEffect(() => {
        const handleOpenFindBar = (e: CustomEvent) => {
            if (e.detail?.paneId === nodeId) {
                setShowFindBar(true);
                setTimeout(() => {
                    findInputRef.current?.focus();
                    findInputRef.current?.select();
                }, 50);
            }
        };

        window.addEventListener('incognide-open-find-bar', handleOpenFindBar as EventListener);
        return () => window.removeEventListener('incognide-open-find-bar', handleOpenFindBar as EventListener);
    }, [nodeId]);

    useEffect(() => {
        const handleZoom = (e: CustomEvent) => {
            if (e.detail?.paneId !== nodeId) return;
            const wv = webviewRef.current as any;
            if (!wv?.getZoomLevel) return;
            const direction = e.detail.direction;
            if (direction === 'in') {
                wv.setZoomLevel(Math.min(wv.getZoomLevel() + 0.5, 5));
            } else if (direction === 'out') {
                wv.setZoomLevel(Math.max(wv.getZoomLevel() - 0.5, -5));
            } else if (direction === 'reset') {
                wv.setZoomLevel(0);
            }
        };
        window.addEventListener('incognide-zoom', handleZoom as EventListener);
        return () => window.removeEventListener('incognide-zoom', handleZoom as EventListener);
    }, [nodeId]);

    useEffect(() => {
        const handleContextAction = async (data: any) => {
            const { action, url } = data || {};
            if (!url) return;
            
            if (action === 'saveImage') {
                try {
                    console.log('[WebBrowser] Saving image:', url);
                    const result = await (window as any).api?.browserSaveImage?.(url, currentPath);
                    if (result?.success) {
                        console.log('[WebBrowser] Image saved to:', result.path);
                    } else if (result?.canceled) {
                        console.log('[WebBrowser] Save image canceled');
                    } else {
                        console.error('[WebBrowser] Failed to save image:', result?.error);
                    }
                } catch (err) {
                    console.error('[WebBrowser] Error calling browserSaveImage:', err);
                }
            } else if (action === 'openLink') {
                console.log('[WebBrowser] Open link:', url);
            }
        };
        
        const unsubscribe = (window as any).api?.onBrowserContextAction?.(handleContextAction);
        return () => {
            if (unsubscribe) unsubscribe();
        };
    }, [currentPath]);

    useEffect(() => {
        const handleNavigateInSameView = (data: any) => {
            const { webContentsId, url } = data || {};
            if (!webContentsId || !url || url === 'about:blank') return;
            const webview = webviewRef.current as any;
            if (!webview || typeof webview.getWebContentsId !== 'function') return;
            try {
                if (webview.getWebContentsId() === webContentsId) {
                    console.log('[WebBrowser] Navigating auth popup in same view:', url);
                    webview.src = url;
                }
            } catch (err) {
                console.error('[WebBrowser] Error navigating in same view:', err);
            }
        };

        const unsubscribe = (window as any).api?.onBrowserNavigateInSameView?.(handleNavigateInSameView);
        return () => {
            if (unsubscribe) unsubscribe();
        };
    }, [nodeId]);

    const handleHardRefresh = useCallback(() => {
        const webview = webviewRef.current;
        if (!webview) return;

        try {
            webview.executeJavaScript(
                `if(window.caches){caches.keys().then(ks=>Promise.all(ks.map(k=>caches.delete(k))))}`
            ).catch(() => {});
        } catch {}
        webview.reloadIgnoringCache();
    }, []);

    useEffect(() => {
        const containerRef = document.querySelector(`[data-pane-id="${nodeId}"]`);

        const handleKeyDown = (e: KeyboardEvent) => {

            const target = e.target as HTMLElement;
            const isWithinThisPane = containerRef?.contains(target) ||
                                      target.closest(`[data-pane-id="${nodeId}"]`) !== null;

            if (!isWithinThisPane) return;

            if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
                e.preventDefault();
                e.stopPropagation();
                setShowFindBar(true);

                setTimeout(() => {
                    findInputRef.current?.focus();
                    findInputRef.current?.select();
                }, 50);
                return;
            }

            if (e.key === 'Escape' && showFindBar) {
                e.preventDefault();
                handleStopFindInPage();
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key === 'g' && !e.shiftKey && findText) {
                e.preventDefault();
                e.stopPropagation();
                handleFindInPage(findText, true);
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key === 'g' && e.shiftKey && findText) {
                e.preventDefault();
                e.stopPropagation();
                handleFindInPage(findText, false);
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'R') {
                e.preventDefault();
                e.stopPropagation();
                handleHardRefresh();
                return;
            }

            if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
                e.preventDefault();
                e.stopPropagation();
                const wv = webviewRef.current as any;
                if (wv?.getZoomLevel) {
                    const current = wv.getZoomLevel();
                    wv.setZoomLevel(Math.min(current + 0.5, 5));
                }
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key === '-') {
                e.preventDefault();
                e.stopPropagation();
                const wv = webviewRef.current as any;
                if (wv?.getZoomLevel) {
                    const current = wv.getZoomLevel();
                    wv.setZoomLevel(Math.max(current - 0.5, -5));
                }
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key === '0') {
                e.preventDefault();
                e.stopPropagation();
                const wv = webviewRef.current as any;
                if (wv?.setZoomLevel) {
                    wv.setZoomLevel(0);
                }
                return;
            }

            if (e.key === 'Backspace') {
                const isTextInput = target.tagName === 'INPUT' ||
                                   target.tagName === 'TEXTAREA' ||
                                   target.isContentEditable;
                if (!isTextInput && canGoBack) {
                    e.preventDefault();
                    handleBack();
                }
            }
        };

        document.addEventListener('keydown', handleKeyDown, true);
        return () => document.removeEventListener('keydown', handleKeyDown, true);
    }, [canGoBack, handleBack, handleHardRefresh, nodeId, showFindBar, findText, handleFindInPage, handleStopFindInPage]);
    const handleHome = useCallback(() => {
        const initial = initialUrlRef.current;
        let homeUrl = initial;
        if (!initial.startsWith('http') && initial !== 'about:blank') {
            const isLocalhost = initial.startsWith('localhost') || initial.startsWith('127.0.0.1');
            homeUrl = isLocalhost ? `http://${initial}` : `https://${initial}`;
        }
        if (webviewRef.current) webviewRef.current.src = homeUrl;

        if (initial === 'about:blank' && urlInputRef.current) {
            urlInputRef.current.focus();
            urlInputRef.current.select();
        }
    }, []);

    const handleClearSessionData = useCallback(async () => {
        if (!webviewRef.current) return;
        try {

            const webContents = webviewRef.current.getWebContents?.();
            if (webContents) {
                await webContents.session.clearStorageData({
                    storages: ['cookies', 'localstorage', 'sessionstorage', 'cachestorage'],
                });

                webviewRef.current.reload();
            }
            setShowSessionMenu(false);
        } catch (err) {
            console.error('[Browser] Failed to clear session data:', err);
        }
    }, []);

    const handleClearCookies = useCallback(async () => {
        if (!webviewRef.current) return;
        try {
            const webContents = webviewRef.current.getWebContents?.();
            if (webContents) {
                await webContents.session.clearStorageData({
                    storages: ['cookies'],
                });
                webviewRef.current.reload();
            }
            setShowSessionMenu(false);
        } catch (err) {
            console.error('[Browser] Failed to clear cookies:', err);
        }
    }, []);

    const handleClearCache = useCallback(async () => {
        if (!webviewRef.current) return;
        try {
            const webContents = webviewRef.current.getWebContents?.();
            if (webContents) {
                await webContents.session.clearCache();
                webviewRef.current.reload();
            }
            setShowSessionMenu(false);
        } catch (err) {
            console.error('[Browser] Failed to clear cache:', err);
        }
    }, []);

    const loadExtensions = useCallback(async () => {
        const result = await (window as any).api?.browserGetExtensions?.();
        if (result?.success) {
            setExtensions(result.extensions || []);
        }
        const browsersResult = await (window as any).api?.browserGetInstalledBrowsers?.();
        if (browsersResult?.success) {
            setInstalledBrowsers(browsersResult.browsers || []);
        }
    }, []);

    const handleAddExtension = useCallback(async () => {
        const result = await (window as any).api?.browserSelectExtensionFolder?.();
        if (result?.success && result.path) {
            const loadResult = await (window as any).api?.browserLoadExtension?.(result.path);
            if (loadResult?.success) {
                loadExtensions();
            } else {
                console.error('[Extensions] Failed to load:', loadResult?.error);
            }
        }
    }, [loadExtensions]);

    const handleRemoveExtension = useCallback(async (extId: string) => {
        const result = await (window as any).api?.browserRemoveExtension?.(extId);
        if (result?.success) {
            loadExtensions();
        }
    }, [loadExtensions]);

    const handleImportFromBrowser = useCallback(async (browserKey: string) => {
        setImportStatus({ importing: true, message: 'Importing...' });
        const result = await (window as any).api?.browserImportExtensionsFrom?.({ browserKey });
        if (result?.success) {
            const imported = result.imported?.length || 0;
            const skipped = result.skipped?.length || 0;
            let msg = `Imported ${imported} extension${imported !== 1 ? 's' : ''}`;
            if (skipped > 0) {
                msg += `, skipped ${skipped} (MV3)`;
            }
            setImportStatus({ importing: false, message: msg });
            loadExtensions();
            setTimeout(() => setImportStatus(null), 3000);
        } else {
            setImportStatus({ importing: false, message: result?.error || 'Import failed' });
            setTimeout(() => setImportStatus(null), 3000);
        }
    }, [loadExtensions]);

    useEffect(() => {
        if (showExtensionsMenu) {
            loadExtensions();
        }
    }, [showExtensionsMenu, loadExtensions]);

    useEffect(() => {
        if (currentPath && viewId) {
            (window as any).api?.browserRegisterPartition?.({ partition: viewId, folderPath: currentPath });
        }
    }, [currentPath, viewId]);

    const loadCookieManagerData = useCallback(async () => {
        const [partitionsResult, domainsResult] = await Promise.all([
            (window as any).api?.browserGetKnownPartitions?.(),
            (window as any).api?.browserGetCookieDomains?.({ partition: viewId })
        ]);
        if (partitionsResult?.success) {

            setKnownPartitions(
                partitionsResult.partitions
                    .filter((p: any) => p.partition !== viewId)
                    .sort((a: any, b: any) => b.lastUsed - a.lastUsed)
            );
        }
        if (domainsResult?.success) {
            setCookieDomains(domainsResult.domains);
        }
    }, [viewId]);

    useEffect(() => {
        if (showCookieManager) {
            loadCookieManagerData();
        }
    }, [showCookieManager, loadCookieManagerData]);

    const handleImportCookies = useCallback(async (sourcePartition: string, domain?: string) => {
        setImportStatusCookies('Importing...');
        const result = await (window as any).api?.browserImportCookiesFromPartition?.({
            sourcePartition,
            targetPartition: viewId,
            domain
        });
        if (result?.success) {
            setImportStatusCookies(`Imported ${result.imported} cookies`);
            setTimeout(() => setImportStatusCookies(null), 2000);

            if (webviewRef.current) {
                webviewRef.current.reload();
            }
        } else {
            setImportStatusCookies(result?.error || 'Import failed');
            setTimeout(() => setImportStatusCookies(null), 3000);
        }
    }, [viewId]);

    const [sourceDomainsMap, setSourceDomainsMap] = useState<Record<string, string[]>>({});
    const loadSourceDomains = useCallback(async (partition: string) => {
        const result = await (window as any).api?.browserGetCookieDomains?.({ partition });
        if (result?.success) {
            setSourceDomainsMap(prev => ({ ...prev, [partition]: result.domains }));
        }
    }, []);

    const getSiteFromUrl = useCallback((url: string) => {
        try {
            const urlObj = new URL(url);
            return urlObj.hostname;
        } catch {
            return url;
        }
    }, []);

    const checkForSavedPasswords = useCallback(async (url: string) => {
        const site = getSiteFromUrl(url);
        try {
            const result = await (window as any).api?.passwordGetForSite?.(site);
            if (result?.success && result.credentials?.length > 0) {
                setSavedPasswords(result.credentials);
            } else {
                setSavedPasswords([]);
                setShowPasswordFill(false);
            }
        } catch (err) {
            console.error('[Browser] Failed to check saved passwords:', err);
        }
    }, [getSiteFromUrl]);

    const handleSavePassword = useCallback(async () => {
        if (!pendingCredentials) return;
        try {
            await (window as any).api?.passwordSave?.(pendingCredentials);
            setShowPasswordPrompt(false);
            setPendingCredentials(null);
        } catch (err) {
            console.error('[Browser] Failed to save password:', err);
        }
    }, [pendingCredentials]);

    const handleFillPassword = useCallback(async (credential: any) => {
        const webview = webviewRef.current;
        if (!webview) return;

        try {

            const result = await (window as any).api?.passwordGet?.(credential.id);
            if (!result?.success || !result.credential) {
                console.error('[Browser] Failed to get credential for fill');
                return;
            }
            const fullCredential = result.credential;

            await webview.executeJavaScript(`
                (function() {
                    const username = ${JSON.stringify(fullCredential.username)};
                    const pwd = ${JSON.stringify(fullCredential.password)};

                    const usernameInputs = document.querySelectorAll('input[type="text"], input[type="email"], input[name*="user"], input[name*="email"], input[name*="login"], input[id*="user"], input[id*="email"], input[id*="login"]');
                    const passwordInputs = document.querySelectorAll('input[type="password"]');

                    for (const input of usernameInputs) {
                        if (input.offsetParent !== null) {
                            input.value = username;
                            input.dispatchEvent(new Event('input', { bubbles: true }));
                            input.dispatchEvent(new Event('change', { bubbles: true }));
                            break;
                        }
                    }

                    for (const input of passwordInputs) {
                        if (input.offsetParent !== null) {
                            input.value = pwd;
                            input.dispatchEvent(new Event('input', { bubbles: true }));
                            input.dispatchEvent(new Event('change', { bubbles: true }));
                            break;
                        }
                    }
                })();
            `);
            setShowPasswordFill(false);
        } catch (err) {
            console.error('[Browser] Failed to fill password:', err);
        }
    }, []);

    const loadAllPasswords = useCallback(async () => {
        try {
            const result = await (window as any).api?.passwordList?.();
            if (result?.success) {
                setAllPasswords(result.credentials || []);
            }
        } catch (err) {
            console.error('[Browser] Failed to load passwords:', err);
        }
    }, []);

    const handleDeletePassword = useCallback(async (id: string) => {
        try {
            await (window as any).api?.passwordDelete?.(id);
            loadAllPasswords();
        } catch (err) {
            console.error('[Browser] Failed to delete password:', err);
        }
    }, [loadAllPasswords]);

    useEffect(() => {
        const webview = webviewRef.current;
        if (!webview) return;

        const handleDomReady = async () => {

            const url = webview.getURL?.();
            if (url) {
                checkForSavedPasswords(url);
            }

            const isAdBlockOn = localStorage.getItem('npc-browser-adblock') !== 'false';

            if (isAdBlockOn) {
                try {
                    await webview.executeJavaScript(`
                        (function() {
                            if (window.__npcAdBlockInstalled) return;
                            window.__npcAdBlockInstalled = true;

                            const style = document.createElement('style');
                            style.textContent = \`
                                .adsbygoogle, ins.adsbygoogle, [id*="google_ads"], [class*="GoogleAd"],
                                [id*="taboola"], [id*="outbrain"], [class*="taboola"], [class*="outbrain"],
                                iframe[src*="doubleclick"], iframe[src*="googlesyndication"],
                                [data-ad], [data-ads], [data-advertisement],
                                [aria-label="advertisement"], [aria-label="sponsored"] {
                                    display: none !important;
                                }
                            \`;
                            document.head.appendChild(style);
                            console.log('[NPC Studio] Ad blocking (CSS-only) active');
                        })();
                    `);
                } catch (err) {

                }
            }

            try {
                await webview.executeJavaScript(`
                    (function() {
                        if (window.__npcPasswordDetectorInstalled) return;
                        window.__npcPasswordDetectorInstalled = true;

                        let lastUsername = '';
                        let lastPassword = '';

                        function scanForCredentials() {
                            const passwordInputs = document.querySelectorAll('input[type="password"]');
                            if (passwordInputs.length === 0) return null;

                            let password = '';
                            for (const input of passwordInputs) {
                                if (input.value) {
                                    password = input.value;
                                    break;
                                }
                            }

                            const usernameInputs = document.querySelectorAll('input[type="text"], input[type="email"], input[name*="user"], input[name*="email"], input[name*="login"], input[autocomplete*="user"], input[autocomplete="email"]');
                            let username = '';
                            for (const input of usernameInputs) {
                                if (input.value && input.value.includes('@')) {
                                    username = input.value;
                                    break;
                                }
                            }

                            if (!username) {
                                for (const input of usernameInputs) {
                                    if (input.value) {
                                        username = input.value;
                                        break;
                                    }
                                }
                            }

                            return { username, password };
                        }

                        function signalCredentials(username, password) {
                            if (username && password) {
                                window.__npcPendingCredentials = {
                                    site: window.location.hostname,
                                    username: username,
                                    password: password,
                                    timestamp: Date.now()
                                };
                                console.log('npc-credentials-ready');
                            }
                        }

                        document.addEventListener('submit', function(e) {
                            const creds = scanForCredentials();
                            if (creds) signalCredentials(creds.username, creds.password);
                        }, true);

                        document.addEventListener('input', function(e) {
                            if (e.target.type === 'password' && e.target.value) {
                                lastPassword = e.target.value;
                            }
                            if ((e.target.type === 'text' || e.target.type === 'email') && e.target.value) {
                                lastUsername = e.target.value;
                            }
                        }, true);

                        document.addEventListener('click', function(e) {
                            const btn = e.target.closest('button, input[type="submit"], [role="button"]');
                            if (btn) {

                                setTimeout(() => {
                                    if (document.querySelectorAll('input[type="password"]').length === 0) return;
                                    const creds = scanForCredentials();
                                    if (creds && creds.password) {
                                        signalCredentials(creds.username || lastUsername, creds.password);
                                    }
                                }, 100);
                            }
                        }, true);

                        function resetStaleCredentials() {
                            lastUsername = '';
                            lastPassword = '';
                        }
                        window.addEventListener('popstate', resetStaleCredentials);
                        const origPushState = history.pushState;
                        history.pushState = function() {
                            resetStaleCredentials();
                            return origPushState.apply(this, arguments);
                        };
                        const origReplaceState = history.replaceState;
                        history.replaceState = function() {
                            resetStaleCredentials();
                            return origReplaceState.apply(this, arguments);
                        };

                        window.addEventListener('beforeunload', function() {
                            if (lastPassword && document.querySelectorAll('input[type="password"]').length > 0) {
                                signalCredentials(lastUsername, lastPassword);
                            }
                        });
                    })();
                `);
            } catch (err) {

            }
        };

        const handleIpcMessage = async (event: any) => {
            if (event.channel === 'password-detected') {
                const { site, username, password } = event.args[0];

                try {
                    const existingResult = await (window as any).api?.passwordGetForSite?.(site);
                    const isDuplicate = existingResult?.credentials?.some(
                        (saved: any) => saved.username === username
                    );
                    if (isDuplicate) return;
                } catch {  }
                setPendingCredentials({ site, username, password });
                setShowPasswordPrompt(true);
            }
        };

        const handleConsoleMessage = async (event: any) => {
            try {
                if (event.message === 'npc-credentials-ready') {

                    const creds = await webview.executeJavaScript(`
                        (function() {
                            const c = window.__npcPendingCredentials;
                            window.__npcPendingCredentials = null;
                            return c;
                        })();
                    `);
                    if (creds && creds.username && creds.password) {

                        const existingResult = await (window as any).api?.passwordGetForSite?.(creds.site);

                        const isDuplicate = existingResult?.credentials?.some(
                            (saved: any) => saved.username === creds.username
                        );
                        if (!isDuplicate) {
                            setPendingCredentials(creds);
                            setShowPasswordPrompt(true);
                        }
                    }
                }
            } catch {  }
        };

        webview.addEventListener('dom-ready', handleDomReady);
        webview.addEventListener('ipc-message', handleIpcMessage);
        webview.addEventListener('console-message', handleConsoleMessage);

        return () => {
            webview.removeEventListener('dom-ready', handleDomReady);
            webview.removeEventListener('ipc-message', handleIpcMessage);
            webview.removeEventListener('console-message', handleConsoleMessage);
        };
    }, [checkForSavedPasswords]);

    const getPermissionsForSite = useCallback((url: string) => {
        const site = getSiteFromUrl(url);
        return sitePermissions[site] || [];
    }, [sitePermissions, getSiteFromUrl]);

    const toggleSitePermission = useCallback((permission: string) => {
        const site = getSiteFromUrl(currentUrl);
        setSitePermissions(prev => {
            const current = prev[site] || [];
            const updated = current.includes(permission)
                ? current.filter(p => p !== permission)
                : [...current, permission];
            const newPerms = { ...prev, [site]: updated };
            localStorage.setItem('npc-browser-site-permissions', JSON.stringify(newPerms));
            return newPerms;
        });
    }, [currentUrl, getSiteFromUrl]);

    const AVAILABLE_PERMISSIONS = [
        { id: 'clipboard-read', name: 'Clipboard Read', desc: 'Read from clipboard' },
        { id: 'clipboard-write', name: 'Clipboard Write', desc: 'Write to clipboard' },
        { id: 'notifications', name: 'Notifications', desc: 'Show notifications' },
        { id: 'geolocation', name: 'Location', desc: 'Access your location' },
        { id: 'media', name: 'Camera/Mic', desc: 'Access camera and microphone' },
    ];

    useEffect(() => {
        if (showPasswordsMenu) {
            loadAllPasswords();
        }
    }, [showPasswordsMenu, loadAllPasswords]);

    const handleDragStart = useCallback((e) => {
        e.dataTransfer.effectAllowed = 'move';
        const nodePath = findNodePath(rootLayoutNode, nodeId);
        e.dataTransfer.setData('application/json',
            JSON.stringify({ type: 'pane', id: nodeId, nodePath })
        );
        setTimeout(() => setDraggedItem({ type: 'pane', id: nodeId, nodePath }), 0);
    }, [findNodePath, rootLayoutNode, nodeId, setDraggedItem]);

    const handleDragEnd = useCallback(() => setDraggedItem(null), [setDraggedItem]);

    const handleContextMenu = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        setPaneContextMenu({
            isOpen: true,
            x: e.clientX,
            y: e.clientY,
            nodeId,
            nodePath: findNodePath(rootLayoutNode, nodeId)
        });
    }, [setPaneContextMenu, findNodePath, rootLayoutNode, nodeId]);

    return (
        <div
            className="flex flex-col flex-1 w-full min-h-0 theme-bg-secondary relative"
        >
            {showFirstRun && (
                <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60">
                    <div className="theme-bg-secondary border theme-border rounded-lg p-5 w-[420px] shadow-2xl">
                        <div className="text-sm font-medium theme-text-primary mb-3">Set up this browser</div>
                        <label className="block text-xs theme-text-muted mb-1">Homepage{currentPath ? ` for ${currentPath.split('/').pop()}` : ' (global)'}</label>
                        <input
                            type="text"
                            value={firstRunHomepage}
                            onChange={(e) => setFirstRunHomepage(e.target.value)}
                            className="w-full px-2 py-1.5 mb-3 text-xs theme-input rounded"
                            placeholder="https://..."
                        />
                        <label className="block text-xs theme-text-muted mb-1">Default search engine</label>
                        <select
                            value={firstRunEngine}
                            onChange={(e) => setFirstRunEngine(e.target.value)}
                            className="w-full px-2 py-1.5 mb-4 text-xs theme-input rounded"
                        >
                            {Object.entries(SEARCH_ENGINES).map(([k, v]) => (
                                <option key={k} value={k}>{v.name}</option>
                            ))}
                        </select>
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => {
                                    localStorage.setItem(promptedKey, '1');
                                    setShowFirstRun(false);
                                }}
                                className="px-3 py-1 text-xs theme-hover rounded theme-text-muted"
                            >Skip</button>
                            <button
                                onClick={() => {
                                    if (firstRunHomepage.trim()) {
                                        localStorage.setItem(homepageKey, firstRunHomepage.trim());
                                        if (!currentPath) localStorage.setItem('npc-browser-homepage:global', firstRunHomepage.trim());
                                    }
                                    localStorage.setItem('npc-browser-search-engine', firstRunEngine);
                                    window.dispatchEvent(new CustomEvent('search-engine-changed', { detail: firstRunEngine }));
                                    localStorage.setItem(promptedKey, '1');
                                    setShowFirstRun(false);
                                    if (firstRunHomepage.trim() && webviewRef.current) {
                                        const url = firstRunHomepage.trim().startsWith('http') ? firstRunHomepage.trim() : `https://${firstRunHomepage.trim()}`;
                                        webviewRef.current.src = url;
                                        setCurrentUrl(url);
                                        setUrlInput(url);
                                    }
                                }}
                                className="px-3 py-1 text-xs bg-cyan-600 hover:bg-cyan-500 text-white rounded"
                            >Save</button>
                        </div>
                    </div>
                </div>
            )}
            <div
                className="flex theme-bg-tertiary border-b theme-border flex-shrink-0"
                onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const nodePath = findNodePath(rootLayoutNode, nodeId);
                    setPaneContextMenu({ isOpen: true, x: e.clientX, y: e.clientY, nodeId, nodePath });
                }}
            >
                {!hasTabBar && onToggleZen && (
                    <button
                        onClick={(e) => { e.stopPropagation(); onToggleZen(); }}
                        onMouseDown={(e) => e.stopPropagation()}
                        className={`p-1.5 theme-hover rounded flex-shrink-0 ${isZenMode ? 'text-blue-400' : 'text-gray-400 hover:text-blue-400'}`}
                        title={isZenMode ? "Exit zen mode (Esc)" : "Enter zen mode"}
                    >
                        {isZenMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                    </button>
                )}
                <div
                    className="flex items-center gap-0.5 px-1 border-r theme-border relative cursor-move"
                    draggable={true}
                    onDragStart={(e) => {
                        const nodePath = findNodePath(rootLayoutNode, nodeId);
                        if (nodePath) {
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('application/json', JSON.stringify({ type: 'pane', id: nodeId, nodePath }));
                            setTimeout(() => {
                                setDraggedItem({ type: 'pane', id: nodeId, nodePath });
                            }, 0);
                        }
                    }}
                    onDragEnd={() => setDraggedItem(null)}
                    title="Drag to move pane"
                >
                    <button
                        onClick={handleBack}
                        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setNavHistoryDropdown(navHistoryDropdown === 'back' ? null : 'back'); }}
                        onMouseDown={() => { longPressTimerRef.current = setTimeout(() => setNavHistoryDropdown('back'), 500); }}
                        onMouseUp={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
                        onMouseLeave={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
                        disabled={!canGoBack}
                        className={`p-1 rounded transition-colors ${canGoBack ? 'theme-hover text-blue-400 hover:bg-blue-500/10' : 'text-gray-500 opacity-40 cursor-not-allowed'}`}
                        data-ai-element="browser-back"
                        title="Back (Alt+Left, right-click or long-press for history)"
                    ><ArrowLeft size={16} /></button>
                    <button
                        onClick={handleForward}
                        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setNavHistoryDropdown(navHistoryDropdown === 'forward' ? null : 'forward'); }}
                        onMouseDown={() => { longPressTimerRef.current = setTimeout(() => setNavHistoryDropdown('forward'), 500); }}
                        onMouseUp={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
                        onMouseLeave={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
                        disabled={!canGoForward}
                        className={`p-1 rounded transition-colors ${canGoForward ? 'theme-hover text-blue-400 hover:bg-blue-500/10' : 'text-gray-500 opacity-40 cursor-not-allowed'}`}
                        data-ai-element="browser-forward"
                        title="Forward (Alt+Right, right-click or long-press for history)"
                    ><ArrowRight size={16} /></button>
                    {navHistoryDropdown && (
                        <>
                            <div className="fixed inset-0 z-40" onClick={() => setNavHistoryDropdown(null)} />
                            <div className="absolute top-full left-0 mt-1 z-50 bg-gray-900 border border-gray-700 rounded shadow-lg py-1 min-w-[250px] max-h-[300px] overflow-y-auto">
                                {(() => {
                                    const hist = navHistoryRef.current;
                                    const idx = navHistoryIndexRef.current;
                                    const items = navHistoryDropdown === 'back'
                                        ? hist.slice(0, idx).reverse().map((url, i) => ({ url, offset: -(i + 1) }))
                                        : hist.slice(idx + 1).map((url, i) => ({ url, offset: i + 1 }));
                                    if (items.length === 0) return <div className="px-3 py-2 text-xs text-gray-500">No history</div>;
                                    return items.slice(0, 15).map((item, i) => {
                                        let label = item.url;
                                        try { label = new URL(item.url).hostname + new URL(item.url).pathname; } catch {}
                                        return (
                                            <button
                                                key={i}
                                                onClick={() => {
                                                    navHistoryIndexRef.current = idx + item.offset;
                                                    if (webviewRef.current) webviewRef.current.src = item.url;
                                                    setNavHistoryDropdown(null);
                                                }}
                                                className="w-full text-left px-3 py-1.5 text-[11px] text-gray-300 hover:bg-white/10 truncate"
                                                title={item.url}
                                            >
                                                {label}
                                            </button>
                                        );
                                    });
                                })()}
                            </div>
                        </>
                    )}
                    <div className="relative">
                        <div className="flex items-center overflow-hidden rounded">
                            <button
                                onClick={handleRefresh}
                                className="p-1 theme-hover text-blue-400 hover:bg-blue-500/10"
                                title="Refresh (Ctrl+R)"
                            >
                                <RotateCcw size={16} className={loading ? 'animate-spin' : ''} />
                            </button>
                            <button
                                onClick={() => { setShowRefreshMenu(!showRefreshMenu); setShowSessionMenu(false); setShowExtensionsMenu(false); setShowPasswordsMenu(false); setShowPermissionsMenu(false); setShowBookmarksMenu(false); }}
                                className="px-0.5 py-1 theme-hover border-l theme-border text-gray-400 hover:text-blue-400"
                                title="Refresh options"
                            >
                                <ChevronDown size={12} />
                            </button>
                        </div>
                        {showRefreshMenu && (
                            <>
                                <div className="fixed inset-0 z-40 bg-transparent" onMouseDown={() => setShowRefreshMenu(false)} />
                                <div className="absolute top-full left-0 mt-1 z-50 theme-bg-secondary border theme-border rounded shadow-lg py-1 min-w-[160px]">
                                    <button
                                        onClick={() => { handleRefresh(); setShowRefreshMenu(false); }}
                                        className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"
                                    >
                                        <RotateCcw size={12} /> Refresh
                                    </button>
                                    <button
                                        onClick={() => { handleHardRefresh(); setShowRefreshMenu(false); }}
                                        className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"
                                    >
                                        <RotateCcw size={12} /> Hard Refresh
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </div>

                <div className="flex-1 flex items-center min-w-0 px-1 gap-1" draggable={false} onDragStart={(e) => e.stopPropagation()}>
                    <div className="relative">
                        <button
                            onClick={() => { setShowBrowserMenu(!showBrowserMenu); setShowSessionMenu(false); setShowExtensionsMenu(false); setShowPasswordsMenu(false); setShowPermissionsMenu(false); setShowRefreshMenu(false); setShowBookmarksMenu(false); }}
                            className="p-1 theme-hover rounded"
                            title="Browser menu"
                        >
                            <Settings size={16} />
                        </button>
                        {showBrowserMenu && (
                            <>
                                <div className="fixed inset-0 z-40 bg-transparent" onMouseDown={() => setShowBrowserMenu(false)} />
                                <div className="absolute top-full left-0 mt-1 theme-bg-secondary border theme-border rounded-lg shadow-lg z-50 min-w-[200px]">
                                    <div className="py-1">
                                        <div className="px-3 py-1 text-[10px] theme-text-muted uppercase tracking-wide">Navigation</div>
                                        <button onClick={() => { setShowBookmarksMenu(true); setShowBrowserMenu(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"><Bookmark size={12} className="text-yellow-400" />Bookmarks</button>
                                        <button onClick={() => { window.dispatchEvent(new CustomEvent('browser-open-history-dialog', { detail: { currentPath } })); setShowBrowserMenu(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"><History size={12} className="text-blue-400" />History</button>
                                        <button onClick={() => { handleNewBrowserTab('', nodeId); setShowBrowserMenu(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"><Plus size={12} className="text-green-400" />New Tab</button>
                                    </div>
                                    <div className="border-t theme-border py-1">
                                        <div className="px-3 py-1 text-[10px] theme-text-muted uppercase tracking-wide">Tools</div>
                                        <button onClick={() => { setShowExtensionsMenu(true); setShowBrowserMenu(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"><Puzzle size={12} className="text-purple-400" />Extensions</button>
                                        <button onClick={() => { setShowPasswordsMenu(true); setShowBrowserMenu(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"><Key size={12} className="text-green-400" />Passwords</button>
                                        <button onClick={() => { setShowPermissionsMenu(true); setShowBrowserMenu(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"><Shield size={12} className="text-blue-400" />Site Permissions</button>
                                        <button onClick={() => { setShowSessionMenu(true); setShowBrowserMenu(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"><Settings size={12} className="text-gray-400" />Browser Settings</button>
                                    </div>
                                    <div className="border-t theme-border py-1">
                                        <div className="px-3 py-1 text-[10px] theme-text-muted uppercase tracking-wide">Data</div>
                                        <button onClick={() => { handleClearCache(); setShowBrowserMenu(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"><Trash2 size={12} className="text-gray-400" />Clear Cache</button>
                                        <button onClick={() => { handleClearCookies(); setShowBrowserMenu(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left theme-text-primary"><Trash2 size={12} className="text-gray-400" />Clear Cookies</button>
                                        <button onClick={() => { handleClearSessionData(); setShowBrowserMenu(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-red-400 theme-hover text-left"><Trash2 size={12} />Clear All Data</button>
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                    <div className="flex-1 max-w-[70%] flex items-center gap-2 min-w-0 theme-bg-secondary rounded px-3 py-2" draggable={false} onDragStart={(e) => e.stopPropagation()}>
                        {isSecure ? <Lock size={16} className="text-green-400 flex-shrink-0" /> : <Globe size={16} className="text-gray-400 flex-shrink-0" />}
                        <input ref={urlInputRef} type="text" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleNavigate()} onFocus={(e) => e.target.select()} onContextMenu={(e) => e.stopPropagation()} placeholder="Search or enter URL..." className="browser-url-input flex-1 bg-transparent text-sm theme-text-primary outline-none min-w-0" draggable={false} onDragStart={(e) => e.stopPropagation()} />
                    </div>
                    <div className="relative flex items-center">
                        <button
                            onClick={handleToggleBookmark}
                            className={`p-1 rounded transition-colors ${isBookmarked ? 'text-yellow-400 hover:bg-yellow-400/10' : 'text-gray-400 hover:text-yellow-400 theme-hover'}`}
                            title={isBookmarked ? 'Remove bookmark (Ctrl+D)' : 'Bookmark current page (Ctrl+D)'}
                        >
                            <Star size={16} fill={isBookmarked ? 'currentColor' : 'none'} />
                        </button>
                        <button
                            onClick={() => { setShowBookmarksMenu(!showBookmarksMenu); setShowBrowserMenu(false); setShowSessionMenu(false); setShowExtensionsMenu(false); setShowPasswordsMenu(false); setShowPermissionsMenu(false); setShowRefreshMenu(false); }}
                            className="px-0.5 py-1 theme-hover rounded text-gray-400 hover:text-yellow-400"
                            title="Show bookmarks"
                        >
                            <ChevronDown size={12} />
                        </button>
                        {showBookmarksMenu && (
                            <>
                                <div className="fixed inset-0 z-40 bg-transparent" onMouseDown={() => setShowBookmarksMenu(false)} />
                                <div className="absolute right-0 top-full mt-1 theme-bg-secondary border theme-border rounded-lg shadow-lg z-50 min-w-[260px] max-h-[360px] overflow-auto">
                                    <div className="p-2 border-b theme-border flex items-center justify-between">
                                        <span className="text-xs font-medium theme-text-primary flex items-center gap-1"><Bookmark size={14} className="text-yellow-400" /> Bookmarks</span>
                                        {isBookmarked && (
                                            <span className="text-[10px] text-yellow-400">current saved</span>
                                        )}
                                    </div>
                                    {bookmarksLoading ? (
                                        <div className="px-3 py-4 text-center text-xs theme-text-muted">
                                            <div className="w-4 h-4 border-2 border-blue-400 border-t-transparent rounded-full animate-spin mx-auto mb-1"></div>
                                            Loading...
                                        </div>
                                    ) : bookmarks.length === 0 ? (
                                        <div className="px-3 py-4 text-center text-xs theme-text-muted">
                                            <Bookmark size={20} className="mx-auto mb-1 opacity-50" />
                                            No bookmarks yet
                                        </div>
                                    ) : (
                                        <div className="py-1">
                                            {bookmarks.map((bm: any) => (
                                                <div key={bm.id} className="flex items-center gap-2 px-2 py-1.5 theme-hover group">
                                                    <button
                                                        onClick={() => { if (webviewRef.current) webviewRef.current.src = bm.url; setShowBookmarksMenu(false); }}
                                                        className="flex-1 min-w-0 text-left"
                                                        title={bm.url}
                                                    >
                                                        <div className="text-xs theme-text-primary truncate">{bm.title || bm.url}</div>
                                                        <div className="text-[10px] theme-text-muted truncate">{bm.url}</div>
                                                    </button>
                                                    <button
                                                        onClick={() => handleDeleteBookmark(bm.id)}
                                                        className="p-1 theme-hover rounded text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                                                        title="Delete bookmark"
                                                    >
                                                        <Trash2 size={12} />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                    <button onClick={() => handleNewBrowserTab('', nodeId)} data-ai-element="browser-new-tab" className="p-1 theme-hover rounded" title="New tab (Ctrl+T)"><Plus size={16} /></button>
                </div>

                <div className="flex items-center gap-0.5 px-1 border-l theme-border">
                    {savedPasswords.length > 0 && (
                        <div className="relative">
                            <button
                                onClick={() => setShowPasswordFill(!showPasswordFill)}
                                className="p-1 theme-hover rounded text-green-400"
                                title={`${savedPasswords.length} saved password(s) available`}
                            >
                                <Key size={16} />
                            </button>
                            {showPasswordFill && (
                                <>
                                    <div className="fixed inset-0 z-40 bg-transparent" onMouseDown={() => setShowPasswordFill(false)} />
                                    <div className="absolute right-0 top-full mt-1 theme-bg-secondary border theme-border rounded-lg shadow-lg z-50 min-w-[220px]">
                                        <div className="p-2 border-b theme-border">
                                            <span className="text-xs font-medium theme-text-primary">Auto-fill Credentials</span>
                                        </div>
                                        {savedPasswords.map((pwd: any, idx: number) => (
                                            <button
                                                key={idx}
                                                onClick={() => handleFillPassword(pwd)}
                                                className="flex items-center gap-2 w-full px-3 py-2 text-left theme-hover"
                                            >
                                                <Key size={14} className="text-green-400" />
                                                <div className="flex-1 min-w-0">
                                                    <div className="text-xs theme-text-primary truncate">{pwd.username}</div>
                                                    <div className="text-[10px] theme-text-muted">{pwd.site}</div>
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    <div className="relative">
                        <button
                            onClick={() => { setShowPermissionsMenu(!showPermissionsMenu); setShowSessionMenu(false); setShowExtensionsMenu(false); setShowPasswordsMenu(false); setShowRefreshMenu(false); setShowBookmarksMenu(false); }}
                            className={`p-1 theme-hover rounded ${getPermissionsForSite(currentUrl).length > 0 ? 'text-blue-400' : ''}`}
                            title="Site Permissions"
                        >
                            <Shield size={16} />
                        </button>
                        {showPermissionsMenu && (
                            <>
                                <div className="fixed inset-0 z-40 bg-transparent" onMouseDown={() => setShowPermissionsMenu(false)} />
                                <div className="absolute right-0 top-full mt-1 theme-bg-secondary border theme-border rounded-lg shadow-lg z-50 min-w-[250px]">
                                    <div className="p-2 border-b theme-border">
                                        <span className="text-xs font-medium theme-text-primary">Permissions for {getSiteFromUrl(currentUrl)}</span>
                                    </div>
                                    <div className="py-1">
                                        {AVAILABLE_PERMISSIONS.map(perm => {
                                            const isAllowed = getPermissionsForSite(currentUrl).includes(perm.id);
                                            return (
                                                <button
                                                    key={perm.id}
                                                    onClick={() => toggleSitePermission(perm.id)}
                                                    className="flex items-center gap-2 w-full px-3 py-2 text-left theme-hover"
                                                >
                                                    <div className={`w-4 h-4 rounded border flex items-center justify-center ${isAllowed ? 'bg-green-500 border-green-500' : 'border-gray-500'}`}>
                                                        {isAllowed && <Check size={10} className="text-white" />}
                                                    </div>
                                                    <div className="flex-1">
                                                        <div className="text-xs theme-text-primary">{perm.name}</div>
                                                        <div className="text-[10px] theme-text-muted">{perm.desc}</div>
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </>
                        )}
                    </div>

                    <div className="relative">
                        <button
                            onClick={() => { setShowPasswordsMenu(!showPasswordsMenu); setShowSessionMenu(false); setShowExtensionsMenu(false); setShowPermissionsMenu(false); setShowRefreshMenu(false); setShowBookmarksMenu(false); }}
                            className="p-1 theme-hover rounded"
                            title="Saved Passwords"
                        >
                            <Key size={16} />
                        </button>
                        {showPasswordsMenu && (
                            <>
                                <div className="fixed inset-0 z-40 bg-transparent" onMouseDown={() => setShowPasswordsMenu(false)} />
                                <div className="absolute right-0 top-full mt-1 theme-bg-secondary border theme-border rounded-lg shadow-lg z-50 min-w-[280px] max-h-[400px] overflow-auto">
                                    <div className="p-2 border-b theme-border">
                                        <span className="text-xs font-medium theme-text-primary">Saved Passwords</span>
                                    </div>
                                    {allPasswords.length > 0 ? (
                                        <div className="py-1">
                                            {allPasswords.map((pwd: any) => (
                                                <div key={pwd.id} className="flex items-center gap-2 px-3 py-2 theme-hover">
                                                    <div className="flex-1 min-w-0">
                                                        <div className="text-xs theme-text-primary truncate">{pwd.site}</div>
                                                        <div className="text-[10px] theme-text-muted truncate">{pwd.username}</div>
                                                        <div className="text-[10px] font-mono theme-text-muted">
                                                            {showPasswordValue === pwd.id ? pwd.password : '••••••••'}
                                                        </div>
                                                    </div>
                                                    <button
                                                        onClick={() => setShowPasswordValue(showPasswordValue === pwd.id ? null : pwd.id)}
                                                        className="p-1 theme-hover rounded"
                                                        title={showPasswordValue === pwd.id ? "Hide password" : "Show password"}
                                                    >
                                                        {showPasswordValue === pwd.id ? <EyeOff size={12} /> : <Eye size={12} />}
                                                    </button>
                                                    <button
                                                        onClick={() => handleDeletePassword(pwd.id)}
                                                        className="p-1 theme-hover rounded text-red-400"
                                                        title="Delete password"
                                                    >
                                                        <Trash2 size={12} />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <div className="px-3 py-4 text-xs theme-text-muted text-center">
                                            No saved passwords
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </div>

                    <div className="relative">
                        <button onClick={() => { setShowExtensionsMenu(!showExtensionsMenu); setShowSessionMenu(false); setShowPasswordsMenu(false); setShowPermissionsMenu(false); setShowRefreshMenu(false); setShowBookmarksMenu(false); }} className={`p-1 theme-hover rounded ${extensions.length > 0 ? 'text-purple-400' : ''}`} title="Extensions"><Puzzle size={16} /></button>
                        {showExtensionsMenu && (
                            <>
                                <div className="fixed inset-0 z-40 bg-transparent" onMouseDown={() => setShowExtensionsMenu(false)} />
                                <div className="absolute right-0 top-full mt-1 theme-bg-secondary border theme-border rounded-lg shadow-lg z-50 min-w-[280px] max-h-[400px] overflow-auto">
                                    <div className="p-2 border-b theme-border flex items-center justify-between">
                                        <span className="text-xs font-medium theme-text-primary">Extensions</span>
                                        <button onClick={handleAddExtension} className="p-1 theme-hover rounded text-green-400" title="Add extension from folder"><FolderOpen size={14} /></button>
                                    </div>

                                    {extensions.length > 0 ? (
                                        <div className="py-1 border-b theme-border">
                                            {extensions.map((ext: any) => (
                                                <div key={ext.id} className="flex items-center justify-between px-3 py-1.5 theme-hover">
                                                    <div className="flex-1 min-w-0">
                                                        <div className="text-xs theme-text-primary truncate">{ext.name}</div>
                                                        <div className="text-[10px] theme-text-muted">v{ext.version}</div>
                                                    </div>
                                                    <button onClick={() => handleRemoveExtension(ext.id)} className="p-1 theme-hover rounded text-red-400" title="Remove"><Trash2 size={12} /></button>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <div className="px-3 py-2 text-xs theme-text-muted text-center border-b theme-border">No extensions installed</div>
                                    )}

                                    {importStatus && (
                                        <div className={`px-3 py-2 text-xs text-center border-b theme-border ${importStatus.importing ? 'text-blue-400' : 'text-green-400'}`}>
                                            {importStatus.message}
                                        </div>
                                    )}

                                    {installedBrowsers.length > 0 && !importStatus?.importing && (
                                        <div className="py-1">
                                            <div className="px-3 py-1 text-[10px] theme-text-muted uppercase">Import from (MV2 only)</div>
                                            {installedBrowsers.filter((b: any) => b.key !== 'firefox').map((browser: any) => (
                                                <button key={browser.key} onClick={() => handleImportFromBrowser(browser.key)} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left">
                                                    <Download size={12} />{browser.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </div>

                    <div className="relative">
                        <button onClick={() => { setShowSessionMenu(!showSessionMenu); setShowExtensionsMenu(false); setShowRefreshMenu(false); setShowBookmarksMenu(false); }} className="p-1 theme-hover rounded" title="Settings"><Settings size={16} /></button>
                        {showSessionMenu && (
                            <>
                                <div className="fixed inset-0 z-40 bg-transparent" onMouseDown={() => setShowSessionMenu(false)} />
                                <div className="absolute right-0 top-full mt-1 theme-bg-secondary border theme-border rounded-lg shadow-lg z-50 min-w-[200px]">
                                    <div className="p-2 border-b theme-border">
                                        <span className="text-xs theme-text-muted block mb-1">Search Engine</span>
                                        <select value={searchEngine} onChange={(e) => { setSearchEngine(e.target.value); localStorage.setItem('npc-browser-search-engine', e.target.value); }} className="w-full text-xs theme-input rounded px-2 py-1">
                                            {Object.entries(SEARCH_ENGINES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
                                        </select>
                                    </div>
                                    <div className="p-2 border-b theme-border">
                                        <span className="text-xs theme-text-muted block mb-2">Privacy & Ad Blocking</span>
                                        <label className="flex items-center justify-between py-1 cursor-pointer">
                                            <span className="text-xs theme-text-primary">Block Ads</span>
                                            <button
                                                onClick={() => {
                                                    const newVal = !adBlockEnabled;
                                                    setAdBlockEnabled(newVal);
                                                    localStorage.setItem('npc-browser-adblock', String(newVal));
                                                }}
                                                className={`w-8 h-4 rounded-full transition-colors ${adBlockEnabled ? 'bg-green-500' : 'bg-gray-600'}`}
                                            >
                                                <div className={`w-3 h-3 rounded-full bg-white transform transition-transform ${adBlockEnabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
                                            </button>
                                        </label>
                                        <label className="flex items-center justify-between py-1 cursor-pointer">
                                            <span className="text-xs theme-text-primary">Block Trackers</span>
                                            <button
                                                onClick={() => {
                                                    const newVal = !trackingProtection;
                                                    setTrackingProtection(newVal);
                                                    localStorage.setItem('npc-browser-tracking-protection', String(newVal));
                                                }}
                                                className={`w-8 h-4 rounded-full transition-colors ${trackingProtection ? 'bg-green-500' : 'bg-gray-600'}`}
                                            >
                                                <div className={`w-3 h-3 rounded-full bg-white transform transition-transform ${trackingProtection ? 'translate-x-4' : 'translate-x-0.5'}`} />
                                            </button>
                                        </label>
                                        <div className="text-[10px] theme-text-muted mt-1">
                                            Blocks ads, trackers, and analytics scripts. Reload page after changing.
                                        </div>
                                    </div>
                                    <div className="p-2 border-b theme-border">
                                        <button
                                            onClick={() => setShowCookieManager(!showCookieManager)}
                                            className="flex items-center justify-between w-full text-xs theme-text-primary"
                                        >
                                            <span className="flex items-center gap-2">
                                                <FolderOpen size={12} />
                                                Import Logins from Other Folders
                                            </span>
                                            <span className="text-gray-500">{showCookieManager ? '▲' : '▼'}</span>
                                        </button>
                                        {showCookieManager && (
                                            <div className="mt-2 space-y-2">
                                                {importStatusCookies && (
                                                    <div className="text-[10px] text-blue-400 py-1">{importStatusCookies}</div>
                                                )}
                                                {knownPartitions.length === 0 ? (
                                                    <div className="text-[10px] theme-text-muted py-1">
                                                        No other folders with saved logins yet.
                                                    </div>
                                                ) : (
                                                    <div className="max-h-[200px] overflow-y-auto space-y-1">
                                                        {knownPartitions.map((p) => (
                                                            <div key={p.partition} className="theme-bg-tertiary rounded p-2">
                                                                <div className="flex items-center justify-between mb-1">
                                                                    <span className="text-[10px] theme-text-primary truncate max-w-[120px]" title={p.folderPath}>
                                                                        {getFileName(p.folderPath) || p.folderPath}
                                                                    </span>
                                                                    <button
                                                                        onClick={() => handleImportCookies(p.partition)}
                                                                        className="text-[9px] px-1.5 py-0.5 bg-blue-600 hover:bg-blue-500 text-white rounded"
                                                                    >
                                                                        Import All
                                                                    </button>
                                                                </div>
                                                                <div className="text-[9px] theme-text-muted truncate" title={p.folderPath}>
                                                                    {p.folderPath}
                                                                </div>
                                                                {!sourceDomainsMap[p.partition] ? (
                                                                    <button
                                                                        onClick={() => loadSourceDomains(p.partition)}
                                                                        className="text-[9px] text-blue-400 hover:underline mt-1"
                                                                    >
                                                                        Show sites...
                                                                    </button>
                                                                ) : sourceDomainsMap[p.partition].length > 0 ? (
                                                                    <div className="mt-1 flex flex-wrap gap-1">
                                                                        {sourceDomainsMap[p.partition].slice(0, 8).map((domain) => (
                                                                            <button
                                                                                key={domain}
                                                                                onClick={() => handleImportCookies(p.partition, domain)}
                                                                                className="text-[9px] px-1 py-0.5 bg-gray-700 hover:bg-gray-600 rounded truncate max-w-[80px]"
                                                                                title={`Import ${domain} cookies`}
                                                                            >
                                                                                {domain.replace('www.', '')}
                                                                            </button>
                                                                        ))}
                                                                        {sourceDomainsMap[p.partition].length > 8 && (
                                                                            <span className="text-[9px] theme-text-muted">
                                                                                +{sourceDomainsMap[p.partition].length - 8} more
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                ) : (
                                                                    <div className="text-[9px] theme-text-muted mt-1">No cookies saved</div>
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                                {cookieDomains.length > 0 && (
                                                    <div className="text-[10px] theme-text-muted border-t theme-border pt-2 mt-2">
                                                        <span className="font-medium">This folder has logins for:</span>
                                                        <div className="flex flex-wrap gap-1 mt-1">
                                                            {cookieDomains.slice(0, 6).map((d) => (
                                                                <span key={d} className="px-1 py-0.5 bg-gray-700 rounded text-[9px]">
                                                                    {d.replace('www.', '')}
                                                                </span>
                                                            ))}
                                                            {cookieDomains.length > 6 && (
                                                                <span className="text-[9px]">+{cookieDomains.length - 6} more</span>
                                                            )}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                    <div className="py-1">
                                        <button onClick={handleClearCookies} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left"><Trash2 size={12} />Clear Cookies</button>
                                        <button onClick={handleClearCache} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs theme-hover text-left"><Trash2 size={12} />Clear Cache</button>
                                        <button onClick={handleClearSessionData} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-red-400 theme-hover text-left"><Trash2 size={12} />Clear All</button>
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                    {!hasTabBar && closeContentPane && (
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                // hasTabBar is false precisely when this viewer is
                                // rendered inside zen, so X means "leave zen".
                                if (isZenMode && onToggleZen) { onToggleZen(); return; }
                                const nodePath = findNodePath(rootLayoutNode, nodeId);
                                closeContentPane(nodeId, nodePath);
                            }}
                            onMouseDown={(e) => e.stopPropagation()}
                            className="p-1.5 theme-hover rounded flex-shrink-0 text-gray-400 hover:text-red-400"
                            title={isZenMode ? 'Exit zen mode' : 'Close pane'}
                        >
                            <X size={14} />
                        </button>
                    )}
                </div>
            </div>

            <div className="flex-1 relative theme-bg-secondary min-h-0">
                {error && (
                    <div className="absolute inset-0 flex items-center justify-center z-10 p-4">
                        <div className="text-center p-6 max-w-md theme-bg-tertiary rounded-lg border theme-border">
                            <h3 className="text-lg font-medium theme-text-primary mb-2">Failed to Load Page</h3>
                            <p className="theme-text-muted text-sm mb-4">{error}</p>
                            <button onClick={handleRefresh} className="px-4 py-2 theme-button-primary rounded">Try Again</button>
                        </div>
                    </div>
                )}

                <webview
                    key={`webview-${viewId}-${webviewKey}`}
                    ref={webviewRef}
                    className="absolute inset-0 w-full h-full"
                    partition={`persist:${viewId}`}
                    allowpopups="true"
                    allowusermedia="true"
                    webpreferences="contextIsolation=no, javascript=yes, webSecurity=yes, allowRunningInsecureContent=no, spellcheck=yes, enableRemoteModule=no"
                    style={{ visibility: error ? 'hidden' : 'visible', backgroundColor: '#ffffff' }}
                />

                <div className="webview-resize-overlay absolute inset-0 z-10" />

                {showFindBar && (
                    <div className="absolute top-0 right-0 z-50 m-2 flex items-center gap-2 theme-bg-secondary border theme-border rounded-lg shadow-lg px-3 py-2">
                        <input
                            ref={findInputRef}
                            type="text"
                            value={findText}
                            onChange={(e) => {
                                setFindText(e.target.value);
                                if (e.target.value) {
                                    handleFindInPage(e.target.value, true);
                                }
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleFindInPage(findText, !e.shiftKey);
                                } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    handleStopFindInPage();
                                }
                            }}
                            placeholder="Find in page..."
                            className="w-48 px-2 py-1 text-sm theme-bg-primary theme-text-primary border theme-border rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
                            autoFocus
                        />
                        {findResults && (
                            <span className="text-xs theme-text-muted whitespace-nowrap">
                                {findResults.matches > 0
                                    ? `${findResults.activeMatchOrdinal}/${findResults.matches}`
                                    : 'No matches'}
                            </span>
                        )}
                        <button
                            onClick={() => handleFindInPage(findText, false)}
                            disabled={!findText}
                            className="p-1 theme-hover rounded disabled:opacity-50"
                            title="Previous (Shift+Enter)"
                        >
                            <ArrowLeft size={14} />
                        </button>
                        <button
                            onClick={() => handleFindInPage(findText, true)}
                            disabled={!findText}
                            className="p-1 theme-hover rounded disabled:opacity-50"
                            title="Next (Enter)"
                        >
                            <ArrowRight size={14} />
                        </button>
                        <button
                            onClick={handleStopFindInPage}
                            className="p-1 theme-hover rounded"
                            title="Close (Esc)"
                        >
                            <X size={14} />
                        </button>
                    </div>
                )}

                {showPasswordPrompt && pendingCredentials && (
                    <div className="absolute bottom-4 right-4 z-50 theme-bg-secondary border theme-border rounded-lg shadow-lg p-4 max-w-sm">
                        <div className="flex items-start gap-3">
                            <div className="p-2 rounded-full bg-green-500/20">
                                <Key size={20} className="text-green-400" />
                            </div>
                            <div className="flex-1">
                                <h4 className="text-sm font-medium theme-text-primary mb-1">Save password?</h4>
                                <p className="text-xs theme-text-muted mb-2">
                                    Save credentials for <span className="font-medium">{pendingCredentials.site}</span>
                                </p>
                                <div className="text-xs theme-text-muted mb-3">
                                    <div className="flex items-center gap-1">
                                        <span className="text-gray-500">Username:</span>
                                        <span>{pendingCredentials.username}</span>
                                    </div>
                                    <div className="flex items-center gap-1">
                                        <span className="text-gray-500">Password:</span>
                                        <span>{showPasswordInPrompt ? pendingCredentials.password : '••••••••'}</span>
                                        <button
                                            onClick={() => setShowPasswordInPrompt(!showPasswordInPrompt)}
                                            className="p-0.5 theme-hover rounded"
                                        >
                                            {showPasswordInPrompt ? <EyeOff size={10} /> : <Eye size={10} />}
                                        </button>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button
                                        onClick={handleSavePassword}
                                        className="flex-1 px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white text-xs rounded font-medium"
                                    >
                                        Save
                                    </button>
                                    <button
                                        onClick={() => { setShowPasswordPrompt(false); setPendingCredentials(null); }}
                                        className="flex-1 px-3 py-1.5 theme-bg-tertiary theme-hover text-xs rounded"
                                    >
                                        Not now
                                    </button>
                                </div>
                            </div>
                            <button
                                onClick={() => { setShowPasswordPrompt(false); setPendingCredentials(null); }}
                                className="p-1 theme-hover rounded"
                            >
                                <X size={14} />
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}, (prevProps, nextProps) => prevProps.nodeId === nextProps.nodeId);

export default WebBrowserViewer;