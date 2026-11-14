# Standalone Windows Client Specification
**Status:** Contract for standalone and extension-connected Windows operation, subject to account-session validation. | **Version:** 2.8.0 | **Last modified:** 2026-11-14

## Purpose and scope

The Windows client supports standalone and extension-connected operation. Standalone starts with fresh local data; automatic migration of extension data is outside scope.

Shared desktop requirements, including remembered sign-in credentials, are defined in the [common client specification](client-common.md). This document retains Windows-specific behavior and validation.

Standalone means independent of the extension. It requires an internet connection and shows a message when one is unavailable.

Standalone supports inventory, balance, game logs, and overlays. The extension and standalone client share common behavior, with platform differences isolated behind adapters.

## Operating modes

| Mode | Responsibilities |
| --- | --- |
| Standalone | The client manages account login, inventory refresh, and local data. Settings provide account controls, and stream layouts present standalone data. |
| Extension-connected | The extension manages account, inventory, storage, background, and interface responsibilities. The client provides overlays, game-log processing, and the relay. |

- Provide an explicit mode setting and persist it across restarts. Default both existing and new installations to extension-connected mode.
- Display the selected mode and its connection or account status. A missing extension connection must not automatically switch modes or start standalone monitoring.
- Modes are exclusive: run the client connected to the extension or in standalone mode, never both. Switching modes restarts the client into the selected mode, stopping the previous mode's services and connections before starting the new mode.
- On switching, close any login window, cancel in-flight standalone refreshes, and ignore late results from the previous mode so they cannot alter the selected mode's data or overlays.
- Only the selected mode supplies inventory and stream state to overlays. Clear transient source-specific state on restart and load the selected mode's state.
- Inventories, histories, layouts, and mode-specific settings are separate and persistent. Client settings, including game-log path and update settings, are shared. Switching modes preserves each mode's data; data is not automatically migrated or merged between modes.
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

Support one active avatar at a time. Use the full avatar name as the identifier for its inventory and history; do not select stored data using a partial name. Remember the last successfully authenticated full avatar name locally. On standalone startup, load and publish that avatar's saved inventory and history before sign-in, including its saved session boundary, and identify the data as the last saved snapshot while showing the signed-out state and last update time. Restoring local data does not authenticate the account or start inventory refresh. If no valid remembered avatar or snapshot exists, show the appropriate signed-out or unavailable state; report storage errors rather than presenting them as an empty inventory.

After successful sign-in, remember the full avatar name, even if it has no saved inventory. On restart, show that avatar and its saved data, or indicate that no snapshot is available. The client remains signed out until the user signs in again. Signing in to another avatar selects and remembers its data without exposing or overwriting another avatar's inventory. Failed or cancelled sign-in and sign-out retain the remembered avatar and saved view. If the full name cannot be obtained, keep the previous avatar and show an actionable error.

Apply the extension's existing inventory-history retention and pruning rules to each account using the shared implementation.

## Client UI

The client provides Settings, a tray menu, an overlay layout menu, and overlay window controls.

| Surface | Requirements |
| --- | --- |
| Operating mode | Place the **Extension-connected** / **Standalone** control at the top of Settings and show the selected mode and status. |
| Account | In standalone mode, show account status, last successful inventory update, monitoring pause/resume and refresh interval controls. Show **Refresh inventory** only for an active session, retaining existing disabling rules. Show exactly one session action: **Sign in** when signed out or authentication expires, **Sign out** for an active session, or **Cancel sign-in** during sign-in. Cancellation uses the existing sign-out path. |
| Tray | In standalone mode, offer **Sign in** under the same availability rules as Settings and start the existing sign-in flow. Hide it during sign-in, for an active session, and in extension-connected mode. Update with account state; retain each entry once and only meaningful separators, without placeholders or orphaned separators. Do not show a separator after Settings. |
| Relay and other settings | Show existing relay and extension connection details in extension-connected mode. Preserve game-log, update, developer, and shortcut settings in both modes. |
| Layouts | Keep the overlay menu, role tabs, search, favorites, and layout selection; populate from the selected mode and present standalone data through layouts. |
| Login window | Open the account site's login page, show verified status and the finish-early control in the [common sign-in contract](client-common.md#sign-in-and-remembered-credentials); cancellation returns to Settings. |

On macOS, Settings runs with the native close handling needed to avoid Neutralino's main-queue close crash. Closing Settings using its window control closes only Settings, keeps the main client and its other windows running, and allows Settings to be reopened. Client-initiated closure follows the same safe process shutdown. Test the native close path, client-initiated closure, and reopening, including a macOS integration check that exercises the window close control.

### Layout chooser

