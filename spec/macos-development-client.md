# macOS Standalone Development Client Specification
**Status:** Local macOS standalone development client contract; the test-isolation requirement awaits review. | **Version:** 6.0.0 | **Last modified:** 2026-12-02

## Purpose and scope

The macOS development client runs locally for fast iteration and direct interface testing. It shares desktop code, layouts, account coordination, inventory, game-log processing, and settings with the Windows client. The Go relay provides the account-worker protocol, networking, and game-log services; platform adapters provide operating-system services.

Shared desktop requirements, including remembered sign-in credentials, are defined in the [common client specification](client-common.md). This document specifies macOS behavior and validation.

The relay uses Go interfaces and platform-specific files for operating-system services. The client uses shared TypeScript interfaces with platform-specific implementations. Common behavior resides in shared code.

The client is a local development build for the current Mac. The public macOS app follows the [client release specification](client-releases.md#macos-release). Notarization and macOS auto-update are outside scope. The Windows updater is disabled, and the Windows client and its data remain separate.

## Contract

| Area | Required behavior |
| --- | --- |
| Build and launch | Provide a documented local command that builds and starts the Mac client and its required background services without a Windows build server. Support the current Mac architecture and stop processes started by the client on exit. |
| Shared client | Use the shared interface, layout rendering, standalone data pipeline, and account and inventory logic. Windows and macOS behavior follow their platform contracts. |
| Standalone account | Provide native macOS sign-in using the account site's authentication and session verification. Validate authenticated-session handoff, cancellation, sign-out, expiry, and cleanup on macOS; do not expose credentials or session secrets to logs or layouts. |
| Data and game log | Keep Mac development data separate from Windows data. Allow selecting a readable game log, including a shared Windows VM log when accessible. Save and watch the selected native macOS path. Missing paths or permissions must produce an actionable status. |
| Windows and overlays | Open and interact with settings and layouts on the Mac desktop. Apply the window-ordering contract below. Verify the app can be inspected and operated with computer use. |
| Platform services | Provide platform-specific relay configuration and dependencies, executable paths and lifecycle, screen capture, and OCR where available. The macOS login host uses the Go session verification and worker protocol. Unavailable features report their limitation. |

## Runtime location and data migration

- Store shared client storage in a `storage` directory and readable diagnostics in a `diagnostics` directory alongside the main app, in the directory containing the app. All client windows and the relay share these directories, regardless of their own executable or working directory. Keep runtime resources, generated window app bundles, and relay state under `~/Library/Application Support/Entropia Flow Mac Dev`. Editor and overlay apps have independent identities for inspection. Paths containing spaces are supported.
- Preserve existing development client storage and diagnostics when their location changes. Do not migrate while an old client can write to the source. Preserve the source until migration is verified, detect destination conflicts, and report failures without switching to incomplete data. Later launches use the migrated data and do not repeat the migration. Development and release data remain separate as specified in the common client specification.
- Runtime resources, helper scripts, and working directories remain outside the project's Documents checkout. Access to the app directory and user-selected game logs may require macOS permission; report access failures and allow retry.
- If legacy `.mac-dev` storage or relay state exists, migrate it once without deleting the original or overwriting destination data. Prevent migration while the legacy client is writing data; report conflicts or failures and leave the data recoverable. Later builds retain destination data and do not reimport legacy copies. Session data is excluded from logs and the Windows client.
- Verify a migrated client can access its existing settings, layouts, conversation histories, and diagnostics; launch and capture separate editor and overlay windows; and restart using the new paths. Cover migration, conflict and permission failures, concurrent old clients, and repeated builds with automated tests.

## Notifications

- Sign the main app bundle as a whole, with its bundle identifier and `Info.plist` bound to the signature, so macOS accepts notification permission requests. An ad-hoc signature is sufficient and requires no developer certificate. Remove Neutralino runtime leftovers from the bundle before signing. A signing failure fails the build.
- Editor and overlay app bundles remain able to launch: they use a copy of the executable that does not carry the main bundle's signature.
- The first notification shows the macOS permission prompt; later notifications and **Test notification** are delivered once permission is allowed. Permission survives rebuilds.
- Cover bundle signing and the unsigned executable copy with automated tests, and verify delivery on macOS.

## Acceptance and validation

- Link native shutdown test harnesses with the frameworks required by the client, including UserNotifications.

- Build and launch locally on the current Mac without a Windows build server. Exercise the interface and at least one built-in layout through computer use.
- A development rebuild while the client is running must not overwrite its executable in place or invalidate macOS code-signature verification for subsequently created windows. Publish the executable safely, preserve running client processes and data, and verify **New overlay** works both before and after a rebuild on macOS. Cover executable publication and failure handling with automated tests.
- Use a test log to verify game events reach the standalone layout; verify an accessible shared game log and report any platform or VM limitation.
- Verify selecting a macOS log path in Settings saves and watches the same path, including paths containing spaces; cover Windows path behavior with automated tests. Verify newly appended global events reach the Globals layout, and distinguish log delivery, parsing, and layout rendering failures without exposing chat contents. With Globals open and All selected, publish the calculated list and view state to the overlay and display matching entries; do not silently discard required layout data during initialization or subsequent updates. Cover the path from game-log events to published layout data with automated tests.
- Verify actual account sign-in, inventory retrieval, sign-out, cancellation, and session cleanup on macOS where account access is available. Report any unvalidated site or session behavior rather than claiming it works.
- Verify Mac data and process lifecycle are isolated from the Windows client and that Windows builds and tests retain their existing behavior.
- Client-wide shutdown completes the shared cleanup and terminates without accessing a missing native window, including when the main client window is hidden or has already closed. Preserve overlay restoration and saved data, close owned windows and services, and keep Windows shutdown behavior unchanged. Native window operations run on the required AppKit thread.
- Mac shutdown must not trigger an invalid autorelease-pool drain in Neutralino tray cleanup, including during process finalization. Native macOS quit requests, including the standard application menu, Dock menu, and Command-Q, follow the appropriate client or individual-window shutdown path and complete its cleanup before termination. Client-wide quit preserves overlay restoration and stops owned services; quitting an auxiliary window retains the independent-window behavior. Verify clean exit with the status-bar menu initialized through the client Exit commands and native quit requests, including from the main client and an auxiliary window.
- Exiting the Mac client from its menus with multiple overlays open closes its windows and owned services without a macOS crash report. Restore those overlays on the next launch and preserve saved data and Windows behavior. Exercise this scenario on macOS and cover the relevant shutdown and restoration paths with automated tests.
- Native window close buttons complete the appropriate individual-window or client shutdown without synchronously dispatching onto the current AppKit queue or producing a crash report. Run the existing cleanup exactly once, preserve other windows, services, saved data, and overlay restoration as applicable, and keep Windows behavior unchanged. Test the native close path and repeated close requests; verify editor, overlay, and main-window behavior on macOS.
- Measure local rebuild and launch time and report the result. Cover platform adapters and shared behavior with meaningful automated tests.

## Window execution modes

| Mode | Window hosting | Selection |
| --- | --- | --- |
| Compact | Host the main client and its overlay and editor windows in one application process. Do not start a separate application or supervisor for each window. | Default for normal launches. |
| Inspection | Give each overlay and editor its own application identity and process so computer-use tools can target it independently. | Opt in at launch. |

- Document how to select each mode. Apply the selection to new and restored windows for the whole client session; switching modes requires a clean restart. Preserve saved layouts, geometry, settings, and restoration across modes.
- Give each window a unique identity independent of its operating-system process ID. Route initialization, messages, capture, focus, geometry, close, and restoration to the intended window even when windows share a process. Closing one window must not terminate the client or another window; Exit closes the whole client and its services.
- Both modes preserve layout interaction, capture, window ordering, menus, and the common client behavior. Independent application-level targeting by computer-use tools is required in inspection mode only. Report a capture or targeting limitation instead of silently selecting the wrong window.
- WebKit may use separate system content processes in either mode. Measure the actual total physical footprint and process count rather than assuming one application process means one OS process or a particular saving.
- Test concurrent windows, routing, individual close, abnormal exits, shutdown, restoration, and switching modes across restarts. On macOS exercise both modes with the same layouts and window count; compare memory after startup and idle, including WebKit and relay processes, and report measurement limitations.

## Window process memory

- Keep the Mac development overlay bundle's source map separate from its executable script so normal window loads do not embed the map. Retain the map for debugging and preserve layout behavior.
- In inspection mode, keep window supervision overhead low. Avoid retaining a separate Node.js launcher and `open -W` process for each window; reliably detect application exit and preserve bundle reservation, cleanup, crash handling, and restoration. Never reuse a reserved bundle while its application may still be running.
- Measure process counts and memory before and after with the same number and configuration of overlays, identifying the metric and its limitations. Verify multiple concurrent windows, normal and abnormal exits, launch failures, reservation reuse, and full client shutdown with automated tests and on macOS. Report any remaining per-window application memory separately from supervisor overhead.
- Automated launch-failure coverage must preserve the reservation and verify the failure result without displaying a macOS error dialog.

## Overlay window titles

- Name each Mac overlay window after its currently displayed layout. Update the native window title when the displayed layout changes or its name changes, including for restored overlays. Use a meaningful client title until a layout name is available.
- In inspection mode, the application menu name and Dock icon label for each overlay also show its displayed layout name and update when it changes or is renamed. Use a meaningful client name until a layout name is available; do not expose generated bundle names or identifiers as labels.
- Multiple windows showing the same layout may have the same visible name and remain independently addressable. Preserve their identity, capture, lifecycle, and Windows behavior.
- Test initial names, layout switching, renaming, restoration, and multiple overlays. Verify the window title, application menu name, and Dock label on macOS, including after switching layouts in an already running overlay.

## Window sizing

- A newly opened overlay showing a chooser starts at a usable size that fits its initial chooser controls and content, subject to screen bounds. If the content exceeds the available screen space, keep it reachable by scrolling. Determine the initial size after chooser data is available; subsequent content updates do not override a user-chosen size. Restored overlays retain their saved geometry under the normal screen constraints.
- Verify a fresh chooser opened at startup and through the new-window command in the running Mac client, including its search, roles, cards, and scrolling. Cover delayed chooser data, content changes, manual resizing, restored geometry, and screen constraints with regression tests.
- Automatic updates and resizing must not make overlays visibly jump. Preserve screen constraints and user-driven movement.
- Users can drag new and restored overlays between monitors, including borderless windows, without snapping back during the gesture. Preserve layout interaction and apply screen size constraints on the destination monitor.
- Verify the Hunting layout stays in place during updates and resizing. Add regression tests and preserve Windows behavior.
- Resizing the layout overview from its bottom-right corner keeps its top-left corner fixed, subject to screen and minimum-size constraints. Test resizing at different positions and near screen boundaries, while preserving double-click behavior.
- Every visible Mac client window, including overlays, settings, layout management, editors, conversations, and account sign-in, has a complete outer frame no wider or taller than the screen it occupies. This applies when opening or restoring a window, during user or content-driven resizing, and when a window moves to another screen or screen dimensions change.
- For a window spanning screens, use the screen containing the largest part of its frame; if none intersects, use the primary screen. Constrain width and height independently to that screen's full dimensions, including native window decorations. Keep the window usable at the constrained size, with scrolling or reflow where needed to reach its controls and content.
- A screen-imposed size limit does not replace an overlay's saved user-chosen size. Restore that size when it fits again, without changing the overlay's state or Windows behavior.
- Dragging the layout chooser between screens preserves its current user-chosen width and height when they fit on the destination screen, regardless of display scale. Moving the window alone must not enlarge it or reset it to an earlier size. If a screen constraint reduced a dimension, restore only the constrained size toward the user's chosen size when space becomes available; a later manual resize supersedes that saved size. Preserve the chooser's view and interaction throughout the move.
- Cover chooser moves in both directions between screens with different dimensions and scale factors, including a manually resized chooser and a chooser previously reduced by a screen limit. Verify that ordinary movement does not enlarge the window and that constrained dimensions recover only as allowed by the user's chosen size.
- Test new and restored windows, oversized initial and content-driven sizes, manual resizing, native decorations, screen changes, and multiple screens of different sizes. On macOS, verify each window type fits in both dimensions and remains usable on a small screen; verify an overlay's saved size can return on a larger screen.

## Window ordering

- Visible macOS client windows use ordinary window ordering and do not request always-on-top status. This includes layouts, settings, layout manager, editors, and account sign-in. Other apps can cover them when brought to the foreground. Preserve normal interaction, focus, closing, and ordering between client windows.
- Apply this behavior to newly opened and restored windows without changing Windows client behavior.
- macOS Spaces, full-screen applications, and Parallels display modes can affect visibility. Client windows are not guaranteed to remain visible over a game; verify the user's actual setup and report any observed limitation.
- Verify each window type can be covered by an ordinary Mac app after switching focus, including newly opened and restored windows. Test sign-in and system prompts, and test the actual Parallels game setup where available. Cover platform-specific window configuration with meaningful automated tests.

## Double-click resizing

- Double-clicking an overlay's resizable border, corner, or custom resize handle toggles between its original size and the size it had immediately before returning to original size. A manual resize makes the next double-click save that size and return to original size; the following double-click restores the saved size. If there is no previous size to restore, an overlay already at original size stays there. This action does not maximize the overlay to the screen. Double-clicking the overlay content follows the [shared layout sizing rules](stream-layout.md).
- For a Scale overlay, original size is the displayed layout's natural content size at 100% scale. For a Reflow or Mixed overlay, original size is the size the layout has when shown for the first time, as defined by the [shared layout sizing rules](stream-layout.md). Record previous sizes independently for each overlay. A layout or mode change uses the currently displayed layout and mode to determine the next original size; changing layouts alone does not resize or reposition the window.
- Other resizable Mac client windows, including editors, settings, and sign-in, alternate between their opening size and the current screen's full dimensions on a resize-target double-click. A manual resize makes the next double-click return to opening size.
- All sizes obey the [window sizing](#window-sizing) contract. Preserve window state and content, and verify both directions of the overlay toggle, each applicable resize target, manual resizing, layout and mode changes, restoration, multiple overlays, and screen limits.

## Background startup

- Use native wakeups when WebKit throttles the hidden main host. Coalesce wakeups around the 50 ms publication cadence. Publish only for the active session; keep the normal timer as a fallback.
- The client runs its main host and relay in the background. The host coordinates account state, storage, overlays, and application commands. Each overlay uses the same client and relay.
- Startup shows the layout chooser when no overlays are restored. Overlays left open at the previous normal exit are restored according to the [overlay lifecycle contract](client-common.md#overlay-close-and-restoration); individually closed overlays remain closed. A separate chooser is unnecessary when restored overlays are visible.
- The application and status-bar menus provide **New Window**, **Settings**, **Sign in** when applicable, **Version**, and **Exit**. The client and status-bar menu remain available when all overlays are closed. **Exit** shuts down the client and its owned services; closing an individual overlay closes that overlay.
- The macOS status-bar icon has a visible size comparable to neighboring menu bar icons and fits within the 24-point menu bar without clipping. Size it in display points independently of bitmap pixel density, preserve its aspect ratio, and provide sufficient resolution for Retina displays. It remains legible on light and dark menu bars. Preserve the existing Windows tray icon behavior. Verify its visible size and contrast on macOS and cover the platform-specific icon selection or sizing with an automated regression test.
- Startup and background-service failures are presented in a visible, actionable message. Account security, saved layouts and settings, overlay capture, and Windows behavior follow their respective contracts.
- Validate background initialization, failure reporting, menu routing, and shutdown. On macOS, verify a fresh chooser, restoration of open overlays, menu commands with and without overlays, and a clean Exit.

## Application menus

- The active Mac application exposes the same client commands as the Windows tray menu. This applies to the main application and to inspection-mode overlay and editor applications, including new and restored overview and conversation windows.
- Provide **New Window** to open a new overlay, **Settings** to open the shared client settings, **Sign in** when the shared account state permits the Windows tray action, **Version** to show the Mac development build and version, and **Exit** to shut down the whole Mac development client and its owned windows and services. Keep **Sign in** hidden when unavailable, as in the Windows contract. Follow normal macOS menu conventions where the platform requires them and retain any standard window-specific commands.
- Route actions through the main client's shared state. An auxiliary window does not start a relay, create an account session, or change saved data by opening its menu. Account-state changes update every open auxiliary application's menu. Version does not offer the Windows updater on macOS.
- Observe native readiness before storage preparation or any other asynchronous startup work can miss the ready event. Start the main client’s menu heartbeat once storage preparation, layout reset, and recovery succeed, whether native readiness occurs before, during, or after that work. Keep client-wide actions unavailable until startup is safe; if preparation, reset, or recovery fails, report the failure without enabling those actions or changing prior data. Test each readiness ordering and startup failure, then verify the main and restored overlay menus on macOS.
- Menu commands, including Sign in and Exit, are handled promptly even when overview refresh requests accumulate. Refresh requests are bounded or coalesced, obsolete requests from closed windows are discarded, and commands from an earlier client session do not affect a later one. Preserve the order and delivery of current-session user actions, and report failures rather than silently ignoring them. Test accumulated refresh requests, closed windows, client restarts, and delivery of current commands.
- Closing an individual overlay or editor closes that window; **Exit** shuts down the client. If the main client is unavailable, client-wide actions are disabled or report that they are unavailable. Saved data, Windows behavior, sign-in security, and the account login host's credential controls follow their respective contracts.
- Test command mapping, account-state visibility and updates, unavailable-client handling, and shutdown routing. On macOS, exercise the menu from the main app, a new and a restored overlay, and both an overview and a conversation window; confirm settings and new windows open once, version is correct, and **Exit** shuts down cleanly. Verify ordinary window closing remains independent and capture remains functional.

## Account page loading

- The sign-in window visibly indicates when the account page is loading and displays the account page when it is ready. If navigation fails, the web content process exits, or loading does not complete, show an actionable explanation and a retry control instead of leaving an unexplained empty window. Ignore cancelled or superseded navigation failures so they do not overwrite the status of a newer load. Preserve the trusted credential-fill origin checks, manual submission, and session verification.
- Test successful loading, failed and stalled loads, retry, navigation replacement, and web content process termination; validate the actual sign-in page on macOS without entering or exposing credentials.

## Editor inspection

- In inspection mode, make the layout overview/editor window individually discoverable and capturable by the available macOS computer-use tools while the background client remains running. Preserve editing, navigation, shared data, window lifecycle, and existing Windows behavior in both modes.
- Closing an editor finishes its local cleanup and terminates without a macOS crash report; the background client, relay, other editors, and saved data remain intact. Verify this for overview and conversation windows and cover platform-specific close handling with automated tests.
- Validate targeting the editor, reading its accessibility content, and capturing its visible content with multiple client windows open. Report specific tooling limitations without bypassing macOS permissions or exposing account data.

## Overlay inspection

- Individual close and later restoration follow the [common overlay lifecycle contract](client-common.md#overlay-close-and-restoration) in both modes.
- In inspection mode, make every new and restored overlay individually discoverable, selectable, and capturable by the available computer-use tools while the background client and other overlays remain running. A shared title must not cause inspection to select the wrong window.
- Overlays support selection, restoration, data delivery, window ordering and resizing, and independent closing. Closing an overlay or exiting the client cleans up its processes and temporary application bundle without a crash report or loss of saved data.
- Verify on macOS that the overlay can be selected by the computer-use tool, its accessibility content can be read, and its screenshot can be captured alongside another overlay. Exercise both new and restored overlays and test process, failure, and cleanup behavior. Report tooling limitations without bypassing macOS permissions.

## Account verification

The sign-in web view permits `about:blank` and `about:srcdoc` for embedded frames while retaining HTTPS-only top-level navigation. Do not bypass the site's security challenge or record credentials, cookies, or challenge tokens. Verify the actual widget can complete interactively, test navigation restrictions, and report any remaining web-view or network limitation.

## Remembered Mac sign-in

The client uses an app-owned macOS Keychain entry. This flow supplements the [common credential contract](client-common.md#sign-in-and-remembered-credentials).

### Credential controls

Provide exactly three credential-control buttons, **Load**, **Save**, and **Clear**, with accessible labels and brief explanations. Keep normal account-page sign-in and the existing verification and window controls available. The native form clearly explains that the Mac login host handles the entered username and password.

| Control | Behavior |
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
