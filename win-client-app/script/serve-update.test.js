const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { handleRequest } = require('./serve-update');

test('update server refuses artifact requests while publication lock exists', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'update-guard-'));
    fs.writeFileSync(path.join(root, '.build-publishing'), '{}');
    const response = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = body; } };
    // ============================================================================
    // ACT
    // ============================================================================
    handleRequest(root, { url: '/update-manifest.json', method: 'GET' }, response);
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(response.status, 503);
    assert.match(response.body, /publication/);
    fs.rmSync(root, { recursive: true, force: true });
});

test('update server does not expose build transaction files', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'update-guard-'));
    const response = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = body; } };
    // ============================================================================
    // ACT
    // ============================================================================
    handleRequest(root, { url: '/.build-publish-123/manifest', method: 'GET' }, response);
    // ============================================================================
    // ASSERT
    // ============================================================================
    assert.equal(response.status, 403);
    fs.rmSync(root, { recursive: true, force: true });
});
