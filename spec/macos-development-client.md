# macOS Standalone Development Client Specification
**Status:** Approved contract for a local macOS standalone development client. | **Version:** 4.2.0 | **Last modified:** 2026-11-01

## Purpose and scope

Run the existing standalone client locally on macOS for fast iteration and direct interface testing. Share the Windows client's code, layouts, account coordination, inventory, game-log processing, and settings wherever behavior is common. Reuse the Go relay and its account-worker protocol, networking, and game-log services; isolate operating-system differences behind platform adapters rather than maintaining a separate client or relay.

Shared desktop requirements, including remembered sign-in credentials, are defined in the [common client specification](client-common.md). This document retains macOS-specific behavior and validation.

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

## Runtime location and data migration

- Place the Mac development runtime, generated window app bundles, shared storage, and relay state under `~/Library/Application Support/Entropia Flow Mac Dev` by default, outside the project's `Documents` folder. The source checkout remains where it is. Keep independent application identities for editor and overlay inspection, and support paths containing spaces.
- On the first build using the new location, migrate the existing `.mac-dev` user storage and relay state without deleting the original or overwriting data already present at the destination. Prevent migration while the old client is writing data; report conflicts or failures and leave the existing data recoverable. Subsequent builds preserve the destination's current data and do not reimport stale copies. Never copy session data into logs or the Windows client.
- Verify a migrated client can access its existing settings and layouts, launch and capture separate editor and overlay windows, and restart without a Documents permission prompt for ordinary client operation. Access to a user-selected game log or other protected location may still require macOS permission. Cover location selection, migration, conflict handling, and repeated builds with automated tests.

## Acceptance and validation

- Build and launch locally on the current Mac without a Windows build server. Exercise the interface and at least one built-in layout through computer use.
- A development rebuild while the client is running must not overwrite its executable in place or invalidate macOS code-signature verification for subsequently created windows. Publish the executable safely, preserve running client processes and data, and verify **New overlay** works both before and after a rebuild on macOS. Cover executable publication and failure handling with automated tests.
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

## Application menus

- Each independently addressable temporary Mac application created for an overlay or editor, including layout overview and conversation windows, exposes the same client commands as the Windows tray menu in the macOS menu bar while that application is active. The main Mac development application exposes the same commands as well. This applies to new and restored windows and preserves their independent identities and capture support.
- Provide **New Window** to open a new overlay, **Settings** to open the shared client settings, **Sign in** when the shared account state permits the Windows tray action, **Version** to show the Mac development build and version, and **Exit** to shut down the whole Mac development client and its owned windows and services. Keep **Sign in** hidden when unavailable, as in the Windows contract. Follow normal macOS menu conventions where the platform requires them and retain any standard window-specific commands.
- Route actions through the existing main client and its shared state: an auxiliary window must not start a second relay, create an independent account session, or change saved data merely by opening its menu. Account-state changes must update the menu of every open auxiliary application. Version must not offer the Windows updater on macOS.
- Closing an individual overlay or editor continues to close only that window; **Exit** explicitly shuts down the entire client. If the main client is unavailable, disable or report unavailable client-wide actions rather than silently launching another client or discarding work. Preserve existing data, Windows menu behavior, sign-in security, and the account login host's separate credential controls.
- Test command mapping, account-state visibility and updates, unavailable-client handling, and shutdown routing. On macOS, exercise the menu from the main app, a new and a restored overlay, and both an overview and a conversation window; confirm settings and new windows open once, version is correct, and **Exit** performs the existing clean shutdown. Verify ordinary window closing remains independent and capture remains functional.

## Editor inspection

- Make the separate layout overview/editor window individually discoverable and capturable by the available macOS computer-use tools while the control window remains open. Preserve its editing, navigation, shared data, window lifecycle, and existing Windows behavior.
- Closing an editor window must finish its local cleanup and terminate without a macOS crash report, while leaving the control window, relay, other editors, and saved data intact. Verify this on macOS for overview and conversation windows and cover platform-specific close handling with automated tests.
- Validate targeting the actual editor window, reading its accessibility content, and capturing its visible content with multiple client windows open. Determine a viable window or application identity approach before implementation; if the tool cannot address the window even with client-side changes, report the specific tooling limitation rather than claiming capture works. Do not bypass macOS permissions or expose account data.

## Overlay inspection

- Make every new and restored macOS overlay individually discoverable, selectable, and capturable by the available computer-use tools while the control window and other overlays remain open. Give each overlay an independently addressable application identity, as already done for editor windows; a shared title or bundle identifier must not cause inspection to select the control window instead.
- Preserve overlay selection, restoration, data delivery, window ordering and resizing, and independent close behavior. Closing an overlay or exiting the client must clean up its processes and temporary application bundle without a crash report or loss of saved data. Preserve Windows behavior and avoid interrupting the separate Windows build.
- Verify on macOS that the actual overlay can be selected by the computer-use tool, its accessibility content can be read, and its screenshot can be captured alongside the control window and another overlay. Exercise both new and restored overlays and test process, failure, and cleanup behavior. Report any remaining tool limitation without bypassing macOS permissions.

