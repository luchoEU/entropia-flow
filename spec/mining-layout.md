# Mining Layout Specification
**Status:** Final contract for the Miner role, radar location display, map, and finder monitoring. | **Version:** 3.2.2 | **Last modified:** 2026-11-17

## Display

- Offer one Mining layout with radar readings and a map under the Miner role on Windows and macOS.
- Place the radar header at the top of the layout without a reserved top gap. Provide an accessible drag handle to move the overlay. Dragging the map pans it.
- Display the current radar location name, `LON` and its number, and `LAT` and its number. The location name and numbers can change. Show the current finder and the latest claim details when available.
- Show `Detecting...` with an elapsed timer while initially calibrating or automatically recalibrating the radar; reset the timer for each calibration attempt. After a successful reading, show the three current texts. Show an unavailable placeholder for a value that cannot be read; do not present a stale or guessed value as current.

## Map

- Automatically select the map from the current radar location. Support Calypso, Arkadia, Cyrene, ROCKtropia, Next Island, Toulan, Monria, Arkadia Underground, Ancient Greece, ARIS, Setesh, Space, and other maps available in the installed game data. Resolve known location names to their maps; do not guess when the location is unknown or ambiguous.
- Show the selected map as a tiled image with pan and zoom controls. When zooming with the pointer, keep the map location under it fixed; keyboard-activated zoom uses the viewport center. Allow zoom up to a scale of 524,288 CSS pixels across the full map grid. Load tiles as the view changes and resize the map with its window. Fit the initial view for a map without a saved view. Remember zoom and map position independently for each map and restore them when returning to that map, including after the client restarts. While radar location detection is in progress, keep the last selected map and its view visible, indicate that the location is being detected, and hide the current-position marker until valid coordinates return. When a confirmed location cannot be matched or its map is unavailable, explain the state and do not show a previous map as current.
- Read the map images locally from the installed game data. Locate game data automatically by default. In client settings, allow a saved game-data folder override and a return to automatic discovery. Apply changes to open Mining overlays and report invalid or inaccessible folders. Do not offer folder selection in the overlay. Discover available maps and read their entries from the game archives, including their custom encryption and compression. Do not require a pre-extracted map or bundle game assets with the client.
- In client settings, show the full discovered game-data folder path while automatic discovery is enabled, and distinguish it from a saved folder override. Refresh the displayed path when discovery changes; if no usable folder is found, show that it is unavailable rather than presenting a guessed path as detected. Showing the path does not save an override.
- Support the game data location on Windows and on macOS when the Windows installation is accessible through a mounted drive. Distinguish a game-data folder that cannot be found or read from a map that is missing or cannot be read in the available archives. Identify the relevant folder or map in the message when known, and direct the user to client settings when the folder needs attention. Retry an unavailable map automatically when the radar location name changes; do not show a Retry button. Keep archive access read-only and keep tile requests local.
- Provide an icon button with an accessible label to center the map on the current radar location without changing zoom. Disable it when the current coordinates are unavailable or outside the selected map. Remember the resulting position as that map’s saved view.
- Preserve tile orientation and placement. Show a `+` at the current radar coordinates on every selected map: one x64 tile represents 4,096 LON and 4,096 LAT, with `(0, 0)` at the full tile grid’s lower-left corner. Update the marker as readings change and keep it aligned during pan, zoom, and resize. Hide it when readings are unavailable or outside the available map.
- Show a circle centered on the current location, with an editable radius defaulting to 50 meters. Scale and position it using the map coordinates, and keep it aligned during movement, pan, zoom, and resize. Hide the live circle while a probe is in progress and show it again when the probe finishes.
- Show the radius as read-only text with a pencil button to its right on hover. Activating the pencil opens an input with a check button to its right; activating the check or pressing Enter accepts a valid radius and returns to read-only text. Make the pencil available to keyboard users on focus as well as on hover. Keep the current radius when the input is invalid.
- When a probe is sent, retain a history circle at the most recently valid location on the corresponding map, using the radius selected at that moment. Keep history circles fixed as the player moves and during pan, zoom, and resize; show them only on their associated map. Keep the history for the active Mining session. If a valid location or map is unavailable, do not invent a history position.
- The shared conversion is based on supplied ARIS and Calypso calibration points. Treat it as approximate on maps not checked in-game.

## Recognition

- Locate the full circular radar boundary and its location and coordinate text regions automatically on initial calibration, even when markings divide the green interior. Validate candidates using the centered location and labeled coordinates; reject scenery and unresolved ambiguity. Read location names centered over the radar, combining nearby, aligned OCR fragments. Support names wider than the radar interior and names near display edges; reject off-center, clipped or ambiguous text. Use visual geometry and bounded OCR; do not OCR the entire screen or game window.
- During calibration, identify `LON` and `LAT` and determine the numeric region for each. Accept labels immediately followed by digits or separated by whitespace. Reject malformed labels, missing numbers, and conflicting readings.
- While the layout is active, start readings at a 500 ms cadence, measured from the start of each reading. Do not overlap readings; if a reading takes longer than 500 ms, start the next as soon as it finishes.
- Capture one bounded frame per reading and verify the radar geometry in that frame and after OCR. On Windows and macOS, use local RapidOCR for calibration and three separate invocations for each normal reading: one for the location name and one for each calibrated numeric coordinate region. Do not reread `LON` or `LAT` during normal readings; display each label with its recognized number. Supply the OCR runtime and models locally for each supported platform and architecture; report a useful error if they cannot run.
- Validate the location and numeric coordinates; reject incomplete or ambiguous results. If a read fails or radar geometry no longer matches, invalidate the affected readings and recalibrate automatically. Retry when the radar becomes visible.
- Handle movement, window changes, incomplete calibration or reading captures, missing or obscured radar, ambiguous detection across displays, and OCR failures without reporting unrelated text as a valid reading. Stop capture and recognition when the layout closes.
- Use local screen capture and OCR on each platform, providing the required platform support. Do not fall back to Tesseract for Mining recognition, send game input, or require network OCR.

