# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

# [Unreleased]

### Changed
- Run the Mac client on Tauri: one app process for all windows. The Windows package is not migrated yet.
- Keep live overlay data in memory instead of writing it to disk several times a second.

### Removed
- The hidden spare window for New Window.

# Version 0.2.0 - 2026-12-25

### Added
- Add a macOS app for Apple silicon with macOS 15 or later.
- Add a command that writes the public update manifest for GitHub releases.
- Add a Fishing layout that records caught fish with UTC time, radar location, and place names you choose.
- Add a Fish Catalog layout that lists the Entropia Nexus fish with your Fishing catches, search, and filters.
- Add a Clock layout that records the sun's height at your radar position to estimate the in-game time.
- Add a Crafting overlay with click costs, returns, success rate, and optional construction-screen recognition.
- Save Crafting scan captures and OCR diagnostic reports locally.
- Show a drag cursor over the areas that move an overlay.
- Open **New Window** faster by keeping a hidden spare window when memory allows.
- New Window shows its roles and layouts immediately when a prepared window is ready (standalone mode).
- Double-click a layout to restore its original size.
- Double-click a window edge on Windows to toggle between the original and previous size, as on Mac.
- Importing a layout replaces your layout with the same name and reloads open windows.
- Crafting ignores blueprint names outside the game's construction window, such as in overlays and tooltips.
- Crafting ignores text in Entropia Flow's own windows, and asks to move an overlay that hides the blueprint name or results.
- Export asks where to save the file instead of showing its content.
- Crafting always says why the delta is unavailable, and keeps the blueprint name readable.
- Crafting keeps a diagnostic of the latest failed scan for each different error.
- Crafting keeps the delta visible after a failed click, using the current recipe cost until the next inventory refresh.

### Changed
- Released clients check for updates every 15 minutes and ask before installing.
- Rename the Crafter overlay to Blueprint and share its selection with Crafting.
- Show a selected layout at 100% instead of keeping the previous zoom or remembered size.

### Fixed
- Packaged clients no longer use development update settings.
- Skill Scanner starts only when clicked and stays minimized when restored.
- Allow session reset with missing optional mining storage and show readable layout action errors.
- Clear Mining Resources along with map drops when a session is reset.
- Restore Hunting calculations and refresh status using shared module data.
- Resize Windows overlays smoothly, keeping Scale layout proportions while dragging.
- Sign in from the layout menu, next to Manage layouts.
- Show the minimize and close overlay controls at full size.
- Open a new window from the layout menu button on every click.
- Remove Refined Calculator from the built-in layouts.
- Render inline SVG layouts without assigning read-only DOM properties.
- Keep the Windows sign-in window on top so overlays do not cover it.
- Keep resizing Mac overlays when no screen information is available.

# Version 0.2.0-dev.119 - [Unreleased]

### Added
- Add a Miner Map layout that reads Calypso tiles from local game archives.
- Add a Miner role and Mining layout for radar location and coordinate OCR on Windows and macOS.

### Changed
- Save scanner CSV results automatically without a permanent export button.

### Fixed
- Route macOS termination signals through client cleanup to avoid a shutdown crash.
- Prevent a macOS crash during client shutdown after application cleanup.
- Recognize the observed skill header OCR misread and identify client overlays by process before capture.

# Version 0.2.0-dev.118 - [Unreleased]

### Changed
- Capture skill calibration without requiring game focus and always save diagnostics.
- Simplify the Skill Scanner and automatically save scan results as CSV.

# Version 0.2.0-dev.117 - [Unreleased]

### Changed
- Hide client overlays and focus the game during automatic skill calibration.

### Fixed
- Produce coordinate OCR data without optional Tesseract configuration files and retry small text at higher resolution.

# Version 0.2.0-dev.116 - [Unreleased]

### Added
- Save opt-in local diagnostics for skill scanner calibration.

# Version 0.2.0-dev.115 - [Unreleased]

### Added
- Automatically detect skill scanner calibration with a labeled preview and manual fallback.

