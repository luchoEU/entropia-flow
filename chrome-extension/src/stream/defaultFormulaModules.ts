import { SharedFormulaModule } from './data'
import { DEFAULT_INVENTORY_FORMULA, LEGACY_INVENTORY_FORMULA, PREVIOUS_DEFAULT_INVENTORY_FORMULA, PREVIOUS_PRESENTATION_INVENTORY_FORMULA, PREVIOUS_MARKUP_INVENTORY_FORMULA } from './defaultInventoryFormula'
import { DEFAULT_TRADER_INVENTORY_MODULE, LEGACY_TRADER_FORMULA_SOURCE, PREVIOUS_TRADER_FORMULA_SOURCE, PREVIOUS_TRADER_PRESENTATION_SOURCE } from './defaultTraderInventoryModule'
import { DEFAULT_GAME_LOG_STATS_MODULE, PREVIOUS_GAME_LOG_STATS_SOURCE } from './defaultGameLogStatsModule'
import { DEFAULT_GAME_LOG_SUMMARY_MODULE } from './defaultGameLogSummaryModule'

export const DEFAULT_INVENTORY_CHANGES_HELP = [
    '# Inventory changes',
    '',
    'Declare variables at the top level. Layouts and dependent modules can access them through this module ID.',
    '',
    '## Hunter output contract',
    '',
    'Hunter requires `available: true`, `incomplete: false`, numeric `huntingDeltaNoMarkup` and `huntingDeltaWithMarkup`, and `huntingDiff` rows with numeric `key` and string `n`, `q`, `v`, and `c`. Each `auctionChanges` entry needs `historyIndex`, `timestamp`, `pedChange`, and an `items` row array.',
    '',
    'The module also provides `sessionDiff`, `deltaItems`, numeric `deltaNoMarkup` and `deltaWithMarkup`, formatted `delta`, `deltaBackColor`, `deltaWord`, and `updates`. `deltaItems` includes excluded rows.',
    '',
    'The JavaScript source defines the inventory comparison logic and reads markup settings from the inventorySettings dependency.',
    '',
    '## Layout migration',
    '',
    'To migrate the old `deltaItems` variable, add `var deltaItems = inventoryChanges.deltaItems.filter(item => !item.excluded);` to the layout JavaScript.'
].join('\n')

export const DEFAULT_INVENTORY_CHANGES_MODULE: SharedFormulaModule = {
    id: 'inventoryChanges',
    name: 'Inventory changes',
    description: 'Inventory session differences and auction activity',
    help: DEFAULT_INVENTORY_CHANGES_HELP,
    dependencies: ['inventorySettings'],
    source: DEFAULT_INVENTORY_FORMULA
}

const PREVIOUS_ACCOUNT_STATUS_MODULE: SharedFormulaModule = {
    id: 'accountStatus', name: 'Account status',
    description: 'Account refresh status and countdown from source state', dependencies: [],
    source: `var account = typeof accountStatusSource === 'object' && accountStatusSource ? accountStatusSource : null;
var accountAvatar = account && account.avatar || '';
var countdown = '';
if (account && accountAvatar && account.monitoring && ['waiting', 'connected', 'error'].indexOf(account.status) >= 0 && typeof account.nextRefreshAt === 'number' && isFinite(account.nextRefreshAt) && typeof currentTime === 'number') {
    var seconds = Math.max(0, Math.ceil((account.nextRefreshAt - currentTime) / 1000));
    var pad = function(n) { return n < 10 ? '0' + n : '' + n; };
    var hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60), remainder = seconds % 60;
    countdown = seconds === 0 ? 'Next refresh: due now' : 'Next refresh in ' + (hours > 0 ? hours + ':' + pad(minutes) + ':' + pad(remainder) : minutes + ':' + pad(remainder));
}
var statusMessage = !account ? 'Account status unavailable.' :
    account.mode === 'extension' ? (account.stickyMessage !== null ? account.stickyMessage : (account.monitoring ? 'updates ' : 'safe to refresh ') + (!account.remaining || !account.remaining.minutes && !account.remaining.seconds ? 'now' : 'in ' + (account.remaining.minutes < 10 ? '0' : '') + account.remaining.minutes + ':' + (account.remaining.seconds < 10 ? '0' : '') + account.remaining.seconds)) :
    account.status === 'signed-out' ? account.message || 'Sign in to refresh inventory.' :
    account.status === 'signing-in' ? 'Signing in…' :
    account.status === 'sign-in-required' ? account.message || 'Sign in required.' :
    account.status === 'refreshing' ? 'Refreshing inventory…' :
    account.status === 'error' ? (account.message || 'Inventory refresh failed.') + (countdown ? ' — ' + countdown : '') :
    account.status === 'paused' ? 'Monitoring paused.' :
    account.status === 'waiting' ? (account.monitoring ? countdown || 'Waiting for next refresh.' : 'Monitoring paused.') :
    account.status === 'connected' ? (account.monitoring ? countdown || 'Connected.' : 'Monitoring paused.') : account.message || 'Account status unavailable.';`
}

