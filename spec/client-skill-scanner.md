# Windows Skill Scanner Specification
**Status:** Final behavior contract for automated skill extraction data scanning in the Windows client. | **Version:** 7.0.8 | **Last modified:** 2026-11-11

## Layouts

- Offer Skill Scanner as a separate Windows client layout for calibration, scanning, progress, and CSV export. The layout catalog includes Scanner and Skill Scanner in Tools so standard and custom choosers can list and open them.
- Show Skill Scanner controls directly, without the “Skill extraction scan” expandable heading or introductory instructions. Retain the instructions needed for the active calibration step and the scan status.
- Keep the existing Scanner layout for general OCR and its resizable capture rectangle. It does not embed the Skill Scanner controls. Both layouts can be opened independently.

## Layout and resizing

- The Scanner layout uses reflow resizing. Text and controls retain their normal size as the window is resized.
- Keep the Skill Scanner controls within their viewport and accessible at supported window sizes. When their content exceeds the available space, allow it to scroll within the viewport.
- Preserve the Skill Scanner panel's scroll position during calibration updates and redraws, subject to the available scroll range. User scrolling remains responsive as feedback changes.
- The scanning rectangle expands and contracts with the space remaining in the resized viewport. OCR captures the rectangle's current bounds.
- Scanner and Skill Scanner controls, including overlay minimize and close controls, respond to mouse clicks. Interacting with a control does not begin a window drag; the remaining drag area continues to move the overlay.
- Minimize Skill Scanner to the same icon-sized square as other overlays. Restoring it returns to its previous size. When restored, dragging its non-interactive background moves the window; buttons and other controls remain clickable.

## Scan

