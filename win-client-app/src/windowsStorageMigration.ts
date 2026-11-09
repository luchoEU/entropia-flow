/** Prepare shared Windows storage before any client storage access. */
function migrationScript(root: string, documents: string, pid: number): string {
    const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;
    if (!Number.isSafeInteger(pid) || pid < 1 || !root || !documents) throw new Error('Windows storage location is unavailable');
    return `
$ErrorActionPreference = 'Stop'
$root = ${literal(root)}
$documents = ${literal(documents)}
$clientPid = ${pid}
$base = Join-Path $documents 'Entropia Flow'
$source = Join-Path $root '.storage'
$storage = Join-Path $base 'storage'
$diagnostics = Join-Path $base 'diagnostics'
$backup = Join-Path $root '.storage-before-documents'
$marker = Join-Path $base '.storage-migration-complete'
$mutex = [Threading.Mutex]::new($false, 'Local\\EntropiaFlowStorageMigration')
$acquired = $false
try {
    $acquired = $mutex.WaitOne(30000)
    if (-not $acquired) { throw 'EF_STORAGE_BUSY' }
    if (Test-Path -LiteralPath $source) {
        $item = Get-Item -LiteralPath $source -Force
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            $target = @($item.Target)[0]
            if (-not $target -or -not [IO.Path]::IsPathRooted($target) -or ([IO.Path]::GetFullPath($target)).TrimEnd('\\') -ne ([IO.Path]::GetFullPath($storage)).TrimEnd('\\')) { throw 'EF_STORAGE_LINK_CONFLICT' }
            if (-not (Test-Path -LiteralPath $diagnostics -PathType Container)) { throw 'EF_STORAGE_DIAGNOSTICS_UNAVAILABLE' }
            return
        }
    }
    if (Test-Path -LiteralPath $marker) {
        if ((Test-Path -LiteralPath $source) -or -not (Test-Path -LiteralPath $storage -PathType Container) -or -not (Test-Path -LiteralPath $diagnostics -PathType Container)) { throw 'EF_STORAGE_DESTINATION_CONFLICT' }
        return
    }
    $otherClients = @(Get-Process -Name 'EntropiaFlowClient','EntropiaFlowClient-win_x64','neutralino-win_x64' -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $clientPid })
    if ($otherClients.Count -gt 0) { throw 'EF_STORAGE_OTHER_CLIENT' }
    if (Test-Path -LiteralPath $backup) { throw 'EF_STORAGE_DESTINATION_CONFLICT' }
    $existingStorage = Test-Path -LiteralPath $storage
    if ($existingStorage -and -not (Test-Path -LiteralPath $storage -PathType Container)) { throw 'EF_STORAGE_DESTINATION_CONFLICT' }
    if ((Test-Path -LiteralPath $diagnostics) -and -not (Test-Path -LiteralPath $diagnostics -PathType Container)) { throw 'EF_STORAGE_DIAGNOSTICS_UNAVAILABLE' }
    [IO.Directory]::CreateDirectory($base) | Out-Null
    $stage = Join-Path $base ('.migration-' + [guid]::NewGuid().ToString())
    $stagedStorage = Join-Path $stage 'storage'
    $stagedDiagnostics = Join-Path $stage 'diagnostics'
    $published = $false; $moved = $false; $createdDiagnostics = $false
    $copied = [Collections.Generic.List[string]]::new()
    try {
        [IO.Directory]::CreateDirectory($stagedStorage) | Out-Null
        [IO.Directory]::CreateDirectory($stagedDiagnostics) | Out-Null
        if (Test-Path -LiteralPath $source) {
            foreach ($file in @(Get-ChildItem -LiteralPath $source -Force)) {
                if ($file.PSIsContainer -or (($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { throw 'EF_STORAGE_UNEXPECTED_ITEM' }
                $copy = Join-Path $stagedStorage $file.Name
                [IO.File]::Copy($file.FullName, $copy, $false)
                if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $copy).Hash) { throw 'EF_STORAGE_COPY_FAILED' }
                if ($file.Name -cmatch '^ld_[a-f0-9]{20}_[evau]_[a-f0-9]{20}\\.neustorage$') {
                    $name = [IO.Path]::GetFileNameWithoutExtension($file.Name) + '.json'
                    [IO.File]::Copy($copy, (Join-Path $stagedDiagnostics $name), $false)
                    [IO.File]::Delete($copy)
                }
            }
        }
        if (Test-Path -LiteralPath $source) { [IO.Directory]::Move($source, $backup); $moved = $true }
        if ($existingStorage) {
            $existingItems = @(Get-ChildItem -LiteralPath $storage -Force -Recurse)
            foreach ($item in $existingItems) {
                if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'EF_STORAGE_UNEXPECTED_ITEM' }
            }
            $destinationBackup = Join-Path $base ('storage-before-migration-' + [guid]::NewGuid().ToString())
            Copy-Item -LiteralPath $storage -Destination $destinationBackup -Recurse
            foreach ($file in @($existingItems | Where-Object { -not $_.PSIsContainer })) {
                $relative = $file.FullName.Substring($storage.Length).TrimStart([char[]]'\\/')
                $copy = Join-Path $destinationBackup $relative
                if (-not (Test-Path -LiteralPath $copy -PathType Leaf) -or (Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $copy).Hash) { throw 'EF_STORAGE_COPY_FAILED' }
            }
            foreach ($file in @(Get-ChildItem -LiteralPath $stagedStorage -File)) {
                $target = Join-Path $storage $file.Name
                if (-not (Test-Path -LiteralPath $target)) {
                    [IO.File]::Copy($file.FullName, $target, $false); $copied.Add($target)
                    if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $target).Hash) { throw 'EF_STORAGE_COPY_FAILED' }
                }
            }
        } else {
            [IO.Directory]::Move($stagedStorage, $storage); $published = $true
        }
        if (-not (Test-Path -LiteralPath $diagnostics)) { [IO.Directory]::CreateDirectory($diagnostics) | Out-Null; $createdDiagnostics = $true }
        foreach ($file in @(Get-ChildItem -LiteralPath $stagedDiagnostics -File)) {
            $target = Join-Path $diagnostics $file.Name
            if (-not (Test-Path -LiteralPath $target)) { [IO.File]::Copy($file.FullName, $target, $false); $copied.Add($target) }
        }
        [IO.File]::WriteAllText($marker, 'complete')
    } catch {
        if ($moved) { [IO.Directory]::Move($backup, $source) }
        foreach ($file in $copied) { [IO.File]::Delete($file) }
        if ($createdDiagnostics) { [IO.Directory]::Delete($diagnostics) }
        if ($published) { [IO.Directory]::Delete($storage, $true) }
        throw
    } finally { if (Test-Path -LiteralPath $stage) { [IO.Directory]::Delete($stage, $true) } }
} finally { if ($acquired) { $mutex.ReleaseMutex() }; $mutex.Dispose() }
`;
}