## Account verification

The sign-in web view permits `about:blank` and `about:srcdoc` for embedded frames while retaining HTTPS-only top-level navigation. Do not bypass the site's security challenge or record credentials, cookies, or challenge tokens. Verify the actual widget can complete interactively, test navigation restrictions, and report any remaining web-view or network limitation.

## Remembered Mac sign-in

The user requested an app-owned macOS Keychain entry, not credentials shared with Safari or other apps. The following flow supplements the [common credential contract](client-common.md#sign-in-and-remembered-credentials).

### Credential controls

Provide exactly three credential-control buttons, **Load**, **Save**, and **Clear**, with accessible labels and brief explanations. Keep normal account-page sign-in and the existing verification and window controls available. The native form clearly explains that the Mac login host handles the entered username and password.

| Control | Proposed behavior |
| --- | --- |
| Load | On an explicit user action, read the app's saved Keychain entry and fill the matching account form without submitting it. Respect Keychain authorization and report missing, locked, denied, or otherwise unavailable credentials without exposing them. |
| Save | On an explicit user action, take the username and password entered in the native secure form, fill the matching account form without submitting it, and stage the credential for saving. Store or replace the app's Keychain entry only after the account worker verifies sign-in. If storage fails, report that sign-in succeeded but saving failed. |
| Clear | On an explicit user action, clear the native username and password fields, cancel and invalidate any pending save, clear the username and password fields in the current account page when it is safely accessible, and delete this app's saved Keychain entry. Do not navigate or submit. Report a failed or incomplete operation without claiming everything was cleared. |

There is no automatic form submission. The user submits the account page and completes the site's security challenge. Cancellation, failed verification, or interruption must not create or overwrite a saved credential. Sign-out clears the authenticated session but retains the saved credential; only an explicit **Clear** removes the app's saved entry. App-owned Keychain storage is not a promise of sharing with Safari, macOS Passwords, or other apps.

### Security and session boundaries

- Use macOS Keychain Services with a stable login-host identity and an app-specific service identifier. Limit access to the current local user and the minimum permissions supported by macOS; respect Keychain lock and access prompts. Do not claim access survives a rebuild or update until tested with the actual signing configuration.
- The native login host may hold the username and password temporarily in memory only to perform the requested fill and, after verification, the requested Keychain write. Clear native fields and references as soon as practical after completion, cancellation, or shutdown. Never read passwords from the webpage or persist them outside Keychain. Do not place credentials in logs, diagnostics, application storage, relay messages, or application-defined interprocess messages. System and WebKit framework transport needed for the user-requested operation is permitted.
- Fill only the intended account site's HTTPS main frame, using the exact expected hostname and default HTTPS port. Revalidate the committed frame and origin immediately before filling and invalidate pending work on navigation. Do not fill other hosts, subdomains, redirects, frames, or pages with ambiguous or missing expected fields. If the site needs a different frame or changes its form, fail closed and leave manual sign-in available until that case is reviewed.
- Pass credentials as structured JavaScript-call arguments rather than interpolating them into source code. Fill only the matched username and password inputs, dispatch only the input events needed for normal form entry, and never invoke submit or click. The account page can read its own form values; the host cannot protect a compromised account page, and must not introduce a general-purpose page-to-native bridge.
- **Clear** must use the same exact-origin, main-frame, and form-matching checks before modifying web fields. If the page is inaccessible, navigated away, or ambiguous, do not modify it and report the incomplete clear. Cancel pending and in-flight save work so a late verification or asynchronous Keychain operation cannot recreate the entry after **Clear**. Delete only this app's entry; do not alter Safari or other applications' credentials.
- Retain the nonpersistent WebKit website-data store and existing verified cookie handoff. Sign-out, cancellation, and interruption must not preserve a reusable browser session. Keep navigation and verification restrictions in force and preserve Windows login behavior.

### Validation

- Test with synthetic credentials and controlled same-origin and hostile-origin pages: explicit actions, exact-origin and frame restrictions, navigation and Clear/save races, ambiguous or missing fields, escaping, no automatic submission, opt-in saving only after verification, Keychain save/read/delete failures, locked Keychain, and no secret in logs, application storage, or application-defined interprocess messages.
- On the real site, the user privately verifies saving after successful sign-in, later loading, manual submission and challenges, restart and rebuild/update, sign-out, cancellation, and the approved Clear behavior. Do not capture or inspect credentials. Report any site or signing limitation without weakening these boundaries.

## Related specs

- [Common desktop client](client-common.md)
- [Standalone Windows client](standalone-client.md)
- [Stream layouts](stream-layout.md)
