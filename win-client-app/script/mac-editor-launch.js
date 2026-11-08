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
    fs.writeFileSync(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.entropia.flow.macdev.${kind}.e${id.replace(/-/g, '')}</string><key>CFBundleName</key><string>Entropia Flow${kind === 'overlay' ? '' : ' Editor'}</string><key>CFBundleExecutable</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/><key>NSMicrophoneUsageDescription</key><string>Entropia Flow uses the microphone for voice conversations when you start voice.</string></dict></plist>\n`);
    return bundle;
}

function launch(root, url, options) {
    const bundle = createEditorBundle(root, crypto.randomUUID(), url.split('?')[0] === '/streamView.html' ? 'overlay' : 'editor');
    const child = spawn('open', editorLaunchArguments(root, bundle, url, options), { stdio: 'ignore' });
    const cleanup = () => fs.rmSync(path.dirname(bundle), { recursive: true, force: true });
    child.once('error', error => { cleanup(); console.error(error.message); process.exitCode = 1; });
    child.once('exit', code => { cleanup(); if (code) process.exitCode = code; });
}

if (require.main === module) {
    try { launch(process.argv[2], process.argv[3], JSON.parse(process.argv[4])); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { createEditorBundle, editorLaunchArguments, launch };
