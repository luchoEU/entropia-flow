const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { publishBuild } = require('./build-publish');

test('a verified package is published with matching immutable URLs', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-publish-'));
    const client = path.join(root, 'snapshot', 'win-client-app');
    for (const dir of ['dist', 'src', 'node_modules']) fs.mkdirSync(path.join(client, dir), { recursive: true });
    fs.cpSync(path.dirname(require.resolve('adm-zip/package.json')), path.join(client, 'node_modules', 'adm-zip'), { recursive: true });
    const url = 'http://localhost:9147/dist/resources.neu';
    const json = (file, value) => fs.writeFileSync(path.join(client, file), JSON.stringify(value));
    json('package.json', { version: '1.2.3' });
    json('package-lock.json', { version: '1.2.3', packages: { '': { version: '1.2.3' } } });
    json('neutralino.config.json', { version: '1.2.3' });
    json('update-manifest.json', { version: '1.2.3', binaryVersion: '2', resourcesURL: url });
    fs.writeFileSync(path.join(client, 'src', 'const.ts'), "const clientVersion = '1.2.3'; const clientBinaryVersion = '2';");
    fs.writeFileSync(path.join(client, 'dist', 'resources.neu'), 'resources');
    for (const [arch, machine] of [['x64', 0x8664], ['arm64', 0xaa64]]) {
        const zip = new AdmZip();
        for (const name of ['resources.neu', 'relay/login/Microsoft.Web.WebView2.Core.dll', 'relay/login/Microsoft.Web.WebView2.WinForms.dll', 'relay/rapidocr/ONNXRUNTIME-LICENSE.txt', 'relay/rapidocr/ONNXRUNTIME-THIRD-PARTY.txt', 'relay/rapidocr/models/ch_PP-OCRv4_det_infer.onnx', 'relay/rapidocr/models/ch_PP-OCRv4_rec_infer.onnx', 'relay/rapidocr/models/ch_ppocr_mobile_v2.0_cls_infer.onnx', 'relay/rapidocr/models/ppocr_keys_v1.txt', 'relay/tessdata/eng.traineddata']) zip.addFile(name, Buffer.from(name === 'resources.neu' ? 'resources' : 'binary'));
        const relay = Buffer.alloc(128); relay.write('MZ'); relay.writeUInt32LE(64, 0x3c); relay.writeUInt32LE(0x4550, 64); relay.writeUInt16LE(machine, 68);
        const login = Buffer.from(relay); login.writeUInt16LE(0x8664, 68);
        zip.addFile('relay/EntropiaFlowClient-relay.exe', relay);
        zip.addFile('relay/login/AccountLogin.exe', login);
        zip.addFile('relay/login/WebView2Loader.dll', login);
        for (const name of ['EntropiaFlowClient.exe', 'relay/tesseract.exe', 'relay/libtesseract-5.dll', 'relay/libleptonica-6.dll', 'relay/rapidocr/RapidOcrOnnx.exe', 'relay/rapidocr/RapidOcrWorker.exe']) zip.addFile(name, login);
        const detector = Buffer.from(relay); detector.writeUInt16LE(0xaa64, 68);
        for (const name of ['relay/rapidocr/RapidOcrArmDetector.exe', 'relay/rapidocr/onnxruntime-arm64.dll']) zip.addFile(name, detector);
        const file = path.join(client, 'dist', `EntropiaFlowClient_v1.2.3-${arch}.zip`);
        zip.writeZip(file);
        if (arch === 'x64') fs.copyFileSync(file, path.join(client, 'dist', 'EntropiaFlowClient_v1.2.3.zip'));
    }
    // ============================================================================
    // ACT
    // ============================================================================
    const armFile = path.join(client, 'dist', 'EntropiaFlowClient_v1.2.3-arm64.zip');
    const originalArm = fs.readFileSync(armFile);
    const damagedArm = new AdmZip(originalArm);
    damagedArm.deleteFile('relay/login/Microsoft.Web.WebView2.Core.dll');
    damagedArm.writeZip(armFile);
    fs.writeFileSync(path.join(root, 'update-manifest.json'), 'last successful manifest');
    const damagedResult = publishBuild(root, path.join(root, 'snapshot'), async () => {});
    await assert.rejects(damagedResult, /Package is missing/);
    assert.equal(fs.readFileSync(path.join(root, 'update-manifest.json'), 'utf8'), 'last successful manifest');
    const badHost = new AdmZip(originalArm);
    const host = Buffer.from(badHost.readFile('relay/login/AccountLogin.exe'));
    host.writeUInt16LE(0x014c, 68);
    badHost.updateFile('relay/login/AccountLogin.exe', host);
    badHost.writeZip(armFile);
    await assert.rejects(publishBuild(root, path.join(root, 'snapshot'), async () => {}), /login.*architecture/i);
    assert.equal(fs.readFileSync(path.join(root, 'update-manifest.json'), 'utf8'), 'last successful manifest');
    const missingDetector = new AdmZip(originalArm);
    missingDetector.deleteFile('relay/rapidocr/RapidOcrArmDetector.exe');
    missingDetector.writeZip(armFile);
    await assert.rejects(publishBuild(root, path.join(root, 'snapshot'), async () => {}), /Package is missing.*RapidOcrArmDetector/);
    fs.writeFileSync(armFile, originalArm);
    await publishBuild(root, path.join(root, 'snapshot'), async () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'update-manifest.json')));
    assert.match(manifest.resourcesURL, /resources_v1\.2\.3\.neu$/);
    assert.match(manifest.binaryURL, /EntropiaFlowClient_v1\.2\.3\.zip$/);
    assert.match(manifest.binaryURLs.x64, /-x64\.zip$/);
    assert.match(manifest.binaryURLs.arm64, /-arm64\.zip$/);
    assert.equal(fs.readFileSync(path.join(root, 'dist', 'resources_v1.2.3.neu'), 'utf8'), 'resources');
    fs.rmSync(root, { recursive: true, force: true });
});

test('version mismatch prevents a build from replacing the manifest', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-version-'));
    const client = path.join(root, 'snapshot', 'win-client-app');
    fs.mkdirSync(path.join(client, 'src'), { recursive: true });
    const json = (file, value) => fs.writeFileSync(path.join(client, file), JSON.stringify(value));
    json('package.json', { version: '1.2.3' });
    json('package-lock.json', { version: '1.2.2', packages: { '': { version: '1.2.2' } } });
    json('neutralino.config.json', { version: '1.2.3' });
    json('update-manifest.json', { version: '1.2.3', binaryVersion: '2', resourcesURL: 'http://localhost:9147/dist/resources.neu' });
    fs.writeFileSync(path.join(client, 'src', 'const.ts'), "const clientVersion = '1.2.3'; const clientBinaryVersion = '2';");
    fs.writeFileSync(path.join(root, 'update-manifest.json'), 'last successful manifest');
    // ============================================================================
    // ACT
    // ============================================================================
    const result = publishBuild(root, path.join(root, 'snapshot'), async () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await assert.rejects(result, /version mismatch/);
    assert.equal(fs.readFileSync(path.join(root, 'update-manifest.json'), 'utf8'), 'last successful manifest');
    fs.rmSync(root, { recursive: true, force: true });
});
