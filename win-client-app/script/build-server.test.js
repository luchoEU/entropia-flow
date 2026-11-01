const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { BuildController } = require('./build-server-core');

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
