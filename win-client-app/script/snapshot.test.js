const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeSnapshot } = require('./snapshot');

test('build snapshot isolates source and excludes shared dependencies, outputs and job files', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-test-'));
    const source = path.join(dir, 'source'); const target = path.join(dir, 'target');
    fs.mkdirSync(path.join(source, 'src'), { recursive: true });
    fs.mkdirSync(path.join(source, 'node_modules')); fs.mkdirSync(path.join(source, 'dist'));
    fs.writeFileSync(path.join(source, 'src', 'app.ts'), 'source');
    fs.writeFileSync(path.join(source, '.build-trigger'), 'pending');
    fs.mkdirSync(path.join(source, '.storage'));
    fs.writeFileSync(path.join(source, '.storage', 'session'), 'private');
    // ============================================================================
    // ACT
    // ============================================================================
    makeSnapshot(source, target);
    fs.writeFileSync(path.join(target, 'src', 'app.ts'), 'changed');
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(fs.readFileSync(path.join(source, 'src', 'app.ts'), 'utf8'), 'source');
    assert.equal(fs.existsSync(path.join(target, 'node_modules')), false);
    assert.equal(fs.existsSync(path.join(target, 'dist')), false);
    assert.equal(fs.existsSync(path.join(target, '.build-trigger')), false);
    assert.equal(fs.existsSync(path.join(target, '.storage')), false);
    fs.rmSync(dir, { recursive: true, force: true });
});