const AVATAR_ACCOUNT_STATUS_MODULE: SharedFormulaModule = {
    ...PREVIOUS_ACCOUNT_STATUS_MODULE,
    source: PREVIOUS_ACCOUNT_STATUS_MODULE.source.replace(
        "var accountAvatar = account && account.avatar || '';",
        "var accountAvatar = account && account.avatar || '';\nif (account && account.mode === 'extension') { accountAvatar = ''; var __history = typeof inventoryHistory !== 'undefined' && Array.isArray(inventoryHistory) ? inventoryHistory : []; for (var __i = 0; __i < __history.length; __i++) if (__history[__i] && __history[__i].avatarName) { accountAvatar = __history[__i].avatarName; break; } }"
    )
}

export const DEFAULT_ACCOUNT_STATUS_MODULE: SharedFormulaModule = {
    ...AVATAR_ACCOUNT_STATUS_MODULE,
    source: AVATAR_ACCOUNT_STATUS_MODULE.source.replace(
        "var statusMessage = !account ?",
        "var __remaining = null; if (account && typeof account.nextRefreshAt === 'number' && typeof currentTime === 'number') { var __ms = account.nextRefreshAt - currentTime; __remaining = { minutes: Math.floor(__ms / 60000), seconds: Math.floor((__ms / 1000) % 60) }; }\nvar statusMessage = !account ?"
    ).replace(/account\.remaining/g, '__remaining')
}

export const DEFAULT_CURRENT_INVENTORY_MODULE: SharedFormulaModule = {
    id: 'currentInventory', name: 'Current inventory',
    description: 'Latest inventory snapshot and normalized item rows', dependencies: [],
    source: `var __history = typeof inventoryHistory === 'undefined' || !Array.isArray(inventoryHistory) ? [] : inventoryHistory;
var __snapshot = null;
for (var __index = __history.length - 1; __index >= 0; __index--) {
    if (__history[__index] && typeof __history[__index].log === 'undefined' && Array.isArray(__history[__index].itemlist)) { __snapshot = __history[__index]; break; }
}

var inventoryAvailable = !!__snapshot;
var snapshotTime = __snapshot && __snapshot.meta ? __snapshot.meta.date : null;
var snapshotAvatar = __snapshot && __snapshot.avatarName || '';
var itemRows = __snapshot ? __snapshot.itemlist.map(function(item) { return { name: item.n, quantity: Number(item.q), value: Number(item.v), container: item.c }; }) : [];`
}

const PREVIOUS_GAME_LOG_EVENTS_MODULE: SharedFormulaModule = {
    id: 'gameLogEvents', name: 'Game-log events',
    description: 'Global, trade, event and enhancer records from parsed game-log events', dependencies: [],
    source: `var __source = typeof gameLogSource === 'object' && gameLogSource ? gameLogSource : null;
var __checkpoint = __source && __source.checkpoint || {};
var __events = __source && Array.isArray(__source.events) ? __source.events : [];
var sourceAvailable = !!__source;
var globalEvents = Array.isArray(__checkpoint.global) ? __checkpoint.global.slice() : [];
var tradeEvents = Array.isArray(__checkpoint.trade) ? __checkpoint.trade.slice() : [];
var systemEvents = Array.isArray(__checkpoint.event) ? __checkpoint.event.slice() : [];
var brokenEnhancers = Array.isArray(__checkpoint.enhancerBroken) ? __checkpoint.enhancerBroken.slice() : [];
for (var __i = 0; __i < __events.length; __i++) {
    var __data = __events[__i].data || {};
    if (__data.global) { globalEvents.unshift(__data.global); if (globalEvents.length > 1000) globalEvents.length = 1000; }
    if (__data.event) { systemEvents.unshift(__data.event); if (systemEvents.length > 1000) systemEvents.length = 1000; }
    if (__data.enhancerBroken) brokenEnhancers.unshift(__data.enhancerBroken);
    if (__data.trade) {
        var __trade = __data.trade;
        tradeEvents = tradeEvents.filter(function(item) { return item.player !== __trade.player || item.message !== __trade.message; });
        tradeEvents.unshift(__trade); if (tradeEvents.length > 1000) tradeEvents.length = 1000;
    }
}`
}

export const DEFAULT_GAME_LOG_EVENTS_MODULE: SharedFormulaModule = {
    ...PREVIOUS_GAME_LOG_EVENTS_MODULE,
    source: PREVIOUS_GAME_LOG_EVENTS_MODULE.source + `\nvar recentLines = __events.slice(Math.max(0, __events.length - 1000)).reverse().concat(Array.isArray(__checkpoint.raw) ? __checkpoint.raw.slice(0, Math.max(0, 1000 - __events.length)) : []);`
}