- The bundled Layout Chooser is a standard read-only layout. Users can clone it and edit, export, or delete their copies. Settings can select a compatible bundled or copied chooser.
- Expose layout catalog, roles, favorites, and overlay groups as ordinary stream variables. Implement chooser presentation, filtering, and interaction in its layout definition using standard layout mechanisms. Provide general layout actions for selecting a layout, opening its Definition, and switching overlay groups; do not require chooser-specific rendering or action injection. Refresh and resize it using the standard layout renderer and declared resize mode.
- Apply initial, restored, and user-selected window sizing consistently to every layout, including layouts opened in prepared windows. Reflow layouts open with a usable viewport and retain their normal scrolling and user-resize behavior.
- Any layout can invoke a general action to open another layout, including in the current overlay or a new overlay. The action initializes or restores the target's state and geometry using the normal overlay rules; this behavior does not depend on the calling layout being a chooser.
- Each layout definition has an explicit purpose: **Normal**, **Layout Chooser**, **Customization chat**, or **Layout Definition**. This is separate from a layout's activity roles and editability. The bundled Layout Chooser, Customization chat, and Layout Definition have their respective purposes, including existing installations with missing purpose metadata. Assign missing purpose metadata to these surviving built-ins without replacing their content or recreating deleted layouts. The Definition lets the user set the purpose on an editable layout. Preserve it through cloning, export, import, and restart; other definitions without a purpose are Normal. Settings offers layouts with the matching explicit purpose for each of its three selectors, without inferring purpose from HTML or data sources.
- Settings lists matching chooser layouts as `name - author` and persists the selection. If the selected chooser is unavailable, automatically select another matching layout when available and report the change. If no chooser is available, report that state without claiming one opened or silently recreating it.
- If a layout selection is empty or unavailable, Settings automatically selects and saves the first available matching layout for that purpose. A later user selection takes precedence over pending automatic saves. If none is available, show the generic unavailable-layout state and direct the user to Settings. Do not maintain a chooser-specific placeholder or hard-coded fallback layout ID.
- Settings has no create-layout buttons for these selectors. Users create another layout of a required purpose by cloning an existing layout.
- Preserve existing definition content and overlay state when assigning built-in purposes. Test existing and new installations, explicit purpose editing, cloning, transfer, deletion, restoration, unavailable choices, standard controls, stream variables and generic actions, selection, role switching, and restart.

### Layouts used for customization

- Settings groups the **Layout Chooser**, **Customization chat**, and **Layout Definition** selectors in one section. Arrange them in a grid with normally styled labels beside their selectors and show each selector's status with its row. List compatible layouts as `name - author`, including built-ins and compatible user-created copies. Persist each selection independently.
- Resolve each selection by its explicit purpose. Settings selects and persists the first available matching layout when a choice is empty or unavailable; when no matching layout exists, report the unavailable state without claiming a view opened.
- Every action that opens chat or a Definition uses the corresponding selected layout. Preserve the requested target, associated overlay, readiness and error behavior, and independent overlay state. Changing a setting affects subsequent openings.
- Switching targets in an open Definition displays the selected target's content and controls within 500 ms in either direction under normal local operation. Keep the displayed target and its controls consistent while the selection changes; preserve overlay-specific state and surface failures.
- Publish the shared catalog used for Definition switch previews once per stream snapshot, while preserving each overlay's own state and any catalog data explicitly referenced by its template.
- When several overlays await the same first stream snapshot, serialize that snapshot once and send each overlay its own subscription acknowledgement.
- For a fixed-target Definition, prepare variable snapshots for the target's clone family so changing between family members can display their current variables immediately.
- The bundled Definition's switch-preview snapshots carry the prepared variable rows and target identity without duplicating the target's full calculation inputs; layouts that inspect snapshot inputs retain the full snapshot contract.
- Large variable copy values in the bundled Definition use a compact transport representation and are restored in full when copied. The displayed value and the value copied for an ordinary variable remain accurate.
- During standalone stream startup and replacement, defer overlay commands until the runtime exists and the stream has initialized. If initialization fails, report the failure and allow recovery without applying commands to an uninitialized stream. A restored overlay must not trigger a blocking main-window error dialog merely because it arrived before runtime construction.
- Compatible copies retain their respective capabilities through cloning, export, import, and restoration. Test both selectors, defaults, copies, restart, unavailable choices, failures, and all opening actions.

### Layout chooser roles

The chooser supports assigning a layout to multiple roles. **All** shows every layout once; Default appears only in All. Role assignments also apply to user-created layouts. A layout without an assigned role appears under Tools. Layout availability follows platform and mode restrictions.

| Role | Objective | Built-in layouts |
| --- | --- | --- |
| All | Browse every available layout. | All layouts, including Default. |
| Hunter | Follow hunting activity, skills, and loot. | Hunting, Hunter Items, Loot, Globals, Skills. |
| Miner | Follow radar location and coordinates and view the local Calypso map on Windows and macOS. | [Mining](mining-layout.md). |
| Pilot | Follow pilot activity and skills. | Skills, Received Damage. |
| Trader | Manage owned items, auctions, trade chat, and refining calculations. | Trader Owned Items, Trader Auction, Chat Trade, Refined Calculator. |
| Collector | Inspect inventory and its history. | Inventory, Inventory History. |
| Angler | Support fishing activity. | Layouts assigned to the fishing role. |
| Crafter | Support crafting activity. | Layouts assigned to the crafter role. |
| Design | Create and style layouts. | Layout Chooser, Variables, Layout Definition, Customization chat, Backgrounds, Design Systems. |
| Tools | Use scanning utilities. | Scanner, Skill Scanner where available. |

