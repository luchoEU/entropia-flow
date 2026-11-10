# Common Desktop Client Specification
**Status:** Shared behavior contract for the Windows client and macOS development client. | **Version:** 2.8.1 | **Last modified:** 2026-11-09

## Scope

This specification defines behavior common to both desktop clients. The [Windows specification](standalone-client.md) and [macOS specification](macos-development-client.md) define platform-specific support, implementation, and validation. Shared layout behavior is defined in the [stream layout specification](stream-layout.md). A requirement is a target contract, not evidence that it has been validated on both platforms.

## Standalone operation

- Standalone operation does not require the browser extension; it needs a network connection for account access and reports when that connection or required data is unavailable.
- Show account state and appropriate sign-in, sign-out, refresh, pause, and retry controls. Confirm authentication and identify the full avatar name before selecting an authenticated account. In standalone mode, the last verified avatar's locally saved data may also be displayed while signed out, as specified in [Standalone client](standalone-client.md). Isolate each avatar's inventory and history; do not select an account using a partial name.
- Refresh inventory and balance through the verified account session using shared parsing, scheduling, rate-limit, and backoff behavior. Preserve the last valid snapshot on transient failure or unexpected data; report stale, missing, or expired state rather than presenting it as a current empty inventory. Sign-out stops authenticated monitoring and clears the account session while retaining local inventory and settings unless explicitly cleared.
- Present standalone data through shared layouts and overlays. Use the same shared calculation, storage, and game-log behavior where applicable, with platform adapters for operating-system services. Preserve stored data through supported updates and report failures without claiming success.
- Stream calculations remain available as layouts update. Record the cause of failures without credentials or live data, and allow retry.
- Overlay windows display each complete stream snapshot, including removal of values no longer present.

## Storage and diagnostics locations

- Select shared storage and diagnostics locations using the same explicit development flag that gates development-only layout source promotion. In a development client, use `storage` and `diagnostics` alongside the main app, in the directory containing the app. In a release client, use `Entropia Flow/storage` and `Entropia Flow/diagnostics` under the user's Documents folder. Apply this rule on macOS and Windows; operating-system APIs resolve the appropriate paths without determining the mode.
- All client windows and the relay use the same locations for their client instance, independent of their working directories. Development and release clients use separate data. Preserve existing data when changing locations, report conflicts and access failures, and do not overwrite user data or silently copy release data into a development store or vice versa.
- Route all client error popups through one helper that records them in the shared diagnostics directory and displays them. Include the time, originating window or component, and the complete title and message shown in the popup. Attempt the diagnostic write before opening a native modal so the modal cannot postpone logging; bound the attempt so unavailable or stalled diagnostics cannot prevent the popup. Keep the log bounded and safe for concurrent windows. Document the location and that popup text may contain private data. Test exact message preservation, native modal behavior, multiple windows, bounded retention, and unavailable diagnostics on macOS and Windows.
- Verify storage and each diagnostic producer use the correct location for both modes on both platforms, including paths with spaces, migration, conflicts, and access failures.
- On Windows, prepare storage safely before client storage access. A startup failure identifies the actual failure category and provides an appropriate recovery action; preserve existing storage and diagnostics and do not discard or overwrite conflicting data. Do not present a generic instruction to close other windows when another condition caused the failure.
- If Windows storage and its destination both exist, back up both before migration. Keep destination files when names conflict and copy files found only in the old storage. Stop safely if a backup or migration fails.
- Windows client windows read and write the shared storage directory directly, without requiring a filesystem junction. Support shared folders that cannot create junctions and preserve the existing storage API behavior across windows.
- Cover Windows storage preparation success, repeat startup, concurrent clients, existing destinations and backups, inaccessible paths, and command failures with regression tests. Validate startup and recovery on Windows, including the reported failure.

## Relay and game-log monitoring