# Version 0.2.0-dev.114 - [Unreleased]

### Changed
- Offer Skill Scanner as a separate layout from the general OCR Scanner.

# Version 0.2.0-dev.113 - [Unreleased]

### Changed
- Show calibration step and capture progress.

### Fixed
- Preserve the skill scanner panel scroll position during updates.

# Version 0.2.0-dev.112 - [Unreleased]

### Fixed
- Keep Scanner and overlay controls clickable without starting a drag.

# Version 0.2.0-dev.111 - [Unreleased]

### Fixed
- Keep Scanner controls visible and resize the capture area with its window.

# Version 0.2.0-dev.110 - [Unreleased]

### Added
- Add a calibrated skill extraction scanner with a results table and CSV export.

# Version 0.2.0-dev.109 - [Unreleased]

# Version 0.2.0-dev.103 - [Unreleased]

### Added
- Add a local macOS standalone development client using shared client and relay logic.
- Record bounded standalone layout timing summaries to help diagnose delayed updates.
- Offer opt-in Mac Keychain controls for loading, saving, and clearing sign-in credentials.

### Changed
- Scale the next background icon to a 128-pixel canvas with consistent line widths.
- Use a scalable double-chevron icon for the next layout control.
- Enlarge and center the layout overview icon while matching its head outline to the other UI icons' line width.
- Use a scalable Flow logo in the waiting view and overlay minimize control.
- Match the white application icon exactly to the black Flow logo, including its separated bands and heartbeat.

### Fixed
- Let Mac overlays move between monitors without screen corrections interrupting a drag.
- Open the layout Definition directly from the overlay agent button for read-only layouts.
- Keep Mac development data outside Documents and make overlay windows individually inspectable.
- Show current layout variable values and a single title in the generated overview.
- Close Manage layouts after the requested overview or editor has opened, retaining it on failure.
- Make Mac layout editor windows independently discoverable for inspection.
- Avoid the native macOS editor crash when closing an overview window.
- Open a layout from Manage layouts in the current overlay, closing the menu.
- Deliver Mac overlay actions promptly in the background and restore active layouts after restarting.
- Keep overlay controls responsive when the macOS client runs in the background.
- Show Globals in standalone mode before account sign-in and preserve macOS log paths selected in Settings.
- Let macOS client windows use ordinary window ordering instead of staying above other apps.
- Prevent duplicate tray entries when the standalone sign-in action disappears.

# Version 0.2.0-dev.102 - [Unreleased]

### Fixed
- Offer standalone sign-in in the tray, hide unavailable inventory refresh, and finish verified sign-in automatically after allowing time for the password prompt.

# Version 0.2.0-dev.101 - [Unreleased]

### Fixed
- Make standalone Hunting and Skills session reset controls work and execute nested layout actions once.

# Version 0.2.0-dev.100 - [Unreleased]

### Fixed
- Report full-update startup and download failures instead of remaining stuck on the progress window, and verify the package before installation.

# Version 0.2.0-dev.99 - [Unreleased]

### Fixed
- Prevent the Refined calculator overlay from shrinking on redraw and apply the selected design system to its controls.

# Version 0.2.0-dev.98 - [Unreleased]

### Fixed
- Allow time to answer the password-save prompt after account verification, and deliver the updated login host as a binary update.

# Version 0.2.0-dev.97 - [Unreleased]

### Added
- Added a Refined calculator overlay with material selection and shared backend markups.

# Version 0.2.0-dev.96 - [Unreleased]

### Fixed
- Standalone hunting starts a session from the first successful new inventory snapshot and preserves its baseline across refreshes.

# Version 0.2.0-dev.95 - [Unreleased]

### Changed
- Read-only layout and design-system specifications hide editing controls and explain how to clone for editing.

# Version 0.2.0-dev.94 - [Unreleased]

### Changed
- Design-system specifications omit the separate mockup and show styled component examples in a named table.

# Version 0.2.0-dev.93 - [Unreleased]