- Each role, including All, has its own overlay group. Selecting a role closes the previous group’s overlay windows and opens the selected group’s windows with their saved layouts, state, positions, and sizes. Keep the chooser open. All has its own group.
- The main client reads the active role at startup and retains the last successfully committed role in memory. A failed role write does not change the cached role; concurrent startup reads must not overwrite a later committed role.
- Synchronize each overlay's active role only against an initialized standalone stream containing its layout definition. During stream startup or replacement, defer the update until the matching stream is ready and retry safely. Report a persistent failure with a useful error instead of a generic role-update message.
- Opening or closing an overlay changes the active role's group. Remember the selected role and its groups across client restarts. Report failures to switch or restore overlays.
- Before switching roles, save the current state and geometry of each live outgoing overlay, excluding the chooser. Stale records for windows that are no longer open must not prevent a switch or be restored as part of the outgoing group. If a live overlay cannot save, retain the current role and its windows and report the failure rather than losing its latest state or geometry. Apply this behavior on macOS and Windows.
- After outgoing saves are acknowledged, read and validate the saved records concurrently with removal of save-request keys. Complete both before persisting or closing the group; wait for cleanup even if record validation fails.
- Start the initial outgoing-window record scan while reading the active role. After saving, reread only acknowledged window records and their close markers, excluding windows closed during the snapshot; do not enumerate unrelated storage keys again.
- Load the saved incoming role groups concurrently with saving the outgoing overlay snapshot. Do not persist, close, activate, or launch the new group until both operations succeed.
- In standalone mode, defer starting new stream calculations while a role transition saves, closes, activates, and launches windows. Continue accepting and persisting state changes; resume deferred calculation after the transition succeeds or fails. Never interrupt a calculation already running or lose a pending refresh.
- Publish the incoming role's planned layout and overlay registrations as one group before launching its windows. Transfer each reservation to its identified window without dropping the layout from the active set, and remove reservations for failed launches.
- Read client window settings once for a role switch, concurrently with its outgoing-window snapshot, and use that same settings snapshot for every restored window. Measure the shared settings read and each anonymous launch independently so native launch delays can be distinguished from settings access.
- Remove acknowledged closed windows' independent records concurrently, and finish all removals before activating the new role. Report a removal failure without launching the incoming group.
- Publish one updated set of used layouts after processing the closed records for a role switch, including successfully removed records if another removal fails. Keep the registry current for other window operations.
- Read a window’s position and size concurrently when persisting its geometry. A direct save wake received during an in-flight periodic save check schedules a further check; periodic ticks alone do not extend a running check. Preserve save acknowledgement and failure behavior.
- While an overlay has an authenticated direct connection, check save and role-close storage requests at least once per second as a fallback; when disconnected, check at least every 250 ms. Wake overlays immediately after all save requests, including shutdown and geometry-copy requests, are stored. A wake received during an in-flight check schedules another check.
- Request outgoing geometry saves over the authenticated direct channel when available. A window acknowledges only after its current geometry is durably stored; duplicate requests for the same token share one save. After a short direct timeout or disconnect, use the existing storage handshake for unacknowledged windows. Never treat a failed save or an unrelated acknowledgement as success.
- After publishing role-save or role-close requests, wake authenticated overlays over the direct channel so they can inspect storage immediately. Storage remains authoritative and periodic polling remains available when the direct channel is unavailable; duplicate or unrelated wake messages must not repeat completed operations.
- Role switches and concurrent overlay activity do not monopolize the main-client command dispatcher while waiting for window saves, closes, or launches. Direct commands receive timely acknowledgements and preserve ordering and exactly-once behavior; a real disconnect or uncertain outcome is still reported without automatically repeating a potentially applied command. Avoid unnecessary inventory recalculation while restoring a group. Test slow role transitions with multiple active overlays, concurrent commands, timeouts, failed saves and closes, reconnection, and restoration on macOS and Windows.
- Before executing an uncached audited inventory or trader calculation on the main thread, yield to pending browser events and recheck cancellation. A superseded refresh must not calculate or publish stale results, and cached and non-audited module behavior remains unchanged.
- The unchanged built-in chooser and Inventory History formulas are safe for tracked inventory and trader result caching. Edited formulas remain untrusted and disable this caching when active.
- For the unchanged bundled inventory formula, calculate single added or removed item groups directly while retaining the same output and ordering as the original matcher. Custom module source continues to execute unchanged.
- For the unchanged bundled inventory formula, process one-sided groups containing multiple stacks directly as well, retaining the original matcher's values and ordering.
- For the unchanged bundled inventory formula, skip the full matcher for same-name stack groups whose primitive quantity, value, and container fields are identical in the same order. Use the full matcher for changed groups and unusual inputs, and preserve the original output and ordering.
- When consecutive focus notifications precede a role request, send them and the role request on the same ordered direct connection without waiting for earlier focus acknowledgements. Keep subsequent messages behind all acknowledgements, preserve the normal storage and synchronization barriers, and report unknown direct outcomes without replaying commands.
- Periodic window-message polling does not request additional passes while a poll is running. Explicit wake and subscription requests still request a further pass when needed, preserving the storage-to-direct ordering barrier. Each request completes after its required pass without waiting for passes requested later. Verify that repeated timer ticks or later requests cannot indefinitely extend a busy poll and that explicit wakes are processed.
- On Mac, while the direct relay is authenticated, scan for stored window messages at least once per second as a fallback and respond immediately to explicit wakes. When the relay is unavailable, scan at least every 250 ms. Other platforms retain their existing polling cadence.
- When an active overlay receives state values identical to its already persisted values, acknowledge the update without rewriting storage or invalidating calculations. Do not skip updates when that overlay has an unsaved state, and preserve durable acknowledgements and error reporting.
- A role-switch request uses the authenticated direct command channel when available and otherwise uses storage. The direct command acknowledgement confirms dispatch; the request reports success or failure only after the role switch itself completes. Preserve ordering, deduplication, and unknown-outcome handling.
- Dispatch a role switch before publishing the requesting layout's busy state, while retaining the action guard and busy feedback for the duration of the switch. A failed switch must not update the selected role state.
- Read the contents of a selected batch of stored window messages concurrently. Delete and dispatch each message in its original order, and leave later messages undeleted if an earlier read or dispatch fails. Verify ordering and failure behavior.
- A window with a pending saved launch does not announce its temporary default layout before receiving its initialization data. Announce its actual target after initialization; if no saved data exists, announce the default target when initialization completes.
- A restored window may identify itself over the authenticated direct connection using its unique launch token before the storage message is polled. Direct and storage identification for the same launch and process share one initialization; a failed direct attempt remains retryable through storage, and an unknown or conflicting token cannot claim another window's data.
- Once initialization for a launch token and process has succeeded, a matching stored identification is redundant. Remove that duplicate asynchronously without holding the subscription barrier; suppress repeat reads while removal is in flight and retry failed removal. Keep all other stored messages ordered and retain fallback processing for unconfirmed or conflicting identifications.
- A window with a launch token gives direct identification a brief opportunity to initialize it after the direct channel starts before writing a storage identification message. If initialization has not arrived, it sends the storage message as a fallback even while a direct subscription is pending; windows without a launch token identify through storage immediately. Receiving initialization or closing the window cancels any unsent fallback.
- Enqueue the actual layout target before an overlay's automatic role-state synchronization. Preserve explicit initialization state updates and their acknowledgement behavior.
- For an exact audited built-in layout whose formula, HTML, and CSS do not use active-role state, wait until its instance state is known and skip the update only if that state does not already contain the role. Continue synchronizing it for customized or unknown layouts and for built-ins that use or already store it.
- The temporary loading screen is not an overlay layout target and does not generate a layout-change message or invalidate a previously announced target. The real target is announced when it changes and again when a restored window initializes. Verify loading transitions, target changes, and restoration.
- While the direct channel is unavailable, each overlay polls the storage snapshot at 200 ms intervals; polling is disabled while the direct channel is ready. Verify fallback delivery after disconnection and ensure direct snapshots remain authoritative.
- In the measured macOS Hunter role-switch scenario, restore the whole selected overlay group and render the matching content in every restored window within two seconds from selecting the role. Measure the end-to-end time from the role selection to the last window rendering its matching content, including outgoing saves and closes, window launch, data preparation, and rendering; a visible empty shell does not count as completion. Verify the full group with the existing user data and concurrent overlays, repeat the test, and report individual opening and total switch timings. Preserve saved state and geometry, ordered commands, error reporting, and the existing failure behavior while meeting the target.
- After saving the outgoing group, reuse eligible ordinary overlay windows for incoming saved overlays by reloading them with a new unique launch token and restoring their saved data through the normal identification path. Close excess outgoing windows and launch additional incoming windows. Exclude chooser, editor, and incomplete overlay records from reuse. A reload request is acknowledged before navigation, is never blindly repeated after an unknown outcome, and reports failure if it cannot be confirmed. Preserve each group's saved overlay identity, geometry, and state, and prevent old bindings from being reused as the new overlay.
- Record anonymous role-switch stage timings for group lookup, outgoing snapshot reads, save-request publication, acknowledgements and cleanup, persistence, close-request publication, acknowledgements and cleanup, activation, and window launches without recording role or layout data. Diagnostic failures must not interrupt a switch.
- Test role switching closes rather than hides old windows, restores the selected group, preserves state and geometry, and keeps All independent across restarts. Cover stale records, unresponsive live overlays, the chooser, and multiple outgoing overlays on both desktop platforms.

