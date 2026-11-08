const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { BuildServer, writeAtomic } = require('./build-server');
const wait = async predicate => { for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); } throw Error('timeout'); };

test('server acknowledges only the identified build after its process exits', { skip: process.platform === 'win32' }, async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-server-'));
    const id = randomUUID(); const other = randomUUID(); const cancelId = randomUUID();
    let published = 0;
    const server = new BuildServer(root, {
        workRoot: path.join(root, 'work'),
        start: () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' }),
        stop: async child => process.kill(-child.pid, 'SIGKILL'),
        publish: async () => { published++; },
    });
    await server.initialize();
    for (const job of [id, other]) { fs.mkdirSync(path.join(server.jobs, job)); writeAtomic(path.join(server.jobs, job, 'request.json'), { id: job }); }
    await server.poll();
    const running = [id, other].find(job => server.controller.status(job) === 'RUNNING');
    const queued = [id, other].find(job => job !== running);
    const dir = path.join(server.jobs, running);
    writeAtomic(path.join(dir, `cancel-${cancelId}.json`), { id: running });
    // ============================================================================
    // ACT
    // ============================================================================
    await server.poll();
    const ack = path.join(dir, `ack-${cancelId}.json`);
    await wait(() => fs.existsSync(ack));
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(JSON.parse(fs.readFileSync(ack)).status, 'CANCELLED');
    assert.equal(server.controller.status(queued), 'QUEUED');
    assert.equal(published, 0);
    fs.rmSync(root, { recursive: true, force: true });
});

test('a queued cancellation is acknowledged without starting a build', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-server-'));
    const id = randomUUID(); const request = randomUUID(); let starts = 0;
    const server = new BuildServer(root, { workRoot: path.join(root, 'work'), start: () => { starts++; throw Error('must not start'); } });
    await server.initialize();
    const dir = path.join(server.jobs, id); fs.mkdirSync(dir);
    writeAtomic(path.join(dir, 'request.json'), { id });
    writeAtomic(path.join(dir, `cancel-${request}.json`), { id });
    // ============================================================================
    // ACT
    // ============================================================================
    await server.poll();
    const ack = path.join(dir, `ack-${request}.json`);
    await wait(() => fs.existsSync(ack));
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(JSON.parse(fs.readFileSync(ack)).status, 'CANCELLED');
    assert.equal(starts, 0);
    fs.rmSync(root, { recursive: true, force: true });
});

test('server restart reports an interrupted build as unknown instead of success', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-server-'));
    const id = randomUUID(); const request = randomUUID();
    const server = new BuildServer(root, { workRoot: path.join(root, 'work') });
    const dir = path.join(server.jobs, id); fs.mkdirSync(dir);
    writeAtomic(path.join(dir, 'request.json'), { id });
    writeAtomic(path.join(dir, 'state.json'), { id, status: 'STARTING' });
    writeAtomic(path.join(dir, `cancel-${request}.json`), { id });
    // ============================================================================
    // ACT
    // ============================================================================
    await server.initialize(); await server.poll();
    const ack = path.join(dir, `ack-${request}.json`);
    await wait(() => fs.existsSync(ack));
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(JSON.parse(fs.readFileSync(ack)).status, 'UNKNOWN');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'))).status, 'UNKNOWN');
    fs.rmSync(root, { recursive: true, force: true });
});

test('server starts without a singleton lock and removes a legacy lock file', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-unlocked-'));
    const scripts = path.join(root, 'script'); fs.mkdirSync(scripts);
    for (const name of ['build-server.js', 'build-server-core.js', 'build-publish.js', 'publication.js', 'update-server-check.js']) fs.copyFileSync(path.join(__dirname, name), path.join(scripts, name));
    const legacy = path.join(root, '.build-server.lock'); fs.writeFileSync(legacy, 'old');
    let first, second;
    try {
        // ========================================================================
        // ACT
        // ========================================================================
        let ready = 0;
        const start = () => { const child = spawn(process.execPath, [path.join(scripts, 'build-server.js')]); child.stdout.on('data', data => { if (String(data).includes('Build server watching')) ready++; }); return child; };
        first = start(); second = start();
        await wait(() => ready === 2 || first.exitCode !== null || second.exitCode !== null);
        // ========================================================================
        // ASSERT
        // ========================================================================
        assert.equal(ready, 2); assert.equal(first.exitCode, null); assert.equal(second.exitCode, null);
        assert.equal(fs.existsSync(legacy), false);
    } finally {
        for (const child of [first, second]) if (child && child.exitCode === null) { child.kill(); await new Promise(resolve => child.once('close', resolve)); }
        fs.rmSync(root, { recursive: true, force: true });
    }
});
