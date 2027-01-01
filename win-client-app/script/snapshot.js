const fs = require('node:fs');
const path = require('node:path');

function makeSnapshot(source, target) {
    fs.cpSync(source, target, {
        recursive: true,
        filter: entry => {
            const relative = path.relative(source, entry);
            if (!relative) return true;
            if (fs.lstatSync(entry).isSymbolicLink()) return false;
            const pieces = relative.split(path.sep);
            return !pieces.some(part => part === 'node_modules' || part === 'target' || part === '.git' || part === 'dist' || part === '.storage' || part === '.tmp' || part === '.codex' || part === '.agents' || part === '.antigravitycli' || part.startsWith('.build-'));
        },
    });
}
module.exports = { makeSnapshot };
