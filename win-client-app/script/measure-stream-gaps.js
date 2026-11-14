#!/usr/bin/env node
// Measures completed storage publications, a proxy for main-window stream sends.
const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

function summarize(observations, durationMs, thresholdMs) {
    const changes = observations.slice(1);
    const gaps = changes.slice(1).map((entry, i) => entry.time - changes[i].time);
    const missed = observations.some((entry, i) => i && entry.version !== observations[i - 1].version + 1);
    const sorted = [...gaps].sort((a, b) => a - b);
    return {
        durationMs: Math.round(durationMs), publicationsObserved: changes.length,
        gapsMs: gaps.map(Math.round), minGapMs: sorted.length ? Math.round(sorted[0]) : null,
        medianGapMs: sorted.length ? Math.round((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2) : null,
        maxGapMs: sorted.length ? Math.round(sorted[sorted.length - 1]) : null,
        thresholdMs, slowGaps: gaps.filter(gap => gap >= thresholdMs).length,
        complete: !missed && gaps.length > 0,
    };
}

async function measure(file, durationMs, thresholdMs, pollMs = 10) {
    const start = performance.now(), observations = [];
    while (performance.now() - start < durationMs) {
        const value = (await fs.readFile(file, 'utf8')).trim();
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error('Stream version is invalid or being written; retry the measurement.');
        const version = Number(value);
        if (!observations.length || observations[observations.length - 1].version !== version) observations.push({ version, time: performance.now() - start });
        await new Promise(resolve => setTimeout(resolve, pollMs));
    }
    return summarize(observations, performance.now() - start, thresholdMs);
}

async function main() {
    const [directory, duration = '20', threshold = '0.2'] = process.argv.slice(2);
    const seconds = Number(duration), limit = Number(threshold);
    if (!directory || !Number.isFinite(seconds) || seconds <= 0 || !Number.isFinite(limit) || limit <= 0) {
        throw new Error('Usage: node script/measure-stream-gaps.js <storage-directory> [duration-seconds=20] [gap-threshold-seconds=0.2]');
    }
    const result = await measure(path.join(directory, 'streamVer.neustorage'), seconds * 1000, limit * 1000);
    console.log(JSON.stringify(result, null, 2));
    if (!result.complete) { console.error('Inconclusive: fewer than two publications were observed, or versions were missed or reset.'); process.exitCode = 2; }
    else if (result.slowGaps) process.exitCode = 1;
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 2; });
module.exports = { summarize, measure };
