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
    const packages = [['x64', 0x8664], ['arm64', 0xaa64]].map(([arch, machine]) => {
        const name = `EntropiaFlowClient_v${version}-${arch}.zip`;
        const file = path.join(client, 'dist', name);
        const archive = new AdmZip(file);
        if (!archive.test()) throw new Error('Package failed archive integrity test');
        for (const entry of ['EntropiaFlowClient.exe', 'resources.neu', 'relay/EntropiaFlowClient-relay.exe', 'relay/login/AccountLogin.exe', 'relay/login/Microsoft.Web.WebView2.Core.dll', 'relay/login/Microsoft.Web.WebView2.WinForms.dll', 'relay/login/WebView2Loader.dll', 'relay/rapidocr/RapidOcrOnnx.exe', 'relay/rapidocr/RapidOcrWorker.exe', 'relay/rapidocr/RapidOcrArmDetector.exe', 'relay/rapidocr/onnxruntime-arm64.dll', 'relay/rapidocr/ONNXRUNTIME-LICENSE.txt', 'relay/rapidocr/ONNXRUNTIME-THIRD-PARTY.txt', 'relay/rapidocr/models/ch_PP-OCRv4_det_infer.onnx', 'relay/rapidocr/models/ch_PP-OCRv4_rec_infer.onnx', 'relay/rapidocr/models/ch_ppocr_mobile_v2.0_cls_infer.onnx', 'relay/rapidocr/models/ppocr_keys_v1.txt', 'relay/tesseract.exe', 'relay/libtesseract-5.dll', 'relay/libleptonica-6.dll', 'relay/tessdata/eng.traineddata']) {
            const item = archive.getEntry(entry);
            if (!item || item.isDirectory || item.header.size === 0) throw new Error(`Package is missing ${entry}`);
        }
        for (const [entry, expected, label] of [
            ['relay/EntropiaFlowClient-relay.exe', machine, `${arch} relay`],
            ['relay/login/AccountLogin.exe', 0x8664, 'login host'],
            ['relay/login/WebView2Loader.dll', 0x8664, 'login loader'],
            ...['EntropiaFlowClient.exe', 'relay/tesseract.exe', 'relay/libtesseract-5.dll', 'relay/libleptonica-6.dll', 'relay/rapidocr/RapidOcrOnnx.exe', 'relay/rapidocr/RapidOcrWorker.exe'].map(entry => [entry, 0x8664, entry]),
            ...['relay/rapidocr/RapidOcrArmDetector.exe', 'relay/rapidocr/onnxruntime-arm64.dll'].map(entry => [entry, 0xaa64, entry]),
            ...archive.getEntries().filter(item => /^relay\/[^/]+\.dll$/i.test(item.entryName)).map(item => [item.entryName, 0x8664, item.entryName]),
        ]) {
            const bytes = archive.readFile(entry);
            const pe = bytes.length >= 64 ? bytes.readUInt32LE(0x3c) : bytes.length;
            if (bytes.toString('ascii', 0, 2) !== 'MZ' || pe + 6 > bytes.length || bytes.readUInt32LE(pe) !== 0x4550 || bytes.readUInt16LE(pe + 4) !== expected) throw new Error(`Invalid ${label} architecture`);
        }
        if (digest(archive.readFile('resources.neu')) !== digest(fs.readFileSync(resources))) throw new Error('Packaged resources do not match standalone resources');
        return { arch, name, file };
    });
    if (digest(fs.readFileSync(zip)) !== digest(fs.readFileSync(packages[0].file))) throw new Error('Legacy package does not match x64 package');
    await checkServer(manifest.resourcesURL);
    const resourceURL = new URL(manifest.resourcesURL);
    const base = resourceURL.pathname.replace(/\/dist\/[^/]+$/, '');
    if (base === resourceURL.pathname) throw new Error('Unsupported update resource URL');
    resourceURL.pathname = `${base}/dist/${resourcesName}`;
    manifest.resourcesURL = resourceURL.toString();
    const binaryURL = new URL(resourceURL); binaryURL.pathname = `${base}/dist/${zipName}`;
    manifest.binaryURL = binaryURL.toString();
    manifest.binaryURLs = Object.fromEntries(packages.map(({ arch, name }) => {
        const url = new URL(resourceURL); url.pathname = `${base}/dist/${name}`;
        return [arch, url.toString()];
    }));
    const dist = path.join(root, 'dist'); fs.mkdirSync(dist, { recursive: true });
    publish(root, [{ source: zip, destination: path.join(dist, zipName) }, ...packages.map(({ file, name }) => ({ source: file, destination: path.join(dist, name) })), { source: resources, destination: path.join(dist, resourcesName) }], path.join(root, 'update-manifest.json'), manifest);
}
module.exports = { publishBuild };
