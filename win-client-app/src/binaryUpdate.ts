type Options = { pollMs?: number; startupMs?: number; stallMs?: number; operationMs?: number };
type PreparedUpdate = { workDir: string; zipPath: string; extractDir: string };

export function bounded<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([promise, new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })])
        .finally(() => clearTimeout(timer));
}

/** Download and verify a full update without touching the running installation. */
export async function prepareBinaryUpdate(url: string, progress: (pct: number, status: string) => Promise<void>, options: Options = {}): Promise<PreparedUpdate> {
    let parsed: URL;
    try { parsed = new URL(url); } catch { throw new Error('Invalid update address'); }
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid update address');
    const { pollMs = 500, startupMs = 30000, stallMs = 120000, operationMs = 15000 } = options;
    const temp = (await bounded(Neutralino.os.getEnv('TEMP'), operationMs, 'Could not locate the temporary directory')).replace(/[\\/]+$/, '');
    if (!temp || /["\r\n]/.test(temp)) throw new Error('Temporary directory is unavailable');
    const id = crypto.randomUUID();
    const workDir = `${temp}\\entropia-update-${id}`;
    const zipPath = `${workDir}\\update.zip`;
    const extractDir = `${workDir}\\extracted`;
    const scriptPath = `${temp}\\entropia-update-${id}.ps1`;
    const statusPath = `${temp}\\entropia-update-${id}.status`;
    const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
    const script = [
        `$ErrorActionPreference = 'Stop'`, `$url = ${quote(url)}`, `$work = ${quote(workDir)}`,
        `$zip = ${quote(zipPath)}`, `$extract = ${quote(extractDir)}`, `$status = ${quote(statusPath)}`,
        `try {`,
        `  New-Item -ItemType Directory -Path $work -ErrorAction Stop | Out-Null`,
        `  $request = [System.Net.HttpWebRequest]::Create($url)`,
        `  $request.Timeout = 120000; $request.ReadWriteTimeout = 120000`,
        `  $response = $request.GetResponse()`,
        `  try {`,
        `    $total = $response.ContentLength; $downloaded = 0`,
        `    $inputStream = $response.GetResponseStream()`,
        `    $outputStream = [System.IO.File]::Open($zip, [System.IO.FileMode]::CreateNew)`,
        `    try {`,
        `      $buf = New-Object byte[] 65536`,
        `      while (($read = $inputStream.Read($buf, 0, $buf.Length)) -gt 0) {`,
        `        $outputStream.Write($buf, 0, $read); $downloaded += $read`,
        `        [System.IO.File]::WriteAllText($status, ('D:{0}:{1}' -f $downloaded, $total))`,
        `      }`,
        `    } finally { $outputStream.Dispose(); $inputStream.Dispose() }`,
        `    if ($downloaded -le 0 -or ($total -ge 0 -and $downloaded -ne $total)) { throw 'Incomplete download' }`,
        `  } finally { $response.Dispose() }`,
        `  [System.IO.File]::WriteAllText($status, 'E')`,
        `  Add-Type -AssemblyName System.IO.Compression.FileSystem`,
        `  $archive = [System.IO.Compression.ZipFile]::OpenRead($zip)`,
        `  try {`,
        `    $root = [System.IO.Path]::GetFullPath($extract + [System.IO.Path]::DirectorySeparatorChar)`,
        `    foreach ($entry in $archive.Entries) {`,
        `      $destination = [System.IO.Path]::GetFullPath((Join-Path $extract $entry.FullName))`,
        `      if (-not $destination.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid archive path' }`,
        `    }`,
        `  } finally { $archive.Dispose() }`,
        `  Expand-Archive -LiteralPath $zip -DestinationPath $extract -Force`,
        `  foreach ($required in @('EntropiaFlowClient.exe', 'resources.neu', 'relay\\EntropiaFlowClient-relay.exe', 'relay\\login\\AccountLogin.exe', 'relay\\login\\Microsoft.Web.WebView2.Core.dll', 'relay\\login\\Microsoft.Web.WebView2.WinForms.dll', 'relay\\login\\WebView2Loader.dll')) {`,
        `    $file = Join-Path $extract $required`,
        `    if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-Item -LiteralPath $file).Length -le 0) { throw 'Incomplete package' }`,
        `  }`,
        `  [System.IO.File]::WriteAllText($status, 'DONE')`,
        `} catch {`,
        `  [System.IO.File]::WriteAllText($status, 'ERROR:Download or package verification failed. Check the update server and retry.')`,
        `}`,
    ].join('\n');
    let processId: number | undefined;
    let prepared = false;
    try {
        await bounded(Neutralino.filesystem.writeFile(scriptPath, script), operationMs, 'Could not prepare the update');
        let timedOut = false;
        const spawning = Neutralino.os.spawnProcess(`powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${scriptPath}"`);
        void spawning.then(process => { if (timedOut) void Neutralino.os.updateSpawnedProcess(process.id, 'exit').catch(() => {}); }, () => {});
        let process: { id: number };
        try { process = await bounded(spawning, operationMs, 'Could not start the update download'); }
        catch { timedOut = true; throw new Error('Could not start the update download'); }
        processId = process.id;
        let lastChange = Date.now();
        let started = false;
        let lastBytes = -1;
        let extracting = false;
        while (true) {
            await new Promise(resolve => setTimeout(resolve, pollMs));
            let status = '';
            try { status = (await bounded(Neutralino.filesystem.readFile(statusPath), operationMs, 'Could not monitor update progress')).trim(); }
            catch (error) {
                if (!['NE_FS_FILRDER', 'NE_FS_NOPATHE'].includes((error as { code?: string })?.code ?? '')) throw new Error('Could not monitor update progress');
            }
            if (status === 'DONE') { prepared = true; return { workDir, zipPath, extractDir }; }
            if (status.startsWith('ERROR:')) throw new Error('Download or package verification failed. Check the update server and retry.');
            if (status === 'E') {
                if (!extracting) { extracting = true; started = true; lastChange = Date.now(); await bounded(progress(100, 'Extracting...'), operationMs, 'Could not report update progress'); }
            } else {
                const match = /^D:(\d+):(-?\d+)$/.exec(status);
                if (match) {
                    const bytes = Number(match[1]); const total = Number(match[2]);
                    if (bytes > lastBytes) {
                        started = true; lastBytes = bytes; lastChange = Date.now();
                        const pct = total > 0 ? Math.min(100, Math.floor(bytes * 100 / total)) : 0;
                        await bounded(progress(pct, total > 0 ? `Downloading... ${pct}%` : 'Downloading...'), operationMs, 'Could not report update progress');
                    }
                }
            }
            if (Date.now() - lastChange >= (started ? stallMs : startupMs)) throw new Error(started ? 'Update download or extraction stalled. Please retry.' : 'Could not start the update download. Please retry.');
        }
    } finally {
        if (!prepared && processId !== undefined) await bounded(Neutralino.os.updateSpawnedProcess(processId, 'exit').catch(() => {}), operationMs, 'Could not stop the update process').catch(() => {});
        const paths = prepared ? [scriptPath, statusPath] : [scriptPath, statusPath, workDir];
        await Promise.all(paths.map(path => bounded(Neutralino.filesystem.remove(path).catch(() => {}), operationMs, 'Could not clean up update files').catch(() => {})));
    }
}
