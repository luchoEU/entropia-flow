// Builds the Windows host executable and packs the client pages into resources.neu.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const TARGET = 'x86_64-pc-windows-msvc';

/** Write a directory as one asar archive, the format the host and resource updates use. */
function packResources(client, destination) {
    const contents = [];
    let offset = 0;
    const directory = folder => ({
        files: Object.fromEntries(fs.readdirSync(folder, { withFileTypes: true })
            .sort((a, b) => a.name < b.name ? -1 : 1)
            .map(item => {
                const file = path.join(folder, item.name);
                if (item.isDirectory()) return [item.name, directory(file)];
                const data = fs.readFileSync(file);
                const entry = { offset: String(offset), size: data.length };
                contents.push(data);
                offset += data.length;
                return [item.name, entry];
            })),
    });
    const header = Buffer.from(JSON.stringify({ files: { resources: directory(path.join(client, 'resources')) } }));
    const padded = Math.ceil(header.length / 4) * 4;
    const sizes = Buffer.alloc(16);
    [4, padded + 8, padded + 4, header.length].forEach((value, index) => sizes.writeUInt32LE(value, index * 4));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, Buffer.concat([sizes, header, Buffer.alloc(padded - header.length), ...contents]));
}

/** What Visual Studio offers, so a missing linker can be fixed from the build log. */
function describeBuildTools() {
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    if (!fs.existsSync(vswhere)) return 'Visual Studio Installer is not present, so no build tools are installed.';
    const find = extra => spawnSync(vswhere, ['-products', '*', ...extra, '-property', 'installationPath'], { encoding: 'utf8' }).stdout?.trim() || 'none';
    return [
        `Installations: ${find(['-all'])}`,
        ...['x86.x64', 'ARM64'].map(arch => `With ${arch} C++ tools: ${find(['-requires', `Microsoft.VisualStudio.Component.VC.Tools.${arch}`])}`),
        `Machine: ${process.env.PROCESSOR_ARCHITECTURE}`,
    ].join('\n');
}

function buildHost(client) {
    // A build server started before Rust was installed does not have it on PATH.
    const installed = path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
    // Isolated builds delete their snapshot; keeping Cargo's output avoids compiling everything again.
    const target = process.env.ENTROPIA_ISOLATED_BUILD === '1'
        ? path.join(os.tmpdir(), 'entropia-cargo-target') : path.join(client, 'src-tauri', 'target');
    const result = spawnSync(fs.existsSync(installed) ? installed : 'cargo',
        ['build', '--release', '--locked', '--target', TARGET, '--manifest-path', path.join(client, 'src-tauri', 'Cargo.toml')],
        // The static runtime keeps the executable free of a Visual C++ redistributable.
        { cwd: client, stdio: 'inherit', env: { ...process.env, CARGO_TARGET_DIR: target, RUSTFLAGS: '-C target-feature=+crt-static' } });
    if (result.error || result.status !== 0) {
        throw new Error(`Host build failed. It needs Rust with the ${TARGET} target and the Microsoft C++ build tools.${result.error ? ` ${result.error.message}` : ''}\n${describeBuildTools()}`);
    }
    const output = path.join(client, 'dist', 'EntropiaFlowClient');
    fs.mkdirSync(output, { recursive: true });
    fs.copyFileSync(path.join(target, TARGET, 'release', 'EntropiaFlowClient.exe'), path.join(output, 'EntropiaFlowClient-win_x64.exe'));
    packResources(client, path.join(output, 'resources.neu'));
}

if (require.main === module) {
    try { buildHost(path.resolve(__dirname, '..')); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { packResources };