- Serialize all writes to each relay WebSocket connection, including broadcasts and direct messages, so simultaneous game-log and other traffic cannot interrupt message delivery or panic the sender. Connections operate independently; disconnection and replacement do not disrupt a newer connection using the same client ID.
- Validate the authenticated sender and routing envelope while forwarding the message payload as raw JSON, without decoding and re-encoding its contents. Preserve message order, target restrictions, size limits, and the original payload for direct and broadcast delivery.
- Send overlay commands and stream updates directly through the local relay, without waiting for shared-storage writes or polling when connected. Support both client modes on macOS and Windows, preserving independent overlays and shared item data.
- Authenticate a separate local channel with an ephemeral session secret delivered through an OS-protected local mechanism. Bind connections to their identities, restrict the channel to local connections and bound message sizes. Never put the secret in URLs, command-line arguments, logs or stream data. Keep the existing extension relay compatible.
- Keep updates ordered and commands from being applied twice. On reconnect or a missed update, restore the overlay from a complete current snapshot. Fall back to storage safely if the direct connection is unavailable, and report failures or unknown outcomes. Keep credentials and account secrets out of relay traffic and diagnostics.
- In standalone mode, apply overlay state in memory promptly and schedule its calculation independently of persistence. Save changes in order and keep overlays independent. An acknowledgement that a state change is complete confirms its required durable save; the user interface may display the in-memory change while that save is pending. Send the current state when an overlay reconnects.
- Report failed saves and retain or retry unsaved state. On close or normal exit, finish or invalidate pending saves so an old save cannot restore a closed overlay or overwrite newer state. Diagnostics distinguish an in-memory update from a completed save.
- Use a stream instance identifier and sequence number to reject stale or missing updates. Deduplicate command IDs within the main-client session; after a restart, reconcile unknown outcomes instead of repeating commands blindly. Maintain recovery snapshots outside the connected overlay's response path.
- Report a useful, sanitized reason when an overlay command fails. Distinguish a rejected change from an unknown outcome, and keep credentials and user-entered values out of messages and diagnostics. Test Refined value entry and connection failures.
- Register only the overlay whose identity or selected layout changed; replay the complete active overlay set when a new stream or connection requires recovery. Repeated unchanged registration does not create duplicate registration work. Preserve the ordering of changes, registration, and closure for each overlay.
- Coalesce pending stream refresh requests so simultaneous overlay changes share a calculation and the newest changes are eventually published. Acknowledge each command after its own required mutation and durability work, independently of stream calculation and publication. A window remains pending until it receives matching current data; an acknowledgement alone does not mean its content is ready. Preserve monotonic state, per-overlay ordering, error reporting, and recovery after reconnect or an unknown outcome.
- Test multiple overlays, ordering, reconnects, missed or duplicate messages, fallback, failures, and stream replacement. Measure request delivery, publication, and click-to-visible time against the Mac client baseline.
- Test delayed and failed saves, rapid changes, reconnects, independent overlays, and closing or exiting with saves pending. A delayed save must not delay the markup editor.
- A game-log watcher that exits unexpectedly reports an actionable error instead of reporting that it is running. It can be started again without restarting the application; stopping or replacing a watcher must not close or disable a newer watcher.
- Cover concurrent direct and broadcast traffic to the same connection, connection replacement, and watcher failure and restart with automated regression tests. Verify sustained game-log updates alongside other relay traffic on Windows.
- Verify that raw payloads survive direct and broadcast forwarding, including large snapshots, special values and invalid routing, and measure relay processing against the prior JSON conversion.

## Standalone stream readiness

- During startup and account-driven stream replacement, show an accessible progress indicator and the current actual stage: account settings, stream preparation and saved data, and first stream calculation and publication. Advance only when the corresponding work completes. Use indeterminate progress where the amount of work is unknown; do not invent percentages or imply a time remaining.
- An overlay becomes ready when it receives usable layout data. A prolonged stage identifies the stage and offers actionable recovery; a failed stage shows an actionable error. Do not leave the overlay indefinitely displaying a generic startup message. Diagnostics identify the failing or stalled stage without exposing account secrets or game-log contents.
- When restoring overlays during a role switch, wait for the requested layout definition before accessing its properties or rendering it. A stream snapshot that contains other layouts does not establish that this overlay's definition is ready. While it is pending, keep the overlay usable and retain its requested layout and geometry; render it when its definition arrives. If the layout is genuinely unavailable, show the established actionable unavailable state. Cover delayed, missing, and out-of-order definitions, minimized overlays, and multiple concurrent restorations without spurious opening errors.
- Calculation diagnostics identify the active variable builder, shared-module evaluation, layout evaluation, or publication step before the work completes. Record bounded, sanitized start and completion information so an interrupted calculation can be distinguished from a slow one without recording inventory, formulas, account data, or game-log contents. Diagnostics remain usable after a retry and cannot themselves prevent stream publication.
- Stream replacement and recovery must not wait indefinitely on obsolete work or allow an obsolete result to overwrite a newer stream. Preserve saved layouts, settings, inventory, and game-log data. Keep relay and account behavior independent where possible, and make retry safe without clearing user data.
- Coordinate startup and command-triggered calculations so that a successful first publication by the current stream satisfies startup readiness. Concurrent requests for a calculation share or schedule work without forcing an additional calculation before startup can finish. Associate progress, failure, and publication with the current stream attempt, and ignore callbacks from replaced attempts.
- Cover stage reporting, successful publication, failures, stalled work, retry, and overlapping stream replacements with automated tests. Reproduce and resolve the observed interruption of stream publication, and validate the resulting overlay and recovery on macOS. Preserve Windows behavior.

## Overlay controls

