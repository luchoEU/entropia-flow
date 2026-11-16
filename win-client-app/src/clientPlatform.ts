import { RELAY_NAME, RELAY_PATH } from './const';
import { clientDataPaths } from './clientDataPaths';

interface RelayPlatform {
    relayPath(): string;
    start(port: number): Promise<void>;
    stop(): Promise<void>;
}

interface ProcessAPI {
    exec(command: string): Promise<{ stdOut: string; stdErr?: string; exitCode: number }>;
    spawn(command: string): Promise<{ id: number }>;
    terminate(id: number): Promise<void>;
}

const nativeProcess: ProcessAPI = {
    exec: command => Neutralino.os.execCommand(command),
    spawn: command => Neutralino.os.spawnProcess(command),
    terminate: async id => { await Neutralino.os.updateSpawnedProcess(id, 'exit'); },
};

class WindowsRelayPlatform implements RelayPlatform {
    private starting?: Promise<void>;
    constructor(private readonly process: ProcessAPI = nativeProcess, private readonly getRoot: () => string = () => NL_PATH, private readonly diagnostics?: () => Promise<string>) {}
    private root(): string {
        let root = this.getRoot().replace(/\//g, '\\').replace(/\\+$/, '');
        if (/^[A-Za-z]:$/.test(root)) root += '\\';
        if (!/^(?:[A-Za-z]:\\|\\\\)/.test(root)) throw new Error('Relay installation path is unavailable');
        return root;
    }
    relayPath(): string { const root = this.root(); return `${root}${root.endsWith('\\') ? '' : '\\'}${RELAY_PATH}`; }
    async start(port: number): Promise<void> {
        if (this.starting) return this.starting;
        const start = this.startOnce(port);
        this.starting = start;
        try { await start; } finally { if (this.starting === start) this.starting = undefined; }
    }
    private async startOnce(port: number): Promise<void> {
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid relay port');
        const check = await this.process.exec(`tasklist /FI "IMAGENAME eq ${RELAY_NAME}.exe" /FO CSV /NH`);
        if (check.exitCode !== 0) throw new Error('Could not check relay process');
        if (/^"?EntropiaFlowClient-relay\.exe"?[,\s]/im.test(check.stdOut)) return;
        const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
        const root = this.root();
        const diagnostic = this.diagnostics ? `$env:ENTROPIA_FLOW_DIAGNOSTICS_DIR=${quote(await this.diagnostics())}; ` : '';
        const command = `powershell -NoProfile -WindowStyle Hidden -Command "$ErrorActionPreference='Stop'; ${diagnostic}$relay=Start-Process -FilePath ${quote(this.relayPath())} -WorkingDirectory ${quote(root)} -ArgumentList '--port', '${port}' -WindowStyle Hidden -PassThru; Start-Sleep -Milliseconds 300; $relay.Refresh(); if ($relay.HasExited) { exit 1 }"`;
        try {
            const result = await this.process.exec(command);
            if (result.exitCode !== 0) throw new Error('launch failed');
        } catch { throw new Error('Relay launch failed. Check the installation and restart the client.'); }
    }
    async stop(): Promise<void> { await this.process.exec(`taskkill /IM ${RELAY_NAME}.exe /F`); }
}

function quoteShell(value: string): string { return `'${value.replace(/'/g, "'\\''")}'`; }

/** Each Mac editor is a separate app identity so accessibility tools can target it. */
async function openMacEditorWindow(url: string, options: Neutralino.window.WindowOptions): Promise<void> {
    const root = NL_PATH.replace(/\/+$/, '');
    const command = [ `${root}/launch-editor`, root, url, JSON.stringify(options), String(Date.now()) ].map(quoteShell).join(' ');
    await Neutralino.os.spawnProcess(command);
}

async function openOverlayWindow(os: string, options: Neutralino.window.WindowOptions,
    mac: (url: string, options: Neutralino.window.WindowOptions) => Promise<unknown>,
    native: (url: string, options: Neutralino.window.WindowOptions) => Promise<unknown>, url = '/streamView.html'): Promise<void> {
    await (os === 'Darwin' ? mac : native)(url, os === 'Darwin' ? { ...options, exitProcessOnClose: false } : options);
}

function createOverlayTitleUpdater(os: string, setTitle: (title: string) => Promise<void>) {
    let current: string | undefined;
    return async (name?: string): Promise<void> => {
        if (os !== 'Darwin') return;
        const title = name?.trim() || 'Entropia Flow Client';
        if (title === current) return;
        await setTitle(title);
        current = title;
    };
}

/** The Mac helper handles SIGUSR1 on the main queue after application cleanup. */
async function closeEditorWindow(os: string, pid: number, cleanup: () => Promise<void>, terminate: (command: string) => Promise<void>, nativeExit: () => Promise<void>): Promise<void> {
    if (os === 'Darwin' && (!Number.isSafeInteger(pid) || pid <= 1)) throw new Error('Invalid editor process ID');
    await cleanup();
    if (os === 'Darwin') await terminate(`/bin/kill -USR1 -- ${pid}`);
    else await nativeExit();
}

class MacRelayPlatform implements RelayPlatform {
    private processId?: number;
    constructor(private readonly root: string, private readonly process: ProcessAPI = nativeProcess, private readonly diagnostics: () => Promise<string> = async () => `${root.replace(/\/+$/, '')}/diagnostics`, private readonly storage: () => Promise<string> = async () => `${root.replace(/\/+$/, '')}/storage`) {}
    relayPath(): string { return `${this.root.replace(/\/+$/, '')}/relay/${RELAY_NAME}`; }
    async start(port: number): Promise<void> {
        if (this.processId !== undefined) return;
        const config = `${this.root.replace(/\/+$/, '')}/state`;
        this.processId = (await this.process.spawn(`env ENTROPIA_FLOW_CONFIG_DIR=${quoteShell(config)} ENTROPIA_FLOW_DIAGNOSTICS_DIR=${quoteShell(await this.diagnostics())} ENTROPIA_FLOW_STORAGE_DIR=${quoteShell(await this.storage())} ENTROPIA_FLOW_LOOPBACK=1 ${quoteShell(this.relayPath())} --port ${port}`)).id;
    }
    async stop(): Promise<void> {
        const id = this.processId;
        this.processId = undefined;
        if (id !== undefined) await this.process.terminate(id);
    }
}

const platform: RelayPlatform = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin'
    ? new MacRelayPlatform(NL_PATH, nativeProcess, async () => (await clientDataPaths()).diagnostics, async () => (await clientDataPaths()).storage) : new WindowsRelayPlatform(nativeProcess, () => NL_PATH, async () => (await clientDataPaths()).diagnostics);

function accountWorkerCommand(selected: RelayPlatform = platform): string {
    return `${typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? quoteShell(selected.relayPath()) : `"${selected.relayPath()}"`} --account-worker`;
}

export { MacRelayPlatform, WindowsRelayPlatform, accountWorkerCommand, createOverlayTitleUpdater, closeEditorWindow, openMacEditorWindow, openOverlayWindow, platform };
export type { RelayPlatform, ProcessAPI };