function powershellEncoded(script: string): string {
    let bytes = '';
    for (let i = 0; i < script.length; i++) { const code = script.charCodeAt(i); bytes += String.fromCharCode(code & 255, code >> 8); }
    return btoa(bytes);
}

async function prepareWindowsStorage(root: string, documents: string, pid: number, temporaryDirectory: string,
    write: (path: string, contents: string) => Promise<unknown>, remove: (path: string) => Promise<unknown>,
    exec: (command: string) => Promise<{ exitCode: number; stdErr?: string }>): Promise<void> {
    const file = `${temporaryDirectory.replace(/[\\/]+$/, '')}\\entropia-storage-${crypto.randomUUID()}.ps1`;
    const script = migrationScript(root, documents, pid);
    await write(file, powershellEncoded(script));
    try {
        const escaped = file.replace(/'/g, "''");
        const encoded = powershellEncoded(`Invoke-Expression ([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String([IO.File]::ReadAllText('${escaped}'))))`);
        const result = await exec(`powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}`);
        if (result.exitCode !== 0) {
            const reasons: Record<string, string> = {
                EF_STORAGE_BUSY: 'Another client is preparing storage. Wait for it to finish and retry.',
                EF_STORAGE_OTHER_CLIENT: 'Another client is running. Close its windows and retry.',
                EF_STORAGE_LINK_CONFLICT: 'The existing storage link points elsewhere. Inspect it before retrying.',
                EF_STORAGE_DESTINATION_CONFLICT: 'The storage destination or migration backup already exists. Inspect both locations before retrying; existing data has not been overwritten.',
                EF_STORAGE_DIAGNOSTICS_UNAVAILABLE: 'The diagnostics directory is unavailable. Check its location and permissions before retrying.',
                EF_STORAGE_UNEXPECTED_ITEM: 'The existing storage contains an unexpected directory or link. Inspect it before retrying.',
                EF_STORAGE_COPY_FAILED: 'Storage copy verification failed. Check disk access and retry.',
                EF_STORAGE_DIAGNOSTIC_CONFLICT: 'A diagnostic destination already exists. Inspect the existing files before retrying.',
            };
            const reason = Object.entries(reasons).find(([marker]) => result.stdErr?.includes(marker))?.[1]
                ?? 'The storage preparation command failed. Check access to the client, Documents, and temporary directories and retry.';
            throw new Error(`Could not prepare Windows storage. ${reason}`);
        }
    } finally { await remove(file).catch(() => {}); }
}
export { migrationScript, powershellEncoded, prepareWindowsStorage };
