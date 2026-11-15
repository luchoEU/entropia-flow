# Mining Layout Specification
**Status:** Final contract for the Miner role, radar location display, and map. | **Version:** 3.0.0 | **Last modified:** 2026-11-15

## Display

- Offer one Mining layout with radar readings and a map under the Miner role on Windows and macOS.
- Place the radar header at the top of the layout without a reserved top gap. Provide an accessible drag handle to move the overlay. Dragging the map pans it.
- Display only the three current radar texts: location name, `LON` and its number, and `LAT` and its number. The location name and numbers can change.
- Show `Detecting...` with an elapsed timer while initially calibrating or automatically recalibrating the radar; reset the timer for each calibration attempt. After a successful reading, show the three current texts. Show an unavailable placeholder for a value that cannot be read; do not present a stale or guessed value as current.

## Map

- Automatically select the map from the current radar location. Support Calypso, Arkadia, Cyrene, ROCKtropia, Next Island, Toulan, Monria, Arkadia Underground, Ancient Greece, ARIS, Setesh, Space, and other maps available in the installed game data. Resolve known location names to their maps; do not guess when the location is unknown or ambiguous.
- Show the selected map as a tiled image with pan and zoom controls. When zooming with the pointer, keep the map location under it fixed; keyboard-activated zoom uses the viewport center. Load tiles as the view changes, fit the initial view, and resize the map with its window. When the location cannot be matched or its map is unavailable, explain the state and do not show a previous map as current.
- Read the map images locally from the installed game data. Locate game data automatically by default. In client settings, allow a saved game-data folder override and a return to automatic discovery. Apply changes to open Mining overlays and report invalid or inaccessible folders. Do not offer folder selection in the overlay. Discover available maps and read their entries from the game archives, including their custom encryption and compression. Do not require a pre-extracted map or bundle game assets with the client.
- Support the game data location on Windows and on macOS when the Windows installation is accessible through a mounted drive. Show a useful unavailable state if the installation, archives, or tiles cannot be read; allow retry after the location becomes available. Keep archive access read-only and keep tile requests local.
- Preserve tile orientation and placement. Show a `+` at the current radar coordinates on every selected map: one x64 tile represents 4,096 LON and 4,096 LAT, with `(0, 0)` at the full tile grid’s lower-left corner. Update the marker as readings change and keep it aligned during pan, zoom, and resize. Hide it when readings are unavailable or outside the available map.
- The shared conversion is based on supplied ARIS and Calypso calibration points. Treat it as approximate on maps not checked in-game.

## Recognition

- Locate the full circular radar boundary and its location and coordinate text regions automatically on initial calibration, even when markings divide the green interior. Validate candidates using the centered location and labeled coordinates; reject scenery and unresolved ambiguity. Read location names centered over the radar, combining nearby, aligned OCR fragments. Support names wider than the radar interior and names near display edges; reject off-center, clipped or ambiguous text. Use visual geometry and bounded OCR; do not OCR the entire screen or game window.
- During calibration, identify `LON` and `LAT` and determine the numeric region for each. Accept labels immediately followed by digits or separated by whitespace. Reject malformed labels, missing numbers, and conflicting readings.
- While the layout is active, start readings at a 500 ms cadence, measured from the start of each reading. Do not overlap readings; if a reading takes longer than 500 ms, start the next as soon as it finishes.
- Capture one bounded frame per reading and verify the radar geometry in that frame and after OCR. On Windows, use three separate local RapidOCR invocations: one for the location name and one for each calibrated numeric coordinate region. Do not reread `LON` or `LAT` during normal readings; display each label with its recognized number. Package the OCR runtime and models locally.
- Validate the location and numeric coordinates; reject incomplete or ambiguous results. If a read fails or radar geometry no longer matches, invalidate the affected readings and recalibrate automatically. Retry when the radar becomes visible.
- Handle movement, window changes, incomplete calibration or reading captures, missing or obscured radar, ambiguous detection across displays, and OCR failures without reporting unrelated text as a valid reading. Stop capture and recognition when the layout closes.
- Use local screen capture and OCR on each platform, providing the required platform support. Do not send game input or require network OCR.

## Diagnostics

- Save local diagnostics for calibration and reading attempts, including captured screenshots, detected regions, raw OCR output, recognized values, stage, timing and errors. Keep the latest attempt and latest failure for calibration and reading separately in the client diagnostics directory; annotate screenshots with detected regions. Saving diagnostics must not change recognition or add controls or text to the layout. Screenshots may contain other visible screen content.

- Record and annotate each radar candidate, including its bounds and detection measurements, when calibration is ambiguous. Use this evidence to distinguish candidates only when reliable; reject unresolved ambiguity.

- Keep a bounded local history of the last five calibration attempts, recording start time, elapsed milliseconds, and success or failure for each attempt. Preserve the history across client restarts.

## Validation

- Test full-boundary detection with divided radar interiors, scenery candidates, and the captured ARIS example; reject false candidates. Test detection and reading of changing location names and coordinates, including labels with and without spaces, and reject ambiguous or malformed readings. Verify candidate diagnostics and rejection of unresolved radar ambiguity.
- Test three separate bounded OCR calls and numeric-only coordinate regions after calibration, 500 ms start cadence without overlapping slow reads, automatic recalibration after movement or invalid reads, recovery when the radar returns, and cleanup on close.
- Test authenticated relay ownership, calibration and recovery, and Miner role selection, layout availability, display through the client renderer, refresh, and cleanup in new, existing and cloned client choosers. Verify Windows capture, detection, and recognition at supported scales and resolutions in the game.

- Verify the marker against the supplied ARIS and Calypso points and additional in-game locations, including updates, pan, zoom, resize, invalid readings, and multiple maps.
- Test map discovery, radar-driven map selection and changes, unknown and ambiguous locations, missing maps and recovery, automatic discovery, settings overrides and reset, changes in open overlays, archive decoding and integrity checks, tile selection and placement, cursor-anchored zoom on tiles and empty areas, keyboard zoom, pan, resize, and the combined Mining layout on both clients. Verify overlay dragging, map panning, and map controls. Verify orientation and placement using game map references.

## Related specs

- [Roles](roles.md)
- [Standalone Windows client](standalone-client.md)
- [macOS development client](macos-development-client.md)
- [Windows skill scanner](client-skill-scanner.md)
