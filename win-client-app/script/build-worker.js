const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { makeSnapshot } = require('./snapshot');

const [repository, destination] = process.argv.slice(2);
try {
    fs.mkdirSync(destination, { recursive: true });
    makeSnapshot(path.join(repository, 'win-client-app'), path.join(destination, 'win-client-app'));
    makeSnapshot(path.join(repository, 'chrome-extension'), path.join(destination, 'chrome-extension'));
    const client = path.join(destination, 'win-client-app');
    const extension = path.join(destination, 'chrome-extension');
    // Do not let a cancellable build install software outside its snapshot.
    if (process.platform === 'win32' && ![path.join(client, 'relay', 'tesseract.exe'), 'C:\\Program Files\\Tesseract-OCR\\tesseract.exe', 'C:\\Program Files (x86)\\Tesseract-OCR\\tesseract.exe'].some(file => fs.existsSync(file))) throw new Error('Install Tesseract before starting a remote build');
    const dependencies = spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm install --no-audit --no-fund'], { cwd: extension, stdio: 'inherit', windowsHide: true, env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: 'true' } });
    if (dependencies.error) throw dependencies.error;
    if (dependencies.status !== 0) throw new Error('Extension dependency installation failed');
    const result = spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm install && npm run pack'], { cwd: client, stdio: 'inherit', windowsHide: true, env: { ...process.env, ENTROPIA_DEVELOPMENT_BUILD: '0', ENTROPIA_ISOLATED_BUILD: '1' } });
    if (result.error) throw result.error;
    process.exitCode = result.status === 0 ? 0 : 1;
} catch (error) { console.error(error.message); process.exitCode = 1; }
