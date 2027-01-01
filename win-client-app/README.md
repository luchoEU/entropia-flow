# Windows Client for Entropia Flow extension

This is a Windows client to enable more features for the extension. It is optional to have it installed.

Release clients store data and diagnostics in `Documents/Entropia Flow/storage` and `Documents/Entropia Flow/diagnostics`. Development clients use `storage` and `diagnostics` beside the main development app. The build fixes the mode; the Windows build server always creates a release client. On Windows, first release startup backs up existing storage and migrates it. If the destination already exists, its files take precedence and files found only in the old storage are copied. Close other client windows if migration requests it.

## Quick Setup (Windows VM)

Run the setup script to check and install all build prerequisites:

```
dev-setup
```

Or directly: `powershell -ExecutionPolicy Bypass -File dev-setup.ps1`

This will check for Git, Node.js, Go, Neutralino CLI, and rsrc — and offer to install any that are missing via `winget`. After setup, run `npm run pack` to build everything.

### Prerequisites

| Tool | Purpose | Install |
|------|---------|---------|
| Git | Source control | `winget install Git.Git` |
| Node.js LTS | TypeScript/Webpack build | `winget install OpenJS.NodeJS.LTS` |
| Go 1.24.5+ | Build relay (Windows API) | `winget install GoLang.Go` |
| Neutralino CLI | Build desktop app | `npm install -g @neutralinojs/neu` |
| rsrc | Embed icon in relay exe | `go install github.com/akavel/rsrc@latest` |

## macOS release

