import type { SharedFormulaModule } from './data'

/** Native equivalent of the stable editable formula below. */
export function calculateBundledTrader(inventoryHistory: any, traderSource: any, traderItemMetadata: any, inventorySourceError: any, traderSourceError: any, streamSourceMode?: any, traderSourceAttempted?: any): any {
var available = false;
var error = '';
var auction = [];
var owned: any[] = [];
var favorites = [];
var history = typeof inventoryHistory === 'undefined' ? [] : inventoryHistory;
var source = typeof traderSource === 'undefined' ? null : traderSource;
var metadata = typeof traderItemMetadata === 'undefined' ? {} : traderItemMetadata;
var snapshot = null;
if (Array.isArray(history)) for (var i = history.length - 1; i >= 0; i--) {
    if (history[i] && history[i].log === undefined && Array.isArray(history[i].itemlist)) { snapshot = history[i]; break; }
}
var sourceError = traderSourceAttempted && (!source || !Array.isArray(source.favorites)) ? (streamSourceMode === 'extension' ? 'Trader favorites are unavailable. Open the Trader dashboard in the extension and try again.' : 'Trader favorites could not be loaded. Retry the client stream.') : '';
if (!snapshot) error = typeof inventorySourceError === 'string' && inventorySourceError ? inventorySourceError : streamSourceMode === 'standalone' ? 'No inventory is available. Sign in and refresh inventory in client Settings.' : streamSourceMode === 'extension' || streamSourceMode === null ? 'No inventory is available. Connect the extension and refresh the items page.' : 'No inventory is available. Refresh inventory and retry.';
else if (!source || !Array.isArray(source.favorites)) error = typeof traderSourceError === 'string' && traderSourceError ? traderSourceError : sourceError || 'Trader favorites are unavailable.';
else {
    favorites = source.favorites.slice();
    var options = source.options || {};
    var hidden = source.hidden || {};
    var hiddenNames = hidden.name || [], hiddenContainers = hidden.container || [];
    var filtered = [], auctionNames = [];
    for (var j = 0; j < snapshot.itemlist.length; j++) {
        var item = snapshot.itemlist[j];
        if (item.c === 'AUCTION') auction.push(item);
        if (hidden.show || (hiddenNames.indexOf(item.n) < 0 && hiddenContainers.indexOf(item.c) < 0 && !(Number(item.v) <= Number(hidden.value)))) filtered.push(item);
    }
    for (var j = 0; j < filtered.length; j++) if (filtered[j].c === 'AUCTION') auctionNames.push(filtered[j].n);
    function join(items: any[]) {
        var result: any[] = [], names: Record<string, number> = {};
        for (var k = 0; k < items.length; k++) {
            var row = items[k], key = '$' + row.n;
            if (names[key] === undefined) { names[key] = result.length; result.push({ id: row.id, n: row.n, q: '0', v: '0.00', c: row.c }); }
            var out = result[names[key]];
            out.q = String(Number(out.q) + Number(row.q));
            out.v = (Number(out.v) + Number(row.v)).toFixed(2);
        }
        return result;
    }
    var carried = [], listed = [];
    for (var k = 0; k < filtered.length; k++) {
        var row: any = filtered[k];
        if (row.c === 'AUCTION') listed.push(row);
        else if (!options.auction || auctionNames.indexOf(row.n) < 0) carried.push(row);
    }
    owned = join(carried);
    if (!options.auction || !listed.length) owned = owned.concat(join(listed));
    if (options.aggregateRefined) {
        var candidates = [], itemsByName: Record<string, any> = {};
        for (var k = 0; k < owned.length; k++) itemsByName[owned[k].n] = owned[k];
        for (var name in metadata) {
            var m = metadata[name], recipes = m && m.web && m.web.usage && m.web.usage.data && m.web.usage.data.value && m.web.usage.data.value.refinings;
            if (!Array.isArray(recipes)) continue;
            for (var r = 0; r < recipes.length; r++) {
                var recipe = recipes[r], sources = [];
                for (var s = 0; s < recipe.ingredients.length; s++) sources.push(recipe.ingredients[s].name);
                candidates.push({ product: recipe.product.name, sources: sources, index: r, count: sources.length });
            }
        }
        var winners: Record<string, any> = {}, losers: Record<string, boolean> = {};
        for (var c = 0; c < candidates.length; c++) for (var s = 0; s < candidates[c].sources.length; s++) {
            var ingredient = candidates[c].sources[s], previous = winners[ingredient];
            if (!previous) winners[ingredient] = candidates[c];
            else if (candidates[c].count < previous.count || (candidates[c].count === previous.count && candidates[c].index < previous.index)) { losers[previous.product] = true; winners[ingredient] = candidates[c]; }
            else losers[candidates[c].product] = true;
        }
        var removed: Record<string, boolean> = {}, additions = [];
        for (var c = 0; c < candidates.length; c++) {
            var candidate = candidates[c], refined = itemsByName[candidate.product];
            if (losers[candidate.product] || !refined) continue;
            var total = Number(refined.v), found = false;
            for (var s = 0; s < candidate.sources.length; s++) if (itemsByName[candidate.sources[s]]) { total += Number(itemsByName[candidate.sources[s]].v); found = true; removed[candidate.sources[s]] = true; }
            if (!found) continue;
            var meta = metadata[candidate.product], unit = meta && meta.web && meta.web.item && meta.web.item.data && meta.web.item.data.value && meta.web.item.data.value.value;
            additions.push({ id: refined.id, n: candidate.product + ' ← ' + candidate.sources.join(', '), q: unit > 0 ? (total / unit).toFixed(0) : '0', v: total.toFixed(2), c: refined.c, r: refined.r });
            removed[candidate.product] = true;
        }
        var remaining = [];
        for (var k = 0; k < owned.length; k++) if (!removed[owned[k].n]) remaining.push(owned[k]);
        owned = remaining.concat(additions);
    }
    for (var k = 0; k < owned.length; k++) {
        var row: any = owned[k], base = row.n.split(' ← ')[0], meta = metadata[base];
        var hiddenByName = hiddenNames.indexOf(row.n) >= 0;
        var hiddenByContainer = hiddenContainers.indexOf(row.c) >= 0;
        var hiddenByValue = Number(row.v) <= Number(hidden.value);
        row.hidden = { name: hiddenByName, container: hiddenByContainer, value: hiddenByValue, any: hiddenByName || hiddenByContainer || hiddenByValue };
        if (options.reserve && meta && meta.reserveAmount) {
            var reserve = parseFloat(meta.reserveAmount);
            if (!isNaN(reserve)) {
                var value = Math.max(0, Number(row.v) - reserve);
                var unit = meta.web && meta.web.item && meta.web.item.data && meta.web.item.data.value && meta.web.item.data.value.value;
                row.v = value.toFixed(2); row.q = unit ? (value / unit).toFixed(0) : '';
            }
        }
    }
    owned.sort(function (a, b) {
        var aBracket = a.v.indexOf('(') === 0, bBracket = b.v.indexOf('(') === 0;
        if (aBracket !== bBracket) return aBracket ? 1 : -1;
        var aValue = a.v.replace('(', '').replace(')', ''), bValue = b.v.replace('(', '').replace(')', '');
        var diff = Math.abs(Number(bValue)) - Math.abs(Number(aValue));
        return diff || b.n.localeCompare(a.n);
    });
    available = true;
}
var legacyOwned = owned.map(function(row: any) { var result: Record<string, any> = {}; Object.keys(row).forEach(function(key) { if (key !== 'hidden') result[key] = row[key]; }); return result; });
return { available: available, error: error, auction: auction, owned: owned, favorites: favorites, legacyAuction: available ? { auction: auction, owned: legacyOwned, favorites: favorites } : null, legacyAuctionError: error, sourceError: sourceError };
}

