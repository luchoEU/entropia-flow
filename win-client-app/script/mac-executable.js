const fs = require('node:fs');
const crypto = require('node:crypto');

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

module.exports = { publishExecutable };
