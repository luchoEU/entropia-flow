import type { SharedFormulaModule } from './data'

/** Editable default summary formula. Internal copies prevent mutation of source inputs. */
export const DEFAULT_GAME_LOG_SUMMARY_MODULE: SharedFormulaModule = {
    id: 'gameLogSummary', name: 'Game-log summary', description: 'Loot, kill, team, tier and skill summaries', dependencies: [],
    source: `var __source = typeof gameLogSource === 'object' && gameLogSource ? gameLogSource : null;
var __checkpoint = __source && __source.checkpoint || {};
var __events = __source && Array.isArray(__source.events) ? __source.events : [];
var __resets = __source && Array.isArray(__source.resetPositions) ? __source.resetPositions : [];
var __lastLoot = __source && __source.initialClocks && __source.initialClocks.lastLootTime || 0;
var __lastKill = __source && __source.initialClocks && __source.initialClocks.lastKillLootTime || 0;
var __ignore = ['Brukite','Kaldon','Nissit','Rutol','Sopur','Trutun','Bombardo','Caroot','Haimoros','Papplon','Common Dung'];
var __copy = function(value) { return JSON.parse(JSON.stringify(value)); };
var __find = function(rows, name, player) { for (var i = 0; i < rows.length; i++) if (rows[i].name === name && (typeof player === 'undefined' || rows[i].player === player)) return rows[i]; return null; };
var lootTotals = Array.isArray(__checkpoint.loot) ? __copy(__checkpoint.loot) : [];
var killGroups = Array.isArray(__checkpoint.kills) ? __copy(__checkpoint.kills) : [];
var __team = Array.isArray(__checkpoint.team) ? __copy(__checkpoint.team) : [];
var tierLevels = Array.isArray(__checkpoint.tier) ? __copy(__checkpoint.tier) : [];
var skillGains = Array.isArray(__checkpoint.skill) ? __copy(__checkpoint.skill) : [];
var __killStats = __checkpoint.stats && __checkpoint.stats.killsStats ? __copy(__checkpoint.stats.killsStats) : null;
var summarySourceAvailable = !!__source;
for (var __i = 0; __i < __events.length; __i++) {
    if (__resets.indexOf(__i) >= 0) { __lastLoot = 0; __lastKill = 0; }
    var __line = __events[__i], __data = __line.data || {};
    if (__data.loot) {
        var __loot = __data.loot, __existing = __find(lootTotals, __loot.name);
        if (__existing) { __existing.value += __loot.value; __existing.quantity += __loot.quantity; }
        else lootTotals.unshift(__copy(__loot));
        if (!__lastKill || __line.time - __lastKill > 1000) {
            killGroups.unshift({ time: __line.time, items: [__copy(__loot)], total: __loot.value });
            if (killGroups.length > 1000) killGroups.splice(1000);
        } else { killGroups[0].items.push(__copy(__loot)); killGroups[0].total += __loot.value; }
        __lastKill = __line.time;
        if (__ignore.indexOf(__loot.name) < 0) {
            if (!__lastLoot || __line.time - __lastLoot > 1000) { if (!__killStats) __killStats = { count: 0 }; __killStats.count++; }
            __lastLoot = __line.time;
        }
    }
    if (__data.team) {
        var __teamEvent = __data.team, __teamRow = __find(__team, __teamEvent.name, __teamEvent.player);
        if (__teamRow) __teamRow.quantity += __teamEvent.quantity; else __team.unshift(__copy(__teamEvent));
    }
    if (__data.enhancerBroken && __killStats) {
        if (!__lastLoot || __line.time - __lastLoot <= 1000) {
            if (__killStats.count === 1) __killStats = null; else __killStats.count--;
            if (killGroups.length) killGroups.shift();
        }
        __lastLoot = __line.time;
    }
    if (__data.tier) {
        var __tier = __data.tier, __tierRow = __find(tierLevels, __tier.name);
        if (__tierRow) __tierRow.tier = __tier.tier; else tierLevels.unshift(__copy(__tier));
    }
    if (__data.skill) {
        var __skill = __data.skill, __skillRow = __find(skillGains, __skill.name);
        if (__skillRow) { __skillRow.value += __skill.value; __skillRow.count = (__skillRow.count || 0) + (__skill.count || 1); }
        else skillGains.unshift(__copy(__skill));
    }
    if (__data.stats && Object.prototype.hasOwnProperty.call(__data.stats, 'killsStats')) { if (!__killStats) __killStats = { count: 0 }; __killStats.count++; }
}
var __players = [];
__team.forEach(function(row) { if (__players.indexOf(row.player) < 0) __players.push(row.player); });
__players.sort();
var __byName = {};
__team.forEach(function(row) { if (!__byName[row.name]) __byName[row.name] = __players.map(function() { return 0; }); __byName[row.name][__players.indexOf(row.player)] += row.quantity; });
var teamSummary = { players: __players, loot: Object.keys(__byName).sort(function(a,b) { return a.localeCompare(b); }).map(function(name) { return { name: name, quantity: __byName[name] }; }) };`
}