// Stable editable source. Keep this equivalent to calculateBundledTrader;
// sharedFormulaModules.test.ts checks interpreter/native parity.
const TRADER_FORMULA_SOURCE = String.raw`
var __trader = (function () {
var available = false;
var error = '';
var auction = [];
var owned = [];
var favorites = [];
var history = typeof inventoryHistory === 'undefined' ? [] : inventoryHistory;
var source = typeof traderSource === 'undefined' ? null : traderSource;
var metadata = typeof traderItemMetadata === 'undefined' ? {} : traderItemMetadata;
var snapshot = null;
if (Array.isArray(history)) for (var i = history.length - 1; i >= 0; i--) {
    if (history[i] && history[i].log === undefined && Array.isArray(history[i].itemlist)) { snapshot = history[i]; break; }
}
if (!snapshot) error = typeof inventorySourceError === 'string' && inventorySourceError ? inventorySourceError : 'No inventory is available. Refresh inventory and retry.';
else if (!source || !Array.isArray(source.favorites)) error = typeof traderSourceError === 'string' && traderSourceError ? traderSourceError : 'Trader favorites are unavailable.';
else {
    favorites = source.favorites.slice();
    var options = source.options || {};
    var hidden = source.hidden || {};
    var hiddenNames = hidden.name || [], hiddenContainers = hidden.container || [];
    var filtered = [], auctionNames = [];
    for (var j = 0; j < snapshot.itemlist.length; j++) {
        var item = snapshot.itemlist[j];
        if (item.c === 'AUCTION') auction.push(item);
        if (hidden.show || (hiddenNames.indexOf(item.n) < 0 && hiddenContainers.indexOf(item.c) < 0 && !(Number(item.v) <= Number(hidden.value)))) filtered.push(item);
    }
    for (var j = 0; j < filtered.length; j++) if (filtered[j].c === 'AUCTION') auctionNames.push(filtered[j].n);
    function join(items) {
        var result = [], names = {};
        for (var k = 0; k < items.length; k++) {
            var row = items[k], key = '$' + row.n;
            if (names[key] === undefined) { names[key] = result.length; result.push({ id: row.id, n: row.n, q: '0', v: '0.00', c: row.c }); }
            var out = result[names[key]];
            out.q = String(Number(out.q) + Number(row.q));
            out.v = (Number(out.v) + Number(row.v)).toFixed(2);
        }
        return result;
    }
    var carried = [], listed = [];
    for (var k = 0; k < filtered.length; k++) {
        var row = filtered[k];
        if (row.c === 'AUCTION') listed.push(row);
        else if (!options.auction || auctionNames.indexOf(row.n) < 0) carried.push(row);
    }
    owned = join(carried);
    if (!options.auction || !listed.length) owned = owned.concat(join(listed));
    if (options.aggregateRefined) {
        var candidates = [], itemsByName = {};
        for (var k = 0; k < owned.length; k++) itemsByName[owned[k].n] = owned[k];
        for (var name in metadata) {
            var m = metadata[name], recipes = m && m.web && m.web.usage && m.web.usage.data && m.web.usage.data.value && m.web.usage.data.value.refinings;
            if (!Array.isArray(recipes)) continue;
            for (var r = 0; r < recipes.length; r++) {
                var recipe = recipes[r], sources = [];
                for (var s = 0; s < recipe.ingredients.length; s++) sources.push(recipe.ingredients[s].name);
                candidates.push({ product: recipe.product.name, sources: sources, index: r, count: sources.length });
            }
        }
        var winners = {}, losers = {};
        for (var c = 0; c < candidates.length; c++) for (var s = 0; s < candidates[c].sources.length; s++) {
            var ingredient = candidates[c].sources[s], previous = winners[ingredient];
            if (!previous) winners[ingredient] = candidates[c];
            else if (candidates[c].count < previous.count || (candidates[c].count === previous.count && candidates[c].index < previous.index)) { losers[previous.product] = true; winners[ingredient] = candidates[c]; }
            else losers[candidates[c].product] = true;
        }
        var removed = {}, additions = [];
        for (var c = 0; c < candidates.length; c++) {
            var candidate = candidates[c], refined = itemsByName[candidate.product];
            if (losers[candidate.product] || !refined) continue;
            var total = Number(refined.v), found = false;
            for (var s = 0; s < candidate.sources.length; s++) if (itemsByName[candidate.sources[s]]) { total += Number(itemsByName[candidate.sources[s]].v); found = true; removed[candidate.sources[s]] = true; }
            if (!found) continue;
            var meta = metadata[candidate.product], unit = meta && meta.web && meta.web.item && meta.web.item.data && meta.web.item.data.value && meta.web.item.data.value.value;
            additions.push({ id: refined.id, n: candidate.product + ' ← ' + candidate.sources.join(', '), q: unit > 0 ? (total / unit).toFixed(0) : '0', v: total.toFixed(2), c: refined.c, r: refined.r });
            removed[candidate.product] = true;
        }
        var remaining = [];
        for (var k = 0; k < owned.length; k++) if (!removed[owned[k].n]) remaining.push(owned[k]);
        owned = remaining.concat(additions);
    }
    for (var k = 0; k < owned.length; k++) {
        var row = owned[k], base = row.n.split(' ← ')[0], meta = metadata[base];
        var hiddenByName = hiddenNames.indexOf(row.n) >= 0;
        var hiddenByContainer = hiddenContainers.indexOf(row.c) >= 0;
        var hiddenByValue = Number(row.v) <= Number(hidden.value);
        row.hidden = { name: hiddenByName, container: hiddenByContainer, value: hiddenByValue, any: hiddenByName || hiddenByContainer || hiddenByValue };
        if (options.reserve && meta && meta.reserveAmount) {
            var reserve = parseFloat(meta.reserveAmount);
            if (!isNaN(reserve)) {
                var value = Math.max(0, Number(row.v) - reserve);
                var unit = meta.web && meta.web.item && meta.web.item.data && meta.web.item.data.value && meta.web.item.data.value.value;
                row.v = value.toFixed(2); row.q = unit ? (value / unit).toFixed(0) : '';
            }
        }
    }
    owned.sort(function (a, b) {
        var aBracket = a.v.indexOf('(') === 0, bBracket = b.v.indexOf('(') === 0;
        if (aBracket !== bBracket) return aBracket ? 1 : -1;
        var aValue = a.v.replace('(', '').replace(')', ''), bValue = b.v.replace('(', '').replace(')', '');
        var diff = Math.abs(Number(bValue)) - Math.abs(Number(aValue));
        return diff || b.n.localeCompare(a.n);
    });
    available = true;
}
return { available: available, error: error, auction: auction, owned: owned, favorites: favorites };
})();
var available = __trader.available;
var error = __trader.error;
var auction = __trader.auction;
var owned = __trader.owned;
var favorites = __trader.favorites;`