- Drag non-interactive layout background to move an overlay. Use the same rules for every layout. Buttons, selectable rows, inputs, links, and scrollbars remain interactive.
- Test background dragging and interactive controls across layouts, including the chooser and scanner.

- Selecting a layout in the chooser responds promptly, shows progress while initialization is pending, and presents the selected layout without unnecessary waits. Preserve the selected overlay's state and remembered geometry; report initialization failures and allow retry. Test and measure chooser selection in the desktop client.

- A minimized overlay is an icon-sized square with equal margins and no extra transparent window area. Dragging the icon moves the overlay without restoring it; a single mouse click or keyboard activation restores its previous size for every layout. Hover leaves the logo unchanged and shows **Restore**. Other controls are available after restoration.
- On Windows, minimizing must resize the native overlay window as well as its content to the icon-sized square, including when a previous resize is still settling. Restoring returns the native window and content to the remembered size without recording the minimized size as a user resize.
- Restore on a single click even when native dragging captures or retargets pointer events. A drag must not restore the overlay or prevent the next click from restoring it.
- Cover captured and retargeted pointer events, dragging, a subsequent click, and keyboard activation with regression tests. Verify window bounds, equal margins, tooltip, and size restoration on Windows and macOS.

- When hovering over the top-left control expands the overlay controls, show a visible border around the overlay. Remove the border when the pointer leaves the overlay and the controls collapse. The border must not change the overlay's size or content layout.

## Background window

- Keep the main process window hidden on macOS from startup onward. Keep the process and menu active, and show overlays and requested dialogs normally.
- Verify startup and relaunch show no blank main window while overlays, menu actions, and startup errors remain usable.

## Overlay close and restoration

- Explicitly closing an individual overlay removes it from the set to restore and remembers its layout instance for a later explicit opening, as specified in the [layout contract](stream-layout.md#definition-and-overlay-fields). This applies to every supported individual close control, including the operating system's close action where available. Finish or invalidate pending position, size, and heartbeat writes before recording the close so a late write cannot recreate that overlay. Preserve other open overlays and saved layouts.
- Exiting the client preserves the overlays still open at shutdown, including their definition references, independent states, backgrounds, positions, and sizes, for the next startup. A closed overlay must not reappear because of an old process record, a delayed write, a stale session, or a later normal exit. If all overlays were individually closed, startup opens one fresh layout-selection window without restoring the closed overlays.
- Restore each overlay to its own saved position and size, independently of window launch order. Keep its saved geometry when it remains on an available screen; adjust only as needed to keep it accessible after display changes. Verify multiple overlays, including overlays using the same layout, across restart and display changes.
- Restore only windows belonging to the last valid client session, including after a long interval between exit and restart. Recovery from interruption or failed persistence must not treat arbitrary old heartbeat records as an authoritative clean shutdown. Restore role groups without deleting layout definitions, user settings, or unrelated stored data.
- Cover individual close versus full client exit, all versus some windows closed, late and in-flight saves, stale records, a long delay between sessions, interrupted startup and shutdown, and both desktop platforms. On macOS, close four overlays, exit and restart, and confirm only one fresh chooser opens. Verify that overlays left open at client exit are restored with independent state and background even when they share a definition, and individually closing an overlay does not shut down the client.

## Sign-in and remembered credentials

- The user completes the account site's own sign-in and verification. Normally credentials are entered in the site's interface; the separately consented [Mac credential flow](macos-development-client.md#remembered-mac-sign-in) may collect and fill them as specified there. Verify the authenticated session before handing it to the account service; do not bypass the site's security controls or automatically submit saved credentials.
- With the user's consent, offer to save and later fill the username and password using the platform's supported protected credential facility, including after restart or update. Saving is optional. Do not extract credentials from the page, put them in application storage, logs, diagnostics, pipes, or the relay, or expose session secrets in the UI.
- After verification, allow a bounded 15-second period to respond to a password-save prompt, with an option to finish sooner. An unanswered prompt must not indefinitely delay completion. Destroy the login web view after completion; authenticated monitoring uses the verified session through the existing narrow handoff.
- Sign-out clears the authenticated session but retains saved credentials. Cancellation and interrupted sign-in must not leave a reusable authenticated browser session; clear session-bearing website data without deleting saved credentials. If cleanup fails, do not silently reuse that browser session.
- Verify saving and later autofill, prompt timing, restart and update, sign-out, cancellation, interruption, and the site's additional verification on each supported platform and the real site. Report any runtime, signing, site, or platform limitation; do not claim autofill based only on configuration or mocks. Do not access, print, or record the user's credentials during validation.

## Related specs

- [Standalone Windows client](standalone-client.md)
- [macOS development client](macos-development-client.md)
- [Stream layouts](stream-layout.md)
