const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

function runtimePath(home) {
    return path.join(home, 'Library', 'Application Support', 'Entropia Flow Mac Dev');
}

function legacyClientRunning(legacy) {
    const result = spawnSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8' });
    if (result.error || result.status !== 0) throw new Error('Could not check whether the old Mac client is running');
    return result.stdout.split('\n').some(command => command.includes(legacy) &&
        (command.includes('neutralino-mac_') || command.includes('EntropiaFlowClient-relay') || command.includes('AccountLogin.app/')));
}

/** Copy user data once, with an explicit conflict check and no changes to the source. */
function migrateRuntime(legacy, output, isRunning = legacyClientRunning) {
    const marker = path.join(output, '.migration-complete');
    if (fs.existsSync(marker)) return;
    const names = ['.storage', 'state'].filter(name => fs.existsSync(path.join(legacy, name)));
    if (names.length && isRunning(legacy)) throw new Error('The old Mac client is running; exit it before migrating data');
    for (const name of names) {
        if (fs.existsSync(path.join(output, name))) throw new Error(`Migration destination already exists: ${name}`);
    }
    fs.mkdirSync(output, { recursive: true });
    const stage = path.join(output, `.migration-${crypto.randomUUID()}`);
    const published = [];
    try {
        fs.mkdirSync(stage);
        for (const name of names) fs.cpSync(path.join(legacy, name), path.join(stage, name), { recursive: true, errorOnExist: true, force: false });
        for (const name of names) {
            if (fs.existsSync(path.join(output, name))) throw new Error(`Migration destination already exists: ${name}`);
            fs.renameSync(path.join(stage, name), path.join(output, name));
            published.push(name);
        }
        fs.writeFileSync(marker, 'Mac development data migration complete.\n', { flag: 'wx' });
    } catch (error) {
        for (const name of published) fs.rmSync(path.join(output, name), { recursive: true, force: true });
        throw error;
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

function verifyStorageCopy(source, destination) {
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
        const original = path.join(source, entry.name), copy = path.join(destination, entry.name);
        if (entry.isSymbolicLink()) throw new Error('Storage migration does not follow symbolic links.');
        if (entry.isDirectory()) verifyStorageCopy(original, copy);
        else if (!entry.isFile() || !fs.readFileSync(original).equals(fs.readFileSync(copy))) throw new Error('Storage migration verification failed.');
    }
}

/** Move the active data to the directory containing the Mac app. */
function migrateAppStorage(home, output, isRunning = legacyClientRunning) {
    const link = path.join(output, '.storage');
    const storage = path.join(output, 'storage');
    const diagnostics = path.join(output, 'diagnostics');
    const oldRoot = path.join(home, 'Documents', 'Entropia Flow');
    const exists = name => { try { fs.lstatSync(name); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } };
    if (exists(link) && fs.lstatSync(link).isSymbolicLink() && path.resolve(output, fs.readlinkSync(link)) === storage) {
        if (!fs.statSync(storage).isDirectory() || !fs.statSync(diagnostics).isDirectory()) throw new Error('Invalid client data directories.');
        return;
    }
    if (isRunning(output)) throw new Error('The Mac client is running; exit it before migrating storage.');
    if (exists(storage) || exists(diagnostics)) throw new Error('The app data destination already exists.');
    let source = link;
    if (exists(link) && fs.lstatSync(link).isSymbolicLink()) {
        source = path.resolve(output, fs.readlinkSync(link));
        if (source !== path.join(oldRoot, 'storage') || !exists(source)) throw new Error('The client storage link is invalid.');
    }
    fs.mkdirSync(output, { recursive: true });
    const stage = path.join(output, `.app-migration-${crypto.randomUUID()}`);
    const backup = path.join(output, '.storage-before-app-migration');
    if (exists(backup)) throw new Error('The app migration backup already exists.');
    let moved = false, publishedStorage = false, publishedDiagnostics = false, linked = false;
    try {
        fs.mkdirSync(stage);
        const stagedStorage = path.join(stage, 'storage'), stagedDiagnostics = path.join(stage, 'diagnostics');
        if (exists(source)) { fs.cpSync(source, stagedStorage, { recursive: true }); verifyStorageCopy(source, stagedStorage); }
        else fs.mkdirSync(stagedStorage);
        const oldDiagnostics = path.join(oldRoot, 'diagnostics');
        if (source === path.join(oldRoot, 'storage') && exists(oldDiagnostics)) { fs.cpSync(oldDiagnostics, stagedDiagnostics, { recursive: true }); verifyStorageCopy(oldDiagnostics, stagedDiagnostics); }
        else fs.mkdirSync(stagedDiagnostics);
        for (const entry of fs.readdirSync(stagedStorage, { withFileTypes: true })) {
            if (!entry.isFile() || !/^ld_[a-f0-9]{20}_[evau]_[a-f0-9]{20}\.neustorage$/.test(entry.name)) continue;
            fs.copyFileSync(path.join(stagedStorage, entry.name), path.join(stagedDiagnostics, entry.name.replace(/\.neustorage$/, '.json')), fs.constants.COPYFILE_EXCL);
            fs.unlinkSync(path.join(stagedStorage, entry.name));
        }
        fs.renameSync(stagedStorage, storage); publishedStorage = true;
        fs.renameSync(stagedDiagnostics, diagnostics); publishedDiagnostics = true;
        if (exists(link)) { fs.renameSync(link, backup); moved = true; }
        fs.symlinkSync(storage, link, 'dir'); linked = true;
    } catch (error) {
        if (linked) fs.unlinkSync(link);
        if (moved) fs.renameSync(backup, link);
        if (publishedDiagnostics) fs.rmSync(diagnostics, { recursive: true, force: true });
        if (publishedStorage) fs.rmSync(storage, { recursive: true, force: true });
        throw error;
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

/** Publish a verified copy before linking Neutralino's runtime storage to Documents. */
function migrateDocumentsStorage(home, output, isRunning = legacyClientRunning) {
    const root = path.join(home, 'Documents', 'Entropia Flow');
    const destination = path.join(root, 'storage');
    const diagnostics = path.join(root, 'diagnostics');
    const source = path.join(output, '.storage');
    const backup = path.join(output, '.storage-before-documents');
    const sourceExists = fs.existsSync(source) || (() => { try { fs.lstatSync(source); return true; } catch { return false; } })();
    if (sourceExists && fs.lstatSync(source).isSymbolicLink()) {
        if (path.resolve(path.dirname(source), fs.readlinkSync(source)) !== destination || !fs.existsSync(destination) || !fs.existsSync(diagnostics)) throw new Error('The client storage link is invalid.');
        return;
    }
    if (isRunning(output)) throw new Error('The Mac client is running; exit it before migrating storage.');
    if (fs.existsSync(destination) || fs.existsSync(backup)) throw new Error('The Documents storage destination or migration backup already exists.');
    if (fs.existsSync(diagnostics) && !fs.statSync(diagnostics).isDirectory()) throw new Error('The diagnostics destination is not a directory.');
    fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(output, { recursive: true });
    const stage = path.join(root, `.migration-${crypto.randomUUID()}`);
    const stagedStorage = path.join(stage, 'storage'); const stagedDiagnostics = path.join(stage, 'diagnostics');
    let publishedStorage = false, createdDiagnostics = false, movedSource = false, linked = false;
    const copiedDiagnostics = [];
    try {
        fs.mkdirSync(stage); fs.mkdirSync(stagedDiagnostics);
        if (sourceExists) fs.cpSync(source, stagedStorage, { recursive: true, errorOnExist: true, force: false }); else fs.mkdirSync(stagedStorage);
        if (sourceExists) {
            verifyStorageCopy(source, stagedStorage);
            for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
                if (!entry.isFile()) continue;
                const original = fs.readFileSync(path.join(source, entry.name));
                if (/^ld_[a-f0-9]{20}_[evau]_[a-f0-9]{20}\.neustorage$/.test(entry.name)) {
                    fs.writeFileSync(path.join(stagedDiagnostics, entry.name.replace(/\.neustorage$/, '.json')), original, { flag: 'wx' });
                    fs.unlinkSync(path.join(stagedStorage, entry.name));
                }
            }
        }
        const diagnosticNames = fs.readdirSync(stagedDiagnostics);
        if (fs.existsSync(diagnostics)) for (const name of diagnosticNames) {
            if (fs.existsSync(path.join(diagnostics, name))) throw new Error(`Diagnostic destination already exists: ${name}`);
        }
        fs.renameSync(stagedStorage, destination); publishedStorage = true;
        if (!fs.existsSync(diagnostics)) { fs.mkdirSync(diagnostics); createdDiagnostics = true; }
        for (const name of diagnosticNames) {
            const target = path.join(diagnostics, name);
            fs.copyFileSync(path.join(stagedDiagnostics, name), target, fs.constants.COPYFILE_EXCL);
            copiedDiagnostics.push(target);
        }
        if (sourceExists) { fs.renameSync(source, backup); movedSource = true; }
        fs.symlinkSync(destination, source, 'dir'); linked = true;
    } catch (error) {
        if (linked) fs.unlinkSync(source);
        if (movedSource) fs.renameSync(backup, source);
        for (const name of copiedDiagnostics) fs.rmSync(name, { force: true });
        if (createdDiagnostics) fs.rmdirSync(diagnostics);
        if (publishedStorage) fs.rmSync(destination, { recursive: true, force: true });
        throw error;
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

function macRuntimeConfig(source, applicationId = 'com.entropia.flow.macdev') {
    return {
        ...source,
        applicationId,
        url: '/mac-dev.html',
        modes: { ...source.modes, window: { ...source.modes.window, hidden: true, title: 'Entropia Flow', exitProcessOnClose: false } },
    };
}

module.exports = { runtimePath, legacyClientRunning, migrateRuntime, migrateDocumentsStorage, migrateAppStorage, macRuntimeConfig };
