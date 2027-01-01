const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { publishExecutable } = require('./mac-executable');
const { findMacTesseract, prepareMacTesseract } = require('./mac-tesseract');

const client = path.resolve(__dirname, '..');
const extension = path.resolve(client, '..', 'chrome-extension');
const run = (command, args, cwd, env = process.env) => {
    const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${path.basename(command)} failed (${result.status})`);
};

const HOST = 'EntropiaFlowClient';

/** Compile the native host; Cargo keeps its intermediates beside the sources. */
function buildHost(destination) {
    const manifest = path.join(client, 'src-tauri', 'Cargo.toml');
    run(process.env.ENTROPIA_CARGO || 'cargo', ['build', '--release', '--locked', '--manifest-path', manifest], client);
    publishExecutable(path.join(process.env.CARGO_TARGET_DIR || path.join(client, 'src-tauri', 'target'), 'release', HOST), destination);
}

/** Build the relay, login host, OCR engines, resources, and configuration into `output`. */
function buildMacRuntime(output, { development, prepareOcr }) {
    const id = development ? 'com.entropia.flow.macdev' : 'com.entropia.flow.mac';
    const loginBundle = path.join(output, 'relay', 'login', 'AccountLogin.app', 'Contents');
    fs.mkdirSync(path.join(loginBundle, 'MacOS'), { recursive: true });
    fs.mkdirSync(path.join(output, 'bin'), { recursive: true });
    buildHost(path.join(output, 'bin', HOST));
    // The shared window-restoration path enumerates storage on first launch.
    fs.mkdirSync(path.join(output, '.storage'), { recursive: true });
    const go = process.env.ENTROPIA_GO || 'go';
    run(go, ['build', '-buildvcs=false', ...(development ? [] : ['-trimpath']), '-o', path.join(output, 'relay', 'EntropiaFlowClient-relay'), '.'], path.join(client, 'relay'));
    const tesseract = findMacTesseract();
    prepareMacTesseract(path.join(output, 'relay', 'tesseract'), tesseract.executable, tesseract.dataDir);
    prepareOcr(path.join(output, 'relay', 'rapidocr'));
    const loginSource = path.join(output, 'AccountLogin.generated.swift');
    fs.writeFileSync(loginSource, ['NavigationPolicy.swift', 'CredentialStore.swift', 'WindowBounds.swift', 'AccountLogin.swift'].map(name => fs.readFileSync(path.join(client, 'login', name), 'utf8')).join('\n'));
    const loginBuild = fs.mkdtempSync(path.join(os.tmpdir(), 'entropia-login-build-'));
    try {
        const loginExecutable = path.join(loginBuild, 'AccountLogin');
        run('swiftc', ['-module-cache-path', path.join(output, 'swift-module-cache'), '-o', loginExecutable, loginSource, '-framework', 'AppKit', '-framework', 'WebKit', '-framework', 'Security'], client);
        publishExecutable(loginExecutable, path.join(loginBundle, 'MacOS', 'AccountLogin'));
    } finally { fs.rmSync(loginBuild, { recursive: true, force: true }); }
    fs.mkdirSync(path.join(loginBundle, 'Resources'), { recursive: true });
    fs.copyFileSync(path.join(client, 'login', 'credentialFill.js'), path.join(loginBundle, 'Resources', 'credentialFill.js'));
    fs.writeFileSync(path.join(loginBundle, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}.login</string><key>CFBundleName</key><string>Entropia Sign In</string><key>CFBundleExecutable</key><string>AccountLogin</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`);
    run('npm', ['run', 'stream-types'], extension);
    const webpack = path.join(extension, 'node_modules', '.bin', 'webpack');
    run(webpack, ['--config', 'webpack.stream.dev.js', '--devtool', 'source-map'], extension);
    run(webpack, ['--config', 'webpack.standalone.js'], extension);
    fs.cpSync(path.join(extension, 'dist.win', 'stream'), path.join(client, 'resources', 'stream', 'stream'), { recursive: true, force: true });
    run('npm', ['run', 'build'], client, { ...process.env, ENTROPIA_DEVELOPMENT_BUILD: development ? '1' : '0' });
    fs.cpSync(path.join(client, 'resources'), path.join(output, 'resources'), { recursive: true, force: true });
    fs.cpSync(path.join(extension, 'dist.win'), path.join(output, 'resources', 'stream'), { recursive: true, force: true });
}

module.exports = { HOST, client, run, buildMacRuntime };
