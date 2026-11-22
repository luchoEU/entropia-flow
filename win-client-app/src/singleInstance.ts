import { powershellEncoded } from './windowsStorageMigration';

type Process = { pid: number; command: string };

/** Match the complete main launch command, excluding separately launched windows. */
export function hasMatchingMainProcess(processes: Process[], pid: number): boolean {
    const own = processes.find(process => process.pid === pid);
    if (!own?.command) throw new Error('Could not identify the main client process.');
    return processes.some(process => process.pid !== pid && process.command === own.command);
}

export async function otherMainClient(os: string, pid: number, exec: (command: string) => Promise<{ exitCode: number; stdOut: string }>): Promise<boolean> {
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('Could not identify the main client process.');
    let processes: Process[];
    if (os === 'Darwin') {
        const result = await exec('/bin/ps -ww -axo pid=,command=');
        if (result.exitCode !== 0) throw new Error('Could not check running client processes.');
        processes = result.stdOut.split('\n').flatMap(line => {
            const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
            return match ? [{ pid: Number(match[1]), command: match[2] }] : [];
        });
    } else if (os === 'Windows') {
        const script = "$ErrorActionPreference='Stop'; @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | ForEach-Object { @{ pid=$_.ProcessId; command=$_.CommandLine } }) | ConvertTo-Json -Compress";
        const result = await exec(`powershell -NoProfile -NonInteractive -EncodedCommand ${powershellEncoded(script)}`);
        if (result.exitCode !== 0) throw new Error('Could not check running client processes.');
        try { const parsed = JSON.parse(result.stdOut); processes = Array.isArray(parsed) ? parsed : [parsed]; }
        catch { throw new Error('Could not check running client processes.'); }
    } else throw new Error('Could not check running client processes on this platform.');
    return hasMatchingMainProcess(processes, pid);
}
