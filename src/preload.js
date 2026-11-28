const { contextBridge, ipcRenderer, shell } = require('electron');

const IS_DEV = process.env.NODE_ENV === 'development' || process.env.ELECTRON_IS_DEV === '1';
const DEFAULT_PORT = IS_DEV ? '5437' : '5337';
const BACKEND_PORT = process.env.INCOGNIDE_PORT || DEFAULT_PORT;
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;

// Renderers run with contextIsolation/sandbox, so `process.versions` is not
// reachable from React code. WebBrowserViewer needs a Chrome UA to hand the
// <webview> `useragent` prop - computing it here keeps the platform and
// Chrome version correct instead of falling back to a hardcoded one.
const CHROME_USER_AGENT = (() => {
    const chromeVersion = (process.versions && process.versions.chrome) || '120.0.0.0';
    let platform;
    if (process.platform === 'win32') platform = 'Windows NT 10.0; Win64; x64';
    else if (process.platform === 'darwin') platform = 'Macintosh; Intel Mac OS X 10_15_7';
    else platform = 'X11; Linux x86_64';
    return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
})();

contextBridge.exposeInMainWorld('api', {
chromeUserAgent: CHROME_USER_AGENT,
proxyFetch: (url, options) => ipcRenderer.invoke('proxy-fetch', url, options),
listSerialPorts: () => ipcRenderer.invoke('list-serial-ports'),
textPredict: (data) => ipcRenderer.invoke('text-predict', data),

readCsvContent: (filePath) =>
  ipcRenderer.invoke('read-csv-content', filePath),

readFileBuffer: (filePath) => ipcRenderer.invoke('read-file-buffer', filePath),
readDocxContent: (filePath) =>
  ipcRenderer.invoke('read-docx-content', filePath),
readPdfText: (filePath) =>
  ipcRenderer.invoke('read-pdf-text', filePath),
    getDefaultConfig: () => ipcRenderer.invoke('getDefaultConfig'),
    getProjectCtx: (currentPath) => ipcRenderer.invoke('getProjectCtx', currentPath),
    reloadWindow: () => ipcRenderer.invoke('reload-window'),
    readDirectoryStructure: (dirPath, options) => ipcRenderer.invoke('readDirectoryStructure', dirPath, options),
    goUpDirectory: (currentPath) => ipcRenderer.invoke('goUpDirectory', currentPath),
    readDirectory: (dirPath) => ipcRenderer.invoke('readDirectory', dirPath),
    ensureDir: (dirPath) => ipcRenderer.invoke('ensureDirectory', dirPath),
    ensureDirectory: (dirPath) => ipcRenderer.invoke('ensureDirectory', dirPath),
    getHomeDir: () => ipcRenderer.invoke('getHomeDir'),
    getNpcshHome: () => ipcRenderer.invoke('getNpcshHome'),
    readDirectoryImages: (dirPath) => ipcRenderer.invoke('readDirectoryImages', dirPath),
    open_directory_picker: () => ipcRenderer.invoke('open_directory_picker'),

    checkBinaries: (names) => ipcRenderer.invoke('check-binaries', names),

    // Agent discovery / registry (issue #397)
    agentsDiscover: () => ipcRenderer.invoke('agents:discover'),
    // Agent history ingestion: normalizes codex/claude/opencode transcripts into
    // conversation_history so they are FTS-searchable and sync with everything else.
    agentHistoryIngest: (opts) => ipcRenderer.invoke('agent-history:ingest', opts),
    agentHistoryStats: () => ipcRenderer.invoke('agent-history:stats'),
    syncMarkCategoriesPushed: (ids) => ipcRenderer.invoke('sync:mark-categories-pushed', ids),
    // Forces a fresh main-process discovery pass; agentsDiscover is cached.
    agentsRefresh: () => ipcRenderer.invoke('agents:refresh'),
    agentsList: () => ipcRenderer.invoke('agents:list'),
    agentsUpdate: (payload) => ipcRenderer.invoke('agents:update', payload),
    agentsRemove: (id) => ipcRenderer.invoke('agents:remove', id),
    agentsExport: () => ipcRenderer.invoke('agents:export'),
    agentsImport: (payload) => ipcRenderer.invoke('agents:import', payload),
    detectProviderKeys: () => ipcRenderer.invoke('detect-provider-keys'),
    getKnownProviders: () => ipcRenderer.invoke('get-known-providers'),

    // OrcaRouter. Credentials never cross this bridge: these calls return model
    // metadata and status only, and the API key stays in the main process.
    orcaRouterInfo: () => ipcRenderer.invoke('orcarouter:provider-info'),
    orcaRouterCredentialStatus: () => ipcRenderer.invoke('orcarouter:credential-status'),
    orcaRouterLoginStart: (payload) => ipcRenderer.invoke('orcarouter:login-start', payload),
    orcaRouterLoginCancel: (attemptId) => ipcRenderer.invoke('orcarouter:login-cancel', attemptId),
    orcaRouterLoginState: () => ipcRenderer.invoke('orcarouter:login-state'),
    orcaRouterDisconnect: () => ipcRenderer.invoke('orcarouter:disconnect'),
    orcaRouterListModels: (payload) => ipcRenderer.invoke('orcarouter:list-models', payload),
    orcaRouterSeedModels: (payload) => ipcRenderer.invoke('orcarouter:seed-models', payload),
    orcaRouterValidateModel: (payload) => ipcRenderer.invoke('orcarouter:validate-model', payload),
    orcaRouterReportAuthFailure: (payload) => ipcRenderer.invoke('orcarouter:report-auth-failure', payload),
    onOrcaRouterLoginEvent: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('orcarouter:login-event', handler);
        return () => ipcRenderer.removeListener('orcarouter:login-event', handler);
    },
    runInstallCommand: (cmd) => ipcRenderer.invoke('run-install-command', cmd),
    onInstallProgress: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('install-progress', handler);
        return () => ipcRenderer.removeListener('install-progress', handler);
    },
    getAvailableJinxes: (params) => ipcRenderer.invoke('getAvailableJinxes', params),
    executeJinx: (params) => ipcRenderer.invoke('executeJinx', params),

    getAvailableImageModels: (currentPath) => ipcRenderer.invoke('getAvailableImageModels', currentPath),
    getCronJobs: () => ipcRenderer.invoke('getCronJobs'),
    scheduleJob: (params) => ipcRenderer.invoke('scheduleJob', params),
    unscheduleJob: (jobName) => ipcRenderer.invoke('unscheduleJob', jobName),
    jobStatus: (jobName) => ipcRenderer.invoke('jobStatus', jobName),
    jobReadScript: (jobName) => ipcRenderer.invoke('jobReadScript', jobName),
    jobWriteScript: (jobName, content) => ipcRenderer.invoke('jobWriteScript', jobName, content),
    jobRunNow: (jobName) => ipcRenderer.invoke('jobRunNow', jobName),
    jobReadFullLog: (jobName) => ipcRenderer.invoke('jobReadFullLog', jobName),
    getCrontab: () => ipcRenderer.invoke('getCrontab'),
    getSystemDaemons: () => ipcRenderer.invoke('getSystemDaemons'),
    getServiceInfo: (unit) => ipcRenderer.invoke('getServiceInfo', unit),
    addDaemon: (params) => ipcRenderer.invoke('addDaemon', params),
    removeDaemon: (daemonId) => ipcRenderer.invoke('removeDaemon', daemonId),
    getDaemons: () => ipcRenderer.invoke('getDaemons'),

    daemonStart: () => ipcRenderer.invoke('daemon:start'),
    daemonStop: () => ipcRenderer.invoke('daemon:stop'),
    daemonStatus: () => ipcRenderer.invoke('daemon:status'),
    daemonRestart: () => ipcRenderer.invoke('daemon:restart'),

    scheduledJobList: () => ipcRenderer.invoke('scheduledJob:list'),
    scheduledJobCreate: (params) => ipcRenderer.invoke('scheduledJob:create', params),
    scheduledJobUpdate: (params) => ipcRenderer.invoke('scheduledJob:update', params),
    scheduledJobDelete: (jobId) => ipcRenderer.invoke('scheduledJob:delete', jobId),
    scheduledJobToggle: (jobId, enabled) => ipcRenderer.invoke('scheduledJob:toggle', { jobId, enabled }),
    scheduledJobRunNow: (jobId) => ipcRenderer.invoke('scheduledJob:runNow', jobId),
    scheduledJobHistory: (jobId) => ipcRenderer.invoke('scheduledJob:history', jobId),
    scanKnowledgeStores: (workspacePath) => ipcRenderer.invoke('scanKnowledgeStores', workspacePath),
    kgRegisterStore: (dirPath) => ipcRenderer.invoke('kg:registerStore', dirPath),
    kgUnregisterStore: (dirPath) => ipcRenderer.invoke('kg:unregisterStore', dirPath),
    kgScanAndRegister: (rootPath) => ipcRenderer.invoke('kg:scanAndRegister', rootPath),
    kgLoadStoreData: (params) => ipcRenderer.invoke('kg:loadStoreData', params),

    indexLocationsList: () => ipcRenderer.invoke('indexLocations:list'),
    indexLocationsDiscover: () => ipcRenderer.invoke('indexLocations:discover'),
    indexLocationsUpdate: (dirPath, updates) => ipcRenderer.invoke('indexLocations:update', { dirPath, updates }),
    indexLocationsEnable: (dirPath) => ipcRenderer.invoke('indexLocations:enable', dirPath),
    indexLocationsReset: (dirPath) => ipcRenderer.invoke('indexLocations:reset', dirPath),
    indexLocationsScan: (params) => ipcRenderer.invoke('indexLocations:scan', params),
    indexLocationsSearch: (params) => ipcRenderer.invoke('indexLocations:search', params),
    indexLocationsShouldExtract: (dirPath) => ipcRenderer.invoke('indexLocations:shouldExtract', dirPath),
    indexLocationsDefaults: () => ipcRenderer.invoke('indexLocations:defaults'),
    indexLocationsUpdateDefaults: (updates) => ipcRenderer.invoke('indexLocations:updateDefaults', updates),
    kgPipelineRun: (params) => ipcRenderer.invoke('kgPipeline:run', params),
    kgPipelineAbort: (jobId) => ipcRenderer.invoke('kgPipeline:abort', jobId),
    onKgPipelineLog: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('kg-pipeline-log', handler);
        return () => ipcRenderer.removeListener('kg-pipeline-log', handler);
    },

    generateImages: (prompt, n, model, provider, attachments, baseFilename, currentPath, opts = {}) => ipcRenderer.invoke('generate_images', { prompt, n, model, provider, attachments, baseFilename, currentPath, workspacePath: opts.workspacePath, width: opts.width, height: opts.height, customModelPath: opts.customModelPath }),

    generateMusic: (prompt, provider, model, duration, currentPath, opts = {}) => ipcRenderer.invoke('generate_music', { prompt, provider, model, duration, currentPath, workspacePath: opts.workspacePath, baseFilename: opts.baseFilename, apiKey: opts.apiKey }),
    loadDemoTracks: () => ipcRenderer.invoke('load_demo_tracks'),

    openNewWindow: (path, options) => ipcRenderer.invoke('open-new-window', path, options),
    addRecentPath: (newPath) => ipcRenderer.invoke('add-recent-path', newPath),
    setRecentPaths: (paths) => ipcRenderer.invoke('set-recent-paths', paths),
    getRecentPaths: () => ipcRenderer.invoke('get-recent-paths'),
    getWindowCount: () => ipcRenderer.invoke('get-window-count'),
    getAllWindowsInfo: () => ipcRenderer.invoke('get-all-windows-info'),
    getSavedWorkspaces: () => ipcRenderer.invoke('get-saved-workspaces'),
    forgetWorkspace: (folderPath) => ipcRenderer.invoke('forget-workspace', folderPath),
    closeWindowById: (windowId) => ipcRenderer.invoke('close-window-by-id', windowId),
    focusWindowById: (windowId) => ipcRenderer.invoke('focus-window-by-id', windowId),
    minimizeWindowById: (windowId) => ipcRenderer.invoke('minimize-window-by-id', windowId),
    maximizeWindowById: (windowId) => ipcRenderer.invoke('maximize-window-by-id', windowId),
    getDisplays: () => ipcRenderer.invoke('get-displays'),
    moveWindowToDisplay: (windowId, displayId) => ipcRenderer.invoke('move-window-to-display', windowId, displayId),
    requestWindowWorkspace: (windowId) => ipcRenderer.invoke('request-window-workspace', windowId),
    restoreWindowWorkspace: (windowId, data) => ipcRenderer.invoke('restore-window-workspace', windowId, data),
    routeStudioAction: (windowId, payload) => ipcRenderer.invoke('route-studio-action', windowId, payload),
    reportSavedWorkspaces: (paths) => ipcRenderer.invoke('report-saved-workspaces', paths),
    onRequestSavedWorkspaces: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('request-saved-workspaces', handler);
        return () => ipcRenderer.removeListener('request-saved-workspaces', handler);
    },
    onRestoreWorkspace: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('restore-workspace', handler);
        return () => ipcRenderer.removeListener('restore-workspace', handler);
    },
    openInNativeExplorer: (path) => ipcRenderer.invoke('open-in-native-explorer', path),

    deleteConversation: (id) => ipcRenderer.invoke('deleteConversation', id),
    getConversations: (path) => ipcRenderer.invoke('getConversations', path),
    getConversationsInDirectory: (path) => ipcRenderer.invoke('getConversationsInDirectory', path),
    getConversationMessages: (id) => ipcRenderer.invoke('getConversationMessages', id),
    compressConversation: (opts) => ipcRenderer.invoke('compressConversation', opts),
    createConversation: (data) => ipcRenderer.invoke('createConversation', data),
    sendMessage: (data) => ipcRenderer.invoke('sendMessage', data),
    waitForScreenshot: (path) => ipcRenderer.invoke('wait-for-screenshot', path),
    saveNPC: (data) => ipcRenderer.invoke('save-npc', data),
    gitStatus: (repoPath) => ipcRenderer.invoke('gitStatus', repoPath),
    gitStageFile: (repoPath, file) => ipcRenderer.invoke('gitStageFile', repoPath, file),
    gitUnstageFile: (repoPath, file) => ipcRenderer.invoke('gitUnstageFile', repoPath, file),
    gitCommit: (repoPath, message) => ipcRenderer.invoke('gitCommit', repoPath, message),
    gitPull: (repoPath) => ipcRenderer.invoke('gitPull', repoPath),
    gitPush: (repoPath) => ipcRenderer.invoke('gitPush', repoPath),
    gitPushSetUpstream: (repoPath, branch) => ipcRenderer.invoke('gitPushSetUpstream', repoPath, branch),
    gitSetAutoSetupRemote: () => ipcRenderer.invoke('gitSetAutoSetupRemote'),
    gitDiff: (repoPath, filePath, staged) => ipcRenderer.invoke('gitDiff', repoPath, filePath, staged),
    gitDiffAll: (repoPath) => ipcRenderer.invoke('gitDiffAll', repoPath),
    gitBlame: (repoPath, filePath) => ipcRenderer.invoke('gitBlame', repoPath, filePath),
    gitBranches: (repoPath) => ipcRenderer.invoke('gitBranches', repoPath),
    gitCreateBranch: (repoPath, branchName) => ipcRenderer.invoke('gitCreateBranch', repoPath, branchName),
    gitCheckout: (repoPath, branchName) => ipcRenderer.invoke('gitCheckout', repoPath, branchName),
    gitDeleteBranch: (repoPath, branchName, force) => ipcRenderer.invoke('gitDeleteBranch', repoPath, branchName, force),
    gitLog: (repoPath, options) => ipcRenderer.invoke('gitLog', repoPath, options),
    gitShowCommit: (repoPath, commitHash) => ipcRenderer.invoke('gitShowCommit', repoPath, commitHash),
    gitStash: (repoPath, action, message) => ipcRenderer.invoke('gitStash', repoPath, action, message),
    gitShowFile: (repoPath, filePath, ref) => ipcRenderer.invoke('gitShowFile', repoPath, filePath, ref),
    gitDiscardFile: (repoPath, filePath) => ipcRenderer.invoke('gitDiscardFile', repoPath, filePath),
    gitRmUntracked: (repoPath, filePath) => ipcRenderer.invoke('gitRmUntracked', repoPath, filePath),
    gitAcceptOurs: (repoPath, filePath) => ipcRenderer.invoke('gitAcceptOurs', repoPath, filePath),
    gitAcceptTheirs: (repoPath, filePath) => ipcRenderer.invoke('gitAcceptTheirs', repoPath, filePath),
    gitMarkResolved: (repoPath, filePath) => ipcRenderer.invoke('gitMarkResolved', repoPath, filePath),
    gitAbortMerge: (repoPath) => ipcRenderer.invoke('gitAbortMerge', repoPath),
    gitCherryPick: (repoPath, commitHash) => ipcRenderer.invoke('gitCherryPick', repoPath, commitHash),
    gitCherryPickAbort: (repoPath) => ipcRenderer.invoke('gitCherryPickAbort', repoPath),
    gitCherryPickContinue: (repoPath) => ipcRenderer.invoke('gitCherryPickContinue', repoPath),
    gitRevert: (repoPath, commitHash) => ipcRenderer.invoke('gitRevert', repoPath, commitHash),
    gitResetToCommit: (repoPath, commitHash, mode) => ipcRenderer.invoke('gitResetToCommit', repoPath, commitHash, mode),
    gitLogBranch: (repoPath, branchName, options) => ipcRenderer.invoke('gitLogBranch', repoPath, branchName, options),

    triggerNewTextFile: () => ipcRenderer.send('trigger-new-text-file'),
    triggerBrowserNewTab: () => ipcRenderer.send('trigger-browser-new-tab'),

    closeWindow: () => ipcRenderer.send('window-close'),
    showItemInFolder: (path) => ipcRenderer.invoke('show-item-in-folder', path),

    getDeviceInfo: () => ipcRenderer.invoke('getDeviceInfo'),
    setDeviceName: (name) => ipcRenderer.invoke('setDeviceName', name),
    getDeviceId: () => ipcRenderer.invoke('getDeviceId'),

    onMenuNewTextFile: (callback) => {
        ipcRenderer.on('menu-new-text-file', callback);
        return () => ipcRenderer.removeListener('menu-new-text-file', callback);
    },
    onMenuReopenTab: (callback) => {
        ipcRenderer.on('menu-reopen-tab', callback);
        return () => ipcRenderer.removeListener('menu-reopen-tab', callback);
    },
    onMenuReopenWindows: (callback) => {
        ipcRenderer.on('menu-reopen-windows', callback);
        return () => ipcRenderer.removeListener('menu-reopen-windows', callback);
    },
    reopenClosedWindows: () => ipcRenderer.invoke('reopen-closed-windows'),

    readFile: (filePath) => ipcRenderer.invoke('read-file-buffer', filePath),

    readFileContent: (filePath) => ipcRenderer.invoke('read-file-content', filePath),
    writeFileContent: (filePath, content) => ipcRenderer.invoke('write-file-content', filePath, content),
    writeDocxContent: (filePath, html, opts) => ipcRenderer.invoke('write-docx-content', filePath, html, opts),
    watchFile: (filePath) => ipcRenderer.invoke('file:watch', filePath),
    unwatchFile: (filePath) => ipcRenderer.invoke('file:unwatch', filePath),
    onFileChanged: (callback) => {
        const handler = (_, filePath) => callback(filePath);
        ipcRenderer.on('file:changed', handler);
        return () => ipcRenderer.removeListener('file:changed', handler);
    },
    executeCode: (args) => ipcRenderer.invoke('executeCode', args),
    saveTempFile: (args) => ipcRenderer.invoke('save-temp-file', args),
    createDirectory: (path) => ipcRenderer.invoke('create-directory', path),
    deleteDirectory: (path) => ipcRenderer.invoke('delete-directory', path),
    getDirectoryContentsRecursive: (path) => ipcRenderer.invoke('get-directory-contents-recursive', path),
    searchFiles: (data) => ipcRenderer.invoke('search-files', data),
    searchIndexedFiles: (data) => ipcRenderer.invoke('indexLocations:search', data),
    searchConversations: (data) => ipcRenderer.invoke('search-conversations', data),
    syncExportData: (data) => ipcRenderer.invoke('sync:export-data', data),
    syncImportData: (data) => ipcRenderer.invoke('sync:import-data', data),
    // Per-category sync controls: the account panel renders from syncCategories
    // and the export/import handlers filter by the same selection.
    syncCategories: () => ipcRenderer.invoke('sync:categories'),
    syncGetCategorySelection: () => ipcRenderer.invoke('sync:get-categories-selection'),
    syncSetCategorySelection: (selection) => ipcRenderer.invoke('sync:set-categories', { selection }),
    analyzeDiskUsage: (path) => ipcRenderer.invoke('analyze-disk-usage', path),
    showPdf: (args) => ipcRenderer.send('show-pdf', args),
    updatePdfBounds: (bounds) => ipcRenderer.send('update-pdf-bounds', bounds),
    hidePdf: (filePath) => ipcRenderer.send('hide-pdf', filePath),
    browserNavigate: (args) => ipcRenderer.invoke('browser-navigate', args),
    browserBack: (args) => ipcRenderer.invoke('browser-back', args),
    browserForward: (args) => ipcRenderer.invoke('browser-forward', args),
    browserRefresh: (args) => ipcRenderer.invoke('browser-refresh', args),
    browserHardRefresh: (args) => ipcRenderer.invoke('browser-hard-refresh', args),
    browserGetSelectedText: (args) => ipcRenderer.invoke('browser-get-selected-text', args),
    browserAddToHistory: (args) => ipcRenderer.invoke('browser:addToHistory', args),
    browserGetHistory: (args) => ipcRenderer.invoke('browser:getHistory', args),
    browserAddBookmark: (args) => ipcRenderer.invoke('browser:addBookmark', args),
    browserGetBookmarks: (args) => ipcRenderer.invoke('browser:getBookmarks', args),
    browserDeleteBookmark: (args) => ipcRenderer.invoke('browser:deleteBookmark', args),
    browserSetSiteLimit: (args) => ipcRenderer.invoke('browser:setSiteLimit', args),
    browserGetSiteLimits: (args) => ipcRenderer.invoke('browser:getSiteLimits', args),
    browserDeleteSiteLimit: (args) => ipcRenderer.invoke('browser:deleteSiteLimit', args),
    browserClearHistory: (args) => ipcRenderer.invoke('browser:clearHistory', args),
    browserGetHistoryGraph: (args) => ipcRenderer.invoke('browser:getHistoryGraph', args),
    browserSetVisibility: (args) => ipcRenderer.invoke('browser:set-visibility', args),

    browserLoadExtension: (extensionPath) => ipcRenderer.invoke('browser:loadExtension', extensionPath),
    browserRemoveExtension: (extensionId) => ipcRenderer.invoke('browser:removeExtension', extensionId),
    browserGetExtensions: () => ipcRenderer.invoke('browser:getExtensions'),
    browserToggleExtension: (args) => ipcRenderer.invoke('browser:toggleExtension', args),
    browserSelectExtensionFolder: () => ipcRenderer.invoke('browser:selectExtensionFolder'),
    browserGetInstalledBrowsers: () => ipcRenderer.invoke('browser:getInstalledBrowsers'),
    browserImportExtensionsFrom: (args) => ipcRenderer.invoke('browser:importExtensionsFrom', args),

    browserRegisterPartition: (args) => ipcRenderer.invoke('browser:registerPartition', args),
    browserGetKnownPartitions: () => ipcRenderer.invoke('browser:getKnownPartitions'),
    browserGetCookiesFromPartition: (args) => ipcRenderer.invoke('browser:getCookiesFromPartition', args),
    browserImportCookiesFromPartition: (args) => ipcRenderer.invoke('browser:importCookiesFromPartition', args),
    browserSetCookieInheritance: (args) => ipcRenderer.invoke('browser:setCookieInheritance', args),
    browserGetCookieInheritance: (args) => ipcRenderer.invoke('browser:getCookieInheritance', args),
    browserGetCookieDomains: (args) => ipcRenderer.invoke('browser:getCookieDomains', args),
    browserClearGoogleCookies: (args) => ipcRenderer.invoke('browser:clearGoogleCookies', args),

    onCliOpenWorkspace: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('cli-open-workspace', handler);
        return () => ipcRenderer.removeListener('cli-open-workspace', handler);
    },
    onBlankWindow: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('blank-window', handler);
        return () => ipcRenderer.removeListener('blank-window', handler);
    },

    onOpenUrlInBrowser: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('open-url-in-browser', handler);
        return () => ipcRenderer.removeListener('open-url-in-browser', handler);
    },

    onBrowserSwipeBack: (callback) => { const h = () => callback(); ipcRenderer.on('browser-swipe-back', h); return () => ipcRenderer.removeListener('browser-swipe-back', h); },
    onBrowserSwipeForward: (callback) => { const h = () => callback(); ipcRenderer.on('browser-swipe-forward', h); return () => ipcRenderer.removeListener('browser-swipe-forward', h); },

    onOpenFileFromOS: (() => {
        let pending = null;
        ipcRenderer.on('open-file-from-os', (_, data) => {
            if (pending === 'SUBSCRIBED') {
                // already subscribed, will be handled by the live handler
            } else {
                pending = data;
            }
        });
        return (callback) => {
            const handler = (_, data) => callback(data);
            ipcRenderer.on('open-file-from-os', handler);
            // Flush any event that arrived before subscription
            if (pending && pending !== 'SUBSCRIBED') {
                callback(pending);
            }
            pending = 'SUBSCRIBED';
            return () => ipcRenderer.removeListener('open-file-from-os', handler);
        };
    })(),

    onOpenFolderPicker: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('open-folder-picker', handler);
        return () => ipcRenderer.removeListener('open-folder-picker', handler);
    },

    onMenuNewChat: (callback) => {
        ipcRenderer.on('menu-new-chat', callback);
        return () => ipcRenderer.removeListener('menu-new-chat', callback);
    },
    onMenuNewTerminal: (callback) => {
        ipcRenderer.on('menu-new-terminal', callback);
        return () => ipcRenderer.removeListener('menu-new-terminal', callback);
    },
    onMenuOpenFile: (callback) => {
        ipcRenderer.on('menu-open-file', callback);
        return () => ipcRenderer.removeListener('menu-open-file', callback);
    },
    onMenuSaveFile: (callback) => {
        ipcRenderer.on('menu-save-file', callback);
        return () => ipcRenderer.removeListener('menu-save-file', callback);
    },
    onMenuSaveFileAs: (callback) => {
        ipcRenderer.on('menu-save-file-as', callback);
        return () => ipcRenderer.removeListener('menu-save-file-as', callback);
    },
    onMenuCloseTab: (callback) => {
        ipcRenderer.on('menu-close-tab', callback);
        return () => ipcRenderer.removeListener('menu-close-tab', callback);
    },
    onCyclePaneForward: (callback) => {
        ipcRenderer.on('menu-cycle-pane-forward', callback);
        return () => ipcRenderer.removeListener('menu-cycle-pane-forward', callback);
    },
    onCyclePaneBackward: (callback) => {
        ipcRenderer.on('menu-cycle-pane-backward', callback);
        return () => ipcRenderer.removeListener('menu-cycle-pane-backward', callback);
    },
    onMenuOpenSettings: (callback) => {
        ipcRenderer.on('menu-open-settings', callback);
        return () => ipcRenderer.removeListener('menu-open-settings', callback);
    },
    onMenuFind: (callback) => {
        ipcRenderer.on('menu-find', callback);
        return () => ipcRenderer.removeListener('menu-find', callback);
    },
    onMenuGlobalSearch: (callback) => {
        ipcRenderer.on('menu-global-search', callback);
        return () => ipcRenderer.removeListener('menu-global-search', callback);
    },
    onMenuCommandPalette: (callback) => {
        ipcRenderer.on('menu-command-palette', callback);
        return () => ipcRenderer.removeListener('menu-command-palette', callback);
    },
    onMenuToggleSidebar: (callback) => {
        ipcRenderer.on('menu-toggle-sidebar', callback);
        return () => ipcRenderer.removeListener('menu-toggle-sidebar', callback);
    },
    onMenuToggleHideUI: (callback) => {
        ipcRenderer.on('menu-toggle-hide-ui', callback);
        return () => ipcRenderer.removeListener('menu-toggle-hide-ui', callback);
    },
    onMenuNewWindow: (callback) => {
        ipcRenderer.on('menu-new-window', callback);
        return () => ipcRenderer.removeListener('menu-new-window', callback);
    },
    onMenuSplitRight: (callback) => {
        ipcRenderer.on('menu-split-right', callback);
        return () => ipcRenderer.removeListener('menu-split-right', callback);
    },
    onMenuSplitDown: (callback) => {
        ipcRenderer.on('menu-split-down', callback);
        return () => ipcRenderer.removeListener('menu-split-down', callback);
    },
    onMenuOpenHelp: (callback) => {
        ipcRenderer.on('menu-open-help', callback);
        return () => ipcRenderer.removeListener('menu-open-help', callback);
    },
    onMenuShowShortcuts: (callback) => {
        ipcRenderer.on('menu-show-shortcuts', callback);
        return () => ipcRenderer.removeListener('menu-show-shortcuts', callback);
    },

    onExecuteStudioAction: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('execute-studio-action', handler);
        return () => ipcRenderer.removeListener('execute-studio-action', handler);
    },
    onExecuteActivitySuggestion: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('execute-activity-suggestion', handler);
        return () => ipcRenderer.removeListener('execute-activity-suggestion', handler);
    },

    onBrowserLoaded: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('browser-loaded', handler);
        return () => ipcRenderer.removeListener('browser-loaded', handler);
    },
    onBrowserLoading: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('browser-loading', handler);
        return () => ipcRenderer.removeListener('browser-loading', handler);
    },
    onBrowserTitleUpdated: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('browser-title-updated', handler);
        return () => ipcRenderer.removeListener('browser-title-updated', handler);
    },
    onBrowserLoadError: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('browser-load-error', handler);
        return () => ipcRenderer.removeListener('browser-load-error', handler);
    },
    onBrowserNavigationStateUpdated: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('browser-navigation-state-updated', handler);
        return () => ipcRenderer.removeListener('browser-navigation-state-updated', handler);
    },

    browserSaveImage: (imageUrl, currentPath) => ipcRenderer.invoke('browser-save-image', { imageUrl, currentPath }),
    browserSaveLink: (url, suggestedFilename, currentPath) => ipcRenderer.invoke('browser-save-link', { url, suggestedFilename, currentPath }),
    browserOpenExternal: (url) => ipcRenderer.invoke('browser-open-external', { url }),
    setWorkspacePath: (workspacePath) => ipcRenderer.send('set-workspace-path', workspacePath),
    onWorkspacePathChanged: (cb) => {
        const handler = (_e, workspacePath) => cb(workspacePath);
        ipcRenderer.on('workspace-path-changed', handler);
        return () => ipcRenderer.removeListener('workspace-path-changed', handler);
    },

    onBrowserDownloadRequested: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('browser-download-requested', handler);
        return () => ipcRenderer.removeListener('browser-download-requested', handler);
    },

    onBrowserOpenInNewTab: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('browser-open-in-new-tab', handler);
        return () => ipcRenderer.removeListener('browser-open-in-new-tab', handler);
    },
    onBrowserNavigateInSameView: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('browser-navigate-in-same-view', handler);
        return () => ipcRenderer.removeListener('browser-navigate-in-same-view', handler);
    },

    onBrowserNewTab: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('browser-new-tab', handler);
        return () => ipcRenderer.removeListener('browser-new-tab', handler);
    },

    onDownloadProgress: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('download-progress', handler);
        return () => ipcRenderer.removeListener('download-progress', handler);
    },
    onDownloadComplete: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('download-complete', handler);
        return () => ipcRenderer.removeListener('download-complete', handler);
    },
    cancelDownload: (filename) => ipcRenderer.invoke('cancel-download', filename),
    pauseDownload: (filename) => ipcRenderer.invoke('pause-download', filename),
    resumeDownload: (filename) => ipcRenderer.invoke('resume-download', filename),

    onThumbnailCreated: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('thumbnail-created', handler);
        return () => ipcRenderer.removeListener('thumbnail-created', handler);
    },
    onThumbnailError: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('thumbnail-error', handler);
        return () => ipcRenderer.removeListener('thumbnail-error', handler);
    },
    onThumbnailComplete: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('thumbnail-complete', handler);
        return () => ipcRenderer.removeListener('thumbnail-complete', handler);
    },

    getHighlightsForFile: (filePath) => ipcRenderer.invoke('db:getHighlightsForFile', { filePath }),
    addPdfHighlight: (data) => ipcRenderer.invoke('db:addPdfHighlight', data),
    updatePdfHighlight: (data) => ipcRenderer.invoke('db:updatePdfHighlight', data),
    deletePdfHighlight: (id) => ipcRenderer.invoke('db:deletePdfHighlight', { id }),

    getDrawingsForFile: (filePath) => ipcRenderer.invoke('db:getDrawingsForFile', { filePath }),
    addPdfDrawing: (data) => ipcRenderer.invoke('db:addPdfDrawing', data),
    updatePdfDrawing: (data) => ipcRenderer.invoke('db:updatePdfDrawing', data),
    deleteDrawing: (id) => ipcRenderer.invoke('db:deleteDrawing', { id }),
    clearDrawingsForPage: (filePath, pageIndex) => ipcRenderer.invoke('db:clearDrawingsForPage', { filePath, pageIndex }),

    deleteFile: (filePath) => ipcRenderer.invoke('delete-file', filePath),
    zipItems: (itemPaths, zipName) => ipcRenderer.invoke('zip-items', itemPaths, zipName),
    readZipContents: (zipPath) => ipcRenderer.invoke('read-zip-contents', zipPath),
    extractZip: (zipPath, targetDir, entryPath) => ipcRenderer.invoke('extract-zip', zipPath, targetDir, entryPath),
    renameFile: (oldPath, newPath) => ipcRenderer.invoke('renameFile', oldPath, newPath),
    copyFile: (srcPath, destPath) => ipcRenderer.invoke('copy-file', srcPath, destPath),
    chmod: (options) => ipcRenderer.invoke('chmod', options),
    chown: (options) => ipcRenderer.invoke('chown', options),

    tilesConfigGet: () => ipcRenderer.invoke('tiles-config-get'),
    tilesConfigSave: (config) => ipcRenderer.invoke('tiles-config-save', config),
    tilesConfigReset: () => ipcRenderer.invoke('tiles-config-reset'),
    tilesConfigAddCustom: (tile) => ipcRenderer.invoke('tiles-config-add-custom', tile),
    tilesConfigRemoveCustom: (tileId) => ipcRenderer.invoke('tiles-config-remove-custom', tileId),

    tileJinxList: () => ipcRenderer.invoke('tile-jinx-list'),
    tileJinxRead: (filename) => ipcRenderer.invoke('tile-jinx-read', filename),
    tileJinxWrite: (filename, content) => ipcRenderer.invoke('tile-jinx-write', filename, content),
    tileJinxDelete: (filename) => ipcRenderer.invoke('tile-jinx-delete', filename),
    tileJinxReset: () => ipcRenderer.invoke('tile-jinx-reset'),
    tileJinxCompiled: (filename) => ipcRenderer.invoke('tile-jinx-compiled', filename),
    tileJinxRecompile: () => ipcRenderer.invoke('tile-jinx-recompile'),
    transformTsx: (code) => ipcRenderer.invoke('transformTsx', code),

    getProjectContext: (path) => ipcRenderer.invoke('get-project-context', path),
    saveProjectContext: (data) => ipcRenderer.invoke('save-project-context', data),
    initProjectTeam: (path) => ipcRenderer.invoke('init-project-team', path),
    getUsageStats: () => ipcRenderer.invoke('get-usage-stats'),
    getActivityData: (options) => ipcRenderer.invoke('getActivityData', options),
    getHistogramData: () => ipcRenderer.invoke('getHistogramData'),
    executeSQL: (options) => ipcRenderer.invoke('executeSQL', options),
    deleteMessage: (params) => ipcRenderer.invoke('deleteMessage', params),

    listTables: () => ipcRenderer.invoke('db:listTables'),
    getTableSchema: (args) => ipcRenderer.invoke('db:getTableSchema', args),
    exportToCSV: (data) => ipcRenderer.invoke('db:exportCSV', data),

    testDbConnection: (args) => ipcRenderer.invoke('db:testConnection', args),
    listTablesForPath: (args) => ipcRenderer.invoke('db:listTablesForPath', args),
    getTableSchemaForPath: (args) => ipcRenderer.invoke('db:getTableSchemaForPath', args),
    executeSQLForPath: (args) => ipcRenderer.invoke('db:executeSQLForPath', args),
    browseForDatabase: () => ipcRenderer.invoke('db:browseForDatabase'),
    getSupportedDbTypes: () => ipcRenderer.invoke('db:getSupportedTypes'),

    getLastUsedInDirectory: (path) => ipcRenderer.invoke('get-last-used-in-directory', path),
    getLastUsedInConversation: (conversationId) => ipcRenderer.invoke('get-last-used-in-conversation', conversationId),

    kg_getGraphData: (args) => ipcRenderer.invoke('kg:getGraphData', args),
    kg_listGenerations: () => ipcRenderer.invoke('kg:listGenerations'),
    kg_triggerProcess: (args) => ipcRenderer.invoke('kg:triggerProcess', args),
    kg_rollback: (args) => ipcRenderer.invoke('kg:rollback', args),
    kg_getNetworkStats: (args) => ipcRenderer.invoke('kg:getNetworkStats', args),
    kg_getCooccurrenceNetwork: (args) => ipcRenderer.invoke('kg:getCooccurrenceNetwork', args),
    kg_getCentralityData: (args) => ipcRenderer.invoke('kg:getCentralityData', args),
    kg_addNode: (args) => ipcRenderer.invoke('kg:addNode', args),
    kg_updateNode: (args) => ipcRenderer.invoke('kg:updateNode', args),
    kg_deleteNode: (args) => ipcRenderer.invoke('kg:deleteNode', args),
    kg_addEdge: (args) => ipcRenderer.invoke('kg:addEdge', args),
    kg_deleteEdge: (args) => ipcRenderer.invoke('kg:deleteEdge', args),
    kg_search: (args) => ipcRenderer.invoke('kg:search', args),
    kg_search_semantic: (args) => ipcRenderer.invoke('kg:search:semantic', args),
    kg_embed: (args) => ipcRenderer.invoke('kg:embed', args),
    kg_getFacts: (args) => ipcRenderer.invoke('kg:getFacts', args),
    kg_getConcepts: (args) => ipcRenderer.invoke('kg:getConcepts', args),
    kg_ingest: (args) => ipcRenderer.invoke('kg:ingest', args),
    kg_query: (args) => ipcRenderer.invoke('kg:query', args),

    kg_population_list: () => ipcRenderer.invoke('kg:population:list'),
    kg_population_create: (args) => ipcRenderer.invoke('kg:population:create', args),
    kg_population_get: (id) => ipcRenderer.invoke('kg:population:get', id),
    kg_population_delete: (id) => ipcRenderer.invoke('kg:population:delete', id),
    kg_population_evolve: (id) => ipcRenderer.invoke('kg:population:evolve', id),
    kg_individual_get: (args) => ipcRenderer.invoke('kg:individual:get', args),
    kg_individual_updateGenome: (args) => ipcRenderer.invoke('kg:individual:updateGenome', args),

    backendHealth: () => ipcRenderer.invoke('backend:health'),
    backendRestart: () => ipcRenderer.invoke('backend:restart'),

    memory_search: (args) => ipcRenderer.invoke('memory:search', args),
    memory_pending: (args) => ipcRenderer.invoke('memory:pending', args),
    memory_scope: (args) => ipcRenderer.invoke('memory:scope', args),
    memory_approve: (args) => ipcRenderer.invoke('memory:approve', args),

    knowledge_load: (args) => ipcRenderer.invoke('knowledge:load', args),
    knowledge_loadDirs: (args) => ipcRenderer.invoke('knowledge:loadDirs', args),
    knowledge_search: (args) => ipcRenderer.invoke('knowledge:search', args),
    knowledge_memories: (args) => ipcRenderer.invoke('knowledge:memories', args),
    knowledge_links: (args) => ipcRenderer.invoke('knowledge:links', args),
    knowledge_link: (args) => ipcRenderer.invoke('knowledge:link', args),
    knowledge_context: (args) => ipcRenderer.invoke('knowledge:context', args),
    knowledge_all_memories: (args) => ipcRenderer.invoke('knowledge:all_memories', args),
    knowledge_all_search: (args) => ipcRenderer.invoke('knowledge:all_search', args),
    knowledge_memory_update: (args) => ipcRenderer.invoke('knowledge:memory_update', args),
    knowledge_memory_delete: (args) => ipcRenderer.invoke('knowledge:memory_delete', args),
    knowledge_extract: (args) => ipcRenderer.invoke('knowledge:extract', args),
    knowledge_extractAndStore: (args) => ipcRenderer.invoke('knowledge:extractAndStore', args),

    logActivity: (args) => ipcRenderer.invoke('activity:log', args),
    logActivityBatch: (args) => ipcRenderer.invoke('activity:log-batch', args),
    recordVersion: (args) => ipcRenderer.invoke('versions:record', args),
    listVersions: (args) => ipcRenderer.invoke('versions:list', args),
    readVersion: (args) => ipcRenderer.invoke('versions:read', args),
    getActivities: (args) => ipcRenderer.invoke('activity:list', args),
    logAutocomplete: (args) => ipcRenderer.invoke('autocomplete:log', args),
    getAutocompleteStats: (args) => ipcRenderer.invoke('autocomplete:stats', args),
    getAutocompleteTraining: (args) => ipcRenderer.invoke('autocomplete:training', args),

    resizeTerminal: (data) => ipcRenderer.invoke('resizeTerminal', data),

        createTerminalSession: (args) => ipcRenderer.invoke('createTerminalSession', args),
    writeToTerminal: (args) => ipcRenderer.invoke('writeToTerminal', args),
    closeTerminalSession: (id) => ipcRenderer.invoke('closeTerminalSession', id),
    getTerminalCwd: (id) => ipcRenderer.invoke('getTerminalCwd', { id }),
    onTerminalData: (callback) => {
        const handler = (_, data) => callback(_, data);
        ipcRenderer.on('terminal-data', handler);
        return () => ipcRenderer.removeListener('terminal-data', handler);
    },
