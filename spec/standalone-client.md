# Standalone Windows Client Specification
**Status:** Final contract for standalone and extension-connected Windows operation, subject to account-session validation. | **Version:** 1.6.0 | **Last modified:** 2026-11-01

## Purpose and scope

Support standalone and extension-connected operation in the same Windows client. Add settings for standalone operation. Standalone starts with fresh local data; automatic migration of extension data is outside scope.

Standalone means independent of the extension. It requires an internet connection and shows a message when one is unavailable.

The first standalone release supports inventory, balance, game logs, and overlays. The extension and standalone client must share the same implementation of common behavior; isolate platform differences behind adapters rather than copying domain logic.

## Operating modes

| Mode | Responsibilities |
| --- | --- |
| Standalone | The client manages account login, inventory refresh, and local data. Settings provide account controls, and stream layouts present standalone data. |
| Extension-connected | The extension retains its current account, inventory, storage, background, and interface responsibilities. The client preserves its current overlay, game-log, and relay behavior. |

- Provide an explicit mode setting and persist it across restarts. Default both existing and new installations to extension-connected mode.
- Display the selected mode and its connection or account status. A missing extension connection must not automatically switch modes or start standalone monitoring.
- Modes are exclusive: run the client connected to the extension or in standalone mode, never both. Switching modes restarts the client into the selected mode, stopping the previous mode's services and connections before starting the new mode.
- On switching, close any login window, cancel in-flight standalone refreshes, and ignore late results from the previous mode so they cannot alter the selected mode's data or overlays.
- Only the selected mode supplies inventory and stream state to overlays. Clear transient source-specific state on restart and load the selected mode's state.
- Keep inventories, histories, layouts, and new mode-specific settings separate and persistent. Existing client settings, including game-log path and update settings, are shared. Switching back must preserve each mode's data; do not automatically migrate or merge data between modes.
- The client does not control whether an independently running extension continues refreshing its own inventory after disconnection.
- In extension-connected mode, retain existing connection, reconnect, and disconnection behavior without requiring standalone login. In standalone mode, the extension must not be required or control client state.
- If the selected source is unavailable, show its disconnected or stale state instead of displaying data from the other mode.

## User experience

1. The user launches the Windows client, selects standalone mode, and opens the client interface from the application or tray.
2. The interface shows account connection status and offers **Sign in** when needed.
3. Sign in opens the Entropia account site in an embedded window. The user completes the site's own authentication, including any additional verification it requests.
4. After successful authentication, the app closes the visible login window and starts inventory monitoring. Stream layouts continue to work while the app runs in the background.
5. On expiry or invalidation, monitoring pauses, the last successful inventory remains visible with its timestamp, and the interface offers **Sign in** again. A failed or empty response must not replace valid inventory with a fabricated empty inventory.

Show distinct states for signed out, signing in, connected, expired or sign-in required, and temporary refresh failure. Closing or cancelling login returns to a usable signed-out state. Provide a manual refresh and a sign-out action. Sign out stops authenticated refresh and removes the app's saved account session; retain local inventory and settings unless the user explicitly clears them.

Support one active avatar at a time. Use the full avatar name as the identifier for its inventory and history; do not select stored data using a partial name. Signing in to a different avatar selects its data without exposing or overwriting another avatar's inventory. Restore the avatar's stored data when it signs in again; if the full name cannot be obtained, do not select account-specific history and show an actionable error.

Apply the extension's existing inventory-history retention and pruning rules to each account using the shared implementation.

## Client UI

Build on the current Settings window and overlay layout menu. Keep the existing tray entries and overlay window controls.

| Surface | Design |
| --- | --- |
| Tray | In standalone mode, show **Sign in** when the account needs authentication, using the same availability rules as Settings. Selecting it starts the existing account sign-in flow. Update the menu as account state changes; hide the action while signing in, when a session is active, and in extension-connected mode. Keep each existing tray entry exactly once after every update. |
| Settings: operating mode | Add an **Operating mode** control at the top, with **Extension-connected** and **Standalone** options. Show the selected mode and its current status. |
| Settings: account | In standalone mode, show account status, last successful inventory update, and the actions appropriate to the current state. Provide **Sign in**, **Refresh inventory**, and **Sign out** when available. Hide **Refresh inventory** until an account is signed in, including while signing in or when authentication is required; show it for an active session and retain the existing rules for disabling refresh. Add controls to pause or resume monitoring and change the refresh interval. |
| Settings: relay | Keep the existing relay and extension connection details available in extension-connected mode. Preserve the game-log, update, developer, and shortcut settings in both modes. |
| Stream layouts | Keep the current overlay menu, role tabs, layout search, favorites, and layout selection. Populate them from the selected mode and present standalone data through layouts. |
| Login window | Open the account site's own login page. After authenticated-session verification succeeds, finish sign-in and close the window automatically after a 15-second grace period; show that sign-in succeeded and allow the user to finish sooner. Cancellation returns to Settings. |