### Added
- Account settings show the actual scheduled inventory refresh countdown.

### Fixed
- Eligible accounts refresh inventory immediately after sign-in while respecting saved backoffs.
- Standalone startup publishes window data in order so an older empty update cannot replace the layout menu.

# Version 0.2.0-dev.92 - [Unreleased]

### Changed
- The design-system reference shows named palettes without a redundant active-palette card.

### Fixed
- Design-system specification previews fill their resizable window without an empty band.

# Version 0.2.0-dev.91 - [Unreleased]

### Added
- The built-in design specification now visually demonstrates palettes, typography, spacing, borders, and components.
- Layout and design-system editors support Gemini Live voice conversations with a separate editing agent.

### Fixed
- Design-system previews avoid duplicate names, hide idle status, and theme sandboxed scrollbars.
- Stream windows no longer return to loading during startup when valid standalone layouts are already available.

# Version 0.2.0-dev.90 - [Unreleased]

### Changed
- Design-system specifications show the system name and open their persistent conversation in a separate chat window.

# Version 0.2.0-dev.89 - [Unreleased]

### Changed
- Layout-style windows and overlays use palette-aware scrollbar tracks and thumbs.
- Layout and design-system menus hide the trash section while it is empty.
- Removed the redundant Palette settings button from the design-system menu; palette controls remain in the manager.
- The overlay menu lists design systems with specification, selection, transfer, and trash actions.
- Selected design systems now style bundled overlays, the layout menu, and layout-style editor and design-system windows.
- The design-system manager opens in a draggable, resizable layout-style window.
- Layout specifications open in a draggable, resizable layout-style window.
- Layout management icons use a consistent monochrome style, including a lined document for specifications.
- Account settings show only the current sign-in, sign-out, or cancel action.
- Manage layouts now opens an in-menu row view with icon actions, import, and trash controls.
- The binary update progress window uses system colors and a platform-styled progress control.
- Shortcut results appear in Settings; trash and permanent-delete actions no longer prompt.
- Settings saves Gemini API key edits automatically, discovers available models from the API, preserves valid selections, and offers refresh and retry.
- Standalone layout choices show names and favorites; layout management actions are available in Manage layouts.

### Fixed
- The hunting overlay shows an unavailable state when an inventory timestamp is missing or invalid.
- The layout menu fills its manually resized window instead of leaving unused transparent space.
- User-resized overlays retain their chosen size across redraws, minimization, and restoration.
- Variables search now retains its text and caret across overlay refreshes without carrying it into other layouts.
- Resource updates stream to a staged file and keep a backup during replacement; configured manifest addresses also work in packaged mode.

- Resource-update failures now leave the running application available and display an error instead of shutting down its windows and relay first.

# Version 0.2.0-dev.75 - [Unreleased]

### Added
- Settings can store and clear a Gemini API key, select a model, and open Google AI Studio for the layout agent

### Fixed
- Client now restarts the local relay after three consecutive connection failures instead of only reconnecting indefinitely

# Version 0.2.0-dev.69 - [Unreleased]

### Changed
- Settings now labels the development endpoint as Manifest URL, starts it with the default development value, and autosaves relay/log changes without a Save Settings button
- Manifest URL settings now display and persist the complete `/update-manifest.json` URL

### Fixed
- Background selections made in Windows stream windows are now persisted with the exact selected value in the extension
- Stored stream background selections are now retained when the extension restarts
- Stream now returns to the layout list instead of showing a blank page when a saved layout URL is no longer available
- The open extension Stream editor now updates immediately when the Windows client changes a background

# Version 0.2.0-dev.68 - [Unreleased]

# Version 0.2.0-dev.67 - [Unreleased]

# Version 0.2.0-dev.66 - [Unreleased]

# Version 0.2.0-dev.65 - [Unreleased]

### Fixed
- Overlay windows now refresh screen bounds after display resolution changes and are moved back into the visible area when needed

# Version 0.2.0-dev.64 - [Unreleased]