onTerminalClosed: (callback) => {
    const handler = (_, data) => callback(_, data);
    ipcRenderer.on('terminal-closed', handler);
    return () => ipcRenderer.removeListener('terminal-closed', handler);
},
    executeShellCommand: (args) => ipcRenderer.invoke('executeShellCommand', args),

    executeCommand: (data) => ipcRenderer.invoke('executeCommand', {
        commandstr: data.commandstr,
        current_path: data.currentPath,
        conversationId: data.conversationId,
        model: data.model,
        provider:data.provider,
        npc: data.npc,
    }),

    executeCommandStream: (data) => ipcRenderer.invoke('executeCommandStream', data),
    saveMessage: (message) => ipcRenderer.invoke('saveMessage', message),
    interruptStream: async (streamIdToInterrupt) => {
        try {
            await ipcRenderer.invoke('interruptStream', streamIdToInterrupt);
            console.log('Stream interrupted successfully');
        } catch (error) {
            console.error('Error interrupting stream:', error);
            throw error;
        }
    },
    respondToPermission: (payload) => ipcRenderer.invoke('permission:respond', payload),
    attachActiveStream: (conversationId) => ipcRenderer.invoke('attachActiveStream', conversationId),
    resumeStreamDrain: (streamId) => ipcRenderer.invoke('resumeStreamDrain', streamId),

    onStreamData: (callback) => {
        const handler = (_, data) => callback(_, data);
        ipcRenderer.on('stream-data', handler);
        return () => ipcRenderer.removeListener('stream-data', handler);
    },
    onStreamComplete: (callback) => {
        const handler = (_, data) => callback(_, data);
        ipcRenderer.on('stream-complete', handler);
        return () => ipcRenderer.removeListener('stream-complete', handler);
    },
    onStreamError: (callback) => {
        const handler = (_, data) => callback(_, data);
        ipcRenderer.on('stream-error', handler);
        return () => ipcRenderer.removeListener('stream-error', handler);
    },
    onPaneQueueDrain: null,

    getMcpServers: (currentPath) => ipcRenderer.invoke('mcp:getServers', { currentPath }),
    startMcpServer: (args) => ipcRenderer.invoke('mcp:startServer', args),
    stopMcpServer: (args) => ipcRenderer.invoke('mcp:stopServer', args),
    getMcpStatus: (args) => ipcRenderer.invoke('mcp:status', args),
    listMcpTools: (args) => ipcRenderer.invoke('mcp:listTools', args),
    addMcpIntegration: (args) => ipcRenderer.invoke('mcp:addIntegration', args),
    showOpenDialog: (options) => ipcRenderer.invoke('show-open-dialog', options),
    showSaveDialog: (options) => ipcRenderer.invoke('show-save-dialog', options),
    saveLocalFile: (filePath) => ipcRenderer.invoke('save-local-file', filePath),
    showBrowser: (args) => ipcRenderer.invoke('show-browser', args),
    hideBrowser: (args) => ipcRenderer.invoke('hide-browser', args),
    updateBrowserBounds: (args) => ipcRenderer.invoke('update-browser-bounds', args),
    getBrowserHistory: (folderPath) => ipcRenderer.invoke('get-browser-history', folderPath),
    browserAddToHistory: (data) => ipcRenderer.invoke('browser-add-to-history', data),

    getJinxesTeam: (globalPath) => ipcRenderer.invoke('get-jinxes-team', globalPath),
    getJinxesProject: async (currentPath) => {
        try {
            const response = await fetch(`${BACKEND_URL}/api/jinxes/project?currentPath=${encodeURIComponent(currentPath)}`);
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            const data = await response.json();
            return data;
        } catch (error) {
            console.error('Error loading project jinxes:', error);
            return { jinxes: [], error: error.message };
        }
    },
    saveJinx: (data) => ipcRenderer.invoke('save-jinx', data),
    ingestJinx: (data) => ipcRenderer.invoke('ingest-jinx', data),
    deleteJinx: (data) => ipcRenderer.invoke('delete-jinx', data),
    importNpcTeam: (data) => ipcRenderer.invoke('import-npc-team', data),
    getJinxesAllTeams: (currentPath) => ipcRenderer.invoke('get-jinxes-all-teams', currentPath),

    getMapsGlobal: async () => {
        try {
            const response = await fetch(`${BACKEND_URL}/api/maps/global`);
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error('Error loading global maps:', error);
            return { maps: [], error: error.message };
        }
    },
    getMapsProject: async (currentPath) => {
        try {
            const response = await fetch(`${BACKEND_URL}/api/maps/project?currentPath=${encodeURIComponent(currentPath)}`);
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error('Error loading project maps:', error);
            return { maps: [], error: error.message };
        }
    },
    saveMap: (data) => ipcRenderer.invoke('save-map', data),
    loadMap: (filePath) => ipcRenderer.invoke('load-map', filePath),

    getSqlModelsGlobal: () => ipcRenderer.invoke('getSqlModelsGlobal'),
    getSqlModelsProject: (currentPath) => ipcRenderer.invoke('getSqlModelsProject', currentPath),
    saveSqlModelGlobal: (modelData) => ipcRenderer.invoke('saveSqlModelGlobal', modelData),
    saveSqlModelProject: (args) => ipcRenderer.invoke('saveSqlModelProject', args),
    deleteSqlModelGlobal: (modelId) => ipcRenderer.invoke('deleteSqlModelGlobal', modelId),
    deleteSqlModelProject: (args) => ipcRenderer.invoke('deleteSqlModelProject', args),
    runSqlModel: (args) => ipcRenderer.invoke('runSqlModel', args),
    runAllSqlModels: (args) => ipcRenderer.invoke('runAllSqlModels', args),
    onSqlModelsRunProgress: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('sqlModels:runProgress', handler);
        return () => ipcRenderer.removeListener('sqlModels:runProgress', handler);
    },

    scanLocalModels: (provider) => ipcRenderer.invoke('scan-local-models', provider),
    getLocalModelStatus: (provider) => ipcRenderer.invoke('get-local-model-status', provider),
    startLocalProvider: (provider) => ipcRenderer.invoke('local-provider:start', provider),
    stopLocalProvider: (provider) => ipcRenderer.invoke('local-provider:stop', provider),
    uiSetHidden: (hidden) => ipcRenderer.invoke('ui:setHidden', hidden),
    scanGgufModels: (directory) => ipcRenderer.invoke('scan-gguf-models', directory),
    browseGgufFile: () => ipcRenderer.invoke('browse-gguf-file'),
    downloadHfModel: (params) => ipcRenderer.invoke('download-hf-model', params),
    searchHfModels: (params) => ipcRenderer.invoke('search-hf-models', params),
    listHfFiles: (params) => ipcRenderer.invoke('list-hf-files', params),
    downloadHfFile: (params) => ipcRenderer.invoke('download-hf-file', params),

    trackActivity: (activity) => ipcRenderer.invoke('track-activity', activity),
    getActivityAnalytics: (opts) => ipcRenderer.invoke('get-activity-analytics', opts),
    getDecisionModels: (opts) => ipcRenderer.invoke('get-decision-models', opts),
    getPredictionLogs: (opts) => ipcRenderer.invoke('get-prediction-logs', opts),
    predictActivityNow: (opts) => ipcRenderer.invoke('predict-activity-now', opts),
    getActivityPredictions: (args) => ipcRenderer.invoke('get-activity-predictions', args),
    trainActivityModel: () => ipcRenderer.invoke('train-activity-model'),
    executeActivitySuggestion: (suggestion) => ipcRenderer.invoke('execute-activity-suggestion', suggestion),
    reportOpenPanes: (panes) => ipcRenderer.send('activity-open-panes', panes),
    onActivityPredictionUpdated: (callback) => {
        const handler = (_e, payload) => callback(payload);
        ipcRenderer.on('activity-prediction-updated', handler);
        return () => ipcRenderer.removeListener('activity-prediction-updated', handler);
    },

    passwordSave: (params) => ipcRenderer.invoke('password-save', params),
    passwordGetForSite: (site) => ipcRenderer.invoke('password-get-for-site', { site }),
    passwordGet: (id) => ipcRenderer.invoke('password-get', { id }),
    passwordList: () => ipcRenderer.invoke('password-list'),
    passwordDelete: (id) => ipcRenderer.invoke('password-delete', { id }),
    passwordEncryptionStatus: () => ipcRenderer.invoke('password-encryption-status'),

    pythonEnvGet: (workspacePath) => ipcRenderer.invoke('python-env-get', { workspacePath }),
    pythonEnvSetLastKernel: (workspacePath, kernelName) => ipcRenderer.invoke('python-env-setLastKernel', { workspacePath, kernelName }),
    pythonEnvSave: (workspacePath, envConfig) => ipcRenderer.invoke('python-env-save', { workspacePath, envConfig }),
    pythonEnvDelete: (workspacePath) => ipcRenderer.invoke('python-env-delete', { workspacePath }),
    pythonEnvList: () => ipcRenderer.invoke('python-env-list'),
    pythonEnvDetect: (workspacePath) => ipcRenderer.invoke('python-env-detect', { workspacePath }),
    pythonEnvResolve: (workspacePath) => ipcRenderer.invoke('python-env-resolve', { workspacePath }),
    pythonEnvCreate: (workspacePath, venvName, pythonPath) => ipcRenderer.invoke('python-env-create', { workspacePath, venvName, pythonPath }),
    pythonEnvCheckConfigured: (workspacePath) => ipcRenderer.invoke('python-env-check-configured', { workspacePath }),
    pythonEnvListPackages: (workspacePath) => ipcRenderer.invoke('python-env-list-packages', workspacePath),
    pythonEnvInstallPackage: (workspacePath, packageName, extraArgs) => ipcRenderer.invoke('python-env-install-package', workspacePath, packageName, extraArgs),
    pythonEnvUninstallPackage: (workspacePath, packageName) => ipcRenderer.invoke('python-env-uninstall-package', workspacePath, packageName),

    profileGet: () => ipcRenderer.invoke('profile:get'),
    profileSave: (profile) => ipcRenderer.invoke('profile:save', profile),

    setupCheckNeeded: () => ipcRenderer.invoke('setup:checkNeeded'),
    setupGetBackendPythonPath: () => ipcRenderer.invoke('setup:getBackendPythonPath'),
    setupDetectPython: () => ipcRenderer.invoke('setup:detectPython'),
    setupCreateVenv: () => ipcRenderer.invoke('setup:createVenv'),
    setupInstallNpcpy: (pythonPath, extras) => ipcRenderer.invoke('setup:installNpcpy', { pythonPath, extras }),
    setupVerifyDependencies: (pythonPath) => ipcRenderer.invoke('setup:verifyDependencies', { pythonPath }),
    setupComplete: (pythonPath) => ipcRenderer.invoke('setup:complete', { pythonPath }),
    setupSkip: () => ipcRenderer.invoke('setup:skip'),
    setupReset: () => ipcRenderer.invoke('setup:reset'),
    setupRestartBackend: () => ipcRenderer.invoke('setup:restartBackend'),
    onSetupInstallProgress: (callback) => {
        const handler = (event, data) => callback(data);
        ipcRenderer.on('setup:installProgress', handler);
        return () => ipcRenderer.removeListener('setup:installProgress', handler);
    },

    backendGetStartupError: () => ipcRenderer.invoke('backend:getStartupError'),
    onBackendStartupError: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('backend:startup-error', handler);
        return () => ipcRenderer.removeListener('backend:startup-error', handler);
    },
    backendTryLocalPython: () => ipcRenderer.invoke('backend:tryLocalPython'),
    backendInstallAndStart: (args) => ipcRenderer.invoke('backend:installAndStart', args),
    startBackend: () => ipcRenderer.invoke('backend:start'),
    stopBackend: () => ipcRenderer.invoke('backend:stop'),
    restartBackend: () => ipcRenderer.invoke('backend:restart'),
    installAndStartBackend: (args) => ipcRenderer.invoke('backend:installAndStart', args),
    findLocalPython: () => ipcRenderer.invoke('backend:tryLocalPython'),
    onBackendInstallProgress: (cb) => {
        const handler = (_, data) => cb(data);
        ipcRenderer.on('backend:installProgress', handler);
        return () => ipcRenderer.removeListener('backend:installProgress', handler);
    },
    onBackendStarted: (cb) => {
        const handler = (_, data) => cb(data);
        ipcRenderer.on('backend:started', handler);
        return () => ipcRenderer.removeListener('backend:started', handler);
    },

    generativeFill: async (params) => {
    return ipcRenderer.invoke('generative-fill', params);
},
    fineTuneDiffusers: (params) => ipcRenderer.invoke('finetune-diffusers', params),
    getFineTuneStatus: (jobId) => ipcRenderer.invoke('get-finetune-status', jobId),

    fineTuneInstruction: (params) => ipcRenderer.invoke('finetune-instruction', params),
    getInstructionFineTuneStatus: (jobId) => ipcRenderer.invoke('get-instruction-finetune-status', jobId),
    getInstructionModels: (currentPath) => ipcRenderer.invoke('get-instruction-models', currentPath),

    createGeneticPopulation: (params) => ipcRenderer.invoke('genetic-create-population', params),
    evolvePopulation: (params) => ipcRenderer.invoke('genetic-evolve', params),
    getPopulation: (populationId) => ipcRenderer.invoke('genetic-get-population', populationId),
    listPopulations: () => ipcRenderer.invoke('genetic-list-populations'),
    deletePopulation: (populationId) => ipcRenderer.invoke('genetic-delete-population', populationId),
    injectIndividuals: (params) => ipcRenderer.invoke('genetic-inject', params),
    saveGeneratedImage: (blob, folderPath, filename) => ipcRenderer.invoke('save-generated-image', blob, folderPath, filename),