- Show the extension's existing role icons beside matching chooser role labels. Give Design a distinct design-related icon, and keep every label readable.
- Make the selected role pill visibly distinct from unselected pills. Give unselected pills the previous hover fill and text styling; hovering a pill changes its border while retaining its selected or unselected fill and text. Preserve a visible keyboard focus indicator and expose the selected role to assistive technology. Apply the styling to existing unmodified standard choosers without overwriting edited layouts. Verify selected, unselected, hovered, and focused states across role changes.
- Give unselected role tabs a background visibly distinct from the selected tab, while retaining clear hover and keyboard-focus states. The selected role remains identifiable by more than color alone.
- Test role filtering, the All view, icons, selected and unselected appearance, and keyboard accessibility.

### Received Damage layout

- Provide a built-in client layout showing vehicle damage received in the last rolling second as DPS, seconds since the latest vehicle hit to one decimal place, the elapsed time between the two latest vehicle hits, the peak hit count for the current engagement, and the number of vehicle hits in a configurable rolling interval. Game-log timestamps have one-second precision.
- Present each statistic in its own labeled panel, using the Hunting layout's compact typography, rounded translucent backgrounds, and spacing. Keep every value readable as the layout is resized.
- Default the hit-count interval to one second. Show its value in seconds alongside the hit count. Show a pencil on hover or keyboard focus; activating it edits the interval in place. Save a finite positive number with Enter or a save control, cancel with Escape or a cancel control, and reject invalid values without replacing the saved interval. Persist the interval independently for each overlay.
- In the editable **Received Damage copy**, hide the hit-count label and number while editing the interval. Restore both after saving or cancelling. Preserve the copy's other customizations and record the edit as an undoable layout change.
- Refresh elapsed time and rolling values as time passes, including when no new hit arrives. Show an unavailable state when there is insufficient hit history for a value.
- Test panel presentation and resizing, interval editing and persistence, hit timing and interval boundaries, multiple hits in the same second, idle updates, unavailable values, and role filtering in both client modes.

**Tray runtime:** Use a Neutralino runtime that removes stale tray entries when the menu shrinks. Validate tray transitions on Windows; runtime updates preserve window, tray, update, and macOS behavior and require a binary update. Repeated sign-in visibility transitions must not duplicate actions or leave extra separators.

### Model provider settings