/** Native equivalent of the unchanged event-category formula for verified plain data. */
export function* replayBundledGameLogEvents(source: any) {
    const checkpoint = source?.checkpoint || {}
    const events = Array.isArray(source?.events) ? source.events : []
    const globalEvents = Array.isArray(checkpoint.global) ? checkpoint.global.slice() : []
    let tradeEvents = Array.isArray(checkpoint.trade) ? checkpoint.trade.slice() : []
    const systemEvents = Array.isArray(checkpoint.event) ? checkpoint.event.slice() : []
    const brokenEnhancers = Array.isArray(checkpoint.enhancerBroken) ? checkpoint.enhancerBroken.slice() : []
    for (let index = 0; index < events.length; index++) {
        const event = events[index]
        const data = event.data || {}
        if (data.global) { globalEvents.unshift(data.global); if (globalEvents.length > 1000) globalEvents.length = 1000 }
        if (data.event) { systemEvents.unshift(data.event); if (systemEvents.length > 1000) systemEvents.length = 1000 }
        if (data.enhancerBroken) brokenEnhancers.unshift(data.enhancerBroken)
        if (data.trade) {
            const trade = data.trade
            tradeEvents = tradeEvents.filter((item: any) => item.player !== trade.player || item.message !== trade.message)
            tradeEvents.unshift(trade); if (tradeEvents.length > 1000) tradeEvents.length = 1000
        }
        if ((index + 1) % 256 === 0) yield
    }
    const recentLines = events.slice(Math.max(0, events.length - 1000)).reverse().concat(Array.isArray(checkpoint.raw) ? checkpoint.raw.slice(0, Math.max(0, 1000 - events.length)) : [])
    return { sourceAvailable: !!source, globalEvents, tradeEvents, systemEvents, brokenEnhancers, recentLines }
}

export function calculateBundledGameLogEvents(source: any) {
    const replay = replayBundledGameLogEvents(source)
    let result = replay.next()
    while (!result.done) result = replay.next()
    return result.value
}

export const DEFAULT_OVERLAY_APPEARANCE_MODULE: SharedFormulaModule = {
    id: 'overlayAppearance', name: 'Overlay appearance', description: 'Background darkness and matching logo for the current overlay', dependencies: [],
    source: `var __type = typeof overlayBackgroundType === 'number' ? overlayBackgroundType : null;
var __dark = [1, 2, 3, 4, 5, 7].indexOf(__type) >= 0;
var __images = typeof img === 'object' && img ? img : {};
var output = { backDark: __dark, logoUrl: (__dark ? __images.logoWhite : __images.logoBlack) || '' };`
}

export const DEFAULT_LAYOUT_NAVIGATION_MODULE: SharedFormulaModule = {
    id: 'layoutNavigation', name: 'Layout navigation',
    description: 'Layout, role, favorite, trash and host navigation data', dependencies: [],
    source: `if (typeof layoutSourcesError === 'string' && layoutSourcesError) throw new Error(layoutSourcesError);
var __source = typeof layoutSources === 'object' && layoutSources ? layoutSources : {};
var __definitions = __source.definitions && typeof __source.definitions === 'object' ? __source.definitions : {};
var __deleted = __source.trash && typeof __source.trash === 'object' ? __source.trash : {};
var __clients = Array.isArray(__source.clientLayouts) ? __source.clientLayouts : [];
var __layouts = Object.keys(__definitions).map(function(id) { var item = __definitions[id]; return { id: id, name: item.name, author: item.author || '', description: item.description || '', roles: item.roles || [], readonly: !!item.readonly }; });
__clients.forEach(function(item) { if (!Object.prototype.hasOwnProperty.call(__definitions, item.id)) __layouts.push(item); });
var __roles = [];
(Array.isArray(__source.roles) ? __source.roles : []).concat(['pilot','design','tools']).forEach(function(role) { if (__roles.indexOf(role) < 0) __roles.push(role); });
var output = { layouts: __layouts, trash: Object.keys(__deleted).map(function(id) { var item = __deleted[id]; return { id: id, name: item.name, author: item.author || '' }; }), roles: __roles, favorites: __source.favorites ? JSON.parse(JSON.stringify(__source.favorites)) : {}, canManage: !!__source.canManage };`
}

