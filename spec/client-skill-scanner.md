# Windows Skill Scanner Specification
**Status:** Final behavior contract for automated skill extraction data scanning in the Windows client. | **Version:** 5.9.0 | **Last modified:** 2026-11-08

## Layouts

- Offer Skill Scanner as a separate selectable Windows client layout for calibration, scanning, progress, and CSV export. It does not require the general Scanner layout or its capture rectangle.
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

- The Skill Scanner offers a user-started skill scan. The user opens the game's Skills & Professions window on page 1, with all categories and the desired sort order selected.
- Automatically detect the grid, row positions, scrollbar, pagination controls, extraction button, panel title, upper-left increment arrow, displayed extraction value, and protected Confirm area from the current game window and screen scaling. The user opens the extraction panel before detection.
- For automatic detection, ask every Entropia Flow overlay through the authenticated relay to hide. Wait for the overlays to confirm they are hidden, then capture the identified game window's screen area without requiring game focus. Do not capture if an overlay cannot be hidden or the game window changes.
- Restore each overlay's previous visibility after capture, cancellation, failure, or loss of the relay connection. Handle overlays opening or disconnecting during capture and report failures; do not identify overlays by native process ID or window title.
- Run detection OCR once with the captured image enlarged to double width and height; do not run an original-size pass. Obtain OCR text with coordinates using the packaged Tesseract installation, including when optional Tesseract configuration files are absent. Report malformed or unavailable coordinate output as an OCR error instead of an unidentified header.
- Recognize the skill name header across supported UI scales and ordinary OCR variations, using nearby grid and header evidence to disambiguate candidates. If it cannot be identified confidently, explain the failure without initiating game input.
- Recognize OCR header text matching `S*ll Name` as a skill-name candidate, including “Shall Name” and “Sidll Name”; allow a trailing OCR artifact from the sort arrow, such as “Skill Name 1”. Require adjacent Points and grid evidence to identify a unique match; reject ambiguous candidates.
- Locate the boundary between skill names and ranks using the Rank header when available, or a uniquely supported column divider and aligned row text when OCR misses the header. Reject ambiguous boundaries without sending input.
- Identify skill rows from aligned skill names and point values, accepting integers and decimals. Exclude OCR artifacts from the icon area when matching names to points. Derive row spacing from multiple matched rows and include every visible row position from the top of the grid, including an unnamed entry above the first readable skill. Keep that position available on every page; it may contain a named skill on another page. Reject ambiguous geometry.
- During scanning, process every calibrated row position on every page. If the name is genuinely absent after checking the name area, do not export that unnamed entry, even if it displays points; do not remove or shift its position. Stop with an actionable error when a name or points value cannot be read reliably rather than silently treating an unreadable named skill as empty.
- Detect extraction digits when their colors differ, including light-colored and green digits in the same value. Use digit positions and aligned arrows to resolve the controls even when OCR splits a glyph, adds punctuation, or misreads the value; reject ambiguous matches.
- Save the captured game-window image and an annotated image showing the detected regions and control labels to the diagnostics folder rather than displaying either image in the layout. Show detection status and saved paths. After verification succeeds, enable Start scan without a confirmation checkbox; start only when the user clicks it. Require a new detection when the game window no longer matches. Never click Confirm during detection or scanning.
- Before enabling a scan, cross-check the grid, rows, navigation and extraction controls against the capture. Verify click targets are in the right places and outside the protected Confirm area. If checks disagree or a control is unclear, report the problem and do not allow scanning. Verification sends no game input.
- When detection is ambiguous or incomplete, identify the affected controls and do not permit a scan. Keep the existing input guards and screen-state checks active. Manual calibration is not offered.
- Start scanning without a focus prompt or five-second delay. Send screen mouse input only while the detected game window remains visible, at the calibrated bounds, and unobstructed at each target. Stop with a clear error if the game window changes, a target is covered, or the game does not respond as expected.
- During automatic detection, show the current stage: locating the game, hiding overlays, capturing the screen, restoring overlays, reading text, locating controls, and saving diagnostics. Update only when the stage begins; show elapsed time without estimating completion. Show Stop only during detection or scanning. Report success, cancellation, or the failing stage.
- For every row on pages 1 through 7, read its skill name and points, select it, open the right-hand pink extraction button, click the upper-left increment arrow ten times, and read the displayed maximum extraction value. Wait for the interface to respond before reading or advancing.
- Scroll through each page and advance using the game's pagination. Account for overlapping rows and partially visible rows so every row is recorded once. Stop after page 7.
- Never activate the extraction confirmation button. Stop input immediately on user request, a changed or obstructed game window, invalid calibration, unexpected screen state, or a failed read that cannot be resolved safely. Report the reason and retain completed results.
- Show current page, progress, and scan status. Allow a new scan to replace the displayed results only after the user starts it.