- Show one **Model Provider** selector with **Google** and **OpenAI**. Use the same API key input, **Get key** button, chat and editing model selector, live voice model selector, and refresh controls for both providers. Keep their size and alignment consistent when switching; load and save the selected provider's values through its handler. Retain each provider's key and model selections when switching; preserve existing settings and default existing installations to Google.
- Save provider and model selections immediately and debounce API key edits and clears. Do not show a save button, saved-locally explanation, or successful “models loaded” message. Show actionable loading, empty-list, save, and discovery errors and allow retry.
- Discover models from the selected provider's API using its saved key. Show separate chat and live model selectors and refresh controls. Include only models compatible with the application's chat and voice implementations; do not assume a listed model supports required capabilities. Discard stale responses after provider, key, or request changes.
- After successful discovery, keep a saved compatible model if present. Otherwise select and save the latest compatible model independently for chat and voice. Rank by provider release or creation metadata where available, with deterministic version-aware ordering and stable tie-breaking when dates are unavailable. Do not replace saved selections when discovery fails or returns no compatible models. Show save and discovery failures and allow retry; never switch providers or substitute a model during a request.
- Use the selected provider for standalone layout and design-system chat, editing, questions, and live voice. Apply the selected provider's key and separate model selections. Preserve conversation, lookup tools, validation, history, cancellation, diagnostic redaction, and voice delegation behavior.
- Google model discovery retrieves every page of its model list. Chat models support `generateContent` and exclude dedicated media variants. Voice models advertise `bidiGenerateContent` and have a tested native-audio, transcription, and editing-tool profile. Preserve available saved Gemini model selections.
- OpenAI model discovery uses its model list and tested compatibility profiles for chat and GPT-Live voice. Show supported GPT-Live models returned by the account. When a saved Realtime model is unavailable in the GPT-Live list, use the automatic selection rule.
- OpenAI chat and editing requests use the Responses API, including definition lookup tool calls. Preserve ordered intermediate response items and tool outputs across rounds, including reasoning items required to continue a reasoning-model request. Keep requests, results, cancellation, diagnostics, and conversation behavior consistent for text answers, edits, and delegated questions.
- Report model request failures using the provider's actual sanitized error category and actionable details when available. Distinguish malformed or incompatible requests, authentication, access, quota, rate limits, and service failures; do not suggest key or billing problems for an unrelated request error. Exclude credentials, authorization headers, and sensitive request content from messages and diagnostics. Verify tool-enabled reasoning models, multi-round calls, provider errors, redaction, and interrupted requests.
- Test shared control sizing and alignment, provider switching, migration, latest-model ordering and automatic selection, preservation of valid choices, automatic persistence and failure, key clearing, discovery and stale responses, empty lists, model filtering and refresh, requests, voice sessions, delegated actions, cancellation, and credential redaction.

### Live voice conversation

- Start a voice session with the selected provider and its selected live model. OpenAI voice uses the GPT-Live API and its client delegation protocol. Snapshot the provider and model at session start; changes apply to the next session.
- Delegate edits, questions, and undo/redo to the existing editing agent using the selected chat model. Preserve audio, transcription, interruption, cancellation, context updates, session cleanup, and credential privacy. Verify GPT-Live delegation outcomes, interruptions, and failures without reporting unconfirmed changes as successful.
- Report permission, connection, model, quota, and setup failures without claiming success or changing saved selections. Release microphone and session resources on failure.

### Presentation and behavior

- **Dialogs:** Retain Windows-style About and update decisions. Settings and update progress use Windows-style presentation; progress uses system colors, Segoe UI, and the browser's platform progress control inside the existing Neutralino window. The update window identifies itself in its title bar and presents progress and status without repeating the title in its content. Keep the window compact and status text readable. After a failed update, its close button closes the progress window and leaves the main client running. Test sizing and closing after failure. Other dialogs use Neutralino layouts; shortcut results appear inline in Settings. File selection can use the OS picker.
- **Update checks:** Check the configured update server every 30 seconds while automatic checks are enabled. During unattended Windows testing, install updates without a prompt and record failures without blocking the next retry. Treat a missing update lock as unlocked and suppress duplicate installations.
- **Feedback and accessibility:** Show loading or switching progress, actionable errors, and retry where appropriate. Disable unavailable actions during login, refresh, or mode switching and explain non-obvious reasons. Mark unavailable or stale inventory snapshots instead of presenting them as empty or current. Use existing Settings and overlay styles, labeled controls, keyboard navigation, and visible focus states.
- **Standalone:** Use the client interface and layouts without a separate dashboard. Fresh installations include default layouts. Support transfer of individual layouts by export/import; automatic migration and a layout server are outside scope.
- **Stream actions:** Operate on the active mode's data; provide clear feedback for unavailable or failed actions without implying success.

## Account session and background operation

After authentication, destroy the login web view and have the background service reuse the authenticated session, such as its cookies, for inventory and balance requests. Closing the client interface must not stop monitoring while the client remains running in the tray; exiting the application stops its background work.

The login window and session handoff must be validated on Windows for isolation, login detection, secure handoff, web view destruction, refresh, expiry, and restart. A native WebView2 integration is used if required for session handoff.

Use the WebView2 Runtime already required by the Windows client. If it is unavailable, report the missing prerequisite at native startup and direct the user to Microsoft's installer. If the login window cannot open, show an actionable error in Settings and allow retry.

| Result of validation | Required implementation |
| --- | --- |
| The service can make authenticated requests after the web view is destroyed | Close the web view and perform refreshes in the service. Retain only the session state needed for requests. |
| Requests require a live browser context or the service cannot otherwise reuse the session | Do not keep a hidden web view as an automatic fallback or claim standalone inventory monitoring works. Document the limitation and revisit the design. |

Do not assume session cookies alone are sufficient: verify the actual login, initial inventory, subsequent refresh, expiry, and restart behavior, including any tokens or page initialization required by the site. Preserve the existing handling of rate limits and refresh intervals; avoid concurrent duplicate refreshes. Recover from transient network failures without requiring a new login unless authentication has actually expired. Do not bypass site authentication or access controls.

Persist the monitoring state and chosen interval. After a successful sign-in, start the initial inventory refresh immediately when no saved or in-memory wait applies; otherwise honor the existing deadline. The interval control must respect the extension's existing minimum wait and longer backoffs for rate limits or access blocks. Pausing stops automatic inventory refreshes; resuming follows those same timing rules. Settings show a live countdown only when a real next refresh is scheduled, including a retry after a temporary failure; hide it while paused, refreshing, signed out, authentication is required, or scheduling has failed.

