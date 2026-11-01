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

function macRuntimeConfig(source) {
    return {
        ...source,
        applicationId: 'com.entropia.flow.macdev',
        url: '/mac-dev.html',
        modes: { ...source.modes, window: { ...source.modes.window, hidden: true, title: 'Entropia Flow', exitProcessOnClose: false } },
    };
}

module.exports = { runtimePath, legacyClientRunning, migrateRuntime, macRuntimeConfig };
