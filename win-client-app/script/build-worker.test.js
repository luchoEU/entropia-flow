const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('stream build reuses dependencies only in an isolated build snapshot', { skip: process.platform === 'win32' }, () => {
    // ARRANGE
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-snapshot-test-'));
    const scriptDir = path.join(root, 'win-client-app', 'script');
    const extension = path.join(root, 'chrome-extension');
    const bin = path.join(root, 'bin');
    fs.mkdirSync(scriptDir, { recursive: true });
    fs.mkdirSync(path.join(extension, 'node_modules'), { recursive: true });
    fs.mkdirSync(bin);
    fs.copyFileSync(path.join(__dirname, 'build-stream.js'), path.join(scriptDir, 'build-stream.js'));
    fs.writeFileSync(path.join(extension, 'package.json'), '{}');
    fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\necho "$*" >> "$LOG"\nmkdir -p dist.win\nprintf result > dist.win/output\n', { mode: 0o755 });
    const log = path.join(root, 'log');
    // ACT
    const result = spawnSync(process.execPath, [path.join(scriptDir, 'build-stream.js')], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG: log, ENTROPIA_ISOLATED_BUILD: '1' } });
    // ASSERT
    assert.equal(result.status, 0, result.stderr.toString());
    assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['run stream-dev', 'run stream-standalone']);
    assert.equal(fs.readFileSync(path.join(root, 'win-client-app', 'resources', 'stream', 'output'), 'utf8'), 'result');
    assert.equal(fs.existsSync(path.join(extension, 'node_modules')), true);
    fs.rmSync(root, { recursive: true, force: true });
});

test('ordinary stream builds install and build outside the shared extension', { skip: process.platform === 'win32' }, () => {
    // ARRANGE
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-shared-test-'));
    const scriptDir = path.join(root, 'win-client-app', 'script');
    const extension = path.join(root, 'chrome-extension');
    const bin = path.join(root, 'bin');
    fs.mkdirSync(scriptDir, { recursive: true });
    fs.mkdirSync(extension); fs.mkdirSync(bin);
    fs.copyFileSync(path.join(__dirname, 'build-stream.js'), path.join(scriptDir, 'build-stream.js'));
    fs.writeFileSync(path.join(extension, 'package.json'), '{}');
    fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\necho "$*" >> "$LOG"\nmkdir -p dist.win\nprintf result > dist.win/output\n', { mode: 0o755 });
    const log = path.join(root, 'log');
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG: log };
    delete env.ENTROPIA_ISOLATED_BUILD;
    // ACT
    const result = spawnSync(process.execPath, [path.join(scriptDir, 'build-stream.js')], { env });
    // ASSERT
    assert.equal(result.status, 0, result.stderr.toString());
    assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['install --no-audit --no-fund', 'run stream-dev', 'run stream-standalone']);
    assert.equal(fs.existsSync(path.join(extension, 'dist.win')), false);
    assert.equal(fs.readFileSync(path.join(root, 'win-client-app', 'resources', 'stream', 'output'), 'utf8'), 'result');
    fs.rmSync(root, { recursive: true, force: true });
});

test('worker builds a separate snapshot without changing the shared source', { skip: process.platform === 'win32' }, () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-worker-'));
    const repo = path.join(root, 'repo'); const destination = path.join(root, 'work'); const bin = path.join(root, 'bin');
    fs.mkdirSync(path.join(repo, 'win-client-app'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'chrome-extension')); fs.mkdirSync(bin);
    fs.writeFileSync(path.join(repo, 'win-client-app', 'source'), 'original');
    fs.writeFileSync(path.join(bin, 'cmd.exe'), '#!/bin/sh\nprintf changed > source\n', { mode: 0o755 });
    // ============================================================================
    // ACT
    // ============================================================================
    const result = spawnSync(process.execPath, [path.join(__dirname, 'build-worker.js'), repo, destination], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(fs.readFileSync(path.join(repo, 'win-client-app', 'source'), 'utf8'), 'original');
    assert.equal(fs.readFileSync(path.join(destination, 'win-client-app', 'source'), 'utf8'), 'changed');
    fs.rmSync(root, { recursive: true, force: true });
});

test('worker installs extension dependencies in the snapshot before packaging the client', { skip: process.platform === 'win32' }, () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-worker-deps-'));
    const repo = path.join(root, 'repo'); const destination = path.join(root, 'work'); const bin = path.join(root, 'bin');
    fs.mkdirSync(path.join(repo, 'win-client-app'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'chrome-extension')); fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'cmd.exe'), '#!/bin/sh\ncase "$PWD" in */chrome-extension) mkdir -p node_modules/lzutf8 ;; */win-client-app) test -d ../chrome-extension/node_modules/lzutf8 && test "$ENTROPIA_ISOLATED_BUILD" = 1 ;; esac\n', { mode: 0o755 });
    // ============================================================================
    // ACT
    // ============================================================================
    const result = spawnSync(process.execPath, [path.join(__dirname, 'build-worker.js'), repo, destination], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(result.status, 0, result.stderr.toString());
    assert.ok(fs.existsSync(path.join(destination, 'chrome-extension', 'node_modules', 'lzutf8')));
    assert.ok(!fs.existsSync(path.join(repo, 'chrome-extension', 'node_modules')));
    fs.rmSync(root, { recursive: true, force: true });
});

test('normal builds verify pinned Neutralino files and reject missing or altered files', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { verifyNeutralino } = require('./neutralino-deps');
    const { createHash } = require('node:crypto');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neutralino-pins-'));
    fs.mkdirSync(path.join(root, 'bin')); fs.mkdirSync(path.join(root, 'resources', 'js'), { recursive: true });
    const files = { 'bin/neutralino-win_x64.exe': Buffer.from('MZ verified binary'), 'resources/js/neutralino.js': Buffer.from('Neutralino client 6.10.0') };
    for (const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(root, name), value);
    const pins = { binaryVersion: '6.10.0', clientVersion: '6.10.0', files: Object.fromEntries(Object.entries(files).map(([name, value]) => [name, createHash('sha256').update(value).digest('hex')])) };
    fs.writeFileSync(path.join(root, 'neutralino.config.json'), JSON.stringify({ cli: { binaryVersion: '6.10.0', clientVersion: '6.10.0' } }));
    fs.writeFileSync(path.join(root, 'neutralino-deps.json'), JSON.stringify(pins));
    try {
        // ========================================================================
        // ACT
        // ========================================================================
        verifyNeutralino(root);
        fs.appendFileSync(path.join(root, 'bin/neutralino-win_x64.exe'), 'altered');
        // ========================================================================
        // ASSERT
        // ========================================================================
        assert.throws(() => verifyNeutralino(root), /hash|mismatch/i);
        fs.writeFileSync(path.join(root, 'bin/neutralino-win_x64.exe'), files['bin/neutralino-win_x64.exe']);
        fs.unlinkSync(path.join(root, 'resources/js/neutralino.js'));
        assert.throws(() => verifyNeutralino(root), /missing/i);
        fs.writeFileSync(path.join(root, 'resources/js/neutralino.js'), files['resources/js/neutralino.js']);
        fs.writeFileSync(path.join(root, 'neutralino.config.json'), JSON.stringify({ cli: { binaryVersion: '7.0.0', clientVersion: '6.10.0' } }));
        assert.throws(() => verifyNeutralino(root), /version mismatch/i);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