- The Skill Scanner layout owns the detection and scanning sequence. A cloned user layout can change that sequence without rebuilding the client or relay.
- The relay provides authenticated, guarded primitives for screen capture, pixel sampling, OCR, window and overlay checks, input, and diagnostics. Grid and panel detection rules and scan sequencing belong to the layout.
- OCR reads the requested area. The layout can request a Tesseract reading when it needs a second opinion.
- The client exposes these primitives to the layout without exposing relay credentials. Cancel pending work and restore overlays when the layout closes or disconnects.
- Store the scanner workflow with the layout definition so it survives cloning, import, and export. Run it in the layout JavaScript sandbox with bounded execution and only the supplied primitives.
- The workflow returns its next primitive, arguments, and serializable state. The client supplies its result on the next step. A workflow may handle an operation failure to retry or clean up; otherwise stop. Always stop on cancellation or an unknown primitive.
- Relay input primitives independently verify the current window, allowed targets, and protected area. A layout cannot authorize a click by supplying coordinates alone.
- A click includes pointer movement. Before clicking or scrolling, the relay checks a recent pixel sample against the target; it rejects protected or changed targets.
- A panel click can limit its safety OCR to a verified region containing the panel and target.
- The layout controls delays and decides what to recheck after a pointer interruption. Resuming input requires Continue and a fresh target check.
- Bind each primitive session to its authenticated overlay. Keep other overlays hidden for the session and restore them when it ends or disconnects. Limit capture and OCR to the game window.
- The Skill Scanner offers a user-started skill scan. The user opens the game's Skills & Professions window on page 1, with all categories and the desired sort order selected.
- Automatically detect the grid, row positions, scrollbar, pagination controls, extraction button, panel title and close button, upper-left increment arrow, displayed extraction value, and protected Confirm area at the current game window and scale. Start with the extraction panel closed. Detect the grid first, then safely open an extractable skill's panel to detect its controls, and close it afterward.
- Locate the grid and extraction panel from separate captures when they overlap. Locate their visual boundaries before OCR. If the panel extends beyond the screen, use the screen edge for the crop only when its visible borders and required controls can be verified. Read only the regions needed to identify text and controls; reject uncertain results.
- If a scrolled row covers the Skill Name header, locate its column from the category selector and aligned Rank and Points headers.
- Identify the extraction buttons as a pair of similarly sized, nearly square controls and verify their surrounding window border before choosing between candidates.
- When several panel borders are visible, use the uniquely matching panel covering the extraction button and verify its contents before accepting it.
- If an extraction panel is already open, use the last detection only after verifying the current window, panel text and close control. Close it and verify the closed state before detecting the grid.
- Verify the grid crop spans the full window, including the skill names and points, before OCR. Check for a full-width border when a partial edge begins inside the window, including when the window touches the screen edge.
- Combine neighboring digit boxes on the same extraction-value row when their spacing matches the digit controls; reject separate or ambiguous values.
- If OCR misses the extraction value, locate it from aligned up arrows, digit glyphs, and down arrows. Reject multiple possible rows.
- Verify that the extraction panel is closed using a stable grid boundary when the panel overlaps the grid, rather than changing game scenery.
- Detect a fully visible skill window when its border is faint or interrupted, using independent visual evidence to verify its bounds. Reject ambiguous bounds.
- If the selected row cannot be extracted, safely select a verified extractable skill before opening the extraction panel. If its detail remains blank after selection, recheck the target and retry once. Save the selection click, post-click image, and recognized text in diagnostics. Do not require a particular row to be selected before detection.
- If detection's extraction panel does not open, recheck the selected skill and enabled button, then retry once. Allow up to four pixels of visual border variation. Stop if a check fails.
- Record the receiving and foreground windows for each detection extraction click.
- Protect the Confirm area within the extraction panel, including a safety margin. Keep the increment arrow outside that area and reject ambiguous or overlapping targets.
- Save the last successful detection and restore it when the scanner or client restarts. Before each scan, quickly verify the current game window, scale, page, and detected control positions without sending game input. If verification fails or is uncertain, require automatic detection again before scanning.
- Restrict scrollbar detection to the skill window and verify its track. Reject ambiguous candidates; ignore game background outside the window.
- During detection and scanning, keep other Entropia Flow overlays hidden through the authenticated relay. Hide the Skill Scanner only when it overlaps a screenshot region or click target; restore its prior visibility after that action. Wait for hiding to be confirmed before capturing or clicking, and do not require game focus.
- Restore each overlay's previous visibility when detection or scanning ends, is canceled, fails, or loses the relay connection. Handle overlays opening or disconnecting during either operation and report failures; do not identify overlays by native process ID or window title. Stop safely if hiding or restoration fails or the game window changes.
- Use packaged RapidOCR locally for skill detection and scanning, including text coordinates for detection. Enlarge the detection capture to double width and height. Retry missing or uncertain text and numeric reads with packaged Tesseract, including cropped extraction controls during detection. Prefer a valid, unambiguous RapidOCR reading when the engines disagree; use Tesseract when RapidOCR has no valid reading. Stop if the result remains unclear. Report malformed or unavailable OCR output as an OCR error.
- Match the Skill Name and Points headers with a small edit-distance tolerance and allow a trailing sort-arrow artifact. Require adjacent headers and grid evidence; reject ambiguous candidates without initiating input.
- Locate the boundary between skill names and ranks using the Rank header when available, or a uniquely supported column divider and aligned row text when OCR misses the header. Reject ambiguous boundaries without sending input.
- Identify skill rows from aligned names and point values within the grid, accepting integers and decimals. Ignore OCR outside the grid and artifacts in the icon area. Derive spacing from multiple rows and include every visible position, including an unnamed first row that may contain a skill on another page. Reject ambiguous geometry.
- Preserve small, dim digits when preparing point values for OCR; verify reading the saved single-digit capture.
- Use a local catalog of known skill and attribute names to correct OCR and check the extraction panel, including space-mining skills and long names within the layout execution limit. Accept only an unambiguous match; stop and save a diagnostic for unknown or ambiguous names.
- Check the name image for a blank row, ignoring horizontal line artifacts while preserving faint text. Skip a confirmed unnamed row without requiring points OCR; keep its position available on other pages.
- Capture the full height of point values without clipping digits or including adjacent rows. Reconcile overlapping OCR text boxes before reading points; do not join duplicate text. Prefer a clear RapidOCR reading and retry uncertainty with Tesseract. Stop and save the image and candidates if the result remains unclear.
- Read the page indicator from its captured image without discarding dim colored text. If the first OCR read fails, retry with contrast-preserving preprocessing; accept only an unambiguous page and total, and stop if the result remains unclear.
- During scanning, process every calibrated row position on every page. Stop with an actionable error when a name or a named skill's points cannot be read reliably rather than treating an unreadable named skill as empty.
- If a digit read fails, retry the full displayed value and check already read digits before using it.
- Detect the close control and light or green extraction digits from aligned visual features when OCR misses them. Exclude explanatory text outside the digit row. Treat overlapping OCR readings of one value as one candidate; reject distinct or ambiguous candidates.
- Save the captured game-window image and an annotated image showing the detected regions and control labels to the diagnostics folder rather than displaying either image in the layout. Show detection status and saved paths. Start the layout-controlled detection and scan when the user selects Detect and scan. Require a new detection when the game window no longer matches. Never click Confirm during detection or scanning.
- Before enabling a scan, cross-check the grid, rows, navigation and extraction controls against their respective captures. Verify click targets are in the right places and outside the protected Confirm area. If checks disagree or a control is unclear, report the problem and do not allow scanning. Verification sends no game input.
- When detection is ambiguous or incomplete, identify the affected controls and do not permit a scan. Keep the existing input guards and screen-state checks active. Manual calibration is not offered.
- Start scanning without a focus prompt or five-second delay. Send screen mouse input only while the detected game window remains visible, at the calibrated bounds, and unobstructed at each target. Hold each click for 100 milliseconds so the game can register it, then release it. Stop with a clear error if the game window changes, a target is covered, or the game does not respond as expected.
- If the scanner overlay is not connected, wait for its authenticated identity and offer retry after failure or cancellation. Keep detection controls usable and avoid repeated punctuation in errors.
- During automatic detection, show the current stage: locating the game, hiding overlays, capturing the screen, restoring overlays, reading text, locating controls, and saving diagnostics. Update only when the stage begins; show elapsed time without estimating completion. Show Stop only during detection or scanning. Report success, cancellation, or the failing stage.
- Show “Connecting to relay...” while connecting to the relay.
- For every row on pages 1 through 7, read its name and points and select it. If the right-hand extraction button is disabled, record an empty maximum. If enabled, open the panel and locate the upper arrow of the current leftmost digit, including when the number of digits changes. Click it at most ten times, waiting for and reading the value after each click. Stop early if the value is unchanged; otherwise record the value after the tenth click. Stop with a diagnostic if the button, arrow, response, or value is unclear. Wait for the interface to respond before reading or advancing.
- After selecting a row, verify its name in the detail area before opening extraction. If selection remains unchanged, recheck the game and target, then retry the row click once. Stop with a clear error if selection still does not match. Ask the user to move any overlay covering the click target.
- Before each extraction click, wait for the selected skill and enabled button to be stable and verify the game and target. Allow the game to register pointer movement before clicking, and recheck the target. Move the pointer to a verified neutral point afterward so the tooltip does not obscure the scan. Wait for the matching panel, allowing OCR to finish independently of the game-response timeout. If it does not appear, recheck and retry once. Stop with a diagnostic if it still does not appear or a check fails. Keep cancellation and safety checks active.
- Close the extraction panel after reading each maximum and verify it is closed before selecting another row, scrolling, or changing page. Stop safely if the panel does not close or its close control is unclear. Also attempt to close it when detection or scanning ends, unless doing so would be unsafe.
- After scanning visible rows, scroll until those rows are out of view or the scrollbar reaches the bottom. Track partially visible and overlapping rows so none are skipped or recorded twice. After changing pages, verify the page and scroll to its top before reading. Stop after page 7.
- Never activate the extraction confirmation button. Stop input immediately on user request, a changed or obstructed game window, invalid calibration, unexpected screen state, or a failed read that cannot be resolved safely. Report the reason and retain completed results.
- If the pointer moves, pause input and offer Continue. Keep completed results and resume from the interrupted row after verifying the game window, current page, and click targets. If verification fails, stop with a clear error. Stop remains available while paused.
- Show the current scan step, page, progress, status, and elapsed time. After hiding and restoring overlays, show the active scan step while its work continues. Distinguish page and scrollbar checks, each visible row's name and points, skill verification, selection, panel opening and waiting, increments, maximum reads and fallback, scrolling, and page changes. Include row or skill and counts where applicable. Update the time each second and keep the final time visible. Replace results only when a new scan starts.

