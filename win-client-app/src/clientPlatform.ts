import { RELAY_NAME, RELAY_PATH } from './const';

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
    constructor(private readonly process: ProcessAPI = nativeProcess) {}
    relayPath(): string { return RELAY_PATH; }
    async start(port: number): Promise<void> {
        try {
            const check = await this.process.exec(`tasklist | findstr /i "${RELAY_NAME}"`);
            if (check.stdOut.trim()) return;
            const result = await this.process.exec(`powershell -WindowStyle Hidden -Command "Start-Process '${RELAY_PATH}' -ArgumentList '--port', '${port}' -WindowStyle Hidden"`);
            if (result.exitCode !== 0) throw new Error(`Relay launch failed (${result.exitCode})`);
        } catch (error: any) {
            if (error?.message?.includes('Command failed')) await this.process.exec(`start "" /B "${RELAY_PATH}"`);
            else throw error;
        }
    }
    async stop(): Promise<void> { await this.process.exec(`taskkill /IM ${RELAY_NAME}.exe /F`); }
}

function quoteShell(value: string): string { return `'${value.replace(/'/g, "'\\''")}'`; }

/** Each Mac editor is a separate app identity so accessibility tools can target it. */
async function openMacEditorWindow(url: string, options: Neutralino.window.WindowOptions): Promise<void> {
    const root = NL_PATH.replace(/\/+$/, '');
    const command = [ `${root}/launch-editor`, root, url, JSON.stringify(options) ].map(quoteShell).join(' ');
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
    constructor(private readonly root: string, private readonly process: ProcessAPI = nativeProcess) {}
    relayPath(): string { return `${this.root.replace(/\/+$/, '')}/relay/${RELAY_NAME}`; }
    async start(port: number): Promise<void> {
        if (this.processId !== undefined) return;
        const config = `${this.root.replace(/\/+$/, '')}/state`;
        this.processId = (await this.process.spawn(`env ENTROPIA_FLOW_CONFIG_DIR=${quoteShell(config)} ENTROPIA_FLOW_LOOPBACK=1 ${quoteShell(this.relayPath())} --port ${port}`)).id;
    }
    async stop(): Promise<void> {
        const id = this.processId;
        this.processId = undefined;
        if (id !== undefined) await this.process.terminate(id);
    }
}

const platform: RelayPlatform = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin'
    ? new MacRelayPlatform(NL_PATH) : new WindowsRelayPlatform();

function accountWorkerCommand(selected: RelayPlatform = platform): string {
    return `${typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? quoteShell(selected.relayPath()) : `"${selected.relayPath()}"`} --account-worker`;
}

export { MacRelayPlatform, WindowsRelayPlatform, accountWorkerCommand, createOverlayTitleUpdater, closeEditorWindow, openMacEditorWindow, openOverlayWindow, platform };
export type { RelayPlatform, ProcessAPI };
