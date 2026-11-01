const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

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
    fs.writeFileSync(path.join(bin, 'cmd.exe'), '#!/bin/sh\ncase "$PWD" in */chrome-extension) mkdir -p node_modules/lzutf8 ;; */win-client-app) test -d ../chrome-extension/node_modules/lzutf8 ;; esac\n', { mode: 0o755 });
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
