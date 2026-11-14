# Mining Layout Specification
**Status:** Final contract for the Miner role, radar location display, and map. | **Version:** 1.6.0 | **Last modified:** 2026-11-14

## Display

- Offer a Mining layout under a Miner role in the Windows and macOS client layout choosers.
- Display only the three current radar texts: location name, `LON` and its number, and `LAT` and its number. The location name and numbers can change.
- Show `Detecting...` while initially calibrating or automatically recalibrating the radar. After a successful reading, show the three current texts. Show an unavailable placeholder for a value that cannot be read; do not present a stale or guessed value as current.

## Map layout

- Offer a separate Map layout under the Miner role in the Windows and macOS client layout choosers. Keep the Mining radar layout available.
- Display the Calypso map as a tiled image with pan and zoom controls. Load the appropriate image tiles as the view changes and fit the initial view to the available map. Resize the map with its window.
- Read the map images locally from the installed game data. Locate the game data automatically where possible and allow the user to select its location when necessary. Read the Calypso map entries from the game’s `territories_calypsosystem_*.pak` archives, including their custom encryption and compression. Do not require a pre-extracted map or bundle game assets with the client.
- Support the game data location on Windows and on macOS when the Windows installation is accessible through a mounted drive. Show a useful unavailable state if the installation, archives, or tiles cannot be read; allow retry after the location becomes available. Keep archive access read-only and keep tile requests local.
- Preserve the map’s tile orientation and placement. Do not show a player marker or claim a mapping to in-game coordinates until the conversion has been verified against known locations.

## Recognition

- Locate the radar and its location and coordinate text regions automatically on initial calibration. Read location names centered over the radar, combining nearby, aligned OCR fragments. Support names wider than the radar interior and names near display edges; reject off-center, clipped or ambiguous text. Use visual geometry and bounded OCR; do not OCR the entire screen or game window.
- While the layout is active, read the three text regions from one bounded frame. Verify the radar interior against its calibrated geometry in that frame and after OCR. Accept a location name as text and require labeled numeric longitude and latitude readings.
- Use one RapidOCR invocation per reading across the three calibrated text regions on both Windows and macOS. Package or otherwise provide its platform runtime and models locally. Validate the location and labeled numeric coordinates; reject incomplete or ambiguous results. If a read fails or the calibrated radar geometry no longer matches, invalidate the affected readings and automatically locate and calibrate the radar again. Retry without user intervention when the radar becomes visible.
- Handle movement, window changes, incomplete calibration or reading captures, missing or obscured radar, ambiguous detection across displays, and OCR failures without reporting unrelated text as a valid reading. Stop capture and recognition when the layout closes.
- Use local screen capture and OCR on each platform, providing the required platform support. Do not send game input or require network OCR.

## Diagnostics

- Save local diagnostics for calibration and reading attempts, including captured screenshots, detected regions, raw OCR output, recognized values, stage, timing and errors. Keep the latest attempt and latest failure for calibration and reading separately in the client diagnostics directory; annotate screenshots with detected regions. Saving diagnostics must not change recognition or add controls or text to the layout. Screenshots may contain other visible screen content.

- Keep a bounded local history of the last five calibration attempts, recording start time, elapsed milliseconds, and success or failure for each attempt. Preserve the history across client restarts.

## Validation

- Test detection and reading of changing location names and coordinates, including the supplied radar example, and reject ambiguous or malformed readings.
- Test bounded region OCR after calibration, automatic recalibration after movement or invalid reads, recovery when the radar returns, and cleanup on close.
- Test authenticated relay ownership, calibration and recovery, and Miner role selection, layout availability, display through the client renderer, refresh, and cleanup in new, existing and cloned client choosers. Verify capture, detection, and recognition on both platforms at supported scales and resolutions, including the Windows game.


- Test archive decoding and integrity checks, tile selection and placement, pan and zoom, resize, missing data and recovery, and Miner Map layout selection on both clients. Verify orientation and placement using game map references.

## Related specs

- [Roles](roles.md)
- [Standalone Windows client](standalone-client.md)
- [macOS development client](macos-development-client.md)
- [Windows skill scanner](client-skill-scanner.md)