/** Restrict the native projection to the ordinary source shapes it mirrors. */
export function isBundledLayoutNavigationInput(source: any): boolean {
    if (!source || typeof source !== 'object' || !source.definitions || typeof source.definitions !== 'object' || Array.isArray(source.definitions) || !source.trash || typeof source.trash !== 'object' || Array.isArray(source.trash)) return false
    const stringArray = (value: any) => Array.isArray(value) && value.every(item => typeof item === 'string')
    const optionalString = (value: any) => value === undefined || value === null || typeof value === 'string'
    const definition = (item: any) => item && typeof item === 'object' && typeof item.name === 'string' && optionalString(item.author) && optionalString(item.description) && (item.roles == null || stringArray(item.roles)) && (item.readonly == null || typeof item.readonly === 'boolean')
    if (!Object.values(source.definitions).every(definition) || !Object.values(source.trash).every(definition)) return false
    if (!Array.isArray(source.clientLayouts) || !source.clientLayouts.every((item: any) => definition(item) && typeof item.id === 'string')) return false
    if (!stringArray(source.roles) || !source.favorites || typeof source.favorites !== 'object' || Array.isArray(source.favorites) || !Object.values(source.favorites).every(stringArray)) return false
    return typeof source.canManage === 'boolean'
}

/** Native equivalent of the unchanged navigation formula for validated input. */
export function calculateBundledLayoutNavigation(source: any) {
    const definitions = source?.definitions && typeof source.definitions === 'object' ? source.definitions : {}
    const deleted = source?.trash && typeof source.trash === 'object' ? source.trash : {}
    const clients = Array.isArray(source?.clientLayouts) ? source.clientLayouts : []
    const layouts = Object.keys(definitions).map(id => { const item = definitions[id]; return { id, name: item.name, author: item.author || '', description: item.description || '', roles: item.roles || [], readonly: !!item.readonly } })
    for (const item of clients) if (!Object.prototype.hasOwnProperty.call(definitions, item.id)) layouts.push(item)
    const roles = Array.from(new Set([...(Array.isArray(source?.roles) ? source.roles : []), 'pilot', 'design', 'tools']))
    const trash = Object.keys(deleted).map(id => { const item = deleted[id]; return { id, name: item.name, author: item.author || '' } })
    return { layouts, trash, roles, favorites: source?.favorites ? JSON.parse(JSON.stringify(source.favorites)) : {}, canManage: !!source?.canManage }
}

export const DEFAULT_INVENTORY_SETTINGS_MODULE: SharedFormulaModule = {
    id: 'inventorySettings', name: 'Inventory settings',
    description: 'Inventory markup and refinement settings', dependencies: [],
    source: `var __metadata = typeof traderItemMetadata === 'object' && traderItemMetadata ? traderItemMetadata : {};
var markupSettings = {};
Object.keys(__metadata).forEach(function(name) {
    var item = __metadata[name] || {}, markup = {};
    if (item.markup && typeof item.markup === 'object') Object.keys(item.markup).forEach(function(key) { markup[key] = item.markup[key]; });
    if (item.refined && typeof item.refined.kValue !== 'undefined') markup.kValue = item.refined.kValue;
    markupSettings[name] = markup;
});`
}

