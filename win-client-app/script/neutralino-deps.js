const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const files = ['bin/neutralino-win_x64.exe', 'resources/js/neutralino.js'];
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const guidance = 'Run npm run update-neutralino to refresh the pinned files.';

function versions(root) {
    const cli = JSON.parse(fs.readFileSync(path.join(root, 'neutralino.config.json'), 'utf8')).cli ?? {};
    if (typeof cli.binaryVersion !== 'string' || !cli.binaryVersion || typeof cli.clientVersion !== 'string' || !cli.clientVersion) throw new Error('Neutralino versions are missing from configuration.');
    return { binaryVersion: cli.binaryVersion, clientVersion: cli.clientVersion };
}

function readPinnedFile(root, name) {
    try { return fs.readFileSync(path.join(root, ...name.split('/'))); }
    catch (error) {
        if (error.code === 'ENOENT') throw new Error(`Neutralino file is missing: ${name}. ${guidance}`);
        throw error;
    }
}

function verifyNeutralino(root) {
    let pins;
    try { pins = JSON.parse(fs.readFileSync(path.join(root, 'neutralino-deps.json'), 'utf8')); }
    catch { throw new Error(`Neutralino pins are missing or invalid. ${guidance}`); }
    const configured = versions(root);
    if (pins.binaryVersion !== configured.binaryVersion || pins.clientVersion !== configured.clientVersion) throw new Error(`Neutralino version mismatch. ${guidance}`);
    for (const name of files) {
        if (typeof pins.files?.[name] !== 'string' || !/^[a-f0-9]{64}$/.test(pins.files[name])) throw new Error(`Neutralino hash is missing: ${name}. ${guidance}`);
        if (hash(readPinnedFile(root, name)) !== pins.files[name]) throw new Error(`Neutralino hash mismatch: ${name}. ${guidance}`);
    }
}

function recordNeutralino(root) {
    const configured = versions(root);
    const binary = readPinnedFile(root, files[0]);
    const client = readPinnedFile(root, files[1]);
    if (binary.length < 100000 || binary[0] !== 0x4d || binary[1] !== 0x5a) throw new Error('Downloaded Neutralino executable is invalid.');
    if (client.length < 1000 || !client.toString('utf8').includes(configured.clientVersion)) throw new Error('Downloaded Neutralino client library is invalid or has the wrong version.');
    const pins = { ...configured, files: { [files[0]]: hash(binary), [files[1]]: hash(client) } };
    const destination = path.join(root, 'neutralino-deps.json');
    const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
    try { fs.writeFileSync(temporary, JSON.stringify(pins, null, 2) + '\n', { flag: 'wx' }); fs.renameSync(temporary, destination); }
    catch (error) { try { fs.unlinkSync(temporary); } catch {} throw error; }
}

if (require.main === module) {
    try {
        const root = path.resolve(__dirname, '..');
        if (process.argv[2] === '--record') { recordNeutralino(root); console.log('Neutralino pins updated.'); }
        else if (!process.argv[2]) { verifyNeutralino(root); console.log('Pinned Neutralino files verified.'); }
        else throw new Error('Usage: node script/neutralino-deps.js [--record]');
    } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { verifyNeutralino, recordNeutralino };