Settings saves API key edits and clears locally after a debounce, and retrieves the Gemini model list using the saved key when opened and after a successful save. It lists Gemini models supporting generateContent, excludes dedicated media variants by name, preserves an available saved selection, and asks the user to select again if it is absent. Model-list failures retain the saved setting and offer retry. The model-list metadata does not guarantee support for every text-agent request.

About and update decisions retain their existing Windows-style dialogs. Settings and update progress use Windows-style presentation; update progress uses system colors, Segoe UI, and the browser’s platform progress control inside the existing Neutralino window. Other application dialogs use Neutralino layouts; shortcut results appear inline in Settings. File selection can use the operating system picker.

Show only one account session action at a time: Sign in when signed out or authentication expires, Sign out while a session is active, and Cancel sign-in while authentication is in progress. Cancel sign-in uses the existing sign-out/cancellation path.

Show loading or switching progress, actionable errors, and a retry where appropriate. Disable actions that cannot run during login, refresh, or a mode switch, and explain why when the reason is not evident. When an inventory snapshot is unavailable or stale, display its status rather than an empty or current-looking result. Use the existing settings and overlay visual styles, labeled controls, keyboard navigation, and visible focus states.

No separate standalone dashboard or main interface is required. Start a fresh standalone installation with the default layouts. Users may transfer individual layouts through export and import; no automatic migration occurs. Additional layouts, data, and actions will be added as needed. A future layout server may simplify sharing and is outside this scope.

Implemented stream actions operate on the active mode's data. Unavailable or failed actions provide clear feedback and must not appear to have succeeded.

## Account session and background operation

After authentication, destroy the login web view and have the background service reuse the authenticated session, such as its cookies, for inventory and balance requests. Closing the client interface must not stop monitoring while the client remains running in the tray; exiting the application stops its background work.

The account site and its authentication behavior must be tested on Windows before selecting the session implementation:

Prototype login with the existing Neutralino window first. Validate isolation, login detection, secure session handoff, web view destruction, refresh, expiry, and restart. Add a native WebView2 integration only if the prototype shows it is needed for the session handoff.

Use the WebView2 Runtime already required by the Windows client. If it is unavailable, report the missing prerequisite at native startup and direct the user to Microsoft's installer. If the login window cannot open, show an actionable error in Settings and allow retry.

| Result of validation | Required implementation |
| --- | --- |
| The service can make authenticated requests after the web view is destroyed | Close the web view and perform refreshes in the service. Retain only the session state needed for requests. |
| Requests require a live browser context or the service cannot otherwise reuse the session | Do not keep a hidden web view as an automatic fallback or claim standalone inventory monitoring works. Document the limitation and revisit the design. |

Do not assume session cookies alone are sufficient: verify the actual login, initial inventory, subsequent refresh, expiry, and restart behavior, including any tokens or page initialization required by the site. Preserve the existing handling of rate limits and refresh intervals; avoid concurrent duplicate refreshes. Recover from transient network failures without requiring a new login unless authentication has actually expired. Do not bypass site authentication or access controls.

Persist the monitoring state and chosen interval. After a successful sign-in, start the initial inventory refresh immediately when no saved or in-memory wait applies; otherwise honor the existing deadline. The interval control must respect the extension's existing minimum wait and longer backoffs for rate limits or access blocks. Pausing stops automatic inventory refreshes; resuming follows those same timing rules. Settings show a live countdown only when a real next refresh is scheduled, including a retry after a temporary failure; hide it while paused, refreshing, signed out, authentication is required, or scheduling has failed.

The user enters credentials only into the account site's login interface. The application must not record passwords, authentication tokens, or cookies in logs, diagnostics, or UI. Restrict persisted session data to the local user and clear it on sign out. Keep native application privileges and the authenticated account page separated; expose only the narrow communication needed for account monitoring.

### Remembered sign-in credentials

- With the user's consent, WebView2 saves and offers the username and password for later sign-ins, including after restart or update. Keep credentials in a persistent, protected profile for the current Windows user; do not extract them from the page or send them through application storage, pipes, or the relay.
- After verification, leave the window open for the 15-second grace period so the user can respond to any password-save prompt, unless the user finishes sooner. An unanswered prompt may be dismissed when the window closes; credential saving is optional and must not block automatic sign-in completion indefinitely. Do not submit the form automatically or bypass additional verification. Verify the authenticated session before handing it off, then destroy the login web view.
- Sign out stops monitoring and clears the authenticated session but retains saved credentials. Also clear cookies and other session-bearing site data after cancellation or interrupted login, without deleting credentials. Never reuse a browser session in place of signing in.
- Test saving, autofill, and prompt timing with the real account site and WebView2 Runtime on Windows. Report any site or runtime limitation that prevents saving or autofill.

