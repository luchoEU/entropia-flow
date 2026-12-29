const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { BuildController } = require('./build-server-core');
const { BuildServer } = require('./build-server');
const { EventEmitter } = require('node:events');

test('reports timestamped state changes and active build heartbeat with latest output', async () => {
    // ARRANGE
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-progress-test-'));
    const id = '11111111-1111-1111-1111-111111111111';
    const dir = path.join(root, '.build-jobs', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'request.json'), '{}');
    const lines = [];
    let now = new Date('2026-11-12T10:00:00.000Z');
    const child = new EventEmitter();
    const server = new BuildServer(root, { start: () => child, report: message => lines.push(message), now: () => now });
    // ACT
    await server.poll();
    fs.writeFileSync(path.join(dir, 'build.log'), 'first line\ncompiling types\n');
    now = new Date('2026-11-12T10:00:30.000Z');
    await server.poll();
    child.emit('close', 1);
    await new Promise(resolve => setImmediate(resolve));
    await server.poll();
    // ASSERT
    assert.ok(lines.some(line => line.includes('2026-11-12T10:00:00.000Z') && line.includes(id) && line.includes('RUNNING')));
    assert.ok(lines.some(line => line.includes('2026-11-12T10:00:30.000Z') && line.includes(id) && line.includes('RUNNING') && line.includes('compiling types')));
    assert.ok(lines.some(line => line.includes(id) && line.includes('FAILURE')));
    fs.rmSync(root, { recursive: true, force: true });
});

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate) { for (let i = 0; i < 200; i++) { if (predicate()) return; await pause(10); } throw new Error('timed out'); }

test('cancel stops only the requested build and preserves the published artifact', { skip: process.platform === 'win32' }, async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-control-test-'));
    fs.writeFileSync(path.join(root, 'published'), 'previous');
    const controller = new BuildController(root, () => spawn(process.execPath, ['-e', 'setInterval(()=>{}, 1000)'], { detached: true, stdio: 'ignore' }));
    controller.enqueue('first'); controller.enqueue('second');
    await controller.tick();
    // ============================================================================
    // ACT
    // ============================================================================
    await controller.cancel('first');
    await until(() => controller.status('first') === 'CANCELLED');
    await controller.tick();
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(controller.status('first'), 'CANCELLED');
    assert.equal(controller.status('second'), 'RUNNING');
    assert.equal(fs.readFileSync(path.join(root, 'published'), 'utf8'), 'previous');
    await controller.cancel('second');
    fs.rmSync(root, { recursive: true, force: true });
});

test('a failed process-tree stop never reports cancellation or publishes on later exit', { skip: process.platform === 'win32' }, async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-control-test-'));
    let child;
    let publications = 0;
    const controller = new BuildController(root, () => {
        child = spawn(process.execPath, ['-e', 'setInterval(()=>{}, 1000)'], { detached: true, stdio: 'ignore' });
        return child;
    }, async () => { publications++; }, async () => { throw new Error('stop failed'); });
    controller.enqueue('one');
    controller.enqueue('two');
    await controller.tick();
    // ============================================================================
    // ACT
    // ============================================================================
    const cancelled = await controller.cancel('one');
    await controller.tick();
    const nextWhileRunning = controller.status('two');
    process.kill(-child.pid, 'SIGKILL');
    await until(() => !controller.active);
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(cancelled, 'CANCEL_FAILED');
    assert.equal(nextWhileRunning, 'QUEUED');
    assert.equal(controller.status('one'), 'CANCEL_FAILED');
    assert.equal(publications, 0);
    fs.rmSync(root, { recursive: true, force: true });
});

test('queued, repeated and unknown cancellation are isolated by build id', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new BuildController('', () => { throw new Error('unexpected start'); });
    controller.enqueue('first');
    controller.enqueue('second');
    // ============================================================================
    // ACT
    // ============================================================================
    const result = [await controller.cancel('first'), await controller.cancel('first'), await controller.cancel('unknown')];
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.deepEqual(result, ['CANCELLED', 'CANCELLED', 'UNKNOWN']);
    assert.equal(controller.status('second'), 'QUEUED');
});

test('cancelling a running process group stops descendant output before acknowledging', { skip: process.platform === 'win32' }, async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-tree-test-'));
    const output = path.join(root, 'heartbeat');
    const script = "const {spawn}=require('child_process'); spawn(process.execPath,['-e',`setInterval(()=>require('fs').appendFileSync(process.argv[1],'x'),10)`,process.argv[1]],{stdio:'ignore'}); setInterval(()=>{},1000)";
    const controller = new BuildController(root, () => spawn(process.execPath, ['-e', script, output], { detached: true, stdio: 'ignore' }));
    controller.enqueue('one'); await controller.tick();
    await until(() => fs.existsSync(output) && fs.statSync(output).size > 0);
    // ============================================================================
    // ACT
    // ============================================================================
    const status = await controller.cancel('one');
    const after = fs.statSync(output).size;
    await pause(100);
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(status, 'CANCELLED');
    assert.equal(fs.statSync(output).size, after);
    fs.rmSync(root, { recursive: true, force: true });
});

test('a later successful build publishes after a cancelled build', { skip: process.platform === 'win32' }, async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-later-test-'));
    const published = path.join(root, 'artifact');
    const controller = new BuildController(root, id => spawn(process.execPath, ['-e', id === 'first' ? 'setInterval(()=>{},1000)' : 'process.exit(0)'], { detached: true, stdio: 'ignore' }), async id => fs.writeFileSync(published, id));
    controller.enqueue('first'); controller.enqueue('second'); await controller.tick();
    // ============================================================================
    // ACT
    // ============================================================================
    await controller.cancel('first');
    await controller.tick();
    await until(() => controller.status('second') === 'SUCCESS');
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(fs.readFileSync(published, 'utf8'), 'second');
    assert.equal(controller.status('first'), 'CANCELLED');
    fs.rmSync(root, { recursive: true, force: true });
});

test('a late cancellation reports publication in progress without cancelling another job', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-publishing-test-'));
    let finish;
    const controller = new BuildController(root, () => spawn(process.execPath, ['-e', 'process.exit(0)'], { detached: true, stdio: 'ignore' }), () => new Promise(resolve => { finish = resolve; }));
    controller.enqueue('first'); controller.enqueue('second'); await controller.tick();
    await until(() => controller.status('first') === 'PUBLISHING');
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await controller.cancel('first');
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(result, 'PUBLISHING');
    assert.equal(controller.status('second'), 'QUEUED');
    finish(); await until(() => controller.status('first') === 'SUCCESS');
    fs.rmSync(root, { recursive: true, force: true });
});

test('records why publication failed in the console and build log', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-publish-error-test-'));
    const id = '22222222-2222-2222-2222-222222222222';
    const dir = path.join(root, '.build-jobs', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'request.json'), '{}');
    const lines = [];
    const child = new EventEmitter();
    const server = new BuildServer(root, { start: () => child, report: message => lines.push(message), publish: async () => { throw new Error('share is locked'); } });
    await server.poll();
    // ============================================================================
    // ACT
    // ============================================================================
    child.emit('close', 0);
    await new Promise(resolve => setImmediate(resolve));
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.ok(lines.some(line => line.includes(id) && line.includes('share is locked')));
    assert.match(fs.readFileSync(path.join(dir, 'build.log'), 'utf8'), /Publication failed: Error: share is locked/);
    fs.rmSync(root, { recursive: true, force: true });
});