### Fixed
- Manual About update checks now always run the update check instead of silently bailing when another window holds the shared auto-update lock

## Version 0.2.0-dev.63 - [Unreleased]

### Changed
- Bumped the Windows client dev version for the next auto-update build

## Version 0.2.0-dev.62 - [Unreleased]

### Fixed
- Update dialog lock now clears stale entries from previous app sessions and is released before starting install, so auto-update prompts and manual About updates work again

## Version 0.2.0-dev.61 - [Unreleased]

### Changed
- Bumped the Windows client dev version for the next auto-update build

## Version 0.2.0-dev.60 - [Unreleased]

### Changed
- Bumped the Windows client dev version for the next auto-update build

## Version 0.2.0-dev.59 - [Unreleased]

### Changed
- Bumped the Windows client dev version for the next auto-update build

## Version 0.2.0-dev.58 - [Unreleased]

### Added
- Stream windows now include a dedicated background button next to the layout button so the displayed background can be cycled directly from the Windows client

## Version 0.2.0-dev.57 - [Unreleased]

### Added
- Settings now includes a DevTools toggle that enables the inspector for newly opened client windows

### Fixed
- Overlay expanded state no longer collapses on each stream render — `render()` now uses `classList.toggle` instead of replacing `className`, preserving the expanded class
- Close button now appears on hover over the stream window itself instead of only when hovering the top-left minimize icon

## Version 0.2.0-dev.54 - [Unreleased]

### Changed
- Small minimize button now appears only on layout hover (hidden when not hovering), matching close button behavior

## Version 0.2.0-dev.53 - [Unreleased]

### Fixed
- Update dev server URL updated to current Mac IP (192.168.0.21)

## Version 0.2.0-dev.52 - [Unreleased]

### Changed
- Overlay buttons are now hidden by default; only a small minimize indicator (10×10px) is visible in the top-left corner. Hovering it expands all three buttons to full size. Buttons collapse back when the mouse leaves the layout area.

## Version 0.2.0-dev.51 - [Unreleased]

### Fixed
- OCR text no longer flashes — last recognized text is preserved across stream re-renders by storing it in `_lastOcrText` and re-injecting it into the DOM after each render

## Version 0.2.0-dev.50 - [Unreleased]

### Fixed
- OCR calibration only adjusts the capture offset (x, y), not the size — width and height stay fixed from the div bounds

## Version 0.2.0-dev.49 - [Unreleased]

### Fixed
- OCR calibration is now one-shot: applies the border correction once per layout activation and stops — previously multiple in-flight responses could stack adjustments and shrink the capture to a few pixels

## Version 0.2.0-dev.48 - [Unreleased]

### Fixed
- OCR red-border detection completely redesigned: instead of scanning from the image edge (which fails when the capture includes dark pixels before the border), now scans the entire image for the first row/column with ≥50% red pixels — correctly detects the border regardless of offset and returns the exact crop needed to reach the content area

## Version 0.2.0-dev.47 - [Unreleased]

### Fixed
- OCR red-border detection threshold changed from 100% to 80% — CSS borders are solid but corner pixels may not be perfectly red due to rendering; game content won't reach 80% of a full column
- OCR coordinate adjustment capped at 10px per side to prevent runaway shrinking if detection keeps firing

## Version 0.2.0-dev.46 - [Unreleased]

### Fixed
- Binary download now uses `Start-Process` inside PowerShell to truly detach the download subprocess — `cmd /c start /B` could silently fail with no console attached
- Download progress window now shows the actual error message if the download fails or doesn't start within 15 seconds (previously showed a frozen "0%" forever)

## Version 0.2.0-dev.45 - [Unreleased]

### Fixed
- Multiple update dialogs and multiple download windows opening simultaneously — once the user confirms an update, periodic checks are stopped immediately and no further dialogs or downloads can start

## Version 0.2.0-dev.44 - [Unreleased]

### Changed
- Default dev manifest URL changed from `localhost:9147` to `192.168.0.47:9147`

## Version 0.2.0-dev.43 - [Unreleased]