export const DEFAULT_LAYOUT_VERSIONS_MODULE: SharedFormulaModule = {
    id: 'layoutVersions', name: 'Layout versions',
    description: 'Compare saved layout definition snapshots', dependencies: [],
    source: `var __source = typeof layoutVersionSource === 'object' && layoutVersionSource ? layoutVersionSource : {};
var output = { error: 'Open this comparison from Customization chat to select a layout.', versions: [], changes: [] };
if (__source.error) output.error = __source.error;
else if (__source.target) {
    var __layout = __source.layout;
    if (!__layout) output.error = 'This layout is no longer available. Choose another layout.';
    else {
        var __fields = ['name', 'description', 'author', 'roles', 'dependencies', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'images', 'resizeMode', 'purpose'];
        var __history = __source.history || {}, __undo = __history.undo || [], __redo = __history.redo || [];
        var __snapshots = __undo.concat([__layout], __redo.slice().reverse()).map(function(item) {
            var result = {}; __fields.forEach(function(key) { result[key] = key === 'resizeMode' ? (item[key] == null ? 'scale' : item[key]) : key === 'purpose' ? (item[key] == null ? 'normal' : item[key]) : item[key]; }); return result;
        });
        var __seen = {}, __versions = __snapshots.map(function(snapshot, index) {
            var text = JSON.stringify(snapshot), hash = 2166136261;
            for (var i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = ((hash & 65535) * 16777619 + ((hash >>> 16) * 16777619 << 16)) | 0; }
            var base = (hash >>> 0).toString(36), occurrence = __seen[base] || 0; __seen[base] = occurrence + 1;
            return { id: base + '-' + occurrence, label: 'Version ' + (index + 1), snapshot: snapshot };
        });
        var __clone = __source.cloned ? { id: 'cloned', label: 'Cloned', snapshot: {} } : null;
        if (__clone) __fields.forEach(function(key) { var item = __source.cloned; __clone.snapshot[key] = key === 'name' || key === 'author' ? __layout[key] : key === 'resizeMode' ? (item[key] == null ? 'scale' : item[key]) : key === 'purpose' ? (item[key] == null ? 'normal' : item[key]) : item[key]; });
        var __firstVersions = (__clone ? [__clone] : []).concat(__versions.filter(function(v, index) { return index !== __undo.length; }));
        var __first = typeof __source.first === 'string' ? __source.first : '', __second = typeof __source.second === 'string' ? __source.second : '';
        var __a = __firstVersions.filter(function(v) { return v.id === __first; })[0] || (__undo.length > 0 ? __versions[__undo.length - 1] : __clone || __firstVersions[0]);
        var __b = __versions.filter(function(v) { return v.id === __second; })[0] || __versions[__undo.length];
        var __changes = [];
        function __display(value) { return typeof value === 'undefined' ? '(not set)' : typeof value === 'string' ? value : JSON.stringify(value, null, 2); }
        (__a ? __fields : []).forEach(function(field) {
            var before = __a.snapshot[field], after = __b.snapshot[field];
            if (JSON.stringify(before) === JSON.stringify(after)) return;
            var lines = [];
            if (field === 'images') {
                var oldImages = [], newImages = [], names = [];
                function collect(images, list) { (Array.isArray(images) ? images : []).forEach(function(image) { if (image && typeof image.name === 'string') { var index = names.indexOf(image.name); if (index < 0) { index = names.length; names.push(image.name); } list[index] = image; } }); }
                collect(before, oldImages); collect(after, newImages);
                names.forEach(function(name, index) { var oldImage = oldImages[index], newImage = newImages[index]; if (JSON.stringify(oldImage) !== JSON.stringify(newImage)) { var kind = oldImage && newImage ? 'changed' : oldImage ? 'removed' : 'added'; lines.push({ kind: kind, text: name + ': ' + kind }); } });
            } else {
                var oldLines = __display(before).split('\\n'), newLines = __display(after).split('\\n'), table = [];
                var i, j; if (oldLines.length * newLines.length <= 1000000) { for (i = 0; i <= oldLines.length; i++) { table[i] = []; for (j = 0; j <= newLines.length; j++) table[i][j] = 0; } }
                for (i = oldLines.length - 1; table.length && i >= 0; i--) for (j = newLines.length - 1; j >= 0; j--) table[i][j] = oldLines[i] === newLines[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
                i = 0; j = 0; while (i < oldLines.length || j < newLines.length) {
                    if (table.length && i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) { lines.push({ kind: 'same', text: '  ' + oldLines[i++] }); j++; }
                    else if (i < oldLines.length && (j === newLines.length || !table.length || table[i + 1][j] >= table[i][j + 1])) lines.push({ kind: 'removed', text: '− ' + oldLines[i++] });
                    else lines.push({ kind: 'added', text: '+ ' + newLines[j++] });
                }
            }
            __changes.push({ field: field, lines: lines });
        });
        output = { targetName: __layout.name, versions: __versions.map(function(v) { return { id: v.id, label: v.label, first: !!__a && v.id === __a.id, second: v.id === __b.id }; }), firstVersions: __firstVersions.map(function(v) { return { id: v.id, label: v.label, first: !!__a && v.id === __a.id }; }), changes: __changes, changed: !!__first && __first !== (__a && __a.id) || !!__second && __second !== __b.id, empty: !__a, same: !!__a && __changes.length === 0 };
    }
}`
}

export const DEFAULT_HUNTER_ITEMS_MODULE: SharedFormulaModule = {
    id: 'hunterItems', name: 'Hunter items', description: 'Selected Hunter inventory module output and error', dependencies: [],
    source: `var __hunterId = typeof hunterInventoryModuleId === 'string' && hunterInventoryModuleId ? hunterInventoryModuleId : 'inventoryChanges';
var __outputs = typeof sharedModuleOutputs === 'object' && sharedModuleOutputs ? sharedModuleOutputs : {};
var __errors = typeof sharedModuleErrors === 'object' && sharedModuleErrors ? sharedModuleErrors : {};
var selectedOutput = Object.prototype.hasOwnProperty.call(__outputs, __hunterId) ? __outputs[__hunterId] : null;
var selectedError = __errors[__hunterId] || (selectedOutput === null ? 'Inventory changes module is missing or disabled. Restore or enable it in Stream.' : '');`
}

export const DEFAULT_VARIABLES_CATALOG_MODULE: SharedFormulaModule = {
    id: 'variablesCatalog', name: 'Variables catalog', description: 'Source variables, metadata and display rows', dependencies: [],
    source: `var __records = typeof streamSourceRecords === 'object' && streamSourceRecords ? streamSourceRecords : null;
var available = !!__records;
var values = __records && __records.values || {};
var metadata = __records && __records.metadata || {};
var rows = Object.keys(values).sort(function(a, b) { return a.localeCompare(b); }).map(function(name) { var value = values[name]; var text = typeof value === 'string' ? value : JSON.stringify(value); return { name: name, value: typeof text === 'undefined' ? '' : text }; });`
}