Use RefreshManager's inventory error handling and messages in standalone mode, including its retry decisions. Preserve standalone session and scheduling safeguards. Verify errors and recovery in both modes.

Restrict persisted session data to the local user. Keep native application privileges and the authenticated account page separated; expose only the narrow communication needed for account monitoring. Credential and session handling follows the [common sign-in contract](client-common.md#sign-in-and-remembered-credentials).

### Remembered sign-in credentials

- Implement the [common remembered-credentials contract](client-common.md#sign-in-and-remembered-credentials) with WebView2 password autosave and a persistent, protected profile for the current Windows user.
- Clear WebView2 cookies and other session-bearing site data without deleting saved credentials. Test with the real account site and WebView2 Runtime on Windows.

Confirm login with an authenticated request and identify the account before selecting its data. Show sign-in required only for a confirmed authentication failure or login redirect; pause authenticated refresh until sign-in succeeds. Treat network failures and unexpected or malformed responses as refresh errors, retain the last inventory as stale, and allow retry. Do not interpret an unexpected response as an empty inventory. Apply existing rate-limit and access-block backoffs. Establish the site's exact responses in the Windows prototype and share the resulting classification logic with the extension.

## Architecture and reuse

| Area | Standalone responsibility |
| --- | --- |
| Desktop shell | Client windows, tray, settings, updater, game-log reader, overlays, and an account login window. |
| Client interface | Settings provide standalone account and mode controls. Stream layouts present other standalone data and functionality. |
| Background services | Reusable TypeScript services run in the client's hidden app window, using desktop storage, alarms, notifications, and messaging. |
| Account integration | Obtain inventory and balance through the authenticated session, parse responses with existing rules where applicable, and communicate status and results to the background services. |
| Local data | Persist standalone settings, inventory history, role data, and layouts under separate Neutralino storage keys. Validate storage capacity and update performance; protect account-session secrets separately. |
| Client communication | Reuse existing local messaging and relay mechanisms where suitable to connect the interface, services, game-log reader, and overlays. Maintain a single authoritative inventory and avoid duplicate processing. |

For a standalone avatar with no selected inventory session boundary, the first successful new inventory refresh selects that snapshot as the baseline. Do not infer a start from older history, replace an existing boundary, or create a baseline from failed refreshes. Retain the selected snapshot during history pruning and publish the boundary to the running stream. Store it in the avatar's own namespace. If a previously selected baseline is missing from history, preserve the boundary and report the session as unavailable rather than silently starting a new session.

In standalone overlays, the `flowSetLast` layout action starts a new session for the active avatar: select the latest valid inventory snapshot as the baseline, clear session game-log data using the shared session-reset behavior, persist both changes, and refresh affected overlay values. If no valid snapshot is available or the reset fails, report the failure without presenting a successful reset. The Hunting and Skills reset controls both use this action. A click executes only the nearest clickable element's action, once; clicking the nested Skills reset must not also trigger its parent sort action. Layout `set:` actions must persist only the originating layout's state, and `copy:` actions copy their payload to the clipboard. Unsupported actions must not fail silently.

Desktop adapters use the interfaces in `chrome-extension/src/background/wiring.ts`. Remote account content is subject to the client security boundaries.

Resource updates stream to a unique staged file and replace the existing bundle with a recoverable backup after the download completes. Retry temporary server errors during publication and record the failed phase and HTTP status without sensitive URL details. An explicitly saved manifest address is honored in packaged and development modes. Both resource and full client updates must preserve standalone data. Before any future stored-data format conversion, create a recoverable backup so data can be restored if the conversion fails.

Full client updates show the current phase and, when the content length is known, download progress. Bound startup, process monitoring, and periods without download progress; do not time out an advancing transfer. A launcher failure, monitoring error, stalled transfer, incomplete download, or extraction failure must terminate the attempt with a visible, actionable error and allow a retry. Do not silently swallow errors or remain indefinitely at “Downloading.” Keep the running application, game, installed files, and stored data intact until a complete package has been verified and is ready to install. Isolate each attempt's temporary files so retries cannot use stale progress or a partial package. Do not expose credentials or sensitive URL components in errors or logs.

Changes to the native login host require a binary version change so an existing installation receives the updated executable through a full client update. A resource-only update must not be treated as delivering a native login-host change.

- Record full-update installation stages and failures in shared diagnostics. Wait for the client processes using the installation being updated; stop those that remain after the grace period. Show an actionable error if installation cannot finish.
- Start the Windows relay from its absolute installed path with the configured port, regardless of the current working directory. Restart the client from its installed directory after a full update.
- Verify relay startup and reconnect after resource and full updates. Report a sanitized actionable failure when the relay cannot start; allow recovery without creating duplicate relays.

## Memory and lifecycle

Destroy the login web view after sign-in. Do not promise a specific memory increase before measurement.

Measure total memory for the client, relay, and associated web view processes on Windows at idle before login, after login and destroying the web view, and during steady-state monitoring. Record the measurement method and observed difference. Repeat after sign out to check that account-related resources are released. Use the prototype measurements to determine an acceptable threshold and document the conditions for a repeatable Windows test with a pass/fail memory limit.

## Standalone layout timing diagnostics

Provide lightweight, bounded timing diagnostics for standalone game-log-driven layout updates. Record timings sufficient to distinguish log receipt and processing, notification and storage, stream calculation and publication, and overlay receipt and rendering. Report counts and aggregate durations periodically rather than logging every event. Make the diagnostics accessible for Windows troubleshooting and identify which window or stage produced them. Do not record game-log contents, avatar names, inventory data, credentials, or session secrets. Diagnostics must not change update behavior or block the update path.

Bound high-frequency inventory helper timing to a sample per calculation, clearly label sampled helper timings, and retain complete outer calculation timings. Profiling must preserve formula results and exceptions.

Measure each layout opening, including repeatedly opening the chooser in an already running client. Correlate the request through initialization and the first visible render, with elapsed times for geometry preparation, overlay state initialization, data availability, and rendering, so waiting and failures can be distinguished from completed work. Record incomplete or failed openings as such. Keep records bounded and local, omit layout contents and user data, and ensure diagnostic writes do not delay opening. Document where to find and interpret the measurements. Verify repeated openings, delayed and failed stages, and both desktop platforms.

A pending-opening diagnostic must not suppress the corresponding completion or failure when its write is slow. Keep diagnostic output bounded and independent of the opening path.

Distinguish the initial layout shell from the first render containing the selected overlay's calculated layout data. Measure the time between them and the end-to-end time until that content is ready to display; a layout definition or generic shared data alone does not establish content readiness. Identify when the expected data has not arrived, and do not label an opening complete at the shell render. Verify a delayed layout-data publication, including the chooser, and distinguish it from an opening whose content is already available.

Correlate each opening across the overlay and main client using a bounded, anonymous diagnostic identifier. Record when the overlay registers its target, when its data calculation is requested and begins, time waiting for other calculations, shared-module and target-layout calculation, publication, delivery and receipt of matching overlay data, and the first content render. Break that render down into template preparation, DOM update, sizing, background work, and the next rendering opportunity. Identify incomplete or superseded work and missing milestones without treating them as zero. Keep identifiers and measurements free of layout contents, inventory, account information, and user-entered values; diagnostic collection and output must not delay the opening. Verify correlation and timings with delayed calculations, publication and rendering, overlapping openings and failures, and document how to interpret the records.

For the first render with matching instance data, distinguish title update, screen-bounds lookup, template rendering, native sizing, an interrupted render due to a changed user size, and scheduling and reaching the next animation frame. Record incomplete stages in pending reports as well as completed openings.

For restored windows, start the opening trace when initialization data is received and distinguish geometry restoration, overlay context initialization, and any initial state save from the subsequent data wait. Record when the matching overlay snapshot first arrives separately from when the render queue begins processing it; also record whether the snapshot arrived over the direct channel or storage fallback. Correlate the target registration and matching calculation and publication with that same opening, including snapshots already available at initialization and calculations shared by concurrent openings. Report elapsed durations within each process and use correlation to order cross-process milestones without assuming synchronized monotonic clocks. Preserve partial traces for timeouts, failures, and superseded openings. Verify that delayed initialization, calculation queueing, delivery, and render queueing are separately identifiable and that concurrent windows cannot be confused.

Opening diagnostics record the document visibility and focus state when the first matching frame is scheduled and when a pending or final opening report is emitted, so a delayed browser frame can be distinguished from a visible rendering delay. Record only bounded state values.

For Mac development window launches, record anonymous timestamps for the launch request, launcher startup, bundle creation, and native launch dispatch. Write one bounded record per launch asynchronously without including paths, launch tokens, window data, or layout contents. Diagnostic errors do not interrupt launching.

Mac development windows reuse prepared application bundles in a bounded set of exclusively reserved slots. Each live window retains its own addressable application identity. Rebuild a slot when the client executable changes; release it only after its launched application exits. A reservation left by an interrupted launcher is not reused without proof that its application has exited. If a slot cannot be prepared or no safe slot is available, launch a new uniquely identified bundle instead.

For overlay page startup, report fixed, anonymous elapsed timestamps for the document head, Neutralino script, shared stream script, client script evaluation, and Neutralino readiness. Correlate the record with the anonymous window session, omit URLs and page data, and keep diagnostic failures off the startup path.

For the layout target announcement, separately measure its enqueue time, time waiting behind earlier messages, connection-transition wait, direct send or storage fallback, main-client receipt, main dispatch queue wait, and dispatch start. Record the transport and incomplete or failed steps without recording the target or message contents. Distinguish enqueueing from actual transmission and dispatcher entry from network receipt. Use process-local elapsed durations and an anonymous correlation identifier, retain partial traces when a stage stalls, and keep diagnostic writes bounded and off the command path. Verify delays in each queue and transition, storage fallback, direct disconnects, and simultaneous restored windows.

For messages ahead of a delayed layout target, record bounded, anonymous queue diagnostics for each message's fixed category and sequence, enqueue and start times, transition wait, transport send or storage write, acknowledgement, and completion or failure. Associate the records with the anonymous window session and record pending stages so a stalled message can be identified without exposing payloads, targets, or credentials. For direct subscription, distinguish main receipt, snapshot availability, relay transmission, and window receipt, using correlation and process-local durations. Verify multiple messages ahead of a target, slow acknowledgements, an unavailable snapshot, storage fallback, failure, and overlapping windows without diagnostic writes delaying the message path.

Identify role-switch requests and focus notifications as separate fixed categories in window-message diagnostics so their queue delays can be distinguished without recording their payloads.

For a slow subscription's main-client message poll, distinguish time joining an existing poll from each storage listing, message read and deletion, dispatch queue wait, dispatch execution, and repeated polling pass. Record only fixed message categories, anonymous subscription correlation, counts, durations, and pending or failure stages; do not record message content or storage keys. For a delayed matching layout snapshot, preserve a bounded breakdown of every relevant refresh attempt until publication, including refresh queue wait, cancellation or supersession, shared module calculation, layout calculation, and publication. Verify overlapping subscriptions, repeated poll requests, slow dispatch, invalidated calculations, and stalled publication.

Measure the largest event-loop scheduling delay during a slow message poll so time spent waiting for the native listing can be distinguished from time when the main JavaScript thread cannot run. The sampler must stop when the poll ends and must not block message dispatch.

Batch the bounded shared calculation operation records for each opening, retaining their individual elapsed times and emitting pending batches before publication. Flush remaining operations on publication, without writing each operation through the native logger individually.

For direct-channel subscription and resynchronization, record bounded, anonymous timing for transition start, the message-queue fence, subscription transmission, matching snapshot receipt, transition completion, and timeout or disconnect. Use an anonymous window-session identifier to correlate transitions with openings even when the cycle involves a message queued before an opening starts. Identify when a message included in the fence is itself waiting for that transition, without logging message contents or credentials. Verify authentication or resubscription racing a previously queued message, an already-drained queue, a stalled snapshot, and disconnect, and keep diagnostics independent of the message queue.

Window messages retain their enqueue order across direct-channel subscription and resynchronization. Messages included in the transition's queue fence complete through storage without waiting for that transition; the subscription starts after those messages finish. Messages enqueued after the fence wait for the transition to complete and then use the direct channel when available, or storage if the connection fails. A transition must not wait on a message that waits on that same transition. Verify the authentication race with an earlier queued message, ordering across the fence, a drained queue, and timeout or disconnect fallback.

Measure contention inside the main client's overlay mutation and standalone storage queues. For each slow operation record its fixed operation category, anonymous opening or command correlation where available, time waiting for the queue, execution time, and the fixed category of the active operation when it was enqueued. For overlay registration and state saves, separately measure catalog lookup, overlay read, and overlay write. Emit a bounded pending record when any step remains unfinished, and a completion or failure record without values, keys, layout identifiers, inventory, or exception text. Diagnostics use process-local elapsed times and cannot wait on or amplify the queues being measured. Test a delayed save blocking a different overlay, a delayed unrelated storage mutation, overlapping requests, failures, and a stalled operation, and verify the recorded categories and durations identify the blocker.

For slow standalone layout-catalog reads, distinguish storage-key hashing, the native read, and JSON parsing, including a pending stage. Log bounded durations and fixed phase names only; diagnostics must not delay storage or expose keys or catalog contents.

For a role switch, correlate the user's role selection with saving and closing outgoing overlays, activating the new role, launching its saved overlays, and each restored overlay's first content render. Record both total switch time and per-overlay milestones so concurrent restorations can be distinguished. Include switches to Hunter with multiple restored overlays, slow saves or calculations, and overlapping or failed switches in verification.

## Acceptance and validation

- On a Windows machine without Chrome or the extension, install and run the client, sign in, close the visible login window, and receive a valid inventory and balance. Verify a subsequent refresh without reopening login.
- Verify an existing extension-connected installation keeps its current behavior after upgrade, including connection, reconnect, game-log data, and overlays, without standalone login. Confirm a new installation defaults to extension-connected mode.
- Switch in both directions with each source available and unavailable. Verify source-specific state and overlays update, the previous data path stops, persistent data remains separate, the chosen mode survives restart, and a lost connection never causes an automatic mode switch.
- Switch modes during login and refresh; verify the login window closes, requests are cancelled, and late results cannot update the new mode.
- Verify existing client settings are shared across modes and new mode-specific settings remain separate.
- Verify the selected session approach after application restart and after actual session expiry; show sign-in required when appropriate. Cancel login and sign out without leaving monitoring active.
- Verify the tray offers sign-in in standalone mode when signed out or authentication is required, starts the same sign-in flow as Settings, and updates after sign-in, cancellation, sign-out, and expiry. Verify it is absent while signing in, with an active session, and in extension-connected mode, without orphaned or duplicate separators; verify no separator follows Settings. On Windows, repeat these transitions and verify each existing tray entry, especially **Exit**, appears exactly once and continues to work.
- Verify Settings hides **Refresh inventory** before account state is available, while signed out or signing in, and when authentication is required. Verify it appears for an active session, including transient refresh errors, and remains disabled when refresh cannot run.
- Verify successful account verification closes the sign-in window automatically after the grace period without a further click, and that finishing early works. On Windows, verify the password-save prompt can be answered during that period and that an unanswered prompt does not prevent completion; verify failed verification does not close as a successful sign-in.
- Sign in to two avatars in turn and verify each sees only its own inventory and history, including after signing back in. Verify a partial or missing name cannot select another avatar's data.
- Restart standalone while signed out and verify the last verified avatar's saved inventory, history, timestamp, and session boundary are available before sign-in, visibly identified as saved data, without authenticated refresh. Verify first run, missing or invalid remembered avatar, missing inventory, and storage errors. Verify sign-out and cancelled or failed sign-in retain the saved view; signing in as another avatar switches the view and the avatar restored on the next restart. Confirm extension-connected mode remains separate.
- Verify transient errors and account rate limits preserve the last valid snapshot, report status, and respect retry timing. A successful retry resumes updates.
- Verify confirmed authentication failures prompt sign-in, while network and unexpected-response failures do not; neither replaces the last valid inventory.
- Verify pause, resume, and interval settings persist and obey the existing minimum wait and backoff rules.
- Verify fresh standalone local state, persistence after restart, and use of settings, game-log data, and stream layouts without extension dependencies. Confirm the existing extension remains functional.
- Verify Hunting and Skills reset controls each execute once, update and persist the active avatar's baseline and session data, refresh overlays, and report failures. Verify the nested Skills reset does not trigger its parent sort action. Verify overlay state actions affect only their originating overlay, even when overlays share a definition, clipboard actions copy their payload, and unsupported actions are reported.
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

- [Common desktop client](client-common.md)
- [Roles](roles.md)
- [Stream](stream.md)
- [Crafter](crafter.md)
