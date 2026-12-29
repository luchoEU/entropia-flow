const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const RELEASES = 'https://github.com/luchoEU/entropia-flow/releases/download';
const digest = data => crypto.createHash('sha256').update(data).digest('hex');

// Writes release-manifest.json only when the published files match the local build.
async function writeReleaseManifest(client, download = fetch) {
    const json = name => JSON.parse(fs.readFileSync(path.join(client, name), 'utf8'));
    const { version } = json('package.json');
    const config = json('neutralino.config.json');
    const constants = fs.readFileSync(path.join(client, 'src', 'const.ts'), 'utf8');
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`A release version must be X.Y.Z, not ${version}`);
    if (config.version !== version || /clientVersion\s*=\s*'([^']+)'/.exec(constants)?.[1] !== version) throw new Error('Client version mismatch');
    const binaryVersion = /clientBinaryVersion\s*=\s*'([^']+)'/.exec(constants)?.[1];
    if (!binaryVersion) throw new Error('Binary version not found');

    const base = `${RELEASES}/client-${version}`;
    const x64 = `EntropiaFlowClient_v${version}-x64.zip`;
    const arm64 = `EntropiaFlowClient_v${version}-arm64.zip`;
    const resources = `resources_v${version}.neu`;
    const mac = `EntropiaFlowClient_v${version}-mac-arm64.zip`;
    for (const name of [x64, arm64, resources, mac]) {
        const local = fs.readFileSync(path.join(client, 'dist', name));
        const response = await download(`${base}/${name}`);
        if (!response.ok) throw new Error(`Cannot download ${name} (HTTP ${response.status}). Is the release published?`);
        if (digest(Buffer.from(await response.arrayBuffer())) !== digest(local)) throw new Error(`Published ${name} differs from the local build`);
    }

    const manifest = {
        applicationId: config.applicationId,
        version,
        resourcesURL: `${base}/${resources}`,
        binaryVersion,
        binaryURL: `${base}/${x64}`,
        binaryURLs: { x64: `${base}/${x64}`, arm64: `${base}/${arm64}` },
    };
    const target = path.join(client, 'release-manifest.json');
    fs.writeFileSync(`${target}.tmp`, JSON.stringify(manifest, null, 2) + '\n');
    fs.renameSync(`${target}.tmp`, target);
    return target;
}

if (require.main === module) {
    writeReleaseManifest(path.resolve(__dirname, '..'))
        .then(file => console.log(`Wrote ${file}`))
        .catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { writeReleaseManifest };