// Exact previous default used to upgrade unedited installations while preserving custom source.
export const LEGACY_TRADER_FORMULA_SOURCE = TRADER_FORMULA_SOURCE.replace(`        var hiddenByName = hiddenNames.indexOf(row.n) >= 0;
        var hiddenByContainer = hiddenContainers.indexOf(row.c) >= 0;
        var hiddenByValue = Number(row.v) <= Number(hidden.value);
        row.hidden = { name: hiddenByName, container: hiddenByContainer, value: hiddenByValue, any: hiddenByName || hiddenByContainer || hiddenByValue };
        if (options.reserve && meta && meta.reserveAmount) {`, `        if (options.reserve && meta && meta.reserveAmount) {`)

export const PREVIOUS_TRADER_FORMULA_SOURCE = TRADER_FORMULA_SOURCE

export const PREVIOUS_TRADER_PRESENTATION_SOURCE = TRADER_FORMULA_SOURCE + `\nvar __legacyOwned = owned.map(function(row) { var result = {}; Object.keys(row).forEach(function(key) { if (key !== 'hidden') result[key] = row[key]; }); return result; });\nvar legacyAuction = available ? { auction: auction, owned: __legacyOwned, favorites: favorites } : null;\nvar legacyAuctionError = error;`
const INVENTORY_ERROR_LINE = "if (!snapshot) error = typeof inventorySourceError === 'string' && inventorySourceError ? inventorySourceError : 'No inventory is available. Refresh inventory and retry.';"
const TRADER_ERROR_LINE = "else if (!source || !Array.isArray(source.favorites)) error = typeof traderSourceError === 'string' && traderSourceError ? traderSourceError : 'Trader favorites are unavailable.';"
export const DEFAULT_TRADER_INVENTORY_MODULE: SharedFormulaModule = {
    id: 'traderInventory', name: 'Trader inventory', description: 'Auction and enriched owned inventory', dependencies: [],
    source: PREVIOUS_TRADER_PRESENTATION_SOURCE.replace(INVENTORY_ERROR_LINE, "if (!snapshot) error = typeof inventorySourceError === 'string' && inventorySourceError ? inventorySourceError : typeof streamSourceMode !== 'undefined' && streamSourceMode === 'standalone' ? 'No inventory is available. Sign in and refresh inventory in client Settings.' : typeof streamSourceMode !== 'undefined' && (streamSourceMode === 'extension' || streamSourceMode === null) ? 'No inventory is available. Connect the extension and refresh the items page.' : 'No inventory is available. Refresh inventory and retry.';").replace(TRADER_ERROR_LINE, "else if (!source || !Array.isArray(source.favorites)) error = typeof traderSourceError === 'string' && traderSourceError ? traderSourceError : typeof traderSourceAttempted !== 'undefined' && traderSourceAttempted ? (typeof streamSourceMode !== 'undefined' && streamSourceMode === 'extension' ? 'Trader favorites are unavailable. Open the Trader dashboard in the extension and try again.' : 'Trader favorites could not be loaded. Retry the client stream.') : 'Trader favorites are unavailable.';") + `\nvar sourceError = typeof traderSourceAttempted !== 'undefined' && traderSourceAttempted && (typeof traderSource === 'undefined' || !traderSource || !Array.isArray(traderSource.favorites)) ? (typeof streamSourceMode !== 'undefined' && streamSourceMode === 'extension' ? 'Trader favorites are unavailable. Open the Trader dashboard in the extension and try again.' : 'Trader favorites could not be loaded. Retry the client stream.') : '';`
}
