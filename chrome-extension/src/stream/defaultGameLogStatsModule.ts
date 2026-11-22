import type { SharedFormulaModule } from './data'

/** Editable default statistics formula, including legacy kill-count rules. */
export const DEFAULT_GAME_LOG_STATS_MODULE: SharedFormulaModule = {
    id: 'gameLogStats', name: 'Game-log statistics', description: 'Temporal statistics from parsed game-log events', dependencies: [],
    source: `var __source = typeof gameLogSource === 'object' && gameLogSource ? gameLogSource : null;
var __checkpoint = __source && __source.checkpoint || {};
var __events = __source && Array.isArray(__source.events) ? __source.events : [];
var __resets = __source && Array.isArray(__source.resetPositions) ? __source.resetPositions : [];
var __lastLoot = __source && __source.initialClocks && __source.initialClocks.lastLootTime || 0;
var __ignore = ['Brukite','Kaldon','Nissit','Rutol','Sopur','Trutun','Bombardo','Caroot','Haimoros','Papplon','Common Dung'];
var statistics = __checkpoint.stats ? JSON.parse(JSON.stringify(__checkpoint.stats)) : {};
var statsSourceAvailable = !!__source;
function __push(list, item) { list.unshift(item); if (list.length > 1000) list.splice(1000); }
for (var __i = 0; __i < __events.length; __i++) {
    if (__resets.indexOf(__i) >= 0) __lastLoot = 0;
    var __line = __events[__i], __data = __line.data || {};
    if (__data.loot && __ignore.indexOf(__data.loot.name) < 0) {
        if (!__lastLoot || __line.time - __lastLoot > 1000) {
            if (!statistics.killsStats) statistics.killsStats = { history: [], total: 0, count: 0 };
            statistics.killsStats.count++; statistics.killsStats.total = statistics.killsStats.count;
            __push(statistics.killsStats.history, { time: __line.time, value: 1 });
        }
        __lastLoot = __line.time;
    }
    if (__data.enhancerBroken && statistics.killsStats) {
        if (!__lastLoot || __line.time - __lastLoot <= 1000) {
            if (statistics.killsStats.count === 1) delete statistics.killsStats;
            else { statistics.killsStats.history.shift(); statistics.killsStats.count--; statistics.killsStats.total = statistics.killsStats.count; }
        }
        __lastLoot = __line.time;
    }
    if (__data.stats) Object.keys(__data.stats).forEach(function(key) {
        if (typeof statistics[key] === 'undefined') statistics[key] = { history: [], total: 0, count: 0 };
        statistics[key].count++; statistics[key].total += __data.stats[key];
        var __hit = { time: __line.time, value: __data.stats[key] }; if (key === 'vehicleDamage' && typeof __line.receivedAt === 'number' && isFinite(__line.receivedAt)) __hit.receivedAt = __line.receivedAt;
        __push(statistics[key].history, __hit);
    });
}
['attackMissesYou','criticalInflicted','criticalTaken','damageDeflected','damageInflicted','damageTaken','energyMatterResource','killsStats','lootStats','mineralResource','pickUp','playerWasKilled','reducedCritical','reducedPiercingDamage','selfHeal','targetDodgedAttack','targetEvadedAttack','targetJammedAttack','targetOutOfRange','universalAmmo','vehicleDamage','vehicleRepaired','youDodgedAttack','youEvadedAttack','youHealed','youMissed','youRepaired','youRevived','youWereHealed','youWereKilled'].forEach(function(key) { if (typeof statistics[key] === 'undefined') statistics[key] = { history: [], total: 0, count: 0 }; });`
}

/** Native equivalent for validated, isolated source data. */
export function* replayBundledGameLogStats(source: any) {
    const checkpoint = source?.checkpoint || {}
    const events = Array.isArray(source?.events) ? source.events : []
    const resets = new Set<number>(Array.isArray(source?.resetPositions) ? source.resetPositions : [])
    let lastLoot = source?.initialClocks?.lastLootTime || 0
    const ignore = new Set(['Brukite', 'Kaldon', 'Nissit', 'Rutol', 'Sopur', 'Trutun', 'Bombardo', 'Caroot', 'Haimoros', 'Papplon', 'Common Dung'])
    const statistics: Record<string, any> = checkpoint.stats ? JSON.parse(JSON.stringify(checkpoint.stats)) : {}
    const push = (list: any[], item: any) => { list.unshift(item); if (list.length > 1000) list.splice(1000) }
    for (let index = 0; index < events.length; index++) {
        if (resets.has(index)) lastLoot = 0
        const line = events[index], data = line.data || {}
        if (data.loot && !ignore.has(data.loot.name)) {
            if (!lastLoot || line.time - lastLoot > 1000) {
                if (!statistics.killsStats) statistics.killsStats = { history: [], total: 0, count: 0 }
                statistics.killsStats.count++; statistics.killsStats.total = statistics.killsStats.count
                push(statistics.killsStats.history, { time: line.time, value: 1 })
            }
            lastLoot = line.time
        }
        if (data.enhancerBroken && statistics.killsStats) {
            if (!lastLoot || line.time - lastLoot <= 1000) {
                if (statistics.killsStats.count === 1) delete statistics.killsStats
                else { statistics.killsStats.history.shift(); statistics.killsStats.count--; statistics.killsStats.total = statistics.killsStats.count }
            }
            lastLoot = line.time
        }
        if (data.stats) Object.keys(data.stats).forEach(key => {
            if (statistics[key] === undefined) statistics[key] = { history: [], total: 0, count: 0 }
            statistics[key].count++; statistics[key].total += data.stats[key]
            push(statistics[key].history, { time: line.time, value: data.stats[key], ...(key === 'vehicleDamage' && Number.isFinite(line.receivedAt) ? { receivedAt: line.receivedAt } : {}) })
        })
        if ((index + 1) % 256 === 0) yield
    }
    for (const key of ['attackMissesYou', 'criticalInflicted', 'criticalTaken', 'damageDeflected', 'damageInflicted', 'damageTaken', 'energyMatterResource', 'killsStats', 'lootStats', 'mineralResource', 'pickUp', 'playerWasKilled', 'reducedCritical', 'reducedPiercingDamage', 'selfHeal', 'targetDodgedAttack', 'targetEvadedAttack', 'targetJammedAttack', 'targetOutOfRange', 'universalAmmo', 'vehicleDamage', 'vehicleRepaired', 'youDodgedAttack', 'youEvadedAttack', 'youHealed', 'youMissed', 'youRepaired', 'youRevived', 'youWereHealed', 'youWereKilled']) {
        if (statistics[key] === undefined) statistics[key] = { history: [], total: 0, count: 0 }
    }
    return { statistics, statsSourceAvailable: !!source }
}

export function calculateBundledGameLogStats(source: any) {
    const replay = replayBundledGameLogStats(source)
    let result = replay.next()
    while (!result.done) result = replay.next()
    return result.value
}

/** Previous bundled source, upgraded only when it has not been edited. */
export const PREVIOUS_GAME_LOG_STATS_SOURCE = DEFAULT_GAME_LOG_STATS_MODULE.source.replace(
    "        var __hit = { time: __line.time, value: __data.stats[key] }; if (key === 'vehicleDamage' && typeof __line.receivedAt === 'number' && isFinite(__line.receivedAt)) __hit.receivedAt = __line.receivedAt;\n        __push(statistics[key].history, __hit);",
    '        __push(statistics[key].history, { time: __line.time, value: __data.stats[key] });'
)
