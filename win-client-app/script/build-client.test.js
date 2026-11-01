const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { BuildServer } = require('./build-server');
const wait = async predicate => { for (let i = 0; i < 500; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); } throw Error('timeout'); };

test('the command line cancels the displayed build and gets a confirmed result', { skip: process.platform === 'win32' }, async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-cli-'));
    const scripts = path.join(root, 'script'); fs.mkdirSync(scripts);
    for (const name of ['build-client.js', 'build-server.js', 'build-server-core.js', 'build-publish.js', 'publication.js', 'update-server-check.js']) fs.copyFileSync(path.join(__dirname, name), path.join(scripts, name));
    const server = new BuildServer(root, { workRoot: path.join(root, 'work'), start: () => spawn(process.execPath, ['-e', 'setInterval(()=>{}, 1000)'], { detached: true, stdio: 'ignore' }), stop: async child => process.kill(-child.pid, 'SIGKILL'), publish: async () => {} });
    await server.initialize();
    let polling = false;
    const timer = setInterval(async () => { if (!polling) { polling = true; await server.poll(); polling = false; } }, 20);
    const start = spawn(process.execPath, [path.join(scripts, 'build-client.js'), 'start'], { stdio: 'ignore' });
    await wait(() => fs.readdirSync(server.jobs).some(id => server.controller.status(id) === 'RUNNING'));
    const id = fs.readdirSync(server.jobs).find(job => server.controller.status(job) === 'RUNNING');
    // ============================================================================
    // ACT
    // ============================================================================
    const cancel = spawn(process.execPath, [path.join(scripts, 'build-client.js'), 'cancel', id], { stdio: 'ignore' });
    const [cancelExit, startExit] = await Promise.all([new Promise(resolve => cancel.on('close', resolve)), new Promise(resolve => start.on('close', resolve))]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(cancelExit, 0); assert.equal(startExit, 1);
    assert.equal(server.controller.status(id), 'CANCELLED');
    clearInterval(timer); fs.rmSync(root, { recursive: true, force: true });
});