## Finder and claims

- Locate the visible finder window automatically on Windows. Read its finder name, including any suffix, and update it when the finder changes. Treat the supplied `TerraMaster 5 (L)` as an example, not a fixed name.
- When the finder reports a claim, read the displayed depth, resource type, and estimated size, including its numeric class when shown. Preserve the displayed units and identify incomplete or unreadable fields as unavailable; do not invent values or report a previous claim as current.
- Detect the transition into `Sending probe...` without OCR. Observe the calibrated finder status area independently of slower OCR and radar reads, with a target sampling interval of at most 200 ms. Use visual evidence that distinguishes the probe state from idle, claim, missing, obscured, and changed windows; a cleared second line alone is not sufficient evidence.
- Emit one probe event per observed transition, with a timestamp or observation interval that reflects the actual samples. Do not invent an exact onset time between samples or generate duplicate events while the state remains visible. Do not infer a probe event from the initial screen or when the finder disappears or moves.
- Reacquire the finder after movement, resizing, occlusion, or a window change. Reject ambiguous candidates and suspend readings and events until the window is reliably identified. Stop observation and release resources when the layout closes. Do not send game input or use network OCR.
- Expose the current finder, probe events, and claim readings to the Mining layout independently of radar and map updates. Do not block the 200 ms observation loop while recognizing names or claim details.

## Diagnostics

- Save local diagnostics for calibration and reading attempts, including captured screenshots, detected regions, raw OCR output, recognized values, stage, timing and errors. Keep the latest attempt and latest failure for calibration and reading separately in the client diagnostics directory; annotate screenshots with detected regions. Saving diagnostics must not change recognition or add controls or text to the layout. Screenshots may contain other visible screen content.

- Record and annotate each radar candidate, including its bounds and detection measurements, when calibration is ambiguous. Use this evidence to distinguish candidates only when reliable; reject unresolved ambiguity.

- Keep a bounded local history of the last five calibration attempts, recording start time, elapsed milliseconds, and success or failure for each attempt. Preserve the history across client restarts.

## Validation

- Test finder identification and changes, claim depth/type/size extraction, unreadable values, non-OCR probe detection and event deduplication, missing or moved windows, and recovery. Measure actual capture intervals, latency, and missed transitions under sustained OCR load on Windows; do not claim 200 ms precision when the screen or runtime cannot supply it.
- Test the default and edited radius, hover and keyboard access to the pencil, check and Enter confirmation, invalid input, live-circle visibility during and after a probe, history-circle placement and fixed radius, unavailable positions, map changes, and alignment while moving, panning, zooming, and resizing.
- Test full-boundary detection with divided radar interiors, scenery candidates, and the captured ARIS example; reject false candidates. Test detection and reading of changing location names and coordinates, including labels with and without spaces, and reject ambiguous or malformed readings. Verify candidate diagnostics and rejection of unresolved radar ambiguity.
- Test RapidOCR calibration and three separate bounded OCR calls on Windows and macOS, including local runtime and model availability, numeric-only coordinate regions after calibration, 500 ms start cadence without overlapping slow reads, automatic recalibration after movement or invalid reads, recovery when the radar returns, and cleanup on close. Verify the captured ARIS and Elevex Station examples on macOS.
- Test authenticated relay ownership, calibration and recovery, and Miner role selection, layout availability, display through the client renderer, refresh, and cleanup in new, existing and cloned client choosers. Verify Windows capture, detection, and recognition at supported scales and resolutions in the game.

- Verify the marker against the supplied ARIS and Calypso points and additional in-game locations, including updates, pan, zoom, resize, invalid readings, and multiple maps.
- Test map discovery, radar-driven map selection and changes, location detection with the last map retained, unknown and ambiguous locations, distinct missing or inaccessible folder and unavailable map messages, unavailable maps and automatic retry on a radar location name change, automatic discovery and its displayed full path, unavailable discovery, settings overrides and reset, changes in open overlays, archive decoding and integrity checks, tile selection and placement, independent saved zoom and position for each map across map changes and client restarts, the center-on-location button and its unavailable state, the maximum zoom, cursor-anchored zoom on tiles and empty areas, keyboard zoom, pan, resize, and the combined Mining layout on both clients. Verify overlay dragging, map panning, and map controls. Verify orientation and placement using game map references.

## Related specs

- [Roles](roles.md)
- [Standalone Windows client](standalone-client.md)
- [macOS development client](macos-development-client.md)
- [Windows skill scanner](client-skill-scanner.md)