export const DEFAULT_CRAFTER_STATUS_MODULE: SharedFormulaModule = {
    id: 'crafterStatus', name: 'Crafter status', description: 'Crafter source availability message', dependencies: [],
    source: `var __attempted = typeof crafterSourceAttempted !== 'undefined' && crafterSourceAttempted;
var sourceError = !__attempted ? '' : typeof crafterSourceLoadFailed !== 'undefined' && crafterSourceLoadFailed ? 'Crafter data could not be loaded.' : typeof crafterSource !== 'undefined' && crafterSource ? '' : typeof streamSourceMode !== 'undefined' && streamSourceMode === 'standalone' ? 'No cached Crafter data. Load the blueprint catalog to begin.' : 'Crafter data is unavailable. Open the extension to load it.';`
}

/** Initialize older installations once; an explicit empty list means modules were deleted. */
export function initialSharedModules(modules?: SharedFormulaModule[]): SharedFormulaModule[] {
    if (!modules) return [{ ...DEFAULT_INVENTORY_CHANGES_MODULE, dependencies: ['inventorySettings'] }, { ...DEFAULT_TRADER_INVENTORY_MODULE, dependencies: [] }, { ...DEFAULT_ACCOUNT_STATUS_MODULE, dependencies: [] }, { ...DEFAULT_CURRENT_INVENTORY_MODULE, dependencies: [] }, { ...DEFAULT_INVENTORY_SETTINGS_MODULE, dependencies: [] }, { ...DEFAULT_GAME_LOG_EVENTS_MODULE, dependencies: [] }, { ...DEFAULT_GAME_LOG_STATS_MODULE, dependencies: [] }, { ...DEFAULT_GAME_LOG_SUMMARY_MODULE, dependencies: [] }, { ...DEFAULT_LAYOUT_NAVIGATION_MODULE, dependencies: [] }, { ...DEFAULT_OVERLAY_APPEARANCE_MODULE, dependencies: [] }, { ...DEFAULT_LAYOUT_VERSIONS_MODULE, dependencies: [] }, { ...DEFAULT_HUNTER_ITEMS_MODULE, dependencies: [] }, { ...DEFAULT_VARIABLES_CATALOG_MODULE, dependencies: [] }, { ...DEFAULT_CRAFTER_STATUS_MODULE, dependencies: [] }]
    const oldSource = `// Edit this module to change the shared inventory results.\n// The helper follows the History page's inventory comparison rules.\nvar output = inventorySessionChanges(inventoryHistory, inventorySessionBoundary, inventorySessionSettings, inventoryMarkups);`
    const previousHelp = DEFAULT_INVENTORY_CHANGES_HELP.replace(
        'Declare variables at the top level. Layouts and dependent modules can access them through this module ID.',
        'Set `output` to an object. Layouts and dependent modules can access its properties through this module ID.'
    )
    const oldHelp = previousHelp.replace(
        'The JavaScript source defines the inventory comparison logic and reads markup settings from the inventorySettings dependency.',
        'The `inventoryUpdateComparisons(inventoryHistory, inventorySessionBoundary)` helper returns per-update hunting rows, auction entries, and an incomplete-history flag.'
    )
    return modules.map(module => module.id === 'gameLogStats' && module.source === PREVIOUS_GAME_LOG_STATS_SOURCE
        ? { ...module, source: DEFAULT_GAME_LOG_STATS_MODULE.source }
        : module.id === 'gameLogEvents' && module.source === PREVIOUS_GAME_LOG_EVENTS_MODULE.source
        ? { ...module, source: DEFAULT_GAME_LOG_EVENTS_MODULE.source }
        : module.id === 'accountStatus' && (module.source === PREVIOUS_ACCOUNT_STATUS_MODULE.source || module.source === AVATAR_ACCOUNT_STATUS_MODULE.source)
        ? { ...module, source: DEFAULT_ACCOUNT_STATUS_MODULE.source }
        : module.id === 'traderInventory' && (module.source === LEGACY_TRADER_FORMULA_SOURCE || module.source === PREVIOUS_TRADER_FORMULA_SOURCE || module.source === PREVIOUS_TRADER_PRESENTATION_SOURCE)
        ? { ...module, source: DEFAULT_TRADER_INVENTORY_MODULE.source }
        : module.source === oldSource || module.source === LEGACY_INVENTORY_FORMULA || module.source === PREVIOUS_DEFAULT_INVENTORY_FORMULA || module.source === PREVIOUS_PRESENTATION_INVENTORY_FORMULA || module.source === PREVIOUS_MARKUP_INVENTORY_FORMULA ? { ...module, source: DEFAULT_INVENTORY_FORMULA, dependencies: (module.dependencies ?? []).includes('inventorySettings') ? module.dependencies : [...(module.dependencies ?? []), 'inventorySettings'],
        ...((module.help === oldHelp || module.help === previousHelp) ? { help: DEFAULT_INVENTORY_CHANGES_HELP } : {}) } : module)
}