## Diagnostics

- Save a diagnostic for every automatic detection attempt without a diagnostic checkbox. Record failures before the relay request locally, including the connection stage and a safe reason. Record the extraction button coordinates and the last capture after opening is attempted.
- Record the scanner client's detection-request, result-received, calibration-saved, and scan-start stages locally so a stalled handoff can be identified. Allow the relay's full detection timeout before closing the request.
- Record scan acceptance, live step and page, and any startup or scan error locally while scanning.
- Accept the validated panel-close region in the detection result when the extraction panel and grid use separate captures.
- When the overlay cannot connect, record the last connection step and a safe failure category without saving credentials. Show an actionable error and allow retry.
- Save the captured game-window image, an annotated detection image on successful detection, OCR text and coordinates, detected header candidates, and the detection outcome and rejection reasons locally in the platform-specific diagnostics directory defined by the [common desktop client specification](client-common.md#storage-and-diagnostics-locations). Generate the annotated image from the same detected regions used to validate the scan controls. Replace the previous diagnostic on the next diagnostic attempt.
- Record detection OCR timings for image resizing, PNG encoding, model loading, and text recognition, including fallback. Distinguish unavailable timings from zero.
- Package the RapidOCR and Tesseract runtimes, dependencies, and models needed by the skill scanner for offline use. Report missing or failed runtime components clearly; do not download them during a scan.
- Save a separate diagnostic for every scan with its outcome, failing stage, page, row, click position, receiving and foreground windows around each selection and extraction attempt, and relevant image, OCR candidates, and errors when known. On failure, save the game-window image after selection and after each extraction attempt. Replace the previous scan diagnostic without overwriting calibration diagnostics.
- Show the saved location or an actionable save error in the Skill Scanner. Keep diagnostics local. A diagnostic save failure does not change scan safety or discard completed results.

## Results

- Do not display the skill results table. Retain completed results with skill name, skill points, and maximum extraction value; distinguish unreadable values from valid zero values.
- Automatically save a CSV when a scan ends, including on cancellation or failure, with completed rows and correct escaping. Write the header even when no rows were completed. Show the saved path with consistent Windows separators. Do not show a manual Export CSV button. Show an actionable error if saving fails and retain the results for recovery.

## Validation

- Test layout workflow execution, primitive access, cancellation, and cloning, import, and export of the workflow.
- Test scan sequencing, progress after overlay restoration, scrolling past scanned rows or to the bottom without omissions or duplicates, page limit, elapsed time, pointer pause and safe continuation, cancellation while paused, OCR parsing, and automatic CSV saving. Test full-height point captures and incomplete reads against saved captures. Test maximum detection when the value stops changing, the ten-click limit, and leftmost arrow selection for changing digit counts, including four digits. Test page-indicator OCR against the saved dim capture and ambiguous reads.
- Test restoring detection across scanner and client restarts, quick verification before every scan, and safe rejection of moved, resized, changed, or ambiguous game controls without sending input.
- Test Scanner reflow at different viewport sizes, access to the scan controls, and capture bounds after resizing.
- Test Skill Scanner minimization, restored size, background dragging, control clicks, and overlay minimize and close controls.
- Test detection stage ordering and feedback, elapsed time, double-size RapidOCR, Tesseract fallback for text and numeric reads, RapidOCR priority on conflicts, retry after identification failure, pre-request diagnostic saving, error punctuation, and cancellation. Test extraction-value detection against the saved capture.
- Test automatic detection at different window sizes and scales, ambiguous and missing controls, independent verification and scan gating, diagnostic capture saving, and cancellation. Verify Stop appears only while detection or scanning is active. Run complete local detection against the saved Windows capture and its recorded OCR, verifying a missing Rank header, the column boundary, icon artifacts, unnamed first row position, subsequent page row positions, extraction controls, and protected Confirm area. Verify detection against the actual Windows game before considering it validated.
- Test the latest diagnostic capture with its faint window border, along with ambiguous borders and existing captures.
- Test overlay hiding and restoration throughout detection and scanning, including an overlapping or non-overlapping Skill Scanner, success, failure, cancellation, and overlays already hidden. Verify detection works without game focus, rejects a changed game window, and does not send input to another window.
- Test relay-coordinated hiding and acknowledgments for multiple overlays, disconnects, timeouts, concurrent openings, failures, cancellation, and restoration.
- Test header recognition with scaled and imperfect OCR, including “Polnts”, trailing sort-arrow artifacts, missing headers, and multiple plausible candidates. Test full detection against the saved capture and recorded OCR. Test integer and decimal point values, blank entries before the first skill, and ambiguous row spacing. Test extraction values containing both light-colored and green digits.
- Test scrollbar detection against the saved capture, including scrollbar-like game background outside the skill window and ambiguous tracks.
- Test cropped detection OCR and panel-scoped Confirm protection against saved captures, including touching or clipped panel edges, a grid button below the panel, arrow rendering artifacts, and ambiguous boundaries. Retry an incomplete page indicator and reject unclear results.
- Test detection and scanning when the extraction panel covers the grid: use separate captures, close the panel between rows, and reject uncertain opening or closing without clicking Confirm. Verify cleanup on cancellation and failure.
- Test coordinate OCR with the packaged RapidOCR and Tesseract runtimes, and reject malformed output with an actionable error.
- Test game-window identification and actionable calibration errors, including unrelated windows and a changing game window, and test window identity, visibility, bounds, and target obstruction checks before scan input without a focus prompt.
- Test extraction-button readiness, delayed OCR, retry, and per-attempt click and image diagnostics. Test detection and scan diagnostics, including captured images, OCR candidates and errors, separate replacement, and save failures. Test unnamed-row skipping without points OCR and preserve its position on later pages. Test annotated region geometry and labels, OCR coordinates, and candidate explanations.
- Test that Skill Scanner controls are directly visible without an expandable heading or introductory instructions, while active calibration prompts remain available.
- Test that calibration feedback and Scanner redraws preserve the panel's scroll position without blocking later user scrolling.
- Test independent selection and operation of both layouts and ensure the general Scanner retains its OCR behavior.
- Test that the Windows layout catalog includes both scanners in Tools and that a standard or custom chooser can open them.
- Verify on Windows with the game that generated input is accepted, calibration works at the user's resolution and scaling, values are read accurately, all rows on the first seven pages are included, and confirmation is never activated. Report unsupported input or unreliable recognition rather than claiming a complete scan.

## Related specs

- [Common desktop client](client-common.md)
- [Standalone Windows client](standalone-client.md)
