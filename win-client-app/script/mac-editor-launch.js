const launcherStarted = Date.now();
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const optionNames = {
    title: 'title', icon: 'icon', width: 'width', height: 'height', minWidth: 'min-width', minHeight: 'min-height',
    center: 'center', alwaysOnTop: 'always-on-top', transparent: 'transparent', borderless: 'borderless',
    hidden: 'hidden', exitProcessOnClose: 'exit-process-on-close', enableInspector: 'enable-inspector',
};

function editorLaunchArguments(root, bundle, url, options) {
    return ['-W', '-n', '-a', bundle, '--env', `DYLD_INSERT_LIBRARIES=${path.join(root, 'bin', 'mac-menu.dylib')}`, '--args', '--load-dir-res', `--path=${root}`, `--url=${url}`,
        ...Object.entries(optionNames).flatMap(([key, name]) => options[key] === undefined ? [] : [`--window-${name}=${options[key]}`])];
}

// The main app's identifier prefixes each window identity, keeping release and development apart.
function applicationId(root) {
    try { return JSON.parse(fs.readFileSync(path.join(root, 'neutralino.config.json'), 'utf8')).applicationId; }
    catch (error) { if (error.code !== 'ENOENT') throw error; return 'com.entropia.flow.macdev'; }
}

function createEditorBundle(root, id, kind = 'editor') {
    if (kind !== 'editor' && kind !== 'overlay') throw new Error('Invalid window type');
    const bundle = path.join(root, 'editor-apps', `${kind}-${id}`, kind === 'overlay' ? 'Entropia Flow.app' : 'Entropia Flow Editor.app');
    const contents = path.join(bundle, 'Contents');
    const executableDir = path.join(contents, 'MacOS');
    fs.mkdirSync(executableDir, { recursive: true });
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const name = `neutralino-mac_${arch}`;
    fs.copyFileSync(path.join(root, 'bin', name), path.join(executableDir, name));
    fs.chmodSync(path.join(executableDir, name), 0o755);
    fs.writeFileSync(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${applicationId(root)}.${kind}.e${id.replace(/-/g, '')}</string><key>CFBundleName</key><string>Entropia Flow${kind === 'overlay' ? '' : ' Editor'}</string><key>CFBundleExecutable</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/><key>NSMicrophoneUsageDescription</key><string>Entropia Flow uses the microphone for voice conversations when you start voice.</string></dict></plist>\n`);
    return bundle;
}

// A reservation is never reclaimed merely because its launcher disappeared:
// the application started by `open` could still be alive after such a crash.
function reservePreparedBundle(root, kind, limit = 32) {
    if (kind !== 'editor' && kind !== 'overlay') throw new Error('Invalid window type');
    const slots = path.join(root, 'prepared-app-slots', kind);
    fs.mkdirSync(slots, { recursive: true });
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const binary = path.join(root, 'bin', `neutralino-mac_${arch}`);
    const stat = fs.statSync(binary);
    const signature = JSON.stringify([1, stat.dev, stat.ino, stat.size, stat.mtimeMs, arch]);
    for (let index = 0; index < limit; index++) {
        const lock = path.join(slots, `${index}.lock`);
        try { fs.mkdirSync(lock); }
        catch (error) { if (error.code === 'EEXIST') continue; throw error; }
        let released = false;
        const release = () => { if (!released) { released = true; fs.rmSync(lock, { recursive: true, force: true }); } };
        try {
            const id = `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
            const directory = path.join(root, 'editor-apps', `${kind}-${id}`);
            const bundle = path.join(directory, kind === 'overlay' ? 'Entropia Flow.app' : 'Entropia Flow Editor.app');
            const marker = path.join(directory, 'prepared-signature');
            let valid = false;
            try { valid = fs.readFileSync(marker, 'utf8') === signature && fs.existsSync(path.join(bundle, 'Contents', 'Info.plist')) && fs.existsSync(path.join(bundle, 'Contents', 'MacOS', `neutralino-mac_${arch}`)); } catch { /* Prepare the slot. */ }
            if (!valid) {
                fs.rmSync(directory, { recursive: true, force: true });
                createEditorBundle(root, id, kind);
                fs.writeFileSync(marker, signature);
            }
            return { bundle, release, cleanupPath: lock };
        } catch (error) { release(); throw error; }
    }
    return undefined;
}

function reportLaunchTiming(root, request, launcher, bundle, dispatch, append = fs.appendFile) {
    try { append(path.join(root, 'diagnostics', 'mac-window-launch.log'), JSON.stringify({ request, launcher, bundle, dispatch }) + '\n', () => {}); }
    catch { /* Optional diagnostics must not affect launching. */ }
}

function launch(root, url, options, requestedAt) {
    const kind = url.split('?')[0] === '/streamView.html' ? 'overlay' : 'editor';
    let prepared;
    try { prepared = reservePreparedBundle(root, kind); } catch { /* A unique bundle remains available. */ }
    const bundle = prepared?.bundle ?? createEditorBundle(root, crypto.randomUUID(), kind);
    const bundleReady = Date.now();
    const cleanupPath = prepared?.cleanupPath ?? path.dirname(bundle);
    const args = editorLaunchArguments(root, bundle, url, options).slice(7);
    const child = spawn(path.join(root, 'bin', 'mac-window-supervisor'), [bundle, cleanupPath, path.join(root, 'bin', 'mac-menu.dylib'), ...args], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const request = Number(requestedAt);
    reportLaunchTiming(root, Number.isSafeInteger(request) && request > 0 ? request : null, launcherStarted, bundleReady, Date.now());
    let response = '';
    let spawned = false;
    child.once('spawn', () => { spawned = true; child.unref(); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', data => { response += data; });
    child.stdout.once('end', () => { if (response !== 'OK\n') { console.error('Mac window launch failed'); process.exitCode = 1; } });
    child.once('error', error => {
        if (!spawned) prepared ? prepared.release() : fs.rmSync(path.dirname(bundle), { recursive: true, force: true });
        console.error(error.message); process.exitCode = 1;
    });
}

if (require.main === module) {
    try { launch(process.argv[2], process.argv[3], JSON.parse(process.argv[4]), process.argv[5]); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { createEditorBundle, editorLaunchArguments, launch, reportLaunchTiming, reservePreparedBundle };
