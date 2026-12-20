# Windows Build Server Specification
**Status:** Final contract for remote Windows builds and cancellation. | **Version:** 1.9.0 | **Last modified:** 2026-12-02

## Contract

- Show timestamped build state changes and a periodic heartbeat identifying the active build, its state, and its latest output. Keep the full output in the build log.
- Start the build server without creating or checking `.build-server.lock`. Remove any existing file with that name; only one server should be run at a time. Keep the publication safeguards for update artifacts.

- The macOS trigger starts one identified Windows build and waits for that build's result. A separate explicit cancel command requests cancellation of that identified build without relying on interrupting the waiting trigger process.
- The server remains responsive to cancellation while building. It stops the build and its child processes, waits until they have exited, and reports `CANCELLED` only when they can no longer write build outputs. It remains available for later builds.
- Cancellation of a queued build prevents it from starting. Cancellation of a finished or unknown build reports its actual state without cancelling a later build. Repeated requests are safe.
- Results distinguish success, failure, cancellation, and cancellation failure or unknown status. The trigger and cancel command must not report a successful cancellation merely because a request was sent or a wait timed out. Match requests and results by build identity so stale files cannot determine a new build's outcome.
- A cancelled or failed build must not publish a partial package or manifest, or replace the last successful update artifacts. Only a completed successful build may publish its verified outputs. The update server must not expose files while they are being replaced.
- A new update uses one client version across the package metadata, lockfile, Neutralino configuration, client version constant, and generated update manifest. Every manifest binary URL identifies a package for that same version. Start serving a new update only after the Windows build reports success and those values match; the executable/relay binary version is independent.
- Each release provides only Windows x64 and ARM64 packages, named for their architecture and sharing the same client and binary versions. Build the relay explicitly for each target architecture, and include a compatible main executable, login helper, OCR workers, and native dependencies in each package. A component may use Windows ARM64 emulation when supported and verified. Reject missing or incompatible native components before publication.
- The update manifest identifies both architecture-specific packages; its compatibility URL points to the x64 package. The client selects the package compatible with the Windows machine for binary updates. Existing clients and manifests retain a compatible upgrade path; unsupported or undetectable architectures fail safely without installing an incompatible package. Resource-only updates continue to use the shared resources when applicable.
- Before installing a binary update, verify that the extracted relay is a Windows executable compatible with the native machine, including for legacy single-URL manifests. An ARM64 machine may use the x64 relay under emulation; an x64 machine must reject an ARM64 relay. Keep the existing installation intact when verification fails.
- Publish both verified packages and the matching manifest as one successful release; a failed or cancelled build leaves the previous release available.
- Build-server packages are release clients, with development-only capabilities disabled even if the server environment requests a development build.
- Normal Windows builds use the locally available Neutralino binary and client library pinned to the configured version. Verify both against recorded hashes before packaging; fail with an actionable error if either is missing or mismatched. Updating the pinned Neutralino files is an explicit separate step, not part of each build.
- Install Chrome extension dependencies once in the isolated build snapshot. Reuse them for the client and stream builds without modifying the shared checkout.
- Obtain the pinned Windows ARM64 ONNX Runtime from the official Microsoft.ML.OnnxRuntime NuGet package. Verify the package and extracted runtime against pinned hashes before caching or packaging; reject missing or altered files.
- Replace an incomplete cached CMake installation before building the OCR worker.
- After the build worker exits, stop any lingering processes in its job and verify they exit before publishing. Never stop unrelated processes.
- Cancellation must not stop the Windows VM, the game, the installed client, unrelated processes, or delete source files, account data, or prior successful packages.

## Acceptance and validation

- Cancel a queued build and a running build during dependency installation and packaging. Verify the matching result, process-tree termination, no subsequent output writes, preserved prior artifacts, and successful execution of a later build.
- Exercise repeated, stale, unknown, and late cancellation requests, a cancellation failure, a disconnected or stopped server, and a wait timeout. Verify each reports its actual or unknown state and does not affect another build.
- Verify startup does not depend on a build-server lock, an existing lock file is removed, and a successful build publishes a matching package and manifest without exposing partial or cancelled output.
- Verify a clean snapshot builds the Windows client when imported extension sources require extension dependencies such as `lzutf8`, `mustache`, and `@babel/standalone`. Verify pinned Neutralino files build without a download and missing or modified files stop publication.
- Verify the ARM64 runtime can be retrieved from the pinned NuGet package and that altered archives or runtime files fail verification.
- Verify each package contains compatible native components and the relay has the intended PE architecture. Exercise startup, login, OCR, and binary updates on x64 and ARM64 Windows, including upgrade from an existing client and rejection of an unknown architecture.

## Related specs

- [Standalone Windows client](standalone-client.md)