/** Install the account module once without replacing user content or restoring deletions. */
export function initializeAccountStatusModule(stream: { modules?: SharedFormulaModule[]; accountStatusModuleInitialized?: boolean }): boolean {
    if (stream.accountStatusModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_ACCOUNT_STATUS_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_ACCOUNT_STATUS_MODULE, dependencies: [] }]
    stream.accountStatusModuleInitialized = true
    return true
}

export function initializeCurrentInventoryModule(stream: { modules?: SharedFormulaModule[]; currentInventoryModuleInitialized?: boolean }): boolean {
    if (stream.currentInventoryModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_CURRENT_INVENTORY_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_CURRENT_INVENTORY_MODULE, dependencies: [] }]
    stream.currentInventoryModuleInitialized = true
    return true
}

export function initializeInventorySettingsModule(stream: { modules?: SharedFormulaModule[]; inventorySettingsModuleInitialized?: boolean }): boolean {
    if (stream.inventorySettingsModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_INVENTORY_SETTINGS_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_INVENTORY_SETTINGS_MODULE, dependencies: [] }]
    stream.inventorySettingsModuleInitialized = true
    return true
}

export function initializeGameLogEventsModule(stream: { modules?: SharedFormulaModule[]; gameLogEventsModuleInitialized?: boolean }): boolean {
    if (stream.gameLogEventsModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_GAME_LOG_EVENTS_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_GAME_LOG_EVENTS_MODULE, dependencies: [] }]
    stream.gameLogEventsModuleInitialized = true
    return true
}

export function initializeGameLogStatsModule(stream: { modules?: SharedFormulaModule[]; gameLogStatsModuleInitialized?: boolean }): boolean {
    if (stream.gameLogStatsModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_GAME_LOG_STATS_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_GAME_LOG_STATS_MODULE, dependencies: [] }]
    stream.gameLogStatsModuleInitialized = true
    return true
}

export function initializeGameLogSummaryModule(stream: { modules?: SharedFormulaModule[]; gameLogSummaryModuleInitialized?: boolean }): boolean {
    if (stream.gameLogSummaryModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_GAME_LOG_SUMMARY_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_GAME_LOG_SUMMARY_MODULE, dependencies: [] }]
    stream.gameLogSummaryModuleInitialized = true
    return true
}

export function initializeLayoutNavigationModule(stream: { modules?: SharedFormulaModule[]; layoutNavigationModuleInitialized?: boolean }): boolean {
    if (stream.layoutNavigationModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_LAYOUT_NAVIGATION_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_LAYOUT_NAVIGATION_MODULE, dependencies: [] }]
    stream.layoutNavigationModuleInitialized = true
    return true
}

export function initializeOverlayAppearanceModule(stream: { modules?: SharedFormulaModule[]; overlayAppearanceModuleInitialized?: boolean }): boolean {
    if (stream.overlayAppearanceModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_OVERLAY_APPEARANCE_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_OVERLAY_APPEARANCE_MODULE, dependencies: [] }]
    stream.overlayAppearanceModuleInitialized = true
    return true
}

