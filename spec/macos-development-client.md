# macOS Standalone Development Client Specification
**Status:** Final contract for a local macOS standalone development client. | **Version:** 1.0.0 | **Last modified:** 2026-11-01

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
| Data and game log | Keep Mac development data separate from Windows data. Allow selecting a readable game log, including a shared Windows VM log when accessible. Missing paths or permissions must produce an actionable status. |
| Windows and overlays | Open and interact with settings and layouts on the Mac desktop. Verify the app can be inspected and operated with computer use. Test overlay visibility and focus with the user's actual game setup; do not assume a Mac window can overlay a Windows VM's game in every display mode. |
| Platform services | Adapt the Go relay's platform-specific configuration and dependencies, plus executable paths and lifecycle, screen capture and OCR where available. Use a macOS login host where needed while retaining the existing Go session verification and worker protocol. Unavailable features must report their limitation rather than silently succeed. |

## Acceptance and validation

- Build and launch locally on the current Mac without a Windows build server. Exercise the interface and at least one built-in layout through computer use.
- Use a test log to verify game events reach the standalone layout; verify an accessible shared game log and report any platform or VM limitation.
- Verify actual account sign-in, inventory retrieval, sign-out, cancellation, and session cleanup on macOS where account access is available. Report any unvalidated site or session behavior rather than claiming it works.
- Verify Mac data and process lifecycle are isolated from the Windows client and that Windows builds and tests retain their existing behavior.
- Measure local rebuild and launch time and report the result. Cover platform adapters and shared behavior with meaningful automated tests.

## Account verification

The sign-in web view permits `about:blank` and `about:srcdoc` for embedded frames while retaining HTTPS-only top-level navigation and nonpersistent sign-in storage. Do not bypass the site's security challenge or record credentials, cookies, or challenge tokens. Verify the actual widget can complete interactively, test navigation restrictions, and report any remaining web-view or network limitation.

## Related specs

- [Standalone Windows client](standalone-client.md)
- [Stream layouts](stream-layout.md)