### Fixed
- OCR red-border detection now requires the entire pixel column/row to be red (not just one pixel) — prevents game content with scattered red pixels from triggering false border detections and shrinking the capture region to nothing
- OCR capture region has a safety floor: if accumulated adjustments would reduce the region below 20px in either dimension, calibration resets

## Version 0.2.0-dev.42 - [Unreleased]

### Fixed
- Binary update download was blocking the JS thread (progress bar frozen at 0%) because `{ background: true }` is not a real Neutralino API option; now uses `cmd /c start "" /B` to truly detach the PowerShell download process
- DevTools inspector disabled again

## Version 0.2.0-dev.41 - [Unreleased]

### Fixed
- OCR capture self-calibrates: relay detects red border pixels in the captured image, crops them before OCR, and returns the offsets so JS adjusts future capture coordinates — converges in 1-2 frames

## Version 0.2.0-dev.40 - [Unreleased]

### Changed
- DevTools (inspector) enabled for debugging

## Version 0.2.0-dev.39 - [Unreleased]

### Reverted
- OCR scanner layout grid rows back to `1fr 20px 20px`

## Version 0.2.0-dev.38 - [Unreleased]

### Fixed
- Dev manifest URL was lost after every update — `getManifestUrl()` now reads `devManifestUrl` directly from storage on each check instead of relying on a one-time init variable that could be set before Neutralino storage was ready

## Version 0.2.0-dev.37 - [Unreleased]

### Fixed
- OCR capture coordinates now account for Windows DPI scaling: CSS logical pixels from `getBoundingClientRect()` are multiplied by `devicePixelRatio` before being sent as physical screen coordinates to the relay

## Version 0.2.0-dev.36 - [Unreleased]

### Fixed
- Binary update from tray "Version" menu was still opening the browser download page instead of auto-downloading

### Changed
- Binary update now shows a small progress window with a download progress bar (streams the zip via .NET HttpWebRequest, reports % every 500 ms)

## Version 0.2.0-dev.35 - [Unreleased]

### Fixed
- Binary update was never triggered for relay changes since dev.29 — `binaryVersion` in update-manifest.json was not being synced from `clientBinaryVersion`; zip.js now syncs it automatically on every build

### Changed
- OCR relay now saves each captured image to `ocr_preview.png` next to the relay exe for debugging (overwritten each scan)
- Removed OCR test panel from Settings

## Version 0.2.0-dev.32 - [Unreleased]

### Added
- Continuous OCR scanning loop: the `entropiaflow.client.ocr` stream layout captures the `.area` region every second and sends recognized text back to the chrome extension via `ocr_result`

## Version 0.2.0-dev.31 - [Unreleased]

### Added
- OCR test panel in Settings: enter screen region coordinates (X/Y/W/H), click Run OCR, see the recognized text

## Version 0.2.0-dev.30 - [Unreleased]

### Changed
- Binary updates now download and install automatically instead of opening a browser download page

## Version 0.2.0-dev.29 - [Unreleased]

### Added
- OCR support via Tesseract sidecar: relay can now capture a screen region and return recognized text (`ocr_request` / `ocr_response` messages)

## Version 0.2.0-dev.28 - [Unreleased]

### Changed
- Settings window restyled to match the chrome extension design system: white cards on a light background, uppercase section titles, material-tinted Save button, and Unicode copy icons in place of the PNG glyph

## Version 0.2.0-dev.27 - [Unreleased]

### Changed
- Update check failure dialog now offers a Yes/No prompt to copy the full error message (including URL) to the clipboard
- Dev update manifest server address changed from `192.168.0.20` back to `localhost`

## Version 0.2.0-dev.26 - [Unreleased]

### Fixed
- Rolled back drag handle button; whole window is draggable again, with a 5px edge exclusion margin that cancels any ongoing drag when the cursor approaches the window border (prevents `pointerup` from being lost)

## Version 0.2.0-dev.25 - [Unreleased]

