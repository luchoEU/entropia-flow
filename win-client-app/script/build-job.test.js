const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate) {
    for (let i = 0; i < 600; i++) { if (predicate()) return; await pause(50); }
    throw new Error('Timed out waiting for the build descendant');
}

test('Windows job cancellation waits for the build and its descendant to stop', { skip: process.platform !== 'win32', timeout: 90000 }, async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-job-test-'));
    const heartbeat = path.join(root, 'heartbeat');
    const worker = path.join(root, 'worker.js');
    const script = path.join(__dirname, 'build-job.ps1');
    const id = randomUUID();
    fs.writeFileSync(worker, "const {spawn}=require('child_process'); spawn(process.execPath,['-e',\"setInterval(()=>require('fs').appendFileSync(process.argv[1],'x'),10)\",process.argv[3]],{stdio:'ignore'}); setInterval(()=>{},1000);");
    const launcher = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'run', '-Id', id, '-Node', process.execPath, '-Worker', worker, '-Repository', root, '-Destination', heartbeat], { stdio: 'ignore', windowsHide: true });
    const closed = new Promise(resolve => launcher.once('close', resolve));
    try {
        await until(() => fs.existsSync(heartbeat) && fs.statSync(heartbeat).size > 0);
        // ============================================================================
        // ACT
        // ============================================================================
        await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'stop', '-Id', id], { timeout: 70000, windowsHide: true });
        await closed;
        const size = fs.statSync(heartbeat).size;
        await pause(150);
        // ============================================================================
        // ASSERT
        // ============================================================================
        assert.equal(fs.statSync(heartbeat).size, size);
    } finally {
        if (launcher.exitCode === null && launcher.signalCode === null) {
            try { await run('taskkill.exe', ['/PID', String(launcher.pid), '/T', '/F']); } catch {}
            await closed;
        }
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('successful Windows build cleans up lingering descendants before returning success', { skip: process.platform !== 'win32', timeout: 120000 }, async () => {
    // ARRANGE
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-job-cleanup-'));
    const heartbeat = path.join(root, 'heartbeat');
    const worker = path.join(root, 'worker.js');
    const script = path.join(__dirname, 'build-job.ps1');
    const unrelated = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore', windowsHide: true });
    fs.writeFileSync(worker, "const {spawn}=require('child_process'); const c=spawn(process.execPath,['-e',\"setInterval(()=>require('fs').appendFileSync(process.argv[1],'x'),10)\",process.argv[3]],{stdio:'ignore'}); c.unref();");
    const launcher = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'run', '-Id', randomUUID(), '-Node', process.execPath, '-Worker', worker, '-Repository', root, '-Destination', heartbeat], { stdio: 'pipe', windowsHide: true });
    const closed = new Promise(resolve => launcher.once('close', resolve));
    try {
        await until(() => fs.existsSync(heartbeat) && fs.statSync(heartbeat).size > 0);
        // ACT
        const code = await closed;
        const size = fs.statSync(heartbeat).size;
        await pause(150);
        // ASSERT
        assert.equal(code, 0);
        assert.equal(fs.statSync(heartbeat).size, size);
        assert.equal(unrelated.exitCode, null);
    } finally {
        if (launcher.exitCode === null && launcher.signalCode === null) {
            try { await run('taskkill.exe', ['/PID', String(launcher.pid), '/T', '/F']); } catch {}
            await closed;
        }
        unrelated.kill();
        fs.rmSync(root, { recursive: true, force: true });
    }
});