Confirm login with an authenticated request and identify the account before selecting its data. Show sign-in required only for a confirmed authentication failure or login redirect; pause authenticated refresh until sign-in succeeds. Treat network failures and unexpected or malformed responses as refresh errors, retain the last inventory as stale, and allow retry. Do not interpret an unexpected response as an empty inventory. Apply existing rate-limit and access-block backoffs. Establish the site's exact responses in the Windows prototype and share the resulting classification logic with the extension.

## Architecture and reuse

| Area | Standalone responsibility |
| --- | --- |
| Desktop shell | Extend the existing client windows, tray, settings, updater, game-log reader, and overlays. Add an account login window. |
| Client interface | Add standalone account and mode controls to Settings. Present other standalone data and functionality through stream layouts. |
| Background services | Run reusable TypeScript services in the client's existing hidden app window. Supply desktop implementations of storage, alarms, notifications, and messaging. |
| Account integration | Obtain inventory and balance through the authenticated session, parse responses with existing rules where applicable, and communicate status and results to the background services. |
| Local data | Persist standalone settings, inventory history, role data, and layouts under separate Neutralino storage keys. Validate storage capacity and update performance; protect account-session secrets separately. |
| Client communication | Reuse existing local messaging and relay mechanisms where suitable to connect the interface, services, game-log reader, and overlays. Maintain a single authoritative inventory and avoid duplicate processing. |

For a standalone avatar with no selected inventory session boundary, the first successful new inventory refresh selects that snapshot as the baseline. Do not infer a start from older history, replace an existing boundary, or create a baseline from failed refreshes. Retain the selected snapshot during history pruning and publish the boundary to the running stream. Store it in the avatar's own namespace. If a previously selected baseline is missing from history, preserve the boundary and report the session as unavailable rather than silently starting a new session.

In standalone overlays, the `flowSetLast` layout action starts a new session for the active avatar: select the latest valid inventory snapshot as the baseline, clear session game-log data using the shared session-reset behavior, persist both changes, and refresh affected overlay values. If no valid snapshot is available or the reset fails, report the failure without presenting a successful reset. The Hunting and Skills reset controls both use this action. A click executes only the nearest clickable element's action, once; clicking the nested Skills reset must not also trigger its parent sort action. Layout `set:` actions must persist only the originating layout's state, and `copy:` actions copy their payload to the clipboard. Unsupported actions must not fail silently.

Existing interfaces in `chrome-extension/src/background/wiring.ts` provide a starting point for desktop adapters. Preserve the existing client security boundaries when hosting remote account content.

Resource updates stream to a unique staged file and replace the existing bundle with a recoverable backup after the download completes. An explicitly saved manifest address is honored in packaged and development modes. Both resource and full client updates must preserve standalone data. Before any future stored-data format conversion, create a recoverable backup so data can be restored if the conversion fails.

Full client updates show the current phase and, when the content length is known, download progress. Bound startup, process monitoring, and periods without download progress; do not time out an advancing transfer. A launcher failure, monitoring error, stalled transfer, incomplete download, or extraction failure must terminate the attempt with a visible, actionable error and allow a retry. Do not silently swallow errors or remain indefinitely at “Downloading.” Keep the running application, game, installed files, and stored data intact until a complete package has been verified and is ready to install. Isolate each attempt's temporary files so retries cannot use stale progress or a partial package. Do not expose credentials or sensitive URL components in errors or logs.

Changes to the native login host require a binary version change so an existing installation receives the updated executable through a full client update. A resource-only update must not be treated as delivering a native login-host change.

## Memory and lifecycle

Destroy the login web view after sign-in. Do not promise a specific memory increase before measurement.

Measure total memory for the client, relay, and associated web view processes on Windows at idle before login, after login and destroying the web view, and during steady-state monitoring. Record the measurement method and observed difference. Repeat after sign out to check that account-related resources are released. Use the prototype measurements to determine an acceptable threshold and document the conditions for a repeatable Windows test with a pass/fail memory limit.

## Standalone layout timing diagnostics

Provide lightweight, bounded timing diagnostics for standalone game-log-driven layout updates. Record timings sufficient to distinguish log receipt and processing, notification and storage, stream calculation and publication, and overlay receipt and rendering. Report counts and aggregate durations periodically rather than logging every event. Make the diagnostics accessible for Windows troubleshooting and identify which window or stage produced them. Do not record game-log contents, avatar names, inventory data, credentials, or session secrets. Diagnostics must not change update behavior or block the update path.

