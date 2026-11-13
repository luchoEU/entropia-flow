const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { publish } = require('./publication');
const { checkUpdateServer } = require('./update-server-check');
function digest(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
async function publishBuild(root, snapshot, checkServer = checkUpdateServer) {
    const client = path.join(snapshot, 'win-client-app');
    const pkg = JSON.parse(fs.readFileSync(path.join(client, 'package.json'), 'utf8'));
    const lock = JSON.parse(fs.readFileSync(path.join(client, 'package-lock.json'), 'utf8'));
    const config = JSON.parse(fs.readFileSync(path.join(client, 'neutralino.config.json'), 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(path.join(client, 'update-manifest.json'), 'utf8'));
    const constants = fs.readFileSync(path.join(client, 'src', 'const.ts'), 'utf8');
    const version = pkg.version;
    const clientVersion = /clientVersion\s*=\s*'([^']+)'/.exec(constants)?.[1];
    if (typeof version !== 'string' || !/^[a-zA-Z0-9.-]+$/.test(version) || lock.version !== version || lock.packages?.['']?.version !== version || config.version !== version || manifest.version !== version || clientVersion !== version) throw new Error('Client version mismatch');
    const binaryVersion = /clientBinaryVersion\s*=\s*'([^']+)'/.exec(constants)?.[1];
    if (!binaryVersion || binaryVersion !== manifest.binaryVersion) throw new Error('Binary version mismatch');
    const zipName = `EntropiaFlowClient_v${version}.zip`;
    const resourcesName = `resources_v${version}.neu`;
    const zip = path.join(client, 'dist', zipName);
    const resources = path.join(client, 'dist', 'resources.neu');
    const AdmZip = require(path.join(client, 'node_modules', 'adm-zip'));
    const archive = new AdmZip(zip);
    if (!archive.test()) throw new Error('Package failed archive integrity test');
    for (const name of ['EntropiaFlowClient.exe', 'resources.neu', 'relay/EntropiaFlowClient-relay.exe', 'relay/login/AccountLogin.exe', 'relay/rapidocr/RapidOcrWorker.exe']) {
        if (!archive.getEntry(name)) throw new Error(`Package is missing ${name}`);
    }
    if (digest(archive.readFile('resources.neu')) !== digest(fs.readFileSync(resources))) throw new Error('Packaged resources do not match standalone resources');
    await checkServer(manifest.resourcesURL);
    const resourceURL = new URL(manifest.resourcesURL);
    const base = resourceURL.pathname.replace(/\/dist\/[^/]+$/, '');
    if (base === resourceURL.pathname) throw new Error('Unsupported update resource URL');
    resourceURL.pathname = `${base}/dist/${resourcesName}`;
    manifest.resourcesURL = resourceURL.toString();
    const binaryURL = new URL(resourceURL); binaryURL.pathname = `${base}/dist/${zipName}`;
    manifest.binaryURL = binaryURL.toString();
    const dist = path.join(root, 'dist'); fs.mkdirSync(dist, { recursive: true });
    publish(root, [{ source: zip, destination: path.join(dist, zipName) }, { source: resources, destination: path.join(dist, resourcesName) }], path.join(root, 'update-manifest.json'), manifest);
}
module.exports = { publishBuild };
