const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

// Windows cannot install into the macOS node_modules on a shared drive.
// Build a snapshot with its own dependencies on the Windows filesystem.
const client = path.resolve(__dirname, '..');
const extension = path.resolve(client, '..', 'chrome-extension');
const isolated = process.env.ENTROPIA_ISOLATED_BUILD === '1';
const temporary = isolated ? extension : fs.mkdtempSync(path.join(os.tmpdir(), 'entropia-stream-'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

try {
    if (!isolated) {
        for (const entry of fs.readdirSync(extension, { withFileTypes: true })) {
            if (entry.name === 'src' || entry.isFile() && /^(package(?:-lock)?\.json|tsconfig.*\.json|webpack.*\.js)$/.test(entry.name)) {
                fs.cpSync(path.join(extension, entry.name), path.join(temporary, entry.name), { recursive: true });
            }
        }
    }
    const options = { cwd: temporary, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: 'true' } };
    if (!isolated) execFileSync(npm, ['install', '--no-audit', '--no-fund'], options);
    execFileSync(npm, ['run', 'stream-dev'], options);
    execFileSync(npm, ['run', 'stream-standalone'], options);
    fs.cpSync(path.join(temporary, 'dist.win'), path.join(client, 'resources', 'stream'), { recursive: true });
} finally {
    if (!isolated) fs.rmSync(temporary, { recursive: true, force: true });
}
