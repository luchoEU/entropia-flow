const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// The update server checks this marker before opening each response. A stale
// marker blocks serving until recovery completes, including after a crash.
function recover(root) {
    const marker = path.join(root, '.build-publishing');
    if (!fs.existsSync(marker)) return;
    const transaction = JSON.parse(fs.readFileSync(marker, 'utf8'));
    for (const file of transaction.created) fs.rmSync(file, { force: true });
    if (transaction.manifestExisted) fs.copyFileSync(transaction.backup, transaction.manifest);
    else fs.rmSync(transaction.manifest, { force: true });
    fs.rmSync(transaction.temporaryManifest, { force: true });
    fs.rmSync(marker);
    fs.rmSync(transaction.directory, { recursive: true, force: true });
}

function publish(root, files, manifest, manifestData) {
    const marker = path.join(root, '.build-publishing');
    if (fs.existsSync(marker)) throw new Error('An earlier publication needs recovery');
    const directory = fs.mkdtempSync(path.join(root, '.build-publish-'));
    const suffix = crypto.randomUUID();
    const backup = path.join(directory, 'manifest');
    const manifestExisted = fs.existsSync(manifest);
    const transaction = { directory, manifest, backup, manifestExisted, guardURL: manifestData.resourcesURL,
        temporaryManifest: `${manifest}.${suffix}.staged`, created: files.map(file => file.destination) };
    let marked = false;
    const temporaryMarker = `${marker}.${suffix}.tmp`;
    try {
        if (files.some(file => fs.existsSync(file.destination))) throw new Error('Versioned build artifact already exists');
        if (manifestExisted) fs.copyFileSync(manifest, backup);
        fs.writeFileSync(temporaryMarker, JSON.stringify(transaction), { flag: 'wx' });
        fs.renameSync(temporaryMarker, marker);
        marked = true;
        for (const file of files) fs.copyFileSync(file.source, file.destination, fs.constants.COPYFILE_EXCL);
        fs.writeFileSync(transaction.temporaryManifest, JSON.stringify(manifestData, null, 2) + '\n');
        fs.renameSync(transaction.temporaryManifest, manifest);
        fs.rmSync(marker); marked = false;
        try { fs.rmSync(directory, { recursive: true, force: true }); }
        catch (error) { console.error('Published successfully; backup cleanup failed:', error.message); }
    } catch (error) {
        if (marked) recover(root);
        else fs.rmSync(directory, { recursive: true, force: true });
        throw error;
    }
}
module.exports = { publish, recover };
