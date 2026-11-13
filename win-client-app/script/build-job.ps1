param(
    [Parameter(Mandatory=$true)][ValidateSet('run','stop')][string]$Action,
    [Parameter(Mandatory=$true)][string]$Id,
    [string]$Node,
    [string]$Worker,
    [string]$Repository,
    [string]$Destination
)
$ErrorActionPreference = 'Stop'
if ($Id -notmatch '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$') { throw 'Invalid build ID' }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.ComponentModel;
using System.Threading;

public static class BuildJob {
    [StructLayout(LayoutKind.Sequential)] public struct IO_COUNTERS { public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount; }
    [StructLayout(LayoutKind.Sequential)] public struct BASIC_LIMIT { public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
    [StructLayout(LayoutKind.Sequential)] public struct EXTENDED_LIMIT { public BASIC_LIMIT BasicLimitInformation; public IO_COUNTERS IoInfo; public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
    [StructLayout(LayoutKind.Sequential)] public struct ACCOUNTING { public long TotalUserTime, TotalKernelTime, ThisPeriodTotalUserTime, ThisPeriodTotalKernelTime; public uint TotalPageFaultCount, TotalProcesses, ActiveProcesses, TotalTerminatedProcesses; }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr OpenJobObject(uint access, bool inherit, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int type, IntPtr info, uint length);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int type, IntPtr info, uint length, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job, uint exitCode);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr process, uint exitCode);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();
    static IntPtr held;
    static Exception Error() { return new Win32Exception(Marshal.GetLastWin32Error()); }
    public static void Attach(string name) {
        held = CreateJobObject(IntPtr.Zero, name);
        if (held == IntPtr.Zero) throw Error();
        if (Marshal.GetLastWin32Error() == 183) throw new InvalidOperationException("Build job name already exists");
        var info = new EXTENDED_LIMIT(); info.BasicLimitInformation.LimitFlags = 0x2000;
        int size = Marshal.SizeOf(typeof(EXTENDED_LIMIT)); IntPtr p = Marshal.AllocHGlobal(size);
        try {
            Marshal.StructureToPtr(info, p, false);
            if (!SetInformationJobObject(held, 9, p, (uint)size)) throw Error();
            if (!AssignProcessToJobObject(held, GetCurrentProcess())) throw Error();
        } finally { Marshal.FreeHGlobal(p); }
    }
    public static void WaitForChildren() {
        int size = Marshal.SizeOf(typeof(ACCOUNTING)); IntPtr p = Marshal.AllocHGlobal(size);
        try {
            for (int i=0; i<600; i++) {
                if (!QueryInformationJobObject(held, 1, p, (uint)size, IntPtr.Zero)) throw Error();
                ACCOUNTING info = (ACCOUNTING)Marshal.PtrToStructure(p, typeof(ACCOUNTING));
                if (info.ActiveProcesses == 1) return;
                Thread.Sleep(50);
            }
            StopLingeringChildren();
            for (int i=0; i<600; i++) {
                if (!QueryInformationJobObject(held, 1, p, (uint)size, IntPtr.Zero)) throw Error();
                ACCOUNTING info = (ACCOUNTING)Marshal.PtrToStructure(p, typeof(ACCOUNTING));
                if (info.ActiveProcesses == 1) return;
                Thread.Sleep(50);
            }
            throw new TimeoutException("Build child processes did not stop after cleanup");
        } finally { Marshal.FreeHGlobal(p); }
    }
    static void StopLingeringChildren() {
        const int capacity = 4096;
        int bytes = 8 + capacity * IntPtr.Size;
        IntPtr p = Marshal.AllocHGlobal(bytes);
        try {
            if (!QueryInformationJobObject(held, 3, p, (uint)bytes, IntPtr.Zero)) throw Error();
            int assigned = Marshal.ReadInt32(p, 0), count = Marshal.ReadInt32(p, 4);
            if (assigned != count || count < 1 || count > capacity) throw new InvalidOperationException("Incomplete build process list");
            for (int i=0; i<count; i++) {
                uint id = checked((uint)Marshal.ReadIntPtr(p, 8 + i * IntPtr.Size).ToInt64());
                if (id == GetCurrentProcessId()) continue;
                IntPtr process = OpenProcess(0x1001, false, id);
                if (process == IntPtr.Zero) {
                    if (Marshal.GetLastWin32Error() == 87) continue; // Already exited.
                    throw Error();
                }
                try {
                    bool inJob;
                    if (!IsProcessInJob(process, held, out inJob)) throw Error();
                    if (!inJob) throw new InvalidOperationException("Build process left its job before cleanup");
                    Console.WriteLine("Stopping lingering build process " + id);
                    if (!TerminateProcess(process, 125) && Marshal.GetLastWin32Error() != 5) throw Error();
                } finally { CloseHandle(process); }
            }
        } finally { Marshal.FreeHGlobal(p); }
    }
    public static void StopAndWait(string name) {
        IntPtr job = IntPtr.Zero;
        for (int i=0; i<600 && job==IntPtr.Zero; i++) { job=OpenJobObject(0x000C, false, name); if (job==IntPtr.Zero) Thread.Sleep(50); }
        if (job == IntPtr.Zero) throw Error();
        int size = Marshal.SizeOf(typeof(ACCOUNTING)); IntPtr p = Marshal.AllocHGlobal(size);
        try {
            if (!TerminateJobObject(job, 125)) throw Error();
            for (int i=0; i<600; i++) {
                if (!QueryInformationJobObject(job, 1, p, (uint)size, IntPtr.Zero)) throw Error();
                ACCOUNTING info = (ACCOUNTING)Marshal.PtrToStructure(p, typeof(ACCOUNTING));
                if (info.ActiveProcesses == 0) return;
                Thread.Sleep(50);
            }
            throw new TimeoutException("Build processes did not all exit");
        } finally { Marshal.FreeHGlobal(p); CloseHandle(job); }
    }
}
'@
$name = 'Local\EntropiaBuild-' + $Id
if ($Action -eq 'stop') { [BuildJob]::StopAndWait($name); exit 0 }
[BuildJob]::Attach($name)
& $Node $Worker $Repository $Destination
$workerExit = $LASTEXITCODE
[BuildJob]::WaitForChildren()
exit $workerExit
