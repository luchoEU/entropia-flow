const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { writeAtomic } = require('./build-server');
const root = path.resolve(__dirname, '..');
const jobs = path.join(root, '.build-jobs');
const timeout = 900000;
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function main() {
    const action = process.argv[2] || 'start';
    if (!['start', 'cancel'].includes(action)) throw new Error('Usage: build-trigger.sh [cancel BUILD_ID]');
    const id = action === 'start' ? randomUUID() : process.argv[3];
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id || '')) throw new Error('A valid build ID is required');
    const dir = path.join(jobs, id); fs.mkdirSync(dir, { recursive: true });
    let response;
    if (action === 'start') {
        writeAtomic(path.join(dir, 'request.json'), { id });
        response = path.join(dir, 'state.json');
        console.log(`Build ${id} requested. Cancel with: bash win-client-app/script/build-trigger.sh cancel ${id}`);
    } else {
        const request = randomUUID();
        response = path.join(dir, `ack-${request}.json`);
        writeAtomic(path.join(dir, `cancel-${request}.json`), { id });
        console.log(`Cancellation requested for ${id}; waiting for server confirmation.`);
    }
    const deadline = Date.now() + timeout;
    let last;
    while (Date.now() < deadline) {
        try {
            const result = JSON.parse(fs.readFileSync(response, 'utf8'));
            if (result.id === id) {
                if (result.status !== last) { console.log(`Build ${id}: ${result.status}`); last = result.status; }
                if (action === 'cancel' || ['SUCCESS', 'FAILURE', 'CANCELLED', 'CANCEL_FAILED', 'UNKNOWN'].includes(result.status)) {
                    if (result.status === 'SUCCESS' && action === 'start' || result.status === 'CANCELLED' && action === 'cancel') return;
                    if (['FAILURE', 'CANCEL_FAILED', 'UNKNOWN'].includes(result.status)) console.error(`See ${path.join(dir, 'build.log')} when available.`);
                    if (['CANCEL_FAILED', 'UNKNOWN'].includes(result.status)) console.error('The build may still be running.');
                    process.exitCode = 1; return;
                }
            }
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        await wait(1000);
    }
    throw new Error(`Timed out waiting for build ${id}; its actual status is unknown`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
