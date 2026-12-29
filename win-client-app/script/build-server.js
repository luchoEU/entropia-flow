const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { BuildController } = require('./build-server-core');
const { publishBuild } = require('./build-publish');
const { recover } = require('./publication');
const { checkUpdateServer } = require('./update-server-check');

const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function writeAtomic(file, value) {
    const temporary = `${file}.${randomUUID()}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value));
    fs.renameSync(temporary, file);
}
function read(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; } }
class BuildServer {
    constructor(root, options = {}) {
        this.root = root;
        this.jobs = path.join(root, '.build-jobs');
        this.repository = path.resolve(root, '..');
        this.workRoot = options.workRoot || path.join(os.tmpdir(), 'entropia-build-jobs');
        this.known = new Set(); this.pending = new Set(); this.cleaned = new Set();
        this.report = options.report || (message => console.log(message));
        this.now = options.now || (() => new Date());
        this.lastHeartbeat = 0;
        fs.mkdirSync(this.jobs, { recursive: true }); fs.mkdirSync(this.workRoot, { recursive: true });
        const start = options.start || (id => {
            const log = fs.openSync(path.join(this.jobs, id, 'build.log'), 'w');
            try {
                const worker = path.join(__dirname, 'build-worker.js');
                const destination = path.join(this.workRoot, id);
                const options = { stdio: ['ignore', log, log], detached: process.platform !== 'win32', windowsHide: true };
                if (process.platform !== 'win32') return spawn(process.execPath, [worker, this.repository, destination], options);
                return spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'build-job.ps1'), '-Action', 'run', '-Id', id, '-Node', process.execPath, '-Worker', worker, '-Repository', this.repository, '-Destination', destination], options);
            }
            finally { try { fs.closeSync(log); } catch (error) { console.error('Could not close build log:', error.message); } }
        });
        const publish = options.publish || (async id => publishBuild(this.root, path.join(this.workRoot, id)));
        const stop = options.stop || (process.platform === 'win32' ? child => new Promise((resolve, reject) => {
            const id = this.controller.active.id;
            execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'build-job.ps1'), '-Action', 'stop', '-Id', id], { windowsHide: true, timeout: 70000 }, error => error ? reject(error) : resolve());
        }) : undefined);
        this.controller = new BuildController(root, id => {
            writeAtomic(this.state(id), { id, status: 'STARTING' });
            return start(id);
        }, publish, stop, (id, error) => this.publishFailed(id, error));
    }
    state(id) { return path.join(this.jobs, id, 'state.json'); }
    log(message) { this.report(`[${this.now().toISOString()}] ${message}`); }
    // Publication runs in the server, so its errors reach the build log only from here.
    publishFailed(id, error) {
        const message = `Publication failed: ${error?.stack || error}`;
        this.log(`Build ${id}: ${message}`);
        try { fs.appendFileSync(path.join(this.jobs, id, 'build.log'), `\n${message}\n`); }
        catch (failure) { console.error('Could not write build log:', failure.message); }
    }
    latestOutput(id) {
        let fd;
        try {
            fd = fs.openSync(path.join(this.jobs, id, 'build.log'), 'r');
            const size = fs.fstatSync(fd).size;
            const length = Math.min(size, 8192);
            const buffer = Buffer.alloc(length);
            fs.readSync(fd, buffer, 0, length, size - length);
            return buffer.toString('utf8').split(/\r?\n/).map(line => line.trim()).filter(Boolean).at(-1) || 'Waiting for build output';
        } catch { return 'Waiting for build output'; }
        finally { if (fd !== undefined) fs.closeSync(fd); }
    }
    async initialize() {
        if (fs.existsSync(path.join(this.root, '.build-publishing'))) {
            const manifest = read(path.join(this.root, 'update-manifest.json'));
            const transaction = read(path.join(this.root, '.build-publishing'));
            const guardURL = manifest?.resourcesURL || transaction?.guardURL;
            if (!guardURL) throw new Error('Cannot verify the update server before recovering publication');
            await checkUpdateServer(guardURL);
            recover(this.root);
        }
        for (const id of fs.readdirSync(this.jobs).filter(value => ID.test(value))) {
            const previous = read(this.state(id));
            if (previous && ['STARTING', 'RUNNING', 'CANCELLING', 'PUBLISHING'].includes(previous.status)) {
                writeAtomic(this.state(id), { id, status: 'UNKNOWN', message: 'Server restarted before the build outcome was known.' });
            }
        }
    }
    async poll() {
        for (const id of fs.readdirSync(this.jobs).filter(value => ID.test(value))) {
            const dir = path.join(this.jobs, id);
            const prior = read(this.state(id));
            if (!this.known.has(id) && fs.existsSync(path.join(dir, 'request.json'))) {
                this.known.add(id);
                if (!prior || prior.status === 'QUEUED') this.controller.enqueue(id);
            }
            for (const name of fs.readdirSync(dir).filter(value => /^cancel-[a-f0-9-]+\.json$/.test(value))) {
                const request = path.join(dir, name); const ack = path.join(dir, name.replace('cancel-', 'ack-'));
                if (fs.existsSync(ack) || this.pending.has(request)) continue;
                this.pending.add(request);
                const status = this.controller.status(id);
                const operation = status === 'UNKNOWN' ? Promise.resolve(prior?.status || 'UNKNOWN') : this.controller.cancel(id);
                void operation.then(result => writeAtomic(ack, { id, status: result }))
                    .catch(error => console.error('Cancellation acknowledgement failed:', error.message))
                    .finally(() => this.pending.delete(request));
            }
        }
        await this.controller.tick();
        for (const id of this.known) {
            const status = this.controller.status(id);
            if (status === 'UNKNOWN') continue;
            const previous = read(this.state(id));
            if (previous?.status !== status) {
                writeAtomic(this.state(id), { id, status });
                this.log(`Build ${id}: ${status}`);
            }
            if (['SUCCESS', 'FAILURE', 'CANCELLED'].includes(status) && !this.cleaned.has(id)) {
                this.cleaned.add(id);
                void fs.promises.rm(path.join(this.workRoot, id), { recursive: true, force: true }).catch(error => console.error('Snapshot cleanup failed:', error.message));
            }
        }
        const active = this.controller.active;
        if (active && this.now().getTime() - this.lastHeartbeat >= 30000) {
            this.lastHeartbeat = this.now().getTime();
            this.log(`Build ${active.id}: ${this.controller.status(active.id)} — latest output: ${this.latestOutput(active.id)}`);
        }
    }
}
if (require.main === module) {
    const root = path.resolve(__dirname, '..');
    // Remove the obsolete marker without making it a startup prerequisite.
    try { fs.unlinkSync(path.join(root, '.build-server.lock')); }
    catch (error) { if (error.code !== 'ENOENT') console.warn('Could not remove obsolete build-server marker:', error.message); }
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1));
    const server = new BuildServer(root);
    server.initialize().then(() => {
        server.log(`Build server watching ${server.jobs}`);
        let busy = false;
        setInterval(async () => {
            if (busy) return;
            busy = true;
            try { await server.poll(); } catch (error) { console.error('Build server error:', error.message); }
            finally { busy = false; }
        }, 500);
    }).catch(error => { console.error('Build server startup failed:', error.message); process.exitCode = 1; });
}
module.exports = { BuildServer, writeAtomic };
