const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

function command(program, args) {
    return execFileSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function dependencies(output) {
    return output.split('\n').slice(1).map(line => line.trim().match(/^(.+?) \(compatibility version /)?.[1]).filter(Boolean);
}

function rpaths(output) {
    return [...output.matchAll(/\bcmd LC_RPATH\s+cmdsize \d+\s+path (.+?) \(offset \d+\)/g)].map(match => match[1]);
}

function isSystemLibrary(name) {
    return name.startsWith('/usr/lib/') || name.startsWith('/System/Library/');
}

function resolveDependency(name, source, executable, searchPaths) {
    const expand = value => value.replace(/^@loader_path(?=\/|$)/, path.dirname(source)).replace(/^@executable_path(?=\/|$)/, path.dirname(executable));
    const candidates = name.startsWith('@rpath/')
        ? searchPaths.map(base => path.join(expand(base), name.slice(7)))
        : [expand(name)];
    for (const candidate of candidates) {
        if (path.isAbsolute(candidate) && fs.existsSync(candidate)) return fs.realpathSync(candidate);
    }
    throw new Error(`Cannot resolve Tesseract dependency ${name} from ${source}`);
}

/** Copy and relink the installed runtime before publishing it to the Mac client. */
function prepareMacTesseract(destination, executable, dataDir) {
    if (!executable || !fs.existsSync(executable)) throw new Error('Install Tesseract before building the Mac client');
    const trained = path.join(dataDir, 'eng.traineddata');
    if (!fs.existsSync(trained)) throw new Error(`Tesseract English model is missing: ${trained}`);
    const root = fs.realpathSync(executable);
    const parent = path.dirname(destination);
    fs.mkdirSync(parent, { recursive: true });
    const staging = fs.mkdtempSync(path.join(parent, '.tesseract-build-'));
    const backup = path.join(parent, `.tesseract-backup-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    let movedExisting = false;
    try {
        const binDir = path.join(staging, 'bin'), libDir = path.join(staging, 'lib');
        fs.mkdirSync(binDir); fs.mkdirSync(libDir); fs.mkdirSync(path.join(staging, 'tessdata'));
        fs.copyFileSync(trained, path.join(staging, 'tessdata', 'eng.traineddata'));
        const files = new Map([[root, path.join(binDir, 'tesseract')]]), queue = [root], edges = new Map();
        while (queue.length) {
            const source = queue.shift();
            const searchPaths = rpaths(command('otool', ['-l', source]));
            const changes = [];
            for (const name of dependencies(command('otool', ['-L', source]))) {
                if (isSystemLibrary(name)) continue;
                const resolved = resolveDependency(name, source, root, searchPaths);
                if (resolved === source) continue;
                if (!files.has(resolved)) {
                    const hash = crypto.createHash('sha256').update(resolved).digest('hex').slice(0, 12);
                    files.set(resolved, path.join(libDir, `${hash}-${path.basename(resolved)}`));
                    queue.push(resolved);
                }
                changes.push([name, resolved]);
            }
            edges.set(source, changes);
        }
        for (const [source, target] of files) { fs.copyFileSync(source, target); fs.chmodSync(target, 0o755); }
        for (const [source, target] of files) {
            const args = [];
            if (source !== root) args.push('-id', `@loader_path/${path.basename(target)}`);
            for (const [name, resolved] of edges.get(source)) {
                const relative = path.relative(path.dirname(target), files.get(resolved));
                args.push('-change', name, `@loader_path/${relative}`);
            }
            if (args.length) command('install_name_tool', [...args, target]);
            command('codesign', ['--force', '--sign', '-', target]);
        }
        const bundled = path.join(binDir, 'tesseract');
        command(bundled, ['--version']);
        const languages = command(bundled, ['--tessdata-dir', path.join(staging, 'tessdata'), '--list-langs']);
        if (!languages.split(/\s+/).includes('eng')) throw new Error('Bundled Tesseract cannot load its English model');
        if (fs.existsSync(destination)) { fs.renameSync(destination, backup); movedExisting = true; }
        try { fs.renameSync(staging, destination); }
        catch (error) { if (movedExisting) fs.renameSync(backup, destination); throw error; }
        if (movedExisting) fs.rmSync(backup, { recursive: true, force: true });
    } finally { fs.rmSync(staging, { recursive: true, force: true }); }
}

function findMacTesseract() {
    const candidates = [process.env.ENTROPIA_TESSERACT_EXECUTABLE];
    try { candidates.push(command('which', ['tesseract']).trim()); } catch {}
    candidates.push('/opt/homebrew/bin/tesseract', '/usr/local/bin/tesseract');
    const executable = candidates.find(candidate => candidate && fs.existsSync(candidate));
    if (!executable) throw new Error('Install Tesseract before building the Mac client');
    const dataCandidates = [process.env.TESSDATA_PREFIX, path.join(path.dirname(executable), '..', 'share', 'tessdata'), '/opt/homebrew/share/tessdata', '/usr/local/share/tessdata'];
    const dataDir = dataCandidates.find(candidate => candidate && fs.existsSync(path.join(candidate, 'eng.traineddata')));
    if (!dataDir) throw new Error('Install the Tesseract English language data before building the Mac client');
    return { executable, dataDir };
}

module.exports = { dependencies, rpaths, resolveDependency, prepareMacTesseract, findMacTesseract };