On an Apple silicon Mac, run `npm run mac-release` in `win-client-app`. It creates `dist/EntropiaFlowClient_vX.Y.Z-mac-arm64.zip` with a self-contained `Entropia Flow.app`. The build needs Go, Xcode command line tools, the official Node.js, Python 3.9–3.12, Homebrew Tesseract, and the Neutralino Mac binary in `bin`. See the [release specification](../spec/client-releases.md#macos-release).

## Features

- Reads the game log in real time and routes it to the active client mode
- Shows 1 or more Stream View as overlay
- It has a tray icon
- Automatically restarts the local relay after three consecutive failed WebSocket connections (three seconds between attempts); a successful connection resets the failure count
- The main client and overlays exchange stream snapshots and eligible commands through an authenticated loopback relay channel. A protected per-session token is shared by the current OS user; it does not isolate mutually untrusted processes running as that same user. The channel reconnects with a full snapshot and keeps storage as a fallback. Some control and result-key protocols continue to use storage.
- In extension-connected mode, direct synchronization requires an extension that advertises the ordered state-publication capability. Older extensions remain on the storage path until they are updated.
- Settings can override the automatically detected Entropia Universe game-data folder for mining maps, or restore automatic detection.
- Optional DevTools inspector toggle in Settings for debugging
- Settings can store or clear a Gemini API key, select separate chat/editing and compatible Live voice models, and open Google AI Studio.
- Operating mode selection in Settings; switching modes restarts the client. In standalone mode, the tray offers account sign-in when needed, and Settings shows inventory refresh for an active session. Sign-in closes automatically after verification and a 15-second password-prompt grace period. Standalone account sign-in uses the existing WebView2 Runtime and requires Windows validation.
- Standalone game-log history and inventory refresh timing are stored locally per avatar.
- Error popups are also recorded as `popup-error-*.json` in the shared `diagnostics/popup-error` directory. Each record contains its time, component, and the full title and message shown; the newest 100 are retained. Popup messages can contain private information.
- Customization chat records capture-tool errors in `diagnostics/chat`. When available, the error identifies the storage request or response stage, a recognized Neutralino storage code, or a macOS WebKit snapshot code. Capture images, storage paths, and live overlay content are excluded from these error details.
- Customization chat saves the last three recognized voice utterances locally in `diagnostics/chat` as WAV audio and matching JSON transcripts for Google and OpenAI. Recordings can include surrounding microphone audio because transcript timing is approximate; clearing the conversation removes them.
- Standalone layout timing summaries are written to `neutralinojs.log` every five seconds when activity is recorded. Search for `Standalone layout timing`; each stage reports a count and mean and maximum duration in milliseconds, without game or account data. Separate `main` and `overlay` summaries identify the originating window. Numeric builder, module, layout, and function identifiers follow their calculation order. Detailed function profiling runs for 30 seconds after startup or a change of signed-in avatar; timings include nested calls and profiling overhead.
- Search `neutralinojs.log` for `Layout opening timing` to investigate opening delays. Each overlay numbers its openings locally; `elapsedMs`, `shellMs`, and `completedAtMs` are milliseconds since the request. `shellMs` marks the first shell rendering opportunity, while completion requires a render with the selected overlay's calculated data. The current `stage` identifies where a pending or failed opening stopped. Completed stage timestamps distinguish settings, geometry, state initialization, window geometry, data availability, and rendering. A pending record is emitted after ten seconds, followed by a completion, failure, or superseded record if observed. Rendering opportunities do not measure display hardware paint. No layout contents or user data are logged.
- Opening records include an anonymous `traceId` and first-observed `details` for restoration, matching snapshot receipt (direct, storage, or already present), and render queueing and start. Search for the same ID in `Layout opening backend` records to find target receipt, overlay registration queueing and completion, shared calculation ticks, and the first matching snapshot publication. Backend elapsed times start at target receipt; overlay elapsed times start at opening, so do not subtract timestamps across processes. Shared ticks can include other overlays and need not contain the target; missing records mean a milestone was not observed. A matching publication is recorded before the transport completes, not as proof of delivery.
- Shared calculation operations are emitted in `Layout opening operations` batches with the same trace ID and an elapsed time for each operation; pending batches are written before a slow publication completes.
- The target announcement records `target-enqueued`, `target-queue-started`, `target-transition-complete`, and either `target-direct-send` or storage write start and completion. Search for the same trace ID in `Layout target dispatch` to see main-client dispatch wait, including a pending report after five seconds; its transport identifies direct delivery or storage polling. Sender timestamps are relative to the opening; dispatch wait uses the main process clock. Missing milestones were not observed, and timings must not be subtracted across processes.
- `Layout target sender` records the queue wait even if the window has already rendered. It includes the number of messages ahead and the active message category observed when the target was enqueued; that category is a snapshot, not proof that it occupied the entire wait.
- `Direct handshake timing` records an anonymous transition ID and elapsed times for the queue fence, subscription, matching snapshot, timeout and disconnect. Its anonymous window-session ID also appears in opening records. A `fence-cycle` record means a message included in the transition's queue fence is waiting for that same transition; an opening trace ID is included when available. These records contain no message content or connection credentials.
- Messages already queued when a direct-channel transition starts finish through storage before subscription. Later messages wait for synchronization and use the direct channel, or storage when the connection fails, preserving their order across the transition.
- `Window message timing` records anonymous per-window message sequence, fixed category, queue and transport stages, and pending or completion times. Role-switch requests and focus notifications have distinct categories. `Main subscription timing` uses the anonymous subscription ID also recorded by the window to distinguish main-client queue draining, in-flight work, snapshot availability and send time. Records omit message and snapshot contents.
- In the Mac development runtime, `diagnostics/mac-window-launch.log` records wall-clock timestamps for each window launch request, launcher startup, bundle creation, and native launch dispatch. These contain no paths or window contents; use them with the opening logs to estimate time spent before the window initializes.
- Mac development windows reuse exclusively reserved application bundles. A reservation left by an interrupted launcher is kept rather than risking two live windows sharing an identity; when no prepared slot is safe, the launcher uses a fresh bundle.
- `Overlay page startup` records the navigation time origin and fixed elapsed marks for the document head, Neutralino script, shared stream script, client script, and ready event, associated with the anonymous window session. It contains no URL or layout content.
- To check overlay startup recovery against the macOS native runtime, run `ENTROPIA_NATIVE_STARTUP_TEST=1 bun test src/overlayStartup.test.ts` from `win-client-app`. The test uses an isolated temporary app, simulates a stalled script and initial native connection errors, and checks recovery across repeated navigations. Set `ENTROPIA_NEUTRALINO_MAC_BINARY` if the development client's executable is not in its usual Application Support location.
- `Backend queue timing` reports slow or pending overlay-mutation and standalone-storage operations. It includes an anonymous operation ID, fixed category, queue wait, execution time, active step, and completed step durations. `blockedBy` is the category active when the operation entered the queue and does not necessarily cover the entire wait. A pending report can show the active step; absent records are not proof of zero duration. Overlay-save steps distinguish catalog reads and writes without recording contents or identifiers.
- `overlay-command` records in the same stream distinguish the per-overlay command queue from the downstream mutation and storage queues. An anonymous scope groups overlapping commands for one overlay, and `pendingAhead` counts already queued commands. Scope values and categories do not identify the layout or its contents.
- For legacy layout-level state changes, `Backend command refresh` separates mutation time from the subsequent refresh wait. Overlay registration and overlay state commands schedule their refresh independently of their acknowledgement.
- Trader Owned Items markup edit clicks produce a `Markup editor timing` table in `neutralinojs.log` after the editor is painted. Elapsed milliseconds are measured from the click; the table includes the client mode, list or tree view, owned item count, and relay or storage transport, without item names or inventory contents.
- The correlated `Markup editor render breakdown` table separates virtual-list preparation, template rendering, HTML and virtual-node conversion, DOM patching, focus and scroll work, sizing, virtualization setup, and other render work. Focus and scroll duration combines several noncontiguous operations.
- The `Markup editor sizing detail` table reports whether the virtualized table body was present, its rendered item, group-header and spacer row counts, and individual sizing operation durations. These operations are part of the sizing total, not additional time.
- Correlated `Direct update timing` and `Direct relay timing` records measure main serialization and send, relay decoding, encoding and enqueue, and overlay parsing and matching. The records include anonymous timing IDs, message byte counts and local timestamps, not inventory contents. Missing records indicate a stage was not observed.
- The local relay validates routing fields and forwards the original JSON payload without decoding its contents. Relay decode and encode timings cover envelope processing and payload copying.
- In standalone mode, `Item action timing` records with the same `id` as the markup editor table show message-write, delivery, state-save, refresh, calculation, and publication milestones. Elapsed times use the system clock. A refresh may overlap another update, so these milestones alone do not prove that it contained a particular edit; missing stages are not zero-duration measurements.
- Overlay edits report `state-applied` when the main client updates memory and `state-persisted` or `state-save-failed` when the ordered background save finishes. Calculation can proceed before persistence; a normal stop drains pending saves and retries failed states.
- `Publication timing` records with that ID provide local durations for filtering, delta creation, snapshot updates, serialization, queue wait and storage writes. They are recorded only when the calculated overlay contains the requested editor; incomplete or superseded publications can omit stages.

## Local macOS development

Install Go 1.24.5 or newer, Xcode command-line tools, Node.js, the Neutralino CLI, and this project's npm dependencies. Then run `npm run mac-dev` from `win-client-app`; `npm run mac-dev -- --build-only` builds without launching. Set `ENTROPIA_GO` to a Go executable when it is not on `PATH`.

The command builds the shared client and Go relay, compiles the macOS account window, prepares a local RapidOCR environment for Mining, and launches a separate development app. The overlay stream bundle uses a separate source map to reduce window memory while retaining debugging information. Preparing RapidOCR requires Python 3.9–3.12 and downloads its dependencies on first setup; later Mining recognition runs locally. Its runtime resources and relay state live under `~/Library/Application Support/Entropia Flow Mac Dev`; client storage and readable diagnostics live in `storage` and `diagnostics` beside the app in that runtime directory. The first launch migrates existing storage without overwriting destination data and retains a backup. The client defaults to standalone mode and does not run the Windows updater. On first use it copies existing storage and relay state from `win-client-app/.mac-dev` without deleting the originals; exit the old client first. If destination data already exists, migration stops instead of overwriting it. Select a readable game log in Settings, including a shared VM log if available; a protected location may require permission. Crafting OCR reads the visible construction screen, including a game shown in Parallels, using the same recognition and bounded follow-up captures as Windows. It uses the packaged Tesseract runtime when RapidOCR is unavailable and needs macOS Screen & System Audio Recording permission for the client or its relay. Keep the game visible and unobscured. If capture fails, check that permission and restart the client; the diagnostic report records capture and OCR failures separately. Actual account sign-in and overlay behavior with a game must be verified on the Mac.

Skill Scanner is available under Tools on macOS for a visible game in one Parallels window. Install Tesseract and its English language data before building; the build packages its executable, libraries, and model alongside the local RapidOCR runtime so scans work offline. Scanning requires Screen & System Audio Recording and Accessibility permissions for the relay. Open the game's Skills & Professions window before detection. If macOS denies either permission, grant it in System Settings and retry; the scanner stops before input when its safety checks fail.

Chat Trade offers **Test notification** to check Mac notification delivery. Allow notifications for Entropia Flow Dev when prompted; if alerts are disabled, enable them in System Settings > Notifications. Notification Center and Focus settings can affect whether a banner appears even when macOS accepts the request.

In a development client, a clone's Definition shows its root layout as **Cloned from**. **Replace built-in source** uses that root when it is supported, or asks for a supported built-in when no supported root is known, and shows its project file before replacement. The action is disabled when the effective promoted content already matches the current project source; unchanged targets are unavailable in the target selector. After replacing the source, it moves the clone to trash, where it can be restored. The source change is not committed; rebuild to use the updated definition. Built-ins whose source representation cannot be updated safely are not offered. Clone ancestry is excluded from exports.

The client build generates its supported source target map from registered built-in layouts and their source files. Rebuild after adding or changing a built-in registration.

The Mac client runs its control host in the background and opens the layout chooser or restores previously open overlays. Settings, management, overlay, overview, and conversation windows expose client commands under the **Entropia Flow** menu. The status-bar menu remains available when no overlays are open. **Exit** closes the whole Mac client; closing an individual window closes only that window. The development launcher loads the native menu integration into each app and disables commands when the main client is unavailable.

Layout overview, conversation, and overlay windows use individual macOS app identities, so computer-use tools can select each window separately from the control window. Their app bundles may be reused after the windows close; they share the development client's data and services. A small native supervisor tracks each window until it exits, releasing its reserved identity; if supervision is interrupted, the reservation is retained to prevent reuse while the window may still be running.

When switching roles, eligible overlay windows can be reloaded to show the incoming role's saved overlays. The client saves the outgoing group first and restores each incoming overlay's own state and geometry; extra windows are closed or opened as needed. Editor windows and incomplete records use the ordinary close-and-open path.

The Mac sign-in window also offers an optional native credential form with **Load**, **Save**, and **Clear** controls. Load fills a previously saved login; Save fills the entered credentials and stores them in the local Keychain only after successful verification; Clear removes the app's saved credential and clears the fields when the account form is safely accessible. The user submits the account page and completes its security challenge; ordinary manual sign-in remains available if the page cannot be filled safely. Keychain access across rebuilt login hosts depends on the local macOS signing and permission configuration and must be verified on the target Mac.

## Go: client backend

- Relays messages from Client to Extension and back
- Reads the game log
- Get the screen sizes on the system

### Relay Setup

1. [https://go.dev/dl/]

1. `cd go-websocket-relay`

1. `go install github.com/akavel/rsrc@latest`

### Relay for testing

1. `go run .`

### Mining radar live check

On macOS, Mining calibration captures only displays intersecting a visible Parallels Desktop virtual-machine window. If no such window is visible or calibration is ambiguous, calibration fails instead of checking other displays. Windows calibration checks active displays. On Windows and macOS, Mining targets a reading every 500 ms. It captures the display containing the radar once per reading so visual probe detection and the two coordinate OCR reads use the same frame. An unchanged finder name and location name are reused between scheduled refreshes, and result OCR runs only after sending has been observed and stops after the first result. Scheduled name and result work uses separate local OCR workers from the coordinate reads. Initial acquisition, changed name pixels, slow coordinates, or slow captures can still lengthen the interval and miss short probe states.

The Mining session layout shows delta, return, drops, and claims. Game-log claim messages are associated with the latest observed drop, including multiple claims from the same drop. It observes attempts while Mining or Mining Map is open and preserves the session across restarts. Reset starts a shared inventory and game-log session. Return uses session loot and inventory change; mining activity after the latest inventory snapshot requires a refresh before delta and return are available. Other activity in the same session also affects these values. If a shared session is undone, Mining counts remain unavailable until reset.

Mining Map, Mining, Mining Resources, and Fishing share one radar and finder observation stream across open client windows. Mining maps remember each map’s zoom and position across reloads and client restarts, keep the location under the pointer fixed when zooming, and show a `+` at the current radar coordinates using the shared tile conversion. The conversion uses ARIS and Calypso calibration points; other maps have not yet been checked in-game.

The Mining Map layout marks the first observed sending location in yellow, hides the blue live circle while the finder sends or searches, and changes the drop circle to green for a found resource or red for an empty result or a lost finder. A lost finder leaves the outcome unknown. Found circles have a translucent fill, including when a game-log claim supplies the result. Claim dots start at the drop position and move to the first position with uniquely matched excavation loot; the map filter offers All, Current session, and resource types found on the displayed map. All-time claim markers are retained across session resets, starting with available current-session history when this feature is installed. The separate Mining Resources layout lists found resources, recorded drop coordinates, finder, depth, size, time, and matched excavated value in PED. It uses resource names from game-log claim messages and retains distinct claims from the same drop. While Mining Resources, Mining, or Mining Map is open, loot is credited when its resource name and a recent radar position match one claim within its original drop radius; ambiguous or unavailable matches remain unassigned. The list shows `--` when the excavated PED value is unavailable; quantities saved by earlier versions are not treated as PED values. Claims, quantities, and credited loot event IDs are stored locally across client restarts so replayed log events do not increase totals. The list retries if storage is unavailable and displays an error while waiting for recovery. Drop circles, the selected radius, and the follow-location setting are also remembered across layout closure and restarts. Resetting the session from Mining Map, Mining, Hunting, or Crafting clears saved circles on every map and the Mining Resources list. Repeated locations that resolve to the same map reuse its current load or displayed tiles.

Mining recognition saves the latest attempt trace and its result OCR finder image under `diagnostics/mining-attempt`, including gate transitions and result responses issued to the layout. If finder recognition ends an active attempt, `finder-failure.png` retains the decision frame, and the trace records its bounds, candidate bounds, and rejection reason. The trace includes finder identity and mask comparison evidence; result OCR failures retain their input image, output, and error through later retries. This local frame can include other visible screen content. Mining recognition saves local calibration and read diagnostics under `diagnostics/mining-calibration` and `diagnostics/mining-read`. Calibration `timings.json` retains the five most recent attempt start times, elapsed milliseconds, and outcomes across restarts. The latest attempt replaces the preceding files in each directory; `mining-calibration-failure` and `mining-read-failure` retain the latest failures across successful retries. JSON reports include the stage, detected regions, raw OCR output, recognized values, and errors. Reading diagnostics also include finder candidate bounds, recognition outcome, status, OCR output, and bounded images of identified candidates; a single visual candidate is captured even if its name is unreadable. Annotated screenshots mark radar in red, location in yellow, longitude in cyan, latitude in magenta, and finder candidates in white. Captures can include other visible screen content.

With the game radar visible, the opt-in relay test captures the screen and prints the three recognized texts without sending game input. On macOS, from `win-client-app/relay`, run `ENTROPIA_MINING_LIVE_TEST=1 go test -run '^TestMiningLiveScreen$' -v`. Screen-recording permission and local Tesseract are required.

On Windows, from `win-client-app/relay` in PowerShell, build the test executable beside the bundled Tesseract files and run it:

```powershell
go test -c -o mining-live-test.exe .
$env:ENTROPIA_MINING_LIVE_TEST = '1'
.\mining-live-test.exe -test.run '^TestMiningLiveScreen$' -test.v
Remove-Item Env:ENTROPIA_MINING_LIVE_TEST
Remove-Item .\mining-live-test.exe
```

To check finder monitoring on Windows, keep both the radar and finder visible and run the opt-in test below from `win-client-app/relay`. It uses the bundled RapidOCR runtime and models, captures the same display frame for finder and radar, and logs capture duration, intervals between captures, total read time, finder status, and observed probe transitions. The test does not send game input. For a missed-transition check, set the expected count to the number of probes you will send manually after the test begins and an idle status has been reported. Omit that variable to inspect sampling without asserting a count; missed transitions are then reported as unknown. The sample duration defaults to 30 seconds and can be set from 1 to 300 seconds.

```powershell
go test -c -o mining-finder-test.exe .
$env:ENTROPIA_MINING_FINDER_LIVE_TEST = '1'
$env:ENTROPIA_MINING_SAMPLE_SECONDS = '30'
$env:ENTROPIA_MINING_EXPECTED_PROBES = '2'
.\mining-finder-test.exe -test.run '^TestMiningFinderLiveSampling$' -test.v
Remove-Item Env:ENTROPIA_MINING_FINDER_LIVE_TEST, Env:ENTROPIA_MINING_SAMPLE_SECONDS, Env:ENTROPIA_MINING_EXPECTED_PROBES
Remove-Item .\mining-finder-test.exe
```

The same live check runs on macOS after preparing the macOS development client. From `win-client-app/relay`, set `ENTROPIA_RAPIDOCR_EXECUTABLE` and `ENTROPIA_RAPIDOCR_WORKER` to the development relay's `rapidocr/RapidOcrWorker`, set `ENTROPIA_RAPIDOCR_MODELS` to its `rapidocr/models` directory, and run `ENTROPIA_MINING_FINDER_LIVE_TEST=1 go test -run '^TestMiningFinderLiveSampling$' -v`. The test logs observed intervals; it does not assume the target cadence was achieved.

For a repeatable offline check of the recognition path, set `ENTROPIA_MINING_SAMPLE_FRAME` to a PNG showing both the radar and a sending finder, then run `go test -run '^TestMiningRecordedFrameSampling$' -v`. This reports processing durations on the saved frame; it does not measure screen capture cadence or missed live transitions.

### Relay for production

1. From `win-client-app`, run `npm run build-relay` to build Windows x64 and ARM64 relays.

## Neutralino: client frontend

- Provides the UI for stream view and settings
- Adds a tray icon.

### Client Setup

1. `npm install -g @neutralinojs/neu`

1. `neu update`

1. `npm run build-stream`

### Build Client for testing

1. `neu run`

### Build Client For production

1. `neu build --release`

## Files to distribute

- `dist\EntropiaFlowClient\EntropiaFlowClient-win_x64.exe`
- `dist\EntropiaFlowClient\resources.neu`
- `go-websocket-relay\EntropiaFlowClient-relay.exe`

## Build for Distribution

1. `npm run pack`

1. This creates versioned `-x64.zip` and `-arm64.zip` packages and a legacy x64-compatible ZIP for older updaters. The ARM64 package uses native ARM64 for the relay and detector and x64 emulation for other bundled components. Before installing an update, the client checks that its relay can run on the native Windows architecture, including when the update uses a legacy single-URL manifest.

## Remote Build from macOS

To build the Windows package, the build server/trigger system allows macOS to trigger builds via the Parallels shared folder (`Y:` drive). For the local macOS development app, use the separate workflow above.

### Setup (one-time on Windows)

Start the build server by double-clicking `script\build-server.bat` or running:

```
powershell -ExecutionPolicy Bypass -File Y:\Documents\ME\dev\entropia-flow\win-client-app\script\build-server.ps1
```

The server console shows timestamped build states and, every 30 seconds during a build, its latest output. The full output is in the job's `build.log`.

Restart the server after updating its scripts. It watches for identified build and cancellation requests in the shared folder.

### Trigger a build from macOS

```bash
bash win-client-app/script/build-trigger.sh
```

The command prints a build ID and waits for its result. To cancel that build from another terminal, run:

```bash
bash win-client-app/script/build-trigger.sh cancel BUILD_ID
```

Interrupting the waiting command does not cancel the build. A timeout, `UNKNOWN`, or `CANCEL_FAILED` does not confirm that processes stopped. Per-build state and logs are in `.build-jobs/BUILD_ID/`.

The server builds in an isolated temporary snapshot, verifies the package, and publishes versioned package and resource files before switching the update manifest. Normal builds verify the pinned Neutralino files without downloading them. Run `npm run update-neutralino` explicitly when updating those files and their recorded hashes. Bump the client version before a new package: published versioned files are not overwritten. Restart any older update server so it honors the shared publication lock. If publication is interrupted, the update server returns 503 until the build server recovers the previous manifest on startup. Run only one build server at a time. A build interrupted by server restart is reported as `UNKNOWN`. Install Tesseract before starting a remote build; the worker does not install software outside its snapshot.
