// Default source is copied into user-owned modules and can be edited in Stream.
export const LEGACY_INVENTORY_FORMULA = String.raw`// Compare inventory snapshots using the same matching rules as History.
var __assign = (this && this.__assign) || function () {
    __assign = Object.assign || function(t) {
        for (var s, i = 1, n = arguments.length; i < n; i++) {
            s = arguments[i];
            for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p))
                t[p] = s[p];
        }
        return t;
    };
    return __assign.apply(this, arguments);
};
var __spreadArray = (this && this.__spreadArray) || function (to, from, pack) {
    if (pack || arguments.length === 2) for (var i = 0, l = from.length, ar; i < l; i++) {
        if (ar || !(i in from)) {
            if (!ar) ar = Array.prototype.slice.call(from, 0, i);
            ar[i] = from[i];
        }
    }
    return to.concat(ar || Array.prototype.slice.call(from));
};
function normalizeText(value) {
    return value !== null && value !== void 0 ? value : '';
}
function compareText(a, b) {
    return normalizeText(a).localeCompare(normalizeText(b));
}
function _sortList(list) {
    list.sort(function (a, b) {
        // first by name
        var cn = compareText(a.n, b.n);
        if (cn !== 0)
            return cn;
        // second by quantity
        var cq = Number(a.q) - Number(b.q);
        if (cq !== 0)
            return cq;
        // third by value
        var cv = Number(a.v) - Number(b.v);
        if (cv !== 0)
            return cv;
        // fourth by container
        return compareText(a.c, b.c);
    });
    return list;
}
function compareSameName(a, b) {
    // same order as sortList without the name
    var cq = a.q - b.q;
    if (cq !== 0)
        return cq;
    var cv = a.v - b.v;
    if (cv !== 0)
        return cv;
    return compareText(a.c, b.c);
}
function sortSameNameByContainer(list) {
    list.sort(function (a, b) {
        // first by container
        var cc = compareText(a.c, b.c);
        if (cc !== 0)
            return cc;
        // second by quantity
        var cq = a.q - b.q;
        if (cq !== 0)
            return cq;
        // third by value
        return a.v - b.v;
    });
}
var neg = function (i, key) { return ({
    key: key,
    n: normalizeText(i.n),
    q: '-' + i.q,
    v: i.v === '0.00' ? '' : '-' + i.v,
    c: normalizeText(i.c)
}); };
var pos = function (i, key) { return ({
    key: key,
    n: normalizeText(i.n),
    q: i.q,
    v: i.v === '0.00' ? '' : i.v,
    c: normalizeText(i.c)
}); };
function remainingInPrevious(iList, pList, n, m, key) {
    if (n === iList.length) {
        return {
            newItems: [neg(pList[m], key)],
            nInc: 0,
            mInc: 1,
        };
    }
    return undefined;
}
function remainingInInventory(iList, pList, n, m, key) {
    if (m === pList.length) {
        return {
            newItems: [pos(iList[n], key)],
            nInc: 1,
            mInc: 0,
        };
    }
    return undefined;
}
function ignoreSame(iList, pList, n, m, key) {
    var i = iList[n];
    var p = pList[m];
    if (i.n === p.n && i.q === p.q && i.v === p.v && i.c === p.c) {
        return {
            newItems: undefined,
            nInc: 1,
            mInc: 1
        };
    }
    return undefined;
}
var sameName = {
    removeSame: function (iList, pList) {
        var n = 0;
        var m = 0;
        while (n < iList.length && m < pList.length) {
            var c = compareSameName(iList[n], pList[m]);
            if (c === 0) {
                iList.splice(n, 1);
                pList.splice(m, 1);
            }
            else if (c < 0) {
                n++;
            }
            else { // c > 0
                m++;
            }
        }
    },
    moveSameValue: function (add, iList, pList) {
        // before sortSameNameByContainer
        var n = 0;
        var m = 0;
        while (n < iList.length && m < pList.length) {
            var i = iList[n];
            var p = pList[m];
            var d = i.q - p.q;
            if (d === 0)
                d = i.v - p.v;
            if (d === 0) {
                add(i.q, i.v, "".concat(p.c, " \u2B62 ").concat(i.c));
                iList.splice(n, 1);
                pList.splice(m, 1);
            }
            else if (d < 0) {
                n++;
            }
            else { // d > 0
                m++;
            }
        }
    },
    movePart: function (add, iList, pList, reverse) {
        // after sortSameNameByContainer
        if (iList.length > 1 && pList.length > 0) {
            var i = iList[0];
            var i2 = iList[1];
            var p = pList[0];
            if (i2.c == p.c
                && i.q + i2.q - p.q === 0
                && Math.abs(i.v + i2.v - p.v) < 0.005) {
                var c = reverse ? "".concat(i.c, " \u2B62 ").concat(i2.c) : "".concat(i2.c, " \u2B62 ").concat(i.c);
                add(i.q, i.v, c);
                iList.splice(0, 2);
                pList.splice(0, 1);
            }
        }
    },
    moveSameContainer: function (add, iList, pList) {
        // after sortSameNameByContainer
        var n = 0;
        var m = 0;
        while (n < iList.length && m < pList.length) {
            var i = iList[n];
            var p = pList[m];
            var c = i.c.localeCompare(p.c);
            if (c === 0) {
                add(i.q - p.q, i.v - p.v, i.c);
                iList.splice(n, 1);
                pList.splice(m, 1);
            }
            else if (c < 0) {
                n++;
            }
            else { // c > 0
                m++;
            }
        }
    },
    moveDifferentContainer: function (add, iList, pList) {
        var n = 0;
        var m = 0;
        while (n < iList.length && m < pList.length) {
            var i = iList[n];
            var p = pList[m];
            var c = i.c.localeCompare(p.c);
            if (c !== 0) {
                add(i.q - p.q, i.v - p.v, "".concat(p.c, " \u27F9 ").concat(i.c));
                iList.splice(n, 1);
                pList.splice(m, 1);
            }
            else {
                n++;
                m++;
            }
        }
    },
    addRemaining: function (add, list, mult) {
        for (var _i = 0, list_1 = list; _i < list_1.length; _i++) {
            var i = list_1[_i];
            add(i.q * mult, i.v * mult, i.c);
        }
    },
    areSameContainers: function (iList, pList) {
        if (iList.length !== pList.length)
            return false;
        var iC = iList.map(function (v) { return v.c; }).sort();
        var pC = pList.map(function (v) { return v.c; }).sort();
        return iC.every(function (value, index) { return value === pC[index]; });
    },
    add: function (items, name) { return function (q, v, c) {
        // creates add function that will be used in the other methods
        items.push({
            key: 0,
            n: normalizeText(name),
            q: q === 0 ? '' : q.toString(),
            v: v === 0 ? '' : c.indexOf('⭢') !== -1 ? "(".concat(v.toFixed(2), ")") : v.toFixed(2),
            c: normalizeText(c)
        });
    }; },
    addKeys: function (items, key) {
        for (var _i = 0, items_1 = items; _i < items_1.length; _i++) {
            var item = items_1[_i];
            item.key = key++;
        }
    },
    getDifference: function (name, iList, pList, key) {
        sameName.removeSame(iList, pList);
        var items = [];
        var addFunc = sameName.add(items, name);
        if (!sameName.areSameContainers(iList, pList))
            sameName.moveSameValue(addFunc, iList, pList);
        sortSameNameByContainer(iList);
        sortSameNameByContainer(pList);
        sameName.movePart(addFunc, iList, pList, false);
        sameName.movePart(addFunc, pList, iList, true);
        sameName.moveSameContainer(addFunc, iList, pList);
        sameName.moveDifferentContainer(addFunc, iList, pList);
        sameName.addRemaining(addFunc, iList, 1);
        sameName.addRemaining(addFunc, pList, -1);
        _sortList(items);
        sameName.addKeys(items, key);
        return items;
    },
    getArray: function (name, start, list) {
        var newList = [];
        var index = start;
        while (index < list.length
            && normalizeText(name) == normalizeText(list[index].n)) {
            newList.push({
                q: Number(list[index].q),
                v: Number(list[index].v),
                c: normalizeText(list[index].c)
            });
            index++;
        }
        return { inc: index - start, newList: newList };
    }
};
function sameNameMulti(iList, pList, n, m, key) {
    var i = iList[n];
    var p = pList[m];
    if (i.n === p.n
        && ((n + 1 < iList.length && i.n === iList[n + 1].n)
            || (m + 1 < pList.length && i.n === pList[m + 1].n))) {
        var iName = sameName.getArray(i.n, n, iList);
        var pName = sameName.getArray(p.n, m, pList);
        var newItems = sameName.getDifference(i.n, iName.newList, pName.newList, key);
        return {
            newItems: newItems,
            nInc: iName.inc,
            mInc: pName.inc
        };
    }
}
function sameNameSingle(iList, pList, n, m, key) {
    var i = iList[n];
    var p = pList[m];
    if (i.n === p.n) {
        var quantity = (Number(i.q) - Number(p.q)).toString();
        if (quantity === '0')
            quantity = '';
        var value = (Number(i.v) - Number(p.v)).toFixed(2);
        if (value === '0.00')
            value = '';
        var container = normalizeText(i.c);
        if (normalizeText(i.c) !== normalizeText(p.c)) {
            if (quantity === '' && value === '') {
                container = "".concat(normalizeText(p.c), " \u2B62 ").concat(normalizeText(i.c));
                quantity = i.q;
                value = "(".concat(i.v, ")");
            }
            else {
                container = "".concat(normalizeText(p.c), " \u27F9 ").concat(normalizeText(i.c));
            }
        }
        return {
            newItems: [{
                    key: key,
                    n: i.n,
                    q: quantity,
                    v: value,
                    c: container
                }],
            nInc: 1,
            mInc: 1
        };
    }
    return undefined;
}
function differentNameInventoryFirst(iList, pList, n, m, key) {
    var i = iList[n];
    var p = pList[m];
    if (compareText(i.n, p.n) < 0) {
        return {
            newItems: [pos(i, key)],
            nInc: 1,
            mInc: 0
        };
    }
    return undefined;
}
function differentNamePreviousFirst(iList, pList, n, m, key) {
    var i = iList[n];
    var p = pList[m];
    if (compareText(i.n, p.n) > 0) {
        return {
            newItems: [neg(p, key)],
            nInc: 0,
            mInc: 1
        };
    }
    return undefined;
}
var patterns = [
    remainingInPrevious,
    remainingInInventory,
    ignoreSame,
    sameNameMulti,
    sameNameSingle,
    differentNameInventoryFirst,
    differentNamePreviousFirst
];
function getDifference(inventory, previous) {
    if (!inventory || !previous || !inventory.itemlist || !previous.itemlist) return null;
    var currentGroups = {}, previousGroups = {}, names = [], seen = {};
    var i, item, key;
    // Group by name so the full History matcher only sorts individual stacks.
    for (i = 0; i < inventory.itemlist.length; i++) {
        item = inventory.itemlist[i];
        if (!item || typeof item.n !== 'string') return legacyDifference(inventory, previous);
        key = '$' + item.n;
        if (!Object.prototype.hasOwnProperty.call(currentGroups, key)) currentGroups[key] = [];
        currentGroups[key].push(item);
        if (!Object.prototype.hasOwnProperty.call(seen, key)) { seen[key] = true; names.push(key); }
    }
    for (i = 0; i < previous.itemlist.length; i++) {
        item = previous.itemlist[i];
        if (!item || typeof item.n !== 'string') return legacyDifference(inventory, previous);
        key = '$' + item.n;
        if (!Object.prototype.hasOwnProperty.call(previousGroups, key)) previousGroups[key] = [];
        previousGroups[key].push(item);
        if (!Object.prototype.hasOwnProperty.call(seen, key)) { seen[key] = true; names.push(key); }
    }
    var result = [];
    for (i = 0; i < names.length; i++) {
        var current = currentGroups[names[i]] || [];
        var prior = previousGroups[names[i]] || [];
        if (current.length === 1 && prior.length === 1) {
            var now = current[0], before = prior[0];
            if (now.q === before.q && now.v === before.v && now.c === before.c) continue;
            var single = sameNameSingle(current, prior, 0, 0, result.length);
            if (single && single.newItems) result.push.apply(result, single.newItems);
        } else {
            var group = legacyDifference({ itemlist: current }, { itemlist: prior }) || [];
            result.push.apply(result, group);
        }
    }
    _sortList(result);
    for (i = 0; i < result.length; i++) result[i].key = i;
    return result.length ? result : null;
}

function legacyDifference(inventory, previous) {
    if (!inventory || !previous || !inventory.itemlist || !previous.itemlist) return null;
    var iList = _sortList(__spreadArray([], inventory.itemlist, true));
    var pList = _sortList(__spreadArray([], previous.itemlist, true));
    var diff = [];
    var n = 0;
    var m = 0;
    while (n < iList.length || m < pList.length) {
        var match = undefined;
        for (var _i = 0, patterns_1 = patterns; _i < patterns_1.length; _i++) {
            var matcher = patterns_1[_i];
            match = matcher(iList, pList, n, m, diff.length);
            if (match !== undefined)
                break;
        }
        if (match === undefined)
            break;
        if (match.newItems !== undefined) {
            diff.push.apply(diff, match.newItems.map(function (item) { return (__assign({}, item)); }));
        }
        n += match.nInc;
        m += match.mInc;
    }
    if (diff.length === 0)
        return null;
    else
        return diff;
}
function getValue(item) {
    if (item.c.indexOf('⭢') !== -1)
        return 0;
    else
        return Number(item.v);
}
function hasValue(item) {
    return getValue(item) !== 0;
}

// Calculate the inventory session using only the stream variables supplied to this module.
function sessionChanges(history, boundary, settings, markups) {
    settings = settings || {};
    markups = markups || {};
    var blacklist = settings.blacklist || [];
    var permanent = settings.permanentBlacklist || [];
    var peds = settings.peds || [];
    var baselineIndex = -1;
    var latestIndex = -1;
    var index;
    function valid(entry) { return entry && entry.log === undefined && Array.isArray(entry.itemlist); }
    function matches(entry) {
        var meta = entry.meta || {};
        return !!boundary && (meta.lastDate === undefined ? meta.date === boundary : boundary >= meta.date && boundary <= meta.lastDate);
    }
    for (index = history.length - 1; index >= 0; index--) {
        if (!valid(history[index])) continue;
        if (latestIndex < 0) latestIndex = index;
        if (baselineIndex < 0 && matches(history[index])) baselineIndex = index;
    }
    if (baselineIndex < 0 || latestIndex < 0) return { available: false, error: 'Inventory session baseline or latest snapshot is unavailable' };
    var baseline = history[baselineIndex];
    var latest = history[latestIndex];
    var sessionDiff = getDifference(latest, baseline) || [];
    var hasNonAuction = sessionDiff.some(function(row) { return row.c !== 'AUCTION'; });
    if (hasNonAuction) sessionDiff.forEach(function(row) {
        if (row.c === 'AUCTION' && Number(row.q) < 0) row.e = true;
    });
    function excluded(row) {
        if (hasValue(row)) {
            if (blacklist.indexOf(row.n) >= 0) row.e = true;
            else if (row.e && !row.x) row.e = false;
            if (permanent.indexOf(row.n) >= 0) { row.x = true; row.e = true; }
        }
        row.w = !row.e && hasValue(row) && blacklist.indexOf(row.n) >= 0;
        return row;
    }
    sessionDiff.forEach(excluded);
    function markupValue(row, useMarkup) {
        var value = parseFloat(row.v);
        var markup = useMarkup ? markups[row.n] : undefined;
        if ((!markup || markup.unit !== '/k') && isNaN(value)) return 0;
        var mu = parseFloat(markup && markup.value || '');
        if (isNaN(mu)) return isNaN(value) ? 0 : value;
        var quantity = parseInt(row.q, 10);
        if (markup.unit === '/k') return quantity * mu / 1000;
        if (markup.unit === '+') return value + quantity * mu;
        return value * mu / 100;
    }
    var manualPed = 0;
    for (index = 0; index < peds.length; index++) manualPed += Number(peds[index].value);
    function total(rows, markup, huntingOnly) {
        var result = 0;
        for (var i = 0; i < rows.length; i++) if (!rows[i].e && (!huntingOnly || rows[i].c.indexOf('⭢') < 0)) result += markupValue(rows[i], markup);
        return result;
    }
    var deltaItems = sessionDiff.map(function(row) {
        return { name: row.n, quantity: Number(row.q), value: Number(row.v) || 0, container: row.c, excluded: !!row.e, permanentExcluded: !!row.x };
    });
    var updates = [];
    var auctionChanges = [];
    var incomplete = false;
    var previous = baseline;
    for (index = baselineIndex + 1; index < history.length; index++) {
        var current = history[index];
        if (current && current.log !== undefined) continue;
        if (!valid(current)) { incomplete = true; previous = null; continue; }
        if (previous) {
            var difference = getDifference(current, previous) || [];
            var sold = difference.filter(function(row) { return row.c === 'AUCTION' && Number(row.q) < 0; });
            var pedRows = sold.length ? difference.filter(function(row) { return row.n === 'PED Card'; }) : [];
            if (sold.length) {
                var pedChange = 0;
                for (var p = 0; p < pedRows.length; p++) pedChange += getValue(pedRows[p]);
                auctionChanges.push({ historyIndex: index, timestamp: current.meta.date, items: sold, pedChange: Math.round(pedChange * 100) / 100 });
            }
            updates.push({ historyIndex: index, timestamp: current.meta.date, huntingChanges: difference.filter(function(row) {
                return sold.indexOf(row) < 0 && pedRows.indexOf(row) < 0;
            }) });
        }
        previous = current;
    }
    var hunting = [];
    if (!auctionChanges.length) hunting = sessionDiff.slice();
    else {
        var groups = {};
        var groupOrder = [];
        var transfers = [];
        for (var u = 0; u < updates.length; u++) {
            var rows = updates[u].huntingChanges;
            for (var r = 0; r < rows.length; r++) {
                var row = rows[r];
                if (row.c.indexOf('⭢') >= 0 || row.c.indexOf('⟹') >= 0 || !isFinite(Number(row.q)) || !isFinite(Number(row.v))) { transfers.push(row); continue; }
                var groupKey = JSON.stringify([row.n, row.c]);
                var group = groups[groupKey];
                if (!group) { group = groups[groupKey] = { row: row, quantity: 0, cents: 0 }; groupOrder.push(groupKey); }
                group.quantity += Number(row.q);
                group.cents += Math.round(Number(row.v) * 100);
            }
        }
        for (var g = 0; g < groupOrder.length; g++) {
            var entry = groups[groupOrder[g]];
            if (entry.quantity !== 0 || entry.cents !== 0) hunting.push({ key: 0, n: entry.row.n, c: entry.row.c,
                q: entry.quantity === 0 ? '' : String(entry.quantity), v: entry.cents === 0 ? '' : (entry.cents / 100).toFixed(2) });
        }
        hunting = hunting.concat(transfers);
    }
    var huntingDiff = hunting.map(function(row, key) {
        var isPermanent = permanent.indexOf(row.n) >= 0;
        return { key: key, n: row.n, q: row.q, v: row.v, c: row.c, e: isPermanent || blacklist.indexOf(row.n) >= 0, x: isPermanent };
    });
    return { available: true, sessionDiff: sessionDiff, deltaItems: deltaItems,
        deltaNoMarkup: baselineIndex === latestIndex ? 0 : total(sessionDiff, false) + manualPed,
        deltaWithMarkup: baselineIndex === latestIndex ? 0 : total(sessionDiff, true) + manualPed,
        huntingDiff: huntingDiff, huntingDeltaNoMarkup: total(huntingDiff, false, true) + manualPed,
        huntingDeltaWithMarkup: total(huntingDiff, true, true) + manualPed,
        updates: updates, auctionChanges: auctionChanges, incomplete: incomplete };
}
var output = sessionChanges(inventoryHistory, inventorySessionBoundary, inventorySessionSettings, inventoryMarkups);
`

