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
    const zip = new AdmZip();
    for (const name of ['EntropiaFlowClient.exe', 'resources.neu', 'relay/EntropiaFlowClient-relay.exe', 'relay/login/AccountLogin.exe', 'relay/rapidocr/RapidOcrWorker.exe']) zip.addFile(name, Buffer.from(name === 'resources.neu' ? 'resources' : 'binary'));
    zip.writeZip(path.join(client, 'dist', 'EntropiaFlowClient_v1.2.3.zip'));
    // ============================================================================
    // ACT
    // ============================================================================
    await publishBuild(root, path.join(root, 'snapshot'), async () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'update-manifest.json')));
    assert.match(manifest.resourcesURL, /resources_v1\.2\.3\.neu$/);
    assert.match(manifest.binaryURL, /EntropiaFlowClient_v1\.2\.3\.zip$/);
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
