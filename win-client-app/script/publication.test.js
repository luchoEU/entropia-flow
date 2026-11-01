const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { publish } = require('./publication');

test('failed publication removes incomplete output and preserves the previous manifest', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-publish-'));
    const source = path.join(root, 'input'); fs.writeFileSync(source, 'new package');
    const destination = path.join(root, 'versioned.zip');
    const manifest = path.join(root, 'manifest.json'); fs.writeFileSync(manifest, 'old manifest');
    // ============================================================================
    // ACT
    // ============================================================================
    assert.throws(() => publish(root, [{ source, destination }, { source: path.join(root, 'missing'), destination: path.join(root, 'resources.neu') }], manifest, { version: 'new' }));
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(fs.readFileSync(manifest, 'utf8'), 'old manifest');
    assert.equal(fs.existsSync(destination), false);
    assert.equal(fs.existsSync(path.join(root, '.build-publishing')), false);
    fs.rmSync(root, { recursive: true, force: true });
});

test('successful publication creates immutable versioned files and switches the manifest', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-publish-'));
    const source = path.join(root, 'input'); fs.writeFileSync(source, 'package');
    const destination = path.join(root, 'versioned.zip');
    const manifest = path.join(root, 'manifest.json'); fs.writeFileSync(manifest, 'old');
    // ============================================================================
    // ACT
    // ============================================================================
    publish(root, [{ source, destination }], manifest, { version: 'new' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(fs.readFileSync(destination, 'utf8'), 'package');
    assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).version, 'new');
    assert.throws(() => publish(root, [{ source, destination }], manifest, { version: 'other' }));
    assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).version, 'new');
    fs.rmSync(root, { recursive: true, force: true });
});

test('recovery after interrupted publication restores the previous manifest and removes new artifacts', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-recover-'));
    const directory = path.join(root, '.build-publish-fixture'); fs.mkdirSync(directory);
    const manifest = path.join(root, 'manifest.json'); fs.writeFileSync(manifest, 'new');
    const backup = path.join(directory, 'manifest'); fs.writeFileSync(backup, 'old');
    const artifact = path.join(root, 'new.zip'); fs.writeFileSync(artifact, 'incomplete');
    const temporaryManifest = path.join(root, 'manifest.tmp');
    fs.writeFileSync(path.join(root, '.build-publishing'), JSON.stringify({ directory, manifest, backup, manifestExisted: true, temporaryManifest, created: [artifact] }));
    // ============================================================================
    // ACT
    // ============================================================================
    require('./publication').recover(root);
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(fs.readFileSync(manifest, 'utf8'), 'old');
    assert.equal(fs.existsSync(artifact), false);
    assert.equal(fs.existsSync(path.join(root, '.build-publishing')), false);
    fs.rmSync(root, { recursive: true, force: true });
});
