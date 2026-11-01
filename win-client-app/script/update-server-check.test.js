const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { checkUpdateServer } = require('./update-server-check');

function server(status, body) {
    return { get(_url, _options, callback) {
        const request = new EventEmitter();
        process.nextTick(() => {
            const response = new EventEmitter(); response.statusCode = status; callback(response);
            response.emit('data', Buffer.from(body)); response.emit('end');
        });
        return request;
    } };
}
test('only a server that enforces the shared publication lock is accepted', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const url = 'http://127.0.0.1:9147/dist/resources.neu';
    const guarded = server(200, 'entropia-build-publication-guard-v1');
    const old = server(404, 'Not found');
    // ============================================================================
    // ACT
    // ============================================================================
    await checkUpdateServer(url, guarded);
    const rejected = checkUpdateServer(url, old);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await assert.rejects(rejected, /old update server/);
});