const PREVIOUS_LAYOUT_VERSIONS_SOURCE = `var __source = typeof layoutVersionSource === 'object' && layoutVersionSource ? layoutVersionSource : {};
var output = { error: 'Open this comparison from Customization chat to select a layout.', versions: [], changes: [] };
if (__source.error) output.error = __source.error;
else if (__source.target) {
    var __layout = __source.layout;
    if (!__layout) output.error = 'This layout is no longer available. Choose another layout.';
    else {
        var __fields = ['name', 'description', 'author', 'roles', 'dependencies', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'images', 'resizeMode', 'purpose'];
        var __history = __source.history || {}, __undo = __history.undo || [], __redo = __history.redo || [];
        var __snapshots = __undo.concat([__layout], __redo.slice().reverse()).map(function(item) {
            var result = {}; __fields.forEach(function(key) { result[key] = key === 'resizeMode' ? (item[key] == null ? 'scale' : item[key]) : key === 'purpose' ? (item[key] == null ? 'normal' : item[key]) : item[key]; }); return result;
        });
        var __seen = {}, __versions = __snapshots.map(function(snapshot, index) {
            var text = JSON.stringify(snapshot), hash = 2166136261;
            for (var i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = ((hash & 65535) * 16777619 + ((hash >>> 16) * 16777619 << 16)) | 0; }
            var base = (hash >>> 0).toString(36), occurrence = __seen[base] || 0; __seen[base] = occurrence + 1;
            return { id: base + '-' + occurrence, label: 'Version ' + (index + 1), snapshot: snapshot };
        });
        var __first = typeof __source.first === 'string' ? __source.first : '', __second = typeof __source.second === 'string' ? __source.second : '';
        var __a = __versions.filter(function(v) { return v.id === __first; })[0] || __versions[Math.max(0, __undo.length - 1)];
        var __b = __versions.filter(function(v) { return v.id === __second; })[0] || __versions[__undo.length];
        var __changes = [];
        function __display(value) { return typeof value === 'undefined' ? '(not set)' : typeof value === 'string' ? value : JSON.stringify(value, null, 2); }
        __fields.forEach(function(field) {
            var before = __a.snapshot[field], after = __b.snapshot[field];
            if (JSON.stringify(before) === JSON.stringify(after)) return;
            var lines = [];
            if (field === 'images') {
                var oldImages = [], newImages = [], names = [];
                function collect(images, list) { (Array.isArray(images) ? images : []).forEach(function(image) { if (image && typeof image.name === 'string') { var index = names.indexOf(image.name); if (index < 0) { index = names.length; names.push(image.name); } list[index] = image; } }); }
                collect(before, oldImages); collect(after, newImages);
                names.forEach(function(name, index) { var oldImage = oldImages[index], newImage = newImages[index]; if (JSON.stringify(oldImage) !== JSON.stringify(newImage)) { var kind = oldImage && newImage ? 'changed' : oldImage ? 'removed' : 'added'; lines.push({ kind: kind, text: name + ': ' + kind }); } });
            } else {
                var oldLines = __display(before).split('\\n'), newLines = __display(after).split('\\n'), table = [];
                var i, j; if (oldLines.length * newLines.length <= 1000000) { for (i = 0; i <= oldLines.length; i++) { table[i] = []; for (j = 0; j <= newLines.length; j++) table[i][j] = 0; } }
                for (i = oldLines.length - 1; table.length && i >= 0; i--) for (j = newLines.length - 1; j >= 0; j--) table[i][j] = oldLines[i] === newLines[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
                i = 0; j = 0; while (i < oldLines.length || j < newLines.length) {
                    if (table.length && i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) { lines.push({ kind: 'same', text: '  ' + oldLines[i++] }); j++; }
                    else if (i < oldLines.length && (j === newLines.length || !table.length || table[i + 1][j] >= table[i][j + 1])) lines.push({ kind: 'removed', text: '− ' + oldLines[i++] });
                    else lines.push({ kind: 'added', text: '+ ' + newLines[j++] });
                }
            }
            __changes.push({ field: field, lines: lines });
        });
        output = { targetName: __layout.name, versions: __versions.map(function(v) { return { id: v.id, label: v.label, first: v.id === __a.id, second: v.id === __b.id }; }), changes: __changes, changed: !!__first && __first !== __a.id || !!__second && __second !== __b.id, same: __changes.length === 0 };
    }
}`;

export function initializeLayoutVersionsModule(stream: { modules?: SharedFormulaModule[]; layoutVersionsModuleInitialized?: boolean }): boolean {
    const previous = stream.modules?.find(module => module.id === 'layoutVersions' && module.source === PREVIOUS_LAYOUT_VERSIONS_SOURCE);
    if (previous) { previous.source = DEFAULT_LAYOUT_VERSIONS_MODULE.source; return true; }
    if (stream.layoutVersionsModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_LAYOUT_VERSIONS_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_LAYOUT_VERSIONS_MODULE, dependencies: [] }]
    stream.layoutVersionsModuleInitialized = true
    return true
}

export function initializeHunterItemsModule(stream: { modules?: SharedFormulaModule[]; hunterItemsModuleInitialized?: boolean }): boolean {
    if (stream.hunterItemsModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_HUNTER_ITEMS_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_HUNTER_ITEMS_MODULE, dependencies: [] }]
    stream.hunterItemsModuleInitialized = true
    return true
}

export function initializeVariablesCatalogModule(stream: { modules?: SharedFormulaModule[]; variablesCatalogModuleInitialized?: boolean }): boolean {
    if (stream.variablesCatalogModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_VARIABLES_CATALOG_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_VARIABLES_CATALOG_MODULE, dependencies: [] }]
    stream.variablesCatalogModuleInitialized = true
    return true
}

export function initializeCrafterStatusModule(stream: { modules?: SharedFormulaModule[]; crafterStatusModuleInitialized?: boolean }): boolean {
    if (stream.crafterStatusModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_CRAFTER_STATUS_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_CRAFTER_STATUS_MODULE, dependencies: [] }]
    stream.crafterStatusModuleInitialized = true
    return true
}

/** Install the new default once without replacing user modules or undoing deletions. */
export function initializeTraderModule(stream: { modules?: SharedFormulaModule[]; traderModuleInitialized?: boolean }): boolean {
    if (stream.traderModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_TRADER_INVENTORY_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_TRADER_INVENTORY_MODULE, dependencies: [] }]
    stream.traderModuleInitialized = true
    return true
}