## Acceptance and validation

- On a Windows machine without Chrome or the extension, install and run the client, sign in, close the visible login window, and receive a valid inventory and balance. Verify a subsequent refresh without reopening login.
- Verify an existing extension-connected installation keeps its current behavior after upgrade, including connection, reconnect, game-log data, and overlays, without standalone login. Confirm a new installation defaults to extension-connected mode.
- Switch in both directions with each source available and unavailable. Verify source-specific state and overlays update, the previous data path stops, persistent data remains separate, the chosen mode survives restart, and a lost connection never causes an automatic mode switch.
- Switch modes during login and refresh; verify the login window closes, requests are cancelled, and late results cannot update the new mode.
- Verify existing client settings are shared across modes and new mode-specific settings remain separate.
- Verify the selected session approach after application restart and after actual session expiry; show sign-in required when appropriate. Cancel login and sign out without leaving monitoring active.
- Verify the tray offers sign-in in standalone mode when signed out or authentication is required, starts the same sign-in flow as Settings, and updates after sign-in, cancellation, sign-out, and expiry. Verify it is absent while signing in, with an active session, and in extension-connected mode. On Windows, repeat these transitions and verify each existing tray entry, especially **Exit**, appears exactly once and continues to work.
- Verify Settings hides **Refresh inventory** before account state is available, while signed out or signing in, and when authentication is required. Verify it appears for an active session, including transient refresh errors, and remains disabled when refresh cannot run.
- Verify successful account verification closes the sign-in window automatically after the grace period without a further click, and that finishing early works. On Windows, verify the password-save prompt can be answered during that period and that an unanswered prompt does not prevent completion; verify failed verification does not close as a successful sign-in.
- Sign in to two avatars in turn and verify each sees only its own inventory and history, including after signing back in. Verify a partial or missing name cannot select another avatar's data.
- Verify transient errors and account rate limits preserve the last valid snapshot, report status, and respect retry timing. A successful retry resumes updates.
- Verify confirmed authentication failures prompt sign-in, while network and unexpected-response failures do not; neither replaces the last valid inventory.
- Verify pause, resume, and interval settings persist and obey the existing minimum wait and backoff rules.
- Verify fresh standalone local state, persistence after restart, and use of settings, game-log data, and stream layouts without extension dependencies. Confirm the existing extension remains functional.
- Verify Hunting and Skills reset controls each execute once, update and persist the active avatar's baseline and session data, refresh overlays, and report failures. Verify the nested Skills reset does not trigger its parent sort action. Verify layout state actions affect only their originating layout, clipboard actions copy their payload, and unsupported actions are reported.
- On Windows in standalone mode, generate quiet and sustained game-log activity and verify timing summaries distinguish delays in each update stage without exposing game or account contents. Verify diagnostics remain bounded and do not change the resulting overlay values or stall updates.
- Verify both modes use shared implementations of common behavior and that platform adapters preserve the extension's existing behavior.
- Verify default layouts are available on a fresh standalone installation and a user can transfer a layout using export and import.
- Verify stream actions use the selected mode's data and unavailable or failed actions show feedback without appearing successful.
- Verify standalone data survives both resource and full updates. When a data-format conversion is introduced, verify recovery from its backup after a failed conversion.
- Verify full-update startup failures, progress-monitor errors, stalled and advancing downloads, incomplete packages, extraction errors, and retry after failure. Verify the current client and data survive failures before installation and that Windows displays progress and actionable errors.
- Verify account credentials and session secrets are absent from application logs, and sign out clears the saved session.
- On Windows, consent to saving credentials in the account site's sign-in window, restart the client, and verify WebView2 offers the saved username and password on a later sign-in without automatically submitting. Verify sign out, cancellation, and interrupted login do not leave a reusable authenticated browser session, while saved credentials remain available; verify additional site verification and authenticated-request verification still apply.
- Upgrade an installation with the prior login host and verify a native host change triggers a full update and replaces the installed host. Confirm the password-save prompt can be answered before the login window closes, then test remembered credentials using that installed host.
- Verify the login web view is destroyed after sign-in and the Windows memory test passes its documented limit under the specified conditions.
- Cover the desktop adapters, session state transitions, refresh and retry behavior, and communication with meaningful automated tests. Perform the real account login and memory checks on Windows, since mocks cannot establish site compatibility.

## Related specs

- [Roles](roles.md)
- [Stream](stream.md)
- [Crafter](crafter.md)
