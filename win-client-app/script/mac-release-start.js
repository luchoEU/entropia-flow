// Runs from inside Entropia Flow.app. The bundle is never written to: the client runs
// from a copy in Application Support, replaced when the app holds a different build.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { publishMainApp } = require('./mac-executable');
const { legacyClientRunning } = require('./mac-runtime');

const BINARY = 'neutralino-mac_arm64';
const PLIST = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.entropia.flow.mac</string><key>CFBundleName</key><string>Entropia Flow</string><key>CFBundleExecutable</key><string>${BINARY}</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/></dict></plist>\n`;

const quoteShell = value => `'${value.replace(/'/g, "'\\''")}'`;
const readStamp = root => { try { return fs.readFileSync(path.join(root, 'build-id'), 'utf8'); } catch (error) { if (error.code === 'ENOENT') return undefined; throw error; } };

/** Copy the bundled runtime into place, keeping the state of the previous one. */
function installRuntime(payload, home, isRunning = legacyClientRunning) {
    const support = path.join(home, 'Library', 'Application Support', 'Entropia Flow');
    const runtime = path.join(support, 'runtime');
    const storage = path.join(home, 'Documents', 'Entropia Flow', 'storage');
    const running = isRunning(runtime);
    if (readStamp(runtime) !== readStamp(payload)) {
        if (running) throw new Error('Exit Entropia Flow before opening a different version.');
        const staging = path.join(support, 'runtime.new');
        fs.rmSync(staging, { recursive: true, force: true });
        fs.cpSync(payload, staging, { recursive: true, verbatimSymlinks: true });
        const state = path.join(runtime, 'state');
        if (fs.existsSync(state)) fs.cpSync(state, path.join(staging, 'state'), { recursive: true });
        fs.rmSync(runtime, { recursive: true, force: true });
        fs.renameSync(staging, runtime);
    }
    // The client's log has no rotation; start each session with an empty one.
    if (!running) fs.rmSync(path.join(runtime, 'neutralinojs.log'), { force: true });
    fs.mkdirSync(storage, { recursive: true });
    const link = path.join(runtime, '.storage');
    if (!fs.existsSync(link)) fs.symlinkSync(storage, link, 'dir');
    const launcher = path.join(runtime, 'launch-editor');
    fs.writeFileSync(launcher, `#!/bin/sh\nexec ${quoteShell(path.join(runtime, 'node', 'node'))} ${quoteShell(path.join(runtime, 'mac-editor-launch.js'))} "$@"\n`, { mode: 0o755 });
    fs.chmodSync(launcher, 0o755);
    return { runtime, running };
}

function start() {
    const { runtime, running } = installRuntime(__dirname, os.homedir());
    const app = path.join(runtime, 'Entropia Flow.app');
    // Republishing would replace the signature of a running app.
    if (!running) publishMainApp({ source: path.join(runtime, 'bin', BINARY), app, name: BINARY, plist: PLIST, binary: path.join(runtime, 'bin', BINARY) });
    const opened = spawnSync('/usr/bin/open', ['-n', '-a', app, '--env', `DYLD_INSERT_LIBRARIES=${path.join(runtime, 'bin', 'mac-menu.dylib')}`, '--args', '--load-dir-res', `--path=${runtime}`], { cwd: runtime, encoding: 'utf8' });
    if (opened.status !== 0) throw new Error(`Could not open the client. ${opened.stderr}`);
}

if (require.main === module) {
    try { start(); }
    catch (error) {
        spawnSync('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'display alert "Entropia Flow could not start" message (item 1 of argv)', '-e', 'end run', error.message]);
        process.exitCode = 1;
    }
}
module.exports = { installRuntime };
