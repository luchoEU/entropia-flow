const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { publishExecutable } = require('./mac-executable');
const { runtimePath, migrateRuntime, migrateAppStorage, macRuntimeConfig } = require('./mac-runtime');
const { findMacTesseract, prepareMacTesseract } = require('./mac-tesseract');
const os = require('node:os');

if (process.platform !== 'darwin') throw new Error('The Mac development client must be built on macOS');
const client = path.resolve(__dirname, '..');
const extension = path.resolve(client, '..', 'chrome-extension');
const legacy = path.join(client, '.mac-dev');
const output = runtimePath(os.homedir());
const started = Date.now();
const run = (command, args, cwd, env = process.env) => {
    const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${path.basename(command)} failed (${result.status})`);
};

try {
    migrateRuntime(legacy, output);
    migrateAppStorage(os.homedir(), output);
    const loginBundle = path.join(output, 'relay', 'login', 'AccountLogin.app', 'Contents');
    fs.mkdirSync(path.join(loginBundle, 'MacOS'), { recursive: true });
    fs.mkdirSync(path.join(output, 'bin'), { recursive: true });
    const menuBuild = fs.mkdtempSync(path.join(os.tmpdir(), 'entropia-menu-build-'));
    try {
        const menuLibrary = path.join(menuBuild, 'mac-menu.dylib');
        run('clang', ['-fobjc-arc', '-dynamiclib', '-framework', 'AppKit', '-framework', 'WebKit', '-framework', 'UserNotifications', '-o', menuLibrary, path.join(client, 'script', 'mac-menu.m'), path.join(client, 'script', 'mac-window.m')], client);
        publishExecutable(menuLibrary, path.join(output, 'bin', 'mac-menu.dylib'));
        const supervisor = path.join(menuBuild, 'mac-window-supervisor');
        run('clang', ['-fobjc-arc', '-framework', 'AppKit', '-o', supervisor, path.join(client, 'script', 'mac-window-supervisor.m')], client);
        publishExecutable(supervisor, path.join(output, 'bin', 'mac-window-supervisor'));
    } finally { fs.rmSync(menuBuild, { recursive: true, force: true }); }
    // The shared window-restoration path enumerates storage on first launch.
    fs.mkdirSync(path.join(output, '.storage'), { recursive: true });
    const go = process.env.ENTROPIA_GO || 'go';
    run(go, ['build', '-buildvcs=false', '-o', path.join(output, 'relay', 'EntropiaFlowClient-relay'), '.'], path.join(client, 'relay'));
    const tesseract = findMacTesseract();
    prepareMacTesseract(path.join(output, 'relay', 'tesseract'), tesseract.executable, tesseract.dataDir);
    const rapidRoot = path.join(output, 'relay', 'rapidocr');
    const rapidPython = path.join(rapidRoot, 'venv310', 'bin', 'python');
    fs.mkdirSync(rapidRoot, { recursive: true });
    const runtimeReady = spawnSync(rapidPython, ['-c', 'import rapidocr_onnxruntime, cv2, onnxruntime'], { stdio: 'ignore' }).status === 0;
    if (!runtimeReady) {
        const python = ['python3.12', 'python3.11', 'python3.10', 'python3.9'].find(name => spawnSync(name, ['-c', 'import sys; assert (3,9) <= sys.version_info[:2] < (3,13)'], { stdio: 'ignore' }).status === 0);
        if (!python) throw new Error('RapidOCR requires Python 3.9–3.12 to prepare its local runtime');
        run(python, ['-m', 'venv', path.join(rapidRoot, 'venv310')], client);
        run(rapidPython, ['-m', 'pip', 'install', 'rapidocr-onnxruntime==1.4.4', 'numpy<2', 'opencv-python==4.10.0.84'], client);
    }
    fs.cpSync(path.join(client, 'relay', 'rapidocr', 'models'), path.join(rapidRoot, 'models'), { recursive: true, force: true });
    fs.copyFileSync(path.join(client, 'relay', 'rapidocr', 'mac_worker.py'), path.join(rapidRoot, 'mac_worker.py'));
    const shellQuote = value => `'${value.replace(/'/g, "'\\''")}'`;
    const rapidLauncher = path.join(rapidRoot, 'RapidOcrWorker');
    fs.writeFileSync(rapidLauncher, `#!/bin/sh\nexec ${shellQuote(rapidPython)} ${shellQuote(path.join(rapidRoot, 'mac_worker.py'))} "$@"\n`, { mode: 0o755 });
    fs.chmodSync(rapidLauncher, 0o755);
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
    fs.writeFileSync(path.join(loginBundle, 'Info.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.entropia.flow.macdev.login</string><key>CFBundleName</key><string>Entropia Sign In</string><key>CFBundleExecutable</key><string>AccountLogin</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n');
    run('npm', ['run', 'stream-types'], extension);
    const webpack = path.join(extension, 'node_modules', '.bin', 'webpack');
    run(webpack, ['--config', 'webpack.stream.dev.js', '--devtool', 'source-map'], extension);
    run(webpack, ['--config', 'webpack.standalone.js'], extension);
    fs.cpSync(path.join(extension, 'dist.win', 'stream'), path.join(client, 'resources', 'stream', 'stream'), { recursive: true, force: true });
    run('npm', ['run', 'build'], client, { ...process.env, ENTROPIA_DEVELOPMENT_BUILD: '1' });
    fs.cpSync(path.join(client, 'resources'), path.join(output, 'resources'), { recursive: true, force: true });
    fs.cpSync(path.join(extension, 'dist.win'), path.join(output, 'resources', 'stream'), { recursive: true, force: true });
    fs.copyFileSync(path.join(client, 'script', 'mac-editor-launch.js'), path.join(output, 'mac-editor-launch.js'));
    const quoteShell = value => `'${value.replace(/'/g, "'\\''")}'`;
    const editorLauncher = path.join(output, 'launch-editor');
    fs.writeFileSync(editorLauncher, `#!/bin/sh\nexec ${quoteShell(process.execPath)} ${quoteShell(path.join(output, 'mac-editor-launch.js'))} "$@"\n`, { mode: 0o755 });
    fs.chmodSync(editorLauncher, 0o755);
    const config = macRuntimeConfig(JSON.parse(fs.readFileSync(path.join(client, 'neutralino.config.json'), 'utf8')));
    fs.writeFileSync(path.join(output, 'neutralino.config.json'), JSON.stringify(config, null, 2) + '\n');
    const architecture = process.arch === 'arm64' ? 'arm64' : 'x64';
    const binaryName = `neutralino-mac_${architecture}`;
    const bundle = path.join(output, 'Entropia Flow Dev.app', 'Contents');
    const executableDir = path.join(bundle, 'MacOS');
    fs.mkdirSync(executableDir, { recursive: true });
    const executable = path.join(executableDir, binaryName);
    publishExecutable(path.join(client, 'bin', binaryName), executable);
    fs.writeFileSync(path.join(bundle, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.entropia.flow.macdev</string><key>CFBundleName</key><string>Entropia Flow Dev</string><key>CFBundleExecutable</key><string>${binaryName}</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/></dict></plist>\n`);
    const binary = path.join(output, 'bin', binaryName);
    fs.rmSync(binary, { force: true });
    fs.symlinkSync(path.relative(path.dirname(binary), executable), binary);
    console.log(`Mac development build completed in ${((Date.now() - started) / 1000).toFixed(1)} seconds.`);
    if (!process.argv.includes('--build-only')) {
        run('open', ['-g', '-n', '-a', path.join(output, 'Entropia Flow Dev.app'), '--env', `DYLD_INSERT_LIBRARIES=${path.join(output, 'bin', 'mac-menu.dylib')}`, '--args', '--load-dir-res', `--path=${output}`], output);
    }
} catch (error) { console.error('Mac development build failed:', error.message); process.exitCode = 1; }
