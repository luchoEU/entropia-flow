const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { publishMainApp } = require('./mac-executable');
const { runtimePath, migrateRuntime, migrateAppStorage } = require('./mac-runtime');
const { HOST, client, run, buildMacRuntime } = require('./mac-build');
const quoteShell = value => `'${value.replace(/'/g, "'\\''")}'`;

if (process.platform !== 'darwin') throw new Error('The Mac development client must be built on macOS');
const legacy = path.join(client, '.mac-dev');
const output = runtimePath(os.homedir());
const started = Date.now();

/** Development keeps a Python environment and reuses it between builds. */
function prepareDevelopmentOcr(rapidRoot) {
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
    const rapidLauncher = path.join(rapidRoot, 'RapidOcrWorker');
    fs.writeFileSync(rapidLauncher, `#!/bin/sh\nexec ${quoteShell(rapidPython)} ${quoteShell(path.join(rapidRoot, 'mac_worker.py'))} "$@"\n`, { mode: 0o755 });
    fs.chmodSync(rapidLauncher, 0o755);
}

try {
    migrateRuntime(legacy, output);
    migrateAppStorage(os.homedir(), output);
    buildMacRuntime(output, { development: true, prepareOcr: prepareDevelopmentOcr });
    publishMainApp({
        source: path.join(output, 'bin', HOST),
        app: path.join(output, 'Entropia Flow Dev.app'),
        name: HOST,
        plist: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.entropia.flow.macdev</string><key>CFBundleName</key><string>Entropia Flow Dev</string><key>CFBundleExecutable</key><string>${HOST}</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/><key>NSMicrophoneUsageDescription</key><string>Entropia Flow uses the microphone for voice conversations when you start voice.</string></dict></plist>\n`,
    });
    console.log(`Mac development build completed in ${((Date.now() - started) / 1000).toFixed(1)} seconds.`);
    if (!process.argv.includes('--build-only')) {
        run('open', ['-g', '-n', '-a', path.join(output, 'Entropia Flow Dev.app'), '--args', `--path=${output}`, '--url=/mac-dev.html'], output);
    }
} catch (error) { console.error('Mac development build failed:', error.message); process.exitCode = 1; }
