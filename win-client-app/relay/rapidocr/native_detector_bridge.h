#ifndef EF_NATIVE_DETECTOR_BRIDGE_H
#define EF_NATIVE_DETECTOR_BRIDGE_H

#ifdef _WIN32
#include <windows.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <chrono>
#include <cstdint>
#include <string>
#include <vector>

// A failed or unavailable helper returns false so the original detector runs.
// Closing the job kills a child if the parent worker terminates unexpectedly.
namespace ef_native_detector {
inline bool &used() { static bool value = false; return value; }
inline unsigned &starts() { static unsigned value = 0; return value; }
inline double &durationMs() { static double value = 0; return value; }
inline double &inputMs() { static double value = 0; return value; }
struct Handle {
    HANDLE h = nullptr;
    Handle() = default;
    explicit Handle(HANDLE value) : h(value) {}
    ~Handle() { reset(); }
    void reset(HANDLE value = nullptr) { if (h && h != INVALID_HANDLE_VALUE) CloseHandle(h); h = value; }
    HANDLE release() { HANDLE value = h; h = nullptr; return value; }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
};
inline bool transfer(HANDLE h, void *data, size_t bytes, bool write) {
    auto *p = static_cast<unsigned char*>(data);
    while (bytes) {
        DWORD done = 0;
        const DWORD chunk = static_cast<DWORD>((std::min)(bytes, size_t(1024 * 1024)));
        if (!(write ? WriteFile(h, p, chunk, &done, nullptr) : ReadFile(h, p, chunk, &done, nullptr)) || !done) return false;
        p += done; bytes -= done;
    }
    return true;
}
inline bool enabled() {
    wchar_t flag[4] = {};
    const DWORD length = GetEnvironmentVariableW(L"ENTROPIA_EXPERIMENTAL_ARM_DETECTOR", flag, 4);
    if (length && (length != 1 || flag[0] != L'1')) return false;
    using IsWow64Process2Fn = BOOL (WINAPI *)(HANDLE, USHORT*, USHORT*);
    auto fn = reinterpret_cast<IsWow64Process2Fn>(GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "IsWow64Process2"));
    USHORT process = 0, native = 0;
    return fn && fn(GetCurrentProcess(), &process, &native) && native == 0xaa64;
}
inline std::wstring sibling(const wchar_t *name) {
    std::vector<wchar_t> path(32768);
    DWORD length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    if (!length || length >= path.size()) return {};
    std::wstring value(path.data(), length);
    auto slash = value.find_last_of(L"\\/");
    return slash == std::wstring::npos ? std::wstring() : value.substr(0, slash + 1) + name;
}
struct Session {
    Handle job, input, output, process;
    std::wstring model;
    ~Session() { reset(); }
    void reset() { job.reset(); input.reset(); output.reset(); process.reset(); model.clear(); }
    bool start(const std::wstring &modelPath) {
        reset();
        const auto exe = sibling(L"RapidOcrArmDetector.exe"), dll = sibling(L"onnxruntime-arm64.dll");
        if (exe.empty() || dll.empty() || modelPath.empty() || exe.find(L'"') != std::wstring::npos || dll.find(L'"') != std::wstring::npos || modelPath.find(L'"') != std::wstring::npos) return false;
        SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
        HANDLE inReadRaw = nullptr, inWriteRaw = nullptr, outReadRaw = nullptr, outWriteRaw = nullptr;
        if (!CreatePipe(&inReadRaw, &inWriteRaw, &security, 0)) return false;
        Handle inRead(inReadRaw), inWrite(inWriteRaw);
        if (!CreatePipe(&outReadRaw, &outWriteRaw, &security, 0)) return false;
        Handle outRead(outReadRaw), outWrite(outWriteRaw);
        if (!SetHandleInformation(inWrite.h, HANDLE_FLAG_INHERIT, 0) || !SetHandleInformation(outRead.h, HANDLE_FLAG_INHERIT, 0)) return false;
        Handle newJob(CreateJobObjectW(nullptr, nullptr));
        if (!newJob.h) return false;
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if (!SetInformationJobObject(newJob.h, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) return false;
        Handle nullErr(CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &security, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
        if (!nullErr.h || nullErr.h == INVALID_HANDLE_VALUE) return false;
        STARTUPINFOW startup{}; startup.cb = sizeof(startup); startup.dwFlags = STARTF_USESTDHANDLES;
        startup.hStdInput = inRead.h; startup.hStdOutput = outWrite.h; startup.hStdError = nullErr.h;
        PROCESS_INFORMATION proc{};
        std::wstring command = L"\"" + exe + L"\" \"" + dll + L"\" \"" + modelPath + L"\"";
        if (!CreateProcessW(exe.c_str(), &command[0], nullptr, nullptr, TRUE, CREATE_SUSPENDED | CREATE_NO_WINDOW, nullptr, nullptr, &startup, &proc)) return false;
        Handle newProcess(proc.hProcess), thread(proc.hThread);
        if (!AssignProcessToJobObject(newJob.h, newProcess.h)) { TerminateProcess(newProcess.h, 1); return false; }
        if (ResumeThread(thread.h) == static_cast<DWORD>(-1)) return false;
        job.reset(newJob.release()); input.reset(inWrite.release()); output.reset(outRead.release()); process.reset(newProcess.release()); model = modelPath; ++starts();
        return true;
    }
};
inline Session &session() { static Session value; return value; }
inline bool run(const std::wstring &model, const std::vector<float> &input, const std::array<int64_t, 4> &shape, std::vector<float> &output, std::vector<int64_t> &outputShape) {
    used() = false;
    durationMs() = inputMs() = 0;
    const auto started = std::chrono::steady_clock::now();
    if (!enabled() || shape[0] != 1 || shape[1] != 3 || shape[2] <= 0 || shape[3] <= 0 || shape[2] > 4096 || shape[3] > 4096 || shape[2] % 32 || shape[3] % 32 || shape[2] * shape[3] < 1000000 || shape[2] * shape[3] > 5000000 || input.size() != static_cast<size_t>(shape[2] * shape[3] * 3)) return false;
    auto &s = session();
    if ((!s.process.h || s.model != model) && !s.start(model)) return false;
    uint32_t header[2]{static_cast<uint32_t>(shape[2]), static_cast<uint32_t>(shape[3])};
    const auto inputStarted = std::chrono::steady_clock::now();
    if (!transfer(s.input.h, header, sizeof(header), true) || !transfer(s.input.h, const_cast<float*>(input.data()), input.size() * sizeof(float), true)) { s.reset(); return false; }
    inputMs() = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - inputStarted).count();
    uint32_t result[2]{};
    if (!transfer(s.output.h, result, sizeof(result), false) || result[0] != header[0] || result[1] != header[1]) { s.reset(); return false; }
    std::vector<float> values(static_cast<size_t>(result[0]) * result[1]);
    if (!transfer(s.output.h, values.data(), values.size() * sizeof(float), false)) { s.reset(); return false; }
    for (float v : values) if (!std::isfinite(v) || v < -0.01f || v > 1.01f) { s.reset(); return false; }
    DWORD exitCode = 0;
    if (!GetExitCodeProcess(s.process.h, &exitCode) || exitCode != STILL_ACTIVE) { s.reset(); return false; }
    output.swap(values); outputShape = {1, 1, shape[2], shape[3]}; used() = true;
    durationMs() = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
    return true;
}
}
#endif
#endif
