const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/** Publish a new inode so a running signed executable is never overwritten. */
function publishExecutable(source, destination) {
    const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
    try {
        fs.copyFileSync(source, temporary, fs.constants.COPYFILE_EXCL);
        fs.chmodSync(temporary, 0o755);
        fs.renameSync(temporary, destination);
    } catch (error) {
        try { fs.unlinkSync(temporary); } catch (cleanup) { if (cleanup.code !== 'ENOENT') throw cleanup; }
        throw error;
    }
}

/**
 * macOS grants notification permission only to a bundle signed as a whole.
 */
function publishMainApp({ source, app, name, plist, codesign = 'codesign' }) {
    const contents = path.join(app, 'Contents');
    fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
    publishExecutable(source, path.join(contents, 'MacOS', name));
    fs.writeFileSync(path.join(contents, 'Info.plist'), plist);
    // Only the current executable stays: a cached launch can still start an old one,
    // and codesign rejects the files a launch without the runtime path leaves here.
    for (const leftover of fs.readdirSync(path.join(contents, 'MacOS'))) {
        if (leftover !== name) fs.rmSync(path.join(contents, 'MacOS', leftover), { recursive: true, force: true });
    }
    const signing = spawnSync(codesign, ['--force', '--sign', '-', app], { encoding: 'utf8' });
    if (signing.error) throw signing.error;
    if (signing.status !== 0) throw new Error(`App signing failed: ${signing.stderr.trim()}`);
}

module.exports = { publishExecutable, publishMainApp };