// Keep comparison internals local while exposing the session results as module variables.
const legacyResult = 'var output = sessionChanges(inventoryHistory, inventorySessionBoundary, inventorySessionSettings, inventoryMarkups);'
const implementation = LEGACY_INVENTORY_FORMULA.replace(legacyResult, 'return sessionChanges(inventoryHistory, inventorySessionBoundary, inventorySessionSettings, inventoryMarkups);')
const exportedNames = [
    'available', 'error', 'sessionDiff', 'deltaItems', 'deltaNoMarkup', 'deltaWithMarkup',
    'huntingDiff', 'huntingDeltaNoMarkup', 'huntingDeltaWithMarkup', 'updates', 'auctionChanges', 'incomplete'
]
export const PREVIOUS_DEFAULT_INVENTORY_FORMULA = 'var __inventoryResult = (function () {\n' + implementation +
    '\n})();\n' + exportedNames.map(name => `var ${name} = __inventoryResult.${name};`).join('\n')

export const PREVIOUS_PRESENTATION_INVENTORY_FORMULA = PREVIOUS_DEFAULT_INVENTORY_FORMULA + `\nvar delta = available ? Number(inventorySessionSettings && inventorySessionSettings.showMarkup ? deltaWithMarkup : deltaNoMarkup).toFixed(2) : undefined;\nvar deltaBackColor = available ? (Number(delta) > 0 ? 'green' : Number(delta) < 0 ? 'red' : 'black') : undefined;\nvar deltaWord = available ? (Number(delta) > 0 ? 'Profit' : Number(delta) < 0 ? 'Loss' : '') : undefined;`

export const PREVIOUS_MARKUP_INVENTORY_FORMULA = 'var __inventoryMarkups = inventorySettings.markupSettings;\n' + PREVIOUS_PRESENTATION_INVENTORY_FORMULA.replace(/\binventoryMarkups\b/g, '__inventoryMarkups')
export const DEFAULT_INVENTORY_FORMULA = PREVIOUS_MARKUP_INVENTORY_FORMULA + `\nvar __sourceHasInventory = typeof inventoryHistory !== 'undefined' && Array.isArray(inventoryHistory) && inventoryHistory.some(function(entry) { return entry && typeof entry.log === 'undefined' && Array.isArray(entry.itemlist); });\nvar inventorySourceError = __sourceHasInventory ? '' : typeof streamSourceMode !== 'undefined' && streamSourceMode === 'standalone' ? 'No inventory is available. Sign in and refresh inventory in client Settings.' : 'No inventory is available. Connect the extension and refresh the items page.';`
