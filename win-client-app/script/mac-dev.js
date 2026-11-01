const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (process.platform !== 'darwin') throw new Error('The Mac development client must be built on macOS');
const client = path.resolve(__dirname, '..');
const extension = path.resolve(client, '..', 'chrome-extension');
const output = path.join(client, '.mac-dev');
const started = Date.now();
const run = (command, args, cwd, env = process.env) => {
    const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${path.basename(command)} failed (${result.status})`);
};

try {
    const loginBundle = path.join(output, 'relay', 'login', 'AccountLogin.app', 'Contents');
    fs.mkdirSync(path.join(loginBundle, 'MacOS'), { recursive: true });
    fs.mkdirSync(path.join(output, 'bin'), { recursive: true });
    // The shared window-restoration path enumerates storage on first launch.
    fs.mkdirSync(path.join(output, '.storage'), { recursive: true });
    const go = process.env.ENTROPIA_GO || 'go';
    run(go, ['build', '-buildvcs=false', '-o', path.join(output, 'relay', 'EntropiaFlowClient-relay'), '.'], path.join(client, 'relay'));
    const loginSource = path.join(output, 'AccountLogin.generated.swift');
    fs.writeFileSync(loginSource, fs.readFileSync(path.join(client, 'login', 'NavigationPolicy.swift'), 'utf8') + '\n' + fs.readFileSync(path.join(client, 'login', 'AccountLogin.swift'), 'utf8'));
    run('swiftc', ['-module-cache-path', path.join(output, 'swift-module-cache'), '-o', path.join(loginBundle, 'MacOS', 'AccountLogin'), loginSource, '-framework', 'AppKit', '-framework', 'WebKit'], client);
    fs.writeFileSync(path.join(loginBundle, 'Info.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.entropia.flow.macdev.login</string><key>CFBundleName</key><string>Entropia Sign In</string><key>CFBundleExecutable</key><string>AccountLogin</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n');
    run('npm', ['run', 'stream-types'], extension);
    const webpack = path.join(extension, 'node_modules', '.bin', 'webpack');
    run(webpack, ['--config', 'webpack.stream.dev.js'], extension);
    run(webpack, ['--config', 'webpack.standalone.js'], extension);
    run('npm', ['run', 'build'], client);
    fs.cpSync(path.join(client, 'resources'), path.join(output, 'resources'), { recursive: true, force: true });
    fs.cpSync(path.join(extension, 'dist.win'), path.join(output, 'resources', 'stream'), { recursive: true, force: true });
    const config = JSON.parse(fs.readFileSync(path.join(client, 'neutralino.config.json'), 'utf8'));
    config.applicationId = 'com.entropia.flow.macdev';
    config.url = '/mac-dev.html';
    config.modes.window.hidden = false;
    config.modes.window.title = 'Entropia Flow';
    config.modes.window.exitProcessOnClose = false;
    fs.writeFileSync(path.join(output, 'neutralino.config.json'), JSON.stringify(config, null, 2) + '\n');
    const architecture = process.arch === 'arm64' ? 'arm64' : 'x64';
    const binaryName = `neutralino-mac_${architecture}`;
    const bundle = path.join(output, 'Entropia Flow Dev.app', 'Contents');
    const executableDir = path.join(bundle, 'MacOS');
    fs.mkdirSync(executableDir, { recursive: true });
    const executable = path.join(executableDir, binaryName);
    fs.copyFileSync(path.join(client, 'bin', binaryName), executable);
    fs.chmodSync(executable, 0o755);
    fs.writeFileSync(path.join(bundle, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.entropia.flow.macdev</string><key>CFBundleName</key><string>Entropia Flow Dev</string><key>CFBundleExecutable</key><string>${binaryName}</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/></dict></plist>\n`);
    const binary = path.join(output, 'bin', binaryName);
    fs.rmSync(binary, { force: true });
    fs.symlinkSync(path.relative(path.dirname(binary), executable), binary);
    console.log(`Mac development build completed in ${((Date.now() - started) / 1000).toFixed(1)} seconds.`);
    if (!process.argv.includes('--build-only')) {
        run('open', ['-g', '-n', '-a', path.join(output, 'Entropia Flow Dev.app'), '--args', '--load-dir-res', `--path=${output}`], output);
    }
} catch (error) { console.error('Mac development build failed:', error.message); process.exitCode = 1; }
