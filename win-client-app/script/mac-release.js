// Builds the public macOS app and its ZIP into dist/.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { client, run, buildMacRuntime } = require('./mac-build');
const { dependencies } = require('./mac-tesseract');
const { execFileSync } = require('node:child_process');

const MACH_O = new Set(['cffaedfe', 'cafebabe']);

function machOFiles(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) return machOFiles(file);
        if (!entry.isFile()) return [];
        const magic = Buffer.alloc(4), handle = fs.openSync(file, 'r');
        try { fs.readSync(handle, magic, 0, 4, 0); } finally { fs.closeSync(handle); }
        return MACH_O.has(magic.toString('hex')) ? [file] : [];
    });
}

/** Freeze the OCR worker so users need no Python. */
function freezeOcr(work) {
    return rapidRoot => {
        const venv = path.join(work, 'venv');
        const python = path.join(venv, 'bin', 'python');
        if (!fs.existsSync(python)) run(process.env.ENTROPIA_PYTHON || 'python3', ['-m', 'venv', venv], client);
        run(python, ['-m', 'pip', 'install', 'rapidocr-onnxruntime==1.4.4', 'numpy<2', 'opencv-python==4.10.0.84', 'pyinstaller==6.11.1'], client);
        run(python, ['-m', 'PyInstaller', '--noconfirm', '--clean', '--name', 'worker', '--collect-all', 'rapidocr_onnxruntime',
            '--distpath', path.join(work, 'pyinstaller'), '--workpath', path.join(work, 'pyinstaller-build'), '--specpath', work,
            path.join(client, 'relay', 'rapidocr', 'mac_worker.py')], client);
        fs.mkdirSync(rapidRoot, { recursive: true });
        fs.cpSync(path.join(work, 'pyinstaller', 'worker'), path.join(rapidRoot, 'worker'), { recursive: true, verbatimSymlinks: true });
        fs.cpSync(path.join(client, 'relay', 'rapidocr', 'models'), path.join(rapidRoot, 'models'), { recursive: true });
        fs.writeFileSync(path.join(rapidRoot, 'RapidOcrWorker'), '#!/bin/sh\nexec "$(dirname "$0")/worker/worker" "$@"\n', { mode: 0o755 });
    };
}

function build() {
    if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('The macOS release must be built on an Apple silicon Mac');
    const { version } = JSON.parse(fs.readFileSync(path.join(client, 'package.json'), 'utf8'));
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`A release version must be X.Y.Z, not ${version}`);
    const node = fs.realpathSync(process.execPath);
    const external = dependencies(execFileSync('otool', ['-L', node], { encoding: 'utf8' })).filter(name => !name.startsWith('/usr/lib/') && !name.startsWith('/System/'));
    if (external.length) throw new Error(`Build with the official Node.js release; ${node} needs ${external.join(', ')}`);

    const work = path.join(client, '.mac-release');
    const app = path.join(work, 'stage', 'Entropia Flow.app');
    const contents = path.join(app, 'Contents');
    const runtime = path.join(contents, 'Resources', 'runtime');
    fs.rmSync(path.join(work, 'stage'), { recursive: true, force: true });
    fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
    buildMacRuntime(runtime, { development: false, prepareOcr: freezeOcr(work) });
    // Build intermediates and the empty storage placeholder do not ship.
    for (const name of ['swift-module-cache', 'AccountLogin.generated.swift', '.storage']) fs.rmSync(path.join(runtime, name), { recursive: true, force: true });
    fs.copyFileSync(path.join(client, 'bin', 'neutralino-mac_arm64'), path.join(runtime, 'bin', 'neutralino-mac_arm64'));
    fs.chmodSync(path.join(runtime, 'bin', 'neutralino-mac_arm64'), 0o755);
    fs.mkdirSync(path.join(runtime, 'node'));
    fs.copyFileSync(node, path.join(runtime, 'node', 'node'));
    fs.chmodSync(path.join(runtime, 'node', 'node'), 0o755);
    for (const name of ['mac-release-start.js', 'mac-executable.js', 'mac-runtime.js']) fs.copyFileSync(path.join(client, 'script', name), path.join(runtime, name));
    fs.writeFileSync(path.join(runtime, 'build-id'), `${version} ${crypto.randomUUID()}\n`);

    run('clang', ['-arch', 'arm64', '-mmacosx-version-min=15.0', '-o', path.join(contents, 'MacOS', 'EntropiaFlow'), path.join(client, 'script', 'mac-release-launcher.c')], client);
    fs.writeFileSync(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.entropia.flow.mac.launcher</string><key>CFBundleName</key><string>Entropia Flow</string><key>CFBundleExecutable</key><string>EntropiaFlow</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>${version}</string><key>LSMinimumSystemVersion</key><string>15.0</string><key>LSUIElement</key><true/></dict></plist>\n`);
    for (const file of machOFiles(runtime)) run('codesign', ['--force', '--sign', '-', file], client);
    run('codesign', ['--force', '--sign', '-', app], client);
    run('codesign', ['--verify', '--strict', app], client);

    const archive = path.join(client, 'dist', `EntropiaFlowClient_v${version}-mac-arm64.zip`);
    fs.mkdirSync(path.dirname(archive), { recursive: true });
    fs.rmSync(archive, { force: true });
    run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, archive], client);
    console.log(`Created ${archive}`);
}

try { build(); }
catch (error) { console.error('macOS release build failed:', error.message); process.exitCode = 1; }
