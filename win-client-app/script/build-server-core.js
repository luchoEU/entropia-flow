// A job is not reported cancelled until its entire process tree has been stopped
// and the root process has closed. Never publish after a cancellation request.
class BuildController {
    constructor(root, start, publish = async () => {}, stop = stopProcessTree, publishFailed = () => {}) {
        this.root = root; this.start = start; this.publish = publish; this.stop = stop; this.publishFailed = publishFailed;
        this.states = new Map(); this.active = undefined;
    }
    enqueue(id) { if (this.states.has(id)) throw new Error('duplicate build id'); this.states.set(id, 'QUEUED'); }
    status(id) { return this.states.get(id) || 'UNKNOWN'; }
    async tick() {
        if (this.active) return;
        const queued = [...this.states].find(([, status]) => status === 'QUEUED');
        if (!queued) return;
        const [id] = queued;
        let child;
        try { child = this.start(id); }
        catch { this.states.set(id, 'FAILURE'); return; }
        const job = { id, child, cancelling: false, closed: false };
        this.active = job; this.states.set(id, 'RUNNING');
        job.closedPromise = new Promise(resolve => {
            child.once('error', () => resolve(-1));
            child.once('close', code => resolve(code));
        });
        job.completion = job.closedPromise.then(async code => {
            job.closed = true;
            if (job.cancelling) return;
            if (code !== 0) this.states.set(id, 'FAILURE');
            else {
                this.states.set(id, 'PUBLISHING');
                try { await this.publish(id); this.states.set(id, 'SUCCESS'); }
                catch (error) {
                    this.states.set(id, 'FAILURE');
                    this.publishFailed(id, error);
                }
            }
            if (this.active === job) this.active = undefined;
        });
    }
    async cancel(id) {
        const state = this.status(id);
        if (state === 'QUEUED') { this.states.set(id, 'CANCELLED'); return 'CANCELLED'; }
        if (state === 'CANCELLING') return this.active.cancelPromise;
        if (state !== 'RUNNING') return state;
        const job = this.active;
        job.cancelling = true;
        this.states.set(id, 'CANCELLING');
        job.cancelPromise = (async () => {
            try {
                await this.stop(job.child);
                await job.closedPromise;
                this.states.set(id, 'CANCELLED');
                if (this.active === job) this.active = undefined;
                return 'CANCELLED';
            } catch {
                this.states.set(id, 'CANCEL_FAILED');
                // Keep the queue blocked until the process actually exits.
                void job.closedPromise.then(() => { if (this.active === job) this.active = undefined; });
                return 'CANCEL_FAILED';
            }
        })();
        return job.cancelPromise;
    }
}
function stopProcessTree(child) {
    if (process.platform !== 'win32') { process.kill(-child.pid, 'SIGKILL'); return Promise.resolve(); }
    return Promise.reject(new Error('Windows cancellation requires the job-object stop handler'));
}
module.exports = { BuildController, stopProcessTree };