/** Native equivalent for validated source data. */
export function* replayBundledGameLogSummary(source: any) {
    const checkpoint = source?.checkpoint || {}
    const events = Array.isArray(source?.events) ? source.events : []
    const resets = new Set<number>(Array.isArray(source?.resetPositions) ? source.resetPositions : [])
    let lastLoot = source?.initialClocks?.lastLootTime || 0, lastKill = source?.initialClocks?.lastKillLootTime || 0
    const ignore = new Set(['Brukite', 'Kaldon', 'Nissit', 'Rutol', 'Sopur', 'Trutun', 'Bombardo', 'Caroot', 'Haimoros', 'Papplon', 'Common Dung'])
    const copy = (value: any) => JSON.parse(JSON.stringify(value))
    const lootTotals: any[] = Array.isArray(checkpoint.loot) ? copy(checkpoint.loot) : []
    const killGroups: any[] = Array.isArray(checkpoint.kills) ? copy(checkpoint.kills) : []
    const team: any[] = Array.isArray(checkpoint.team) ? copy(checkpoint.team) : []
    const tierLevels: any[] = Array.isArray(checkpoint.tier) ? copy(checkpoint.tier) : []
    const skillGains: any[] = Array.isArray(checkpoint.skill) ? copy(checkpoint.skill) : []
    let killStats: any = checkpoint.stats?.killsStats ? copy(checkpoint.stats.killsStats) : null
    for (let index = 0; index < events.length; index++) {
        if (resets.has(index)) { lastLoot = 0; lastKill = 0 }
        const line = events[index], data = line.data || {}
        if (data.loot) {
            const loot = data.loot, existing = lootTotals.find(row => row.name === loot.name)
            if (existing) { existing.value += loot.value; existing.quantity += loot.quantity } else lootTotals.unshift(copy(loot))
            if (!lastKill || line.time - lastKill > 1000) { killGroups.unshift({ time: line.time, items: [copy(loot)], total: loot.value }); if (killGroups.length > 1000) killGroups.splice(1000) }
            else { killGroups[0].items.push(copy(loot)); killGroups[0].total += loot.value }
            lastKill = line.time
            if (!ignore.has(loot.name)) { if (!lastLoot || line.time - lastLoot > 1000) { if (!killStats) killStats = { count: 0 }; killStats.count++ }; lastLoot = line.time }
        }
        if (data.team) { const item = data.team, row = team.find(value => value.player === item.player && value.name === item.name); if (row) row.quantity += item.quantity; else team.unshift(copy(item)) }
        if (data.enhancerBroken && killStats) { if (!lastLoot || line.time - lastLoot <= 1000) { if (killStats.count === 1) killStats = null; else killStats.count--; if (killGroups.length) killGroups.shift() }; lastLoot = line.time }
        if (data.tier) { const item = data.tier, row = tierLevels.find(value => value.name === item.name); if (row) row.tier = item.tier; else tierLevels.unshift(copy(item)) }
        if (data.skill) { const item = data.skill, row = skillGains.find(value => value.name === item.name); if (row) { row.value += item.value; row.count = (row.count || 0) + (item.count || 1) } else skillGains.unshift(copy(item)) }
        if (data.stats && Object.prototype.hasOwnProperty.call(data.stats, 'killsStats')) { if (!killStats) killStats = { count: 0 }; killStats.count++ }
        if ((index + 1) % 256 === 0) yield
    }
    const players = Array.from(new Set<string>(team.map(row => row.player))).sort()
    const byName: Record<string, number[]> = {}
    for (const row of team) { if (!byName[row.name]) byName[row.name] = players.map(() => 0); byName[row.name][players.indexOf(row.player)] += row.quantity }
    const teamSummary = { players, loot: Object.keys(byName).sort((a, b) => a.localeCompare(b)).map(name => ({ name, quantity: byName[name] })) }
    return { lootTotals, killGroups, teamSummary, tierLevels, skillGains, summarySourceAvailable: !!source }
}

export function calculateBundledGameLogSummary(source: any) {
    const replay = replayBundledGameLogSummary(source)
    let result = replay.next()
    while (!result.done) result = replay.next()
    return result.value
}