## Diagnostics

- Save a diagnostic for every automatic detection attempt without a diagnostic checkbox.
- Save the captured game-window image, an annotated detection image on successful detection, OCR text and coordinates, detected header candidates, and the detection outcome and rejection reasons locally under the user's Documents folder. Generate the annotated image from the same detected regions used to validate the scan controls. Replace the previous diagnostic on the next diagnostic attempt.
- Save a separate diagnostic for every scan, including its outcome, failing stage, page and row when known, and the relevant captured region and OCR text when a read fails. Include the page indicator image and OCR text when its read fails. Replace the previous scan diagnostic without overwriting calibration diagnostics.
- Show the saved location or an actionable save error in the Skill Scanner. Keep diagnostics local. A diagnostic save failure does not change scan safety or discard completed results.

## Results

- Do not display the skill results table. Retain completed results with skill name, skill points, and maximum extraction value; distinguish unreadable values from valid zero values.
- Automatically save a CSV when a scan ends, including on cancellation or failure, with completed rows and correct escaping. Write the header even when no rows were completed. Show the saved path with consistent Windows separators. Do not show a manual Export CSV button. Show an actionable error if saving fails and retain the results for recovery.

## Validation

- Test scan sequencing, row traversal and deduplication, page limit, stop and error handling, OCR parsing, automatic CSV saving and save errors, and CSV escaping.
- Test Scanner reflow at different viewport sizes, access to the scan controls, and capture bounds after resizing.
- Test Skill Scanner minimization, restored size, background dragging, control clicks, and overlay minimize and close controls.
- Test detection stage ordering and feedback, elapsed time, one double-size OCR pass, failures, and cancellation.
- Test automatic detection at different window sizes and scales, ambiguous and missing controls, independent verification and scan gating, diagnostic capture saving, and cancellation. Verify Stop appears only while detection or scanning is active. Run complete local detection against the saved Windows capture and its recorded OCR, verifying a missing Rank header, the column boundary, icon artifacts, unnamed first row position, subsequent page row positions, extraction controls, and protected Confirm area. Verify detection against the actual Windows game before considering it validated.
- Test overlay hiding and restoration on success, failure, and cancellation; preserve overlays that were already hidden. Verify detection works without game focus, rejects a changed game window, and does not send input to another window.
- Test relay-coordinated hiding and acknowledgments for multiple overlays, including the requesting window, already-hidden windows, disconnects, timeouts, concurrent openings, failures, cancellation, and restoration.
- Test skill name header recognition with scaled and imperfect OCR, trailing sort-arrow artifacts, missing headers, and multiple plausible candidates. Test integer and decimal point values, blank entries before the first skill, and ambiguous row spacing. Test extraction values containing both light-colored and green digits.
- Test coordinate OCR using the packaged Tesseract data without optional configuration files, and reject malformed or plain-text OCR output with an actionable error.
- Test game-window identification and actionable calibration errors, including unrelated windows and a changing game window, and test window identity, visibility, bounds, and target obstruction checks before scan input without a focus prompt.
- Test diagnostics for detection and scanning, including a failed page-indicator read, captured image and OCR, separate replacement, and save failures. Test annotated region geometry and labels, OCR coordinates, and candidate explanations.
- Test that Skill Scanner controls are directly visible without an expandable heading or introductory instructions, while active calibration prompts remain available.
- Test that calibration feedback and Scanner redraws preserve the panel's scroll position without blocking later user scrolling.
- Test independent selection and operation of both layouts and ensure the general Scanner retains its OCR behavior.
- Verify on Windows with the game that generated input is accepted, calibration works at the user's resolution and scaling, values are read accurately, all rows on the first seven pages are included, and confirmation is never activated. Report unsupported input or unreliable recognition rather than claiming a complete scan.

## Related specs

- [Common desktop client](client-common.md)
- [Standalone Windows client](standalone-client.md)
