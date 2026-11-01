# macOS Standalone Development Client Specification
**Status:** Final contract for a local macOS standalone development client. | **Version:** 1.3.0 | **Last modified:** 2026-11-01

## Purpose and scope

Run the existing standalone client locally on macOS for fast iteration and direct interface testing. Share the Windows client's code, layouts, account coordination, inventory, game-log processing, and settings wherever behavior is common. Reuse the Go relay and its account-worker protocol, networking, and game-log services; isolate operating-system differences behind platform adapters rather than maintaining a separate client or relay.

Define small platform interfaces for the operations the shared client and relay require. Provide Windows and macOS implementations behind those interfaces and select them for the current platform. Use Go interfaces and platform-specific files in the relay, and shared TypeScript interfaces with platform implementations in the client. Keep common behavior in shared code; do not duplicate it in the platform implementations.

This initial target is a local development build for the current Mac. Public distribution, code signing, notarization, and macOS auto-update are outside scope. Do not run the Windows updater or replace the installed Windows client or its data.

## Contract

| Area | Required behavior |
| --- | --- |
| Build and launch | Provide a documented local command that builds and starts the Mac client and its required background services without a Windows build server. Support the current Mac architecture and stop processes started by the client on exit. |
| Shared client | Use the existing interface, layout rendering, standalone data pipeline, and account and inventory logic. Keep Windows behavior intact. |
| Standalone account | Provide native macOS sign-in using the account site's own authentication and existing verification flow. Validate authenticated-session handoff, cancellation, sign-out, expiry, and cleanup on macOS; do not expose credentials or session secrets to logs or layouts. |
| Data and game log | Keep Mac development data separate from Windows data. Allow selecting a readable game log, including a shared Windows VM log when accessible. Preserve the selected native macOS path when saving and watching it; retain existing Windows path behavior. Missing paths or permissions must produce an actionable status. |
| Windows and overlays | Open and interact with settings and layouts on the Mac desktop. Apply the window-ordering contract below. Verify the app can be inspected and operated with computer use. |
| Platform services | Adapt the Go relay's platform-specific configuration and dependencies, plus executable paths and lifecycle, screen capture and OCR where available. Use a macOS login host where needed while retaining the existing Go session verification and worker protocol. Unavailable features must report their limitation rather than silently succeed. |

## Acceptance and validation

- Build and launch locally on the current Mac without a Windows build server. Exercise the interface and at least one built-in layout through computer use.
- Use a test log to verify game events reach the standalone layout; verify an accessible shared game log and report any platform or VM limitation.
- Verify selecting a macOS log path in Settings saves and watches the same path, including paths containing spaces; cover Windows path behavior with automated tests. Verify newly appended global events reach the Globals layout, and distinguish log delivery, parsing, and layout rendering failures without exposing chat contents. With Globals open and All selected, publish the calculated list and view state to the overlay and display matching entries; do not silently discard required layout data during initialization or subsequent updates. Cover the path from game-log events to published layout data with automated tests.
- Verify actual account sign-in, inventory retrieval, sign-out, cancellation, and session cleanup on macOS where account access is available. Report any unvalidated site or session behavior rather than claiming it works.
- Verify Mac data and process lifecycle are isolated from the Windows client and that Windows builds and tests retain their existing behavior.
- Verify exiting the Mac control window and restarting the client cleanly closes its windows and owned background services without a macOS crash report. Exercise the native shutdown path on macOS and cover any platform-specific lifecycle changes with automated tests; preserve Windows shutdown behavior.
- Measure local rebuild and launch time and report the result. Cover platform adapters and shared behavior with meaningful automated tests.

## Window ordering

- Visible macOS client windows use ordinary window ordering and do not request always-on-top status. This includes the development control, layouts, settings, layout manager, editors, and account sign-in. Other apps can cover them when brought to the foreground. Preserve normal interaction, focus, closing, and ordering between client windows.
- Apply this behavior to newly opened and restored windows without changing Windows client behavior.
- macOS Spaces, full-screen applications, and Parallels display modes can affect visibility. Client windows are not guaranteed to remain visible over a game; verify the user's actual setup and report any observed limitation.
- Verify each window type can be covered by an ordinary Mac app after switching focus, including newly opened and restored windows. Test sign-in and system prompts, and test the actual Parallels game setup where available. Cover platform-specific window configuration with meaningful automated tests.

## Account verification

The sign-in web view permits `about:blank` and `about:srcdoc` for embedded frames while retaining HTTPS-only top-level navigation and nonpersistent sign-in storage. Do not bypass the site's security challenge or record credentials, cookies, or challenge tokens. Verify the actual widget can complete interactively, test navigation restrictions, and report any remaining web-view or network limitation.

## Related specs

- [Standalone Windows client](standalone-client.md)
- [Stream layouts](stream-layout.md)