getFileStats: (filePath) => ipcRenderer.invoke('getFileStats', filePath),

lintFile: (opts) => ipcRenderer.invoke('lintFile', opts),

openFile: (path) => ipcRenderer.invoke('open-file', path),

writeFileBuffer: (path, uint8) => ipcRenderer.invoke('write-file-buffer', path, uint8),

compileLatex: (path, opts) => ipcRenderer.invoke('compile-latex', path, opts),

fileExists: (path) => ipcRenderer.invoke('file-exists', path),

    getNPCTeamProject: async (currentPath) => {
        if (!currentPath || typeof currentPath !== 'string') {
          throw new Error('currentPath must be a string');
        }
        return await ipcRenderer.invoke('getNPCTeamProject', currentPath);
    },

    getNPCTeamFromPath: (teamKey) => ipcRenderer.invoke('get-npc-team-from-path', teamKey),

    onBrowserShowContextMenu: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('browser-show-context-menu', handler);
        return () => ipcRenderer.removeListener('browser-show-context-menu', handler);
    },
    onBrowserContextAction: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('browser-context-action', handler);
        return () => ipcRenderer.removeListener('browser-context-action', handler);
    },
    browserGetPageContent: (args) => ipcRenderer.invoke('browser-get-page-content', args),

    getMessageAttachments: (messageId) => ipcRenderer.invoke('get-message-attachments', messageId),
    getAttachment: (attachmentId) => ipcRenderer.invoke('get-attachment', attachmentId),
    get_attachment_response: (attachmentData, conversationId) =>
        ipcRenderer.invoke('get_attachment_response', attachmentData, conversationId),

    loadGlobalSettings: () => ipcRenderer.invoke('loadGlobalSettings'),
    saveGlobalSettings: (args) => ipcRenderer.invoke('saveGlobalSettings', args),
    getGlobalSetting: (key) => ipcRenderer.invoke('getGlobalSetting', key),
    saveGlobalSetting: (key, value) => ipcRenderer.invoke('saveGlobalSetting', key, value),
    loadProjectSettings: (path) => ipcRenderer.invoke('loadProjectSettings', path),
    saveProjectSettings: (args) => ipcRenderer.invoke('saveProjectSettings', args),

    deployIncognideTeam: () => ipcRenderer.invoke('deploy-incognide-team'),

    npcTeamSyncStatus: (globalPath) => ipcRenderer.invoke('npc-team:sync-status', globalPath),
    npcTeamSyncInit: (globalPath) => ipcRenderer.invoke('npc-team:sync-init', globalPath),
    npcTeamSyncPull: (globalPath) => ipcRenderer.invoke('npc-team:sync-pull', globalPath),
    npcTeamSyncResolve: (args) => ipcRenderer.invoke('npc-team:sync-resolve', args),
    npcTeamSyncCommit: (args) => ipcRenderer.invoke('npc-team:sync-commit', args),
    npcTeamSyncDiff: (args) => ipcRenderer.invoke('npc-team:sync-diff', args),
    npcTeamCompareBundled: () => ipcRenderer.invoke('npc-team:compare-bundled'),
    npcTeamAcceptBundled: (args) => ipcRenderer.invoke('npc-team:accept-bundled', args),
    npcTeamBundledDiff: (args) => ipcRenderer.invoke('npc-team:bundled-diff', args),

    getLogsDir: () => ipcRenderer.invoke('getLogsDir'),
    readLogFile: (logType) => ipcRenderer.invoke('readLogFile', logType),

    getAvailableModels: (currentPath) => ipcRenderer.invoke('getAvailableModels', currentPath),

        detectLocalModels: () => ipcRenderer.invoke('detect-local-models'),
        checkOllamaStatus: () => ipcRenderer.invoke('ollama:checkStatus'),
    installOllama: () => ipcRenderer.invoke('ollama:install'),
    getLocalOllamaModels: () => ipcRenderer.invoke('ollama:getLocalModels'),
    pullOllamaModel: (args) => ipcRenderer.invoke('ollama:pullModel', args),
    deleteOllamaModel: (args) => ipcRenderer.invoke('ollama:deleteModel', args),

    onOllamaPullProgress: (callback) => {
        const handler = (_, progress) => callback(progress);
        ipcRenderer.on('ollama-pull-progress', handler);
        return () => ipcRenderer.removeListener('ollama-pull-progress', handler);
    },
    onOllamaPullComplete: (callback) => {
        ipcRenderer.on('ollama-pull-complete', callback);
        return () => ipcRenderer.removeListener('ollama-pull-complete', callback);
    },
    onOllamaPullError: (callback) => {
        const handler = (_, error) => callback(error);
        ipcRenderer.on('ollama-pull-error', handler);
        return () => ipcRenderer.removeListener('ollama-pull-error', handler);
    },

    onScreenshotCaptured: (callback) => {
        const wrappedCallback = (_, data) => callback(data);
        ipcRenderer.on('screenshot-captured', wrappedCallback);
        return () => ipcRenderer.removeListener('screenshot-captured', wrappedCallback);
    },

    showPromptDialog: (options) => ipcRenderer.invoke('showPromptDialog', options),
    checkServerConnection: () => ipcRenderer.invoke('checkServerConnection'),
    openExternal: (url) => ipcRenderer.send('menu-action', { action: 'openExternal', url }),

    jupyterListKernels: (args) => ipcRenderer.invoke('jupyter:listKernels', args),
    jupyterStartKernel: (args) => ipcRenderer.invoke('jupyter:startKernel', args),
    jupyterExecuteCode: (args) => ipcRenderer.invoke('jupyter:executeCode', args),
    jupyterInterruptKernel: (args) => ipcRenderer.invoke('jupyter:interruptKernel', args),
    jupyterStopKernel: (args) => ipcRenderer.invoke('jupyter:stopKernel', args),
    jupyterGetRunningKernels: () => ipcRenderer.invoke('jupyter:getRunningKernels'),
    jupyterGetVariables: (args) => ipcRenderer.invoke('jupyter:getVariables', args),
    jupyterGetDataFrame: (args) => ipcRenderer.invoke('jupyter:getDataFrame', args),
    jupyterCheckInstalled: (args) => ipcRenderer.invoke('jupyter:checkInstalled', args),
    jupyterInstall: (args) => ipcRenderer.invoke('jupyter:install', args),
    jupyterRegisterKernel: (args) => ipcRenderer.invoke('jupyter:registerKernel', args),
    jupyterInstallIpykernel: (args) => ipcRenderer.invoke('jupyter:installIpykernel', args),
    onJupyterKernelStopped: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('jupyter:kernelStopped', handler);
        return () => ipcRenderer.removeListener('jupyter:kernelStopped', handler);
    },
    onJupyterInstallProgress: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('jupyter:installProgress', handler);
        return () => ipcRenderer.removeListener('jupyter:installProgress', handler);
    },

    onZoomIn: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('zoom-in', handler);
        return () => ipcRenderer.removeListener('zoom-in', handler);
    },
    onZoomOut: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('zoom-out', handler);
        return () => ipcRenderer.removeListener('zoom-out', handler);
    },
    onZoomReset: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('zoom-reset', handler);
        return () => ipcRenderer.removeListener('zoom-reset', handler);
    },
    onPaneZoomIn: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('pane-zoom-in', handler);
        return () => ipcRenderer.removeListener('pane-zoom-in', handler);
    },
    onPaneZoomOut: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('pane-zoom-out', handler);
        return () => ipcRenderer.removeListener('pane-zoom-out', handler);
    },
    onPaneZoomReset: (callback) => {
        const handler = () => callback();
        ipcRenderer.on('pane-zoom-reset', handler);
        return () => ipcRenderer.removeListener('pane-zoom-reset', handler);
    },

    checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
    getAppVersion: () => ipcRenderer.invoke('get-app-version'),
    downloadAndInstallUpdate: (opts) => ipcRenderer.invoke('download-and-install-update', opts),
    onUpdateDownloadProgress: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('update-download-progress', handler);
        return () => ipcRenderer.removeListener('update-download-progress', handler);
    },

    customProvidersRead: () => ipcRenderer.invoke('custom-providers:read'),
    customProvidersWrite: (providers) => ipcRenderer.invoke('custom-providers:write', providers),
    getProviderModels: (opts) => ipcRenderer.invoke('get-provider-models', opts),
    teamsRead: () => ipcRenderer.invoke('teams:read'),
    teamsWrite: (teams) => ipcRenderer.invoke('teams:write', teams),
    teamsScan: (currentPath) => ipcRenderer.invoke('teams:scan', currentPath),
    teamUpdateProvider: (args) => ipcRenderer.invoke('team:update-provider', args),
    userModelsLoad: () => ipcRenderer.invoke('user-models:load'),
    userModelsUpdate: (args) => ipcRenderer.invoke('user-models:update', args),
    onTeamConfigsUpdated: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('team-configs-updated', handler);
        return () => ipcRenderer.removeListener('team-configs-updated', handler);
    },
    mcpGetServersForSidebar: (currentPath) => ipcRenderer.invoke('mcp:getServersForSidebar', currentPath),

    sshConnect: (config) => ipcRenderer.invoke('ssh:connect', config),
    sshDisconnect: (opts) => ipcRenderer.invoke('ssh:disconnect', opts),
    sshListConnections: () => ipcRenderer.invoke('ssh:list-connections'),
    sshTestConnection: (config) => ipcRenderer.invoke('ssh:test-connection', config),
    sshReadDirectory: (opts) => ipcRenderer.invoke('ssh:read-directory', opts),
    sshReadFile: (opts) => ipcRenderer.invoke('ssh:read-file', opts),
    sshWriteFile: (opts) => ipcRenderer.invoke('ssh:write-file', opts),
    sshRename: (opts) => ipcRenderer.invoke('ssh:rename', opts),
    sshMkdir: (opts) => ipcRenderer.invoke('ssh:mkdir', opts),
    sshUnlink: (opts) => ipcRenderer.invoke('ssh:unlink', opts),
    sshStat: (opts) => ipcRenderer.invoke('ssh:stat', opts),
    sshExec: (opts) => ipcRenderer.invoke('ssh:exec', opts),
    sshCreateTerminal: (opts) => ipcRenderer.invoke('ssh:create-terminal', opts),
    sshWriteTerminal: (opts) => ipcRenderer.invoke('ssh:write-terminal', opts),
    sshResizeTerminal: (opts) => ipcRenderer.invoke('ssh:resize-terminal', opts),
    sshKillTerminal: (opts) => ipcRenderer.invoke('ssh:kill-terminal', opts),
    sshReadFileBuffer: (opts) => ipcRenderer.invoke('ssh:read-file-buffer', opts),
    sshGetHome: (opts) => ipcRenderer.invoke('ssh:get-home', opts),
    onSshTerminalData: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('ssh:terminal-data', handler);
        return () => ipcRenderer.removeListener('ssh:terminal-data', handler);
    },
    onSshTerminalClosed: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('ssh:terminal-closed', handler);
        return () => ipcRenderer.removeListener('ssh:terminal-closed', handler);
    },
    onSshDisconnected: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('ssh:disconnected', handler);
        return () => ipcRenderer.removeListener('ssh:disconnected', handler);
    },

    windowControls: {
        minimize: () => ipcRenderer.send('window-minimize'),
        maximize: () => ipcRenderer.send('window-maximize'),
        close: () => ipcRenderer.send('window-close'),
        openDevTools: () => ipcRenderer.send('window-open-devtools'),
        toggleDevTools: () => ipcRenderer.send('window-toggle-devtools'),
    },
    openAccountInMain: () => ipcRenderer.invoke('open-account-in-main'),
    openManagerWindow: () => ipcRenderer.invoke('open-manager-window'),
    closeManagerWindow: () => ipcRenderer.invoke('close-manager-window'),
    windowState: {
        isMaximized: () => ipcRenderer.invoke('window-is-maximized'),
    },
    onWindowStateChange: (callback) => {
        const handler = (_, data) => callback(data);
        ipcRenderer.on('window-state-changed', handler);
        return () => ipcRenderer.removeListener('window-state-changed', handler);
    },

    menuAction: (action, url) => ipcRenderer.send('menu-action', { action, url }),

});