### Changed
- Update check failure dialog now includes the manifest URL that was attempted, to help diagnose misconfigured dev/prod manifest endpoints

## Version 0.2.0-dev.24 - [Unreleased]

### Fixed
- Sticky drag after releasing the mouse — replaced whole-window drag with an explicit drag-handle button that appears on hover alongside the other nav controls

## Version 0.2.0-dev.19 - [Unreleased]

### Added
- Dev Manifest URL setting in Settings page to configure auto-update server address

### Fixed
- Cancel sticky drag on double-click or right-click

## Version 0.2.0-dev.17

### Fixed
- Cancel drag when cursor is within 10px of the window border to prevent sticky drag (reverted — caused drag to stick at center)

## Version 0.2.0-dev.16

### Fixed
- Sticky drag root cause fixed: Neutralino's `setDraggableRegion` silently rejected re-registration (WeakMap guard); now correctly unsets before re-setting
- Menu no longer triggers window drag — `pointerdown` is stopped from bubbling to the drag region (CSS `--neu-non-draggable-region` is not implemented in this Neutralino version)

## Version 0.2.0-dev.15 - [Unreleased]

### Fixed
- "Advanced" tab no longer appears in the layout menu (not a real game role)
- Sticky drag fix attempt: draggable region re-evaluated after every render and on pointer release

## Version 0.2.0-dev.14 - [Unreleased]

### Added
- Layout menu items now filtered by role (layouts can belong to one, multiple, or all roles)
- Description bar at the bottom of the menu shows layout description on hover
- Favorites supported in "All" tab (independent from per-role favorites)
- Menu items use flexible sizing — no truncation, wrap to fit available width
- Menu test page (`test/menu.html`) for iterating on menu UI without running the full app
- Builtin layouts now include descriptions and role assignments

### Fixed
- Descriptions from builtin layouts now flow through the extension stream to the client menu

## Version 0.2.0-dev.13 - [Unreleased]

### Fixed
- Windows no longer close immediately after auto-update restart (kill signal is now cleared before process restarts)

## Version 0.2.0-dev.12 - [Unreleased]

### Fixed
- Menu font size increased from 11px to 13px for role tabs and layout names (more readable)
- Update dialog no longer appears twice in the same session (periodic checks now start after startup check completes)
- Window drag no longer sticks when mouse is released outside the window

## Version 0.2.0-dev.11 - [Unreleased]

### Changed
- Layout menu rendered via Mustache htmlTemplate instead of DOM-builder functions; re-renders cleanly on data updates

## Version 0.2.0-dev.1 - [Unreleased]

### Added
- Improved layout selector menu with search filter, role-based tabs, layout thumbnails, and favorites
- Role tabs populated dynamically from extension stream data
- Favorite layouts per role with star toggle (persisted in extension)
- ~~Live layout thumbnails rendered via Mustache in the menu grid~~

### Removed
- Mustache dependency — layout menu now shows layout names instead of rendered thumbnails

### Changed
- Layout menu now uses dark theme with card grid instead of simple text list

### Added
- Auto-update: checks for updates on startup and periodically, with manual check from tray menu

### Fixed
- Fix resource leaks: clear intervals and reconnect timers on window unload
- Fix WebSocket reconnect accumulation by tracking and clearing pending timeouts
- Fix overlapping poll executions with guard flags in message polling and receiveUpdates
- Fix duplicate layout action execution on re-render
- Replace forEach-async with sequential for-loop in window garbage collection

### Changed
- Reduce verbose console logging, add DEBUG flag for development
- Increase message poll interval from 100ms to 200ms

## Version 0.1.0 - 2025-07-29

### Added
- Lightweight Windows client app using Neutralino.js
- WebSocket connection to relay server for communication with chrome extension
- Multi-window support with game log reading
- Stream view rendering with layout system
- Settings window with log path configuration
- Minimize, menu, next, close button controls
- Automatic relay process launching
- Window position/size persistence and restore on relaunch
- Distribution as a zip with desktop shortcut creation
- Always-on-top window positioning within screen bounds
