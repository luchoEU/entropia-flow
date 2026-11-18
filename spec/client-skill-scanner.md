# Skill Scanner Specification
**Status:** Final behavior contract for automated skill extraction data scanning in the Windows and Mac clients. | **Version:** 11.16.2 | **Last modified:** 2026-11-18

## Layouts

- Offer Skill Scanner as a separate layout on Windows and macOS for calibration, scanning, progress, and CSV export. Each platform's layout catalog includes Scanner and Skill Scanner in Tools so standard and custom choosers can list and open them, including existing installations and choosers.
- Provide the scanning workflow and its guarded capture, OCR, window identification, input, overlay visibility, diagnostics, and persistence capabilities on macOS as well as Windows. Preserve the scan and safety behavior specified below on both platforms. Request macOS screen recording and accessibility permissions when needed, explain denied or unavailable permissions, and allow retry without sending input when prerequisites are missing.
- Use the overlay's selected background and design-system text colors, and retain the selection when the overlay is restored.
- Show Skill Scanner controls directly, without the “Skill extraction scan” expandable heading or introductory instructions. Retain the instructions needed for the active calibration step and the scan status.
- Keep the existing Scanner layout for general OCR and its resizable capture rectangle. It does not embed the Skill Scanner controls. Both layouts can be opened independently.

## Layout and resizing

- The Scanner layout uses reflow resizing. Text and controls retain their normal size as the window is resized.
- Keep the Skill Scanner controls within their viewport and accessible at supported window sizes. When their content exceeds the available space, allow it to scroll within the viewport.
- Preserve the Skill Scanner panel's scroll position during calibration updates and redraws, subject to the available scroll range. User scrolling remains responsive as feedback changes.
- The scanning rectangle expands and contracts with the space remaining in the resized viewport. OCR captures the rectangle's current bounds.
- Scanner and Skill Scanner controls, including overlay minimize and close controls, respond to mouse clicks. Interacting with a control does not begin a window drag; the remaining drag area continues to move the overlay.
- Minimize Skill Scanner to the same icon-sized square as other overlays. Clicking the icon restores its previous size; start moving the window only after the pointer moves. When restored, dragging its non-interactive background moves the window; buttons and other controls remain clickable.

## Scan

- The Skill Scanner layout owns the detection and scanning sequence. A cloned user layout can change that sequence without rebuilding the client or relay.
- The relay provides authenticated, guarded primitives for screen capture, pixel sampling, visual rectangle detection, OCR, window and overlay checks, input, and diagnostics. Grid and panel detection rules and scan sequencing belong to the layout.
- Assume the user leaves the game UI untouched. Capture once at the start and after each input; a click batch uses no intermediate captures. Reuse each capture for visual, OCR, and click-safety checks. Polling takes a fresh capture for each check. Capture again after Continue.
- For a grid click, read a small area around the target. If it has no text, visually locate likely text in the surrounding band and try a bounded crop before reading the full band or grid. Retain independent panel, dialog, and Confirm checks; fall back when the visual candidate is unclear.
- Stop if the target-area text shows an OK dialog; ask the user to dismiss it.
- Find relevant rectangles visually before reading their text; use bounded label reads when panel borders are ambiguous. Never OCR the full screen or game window, including for detection or click safety. The layout can request a Tesseract reading when it needs a second opinion.
- The client exposes these primitives to the layout without exposing relay credentials. Cancel pending work and restore overlays when the layout closes or disconnects.
- Store the scanner workflow with the layout definition so it survives cloning, import, and export. Run it in the layout JavaScript sandbox with bounded execution and only the supplied primitives.
- The workflow returns its next primitive, arguments, and serializable state. The client supplies its result on the next step. A workflow may handle an operation failure to retry or clean up; otherwise stop. Always stop on cancellation or an unknown primitive.
- Relay input primitives independently verify the current window, allowed targets, and protected area. A layout cannot authorize a click by supplying coordinates alone.
- A click includes pointer movement. Before clicking or scrolling, check the target against the latest capture and reject protected or obstructed targets.
- Park the pointer on an empty part of the skill window title bar, away from headers that can show tooltips over rows.
- Independently check click safety in a bounded region containing the target and relevant visual rectangle. Stop if the protected area cannot be verified.
- If a verified panel extends beyond the requested safety crop, expand the crop to cover it before checking its labels and protected area.
- Reuse safety OCR results only for identical crops, geometry, and protection area within the same session. Cache the panel title and Confirm crops independently. Repeat visual and target checks for every click.
- The OCR worker may reuse text recognition for identical text-image pixels; it still detects text in every requested image.
- On Windows ARM64, use the reusable native detector for images of at least one million detector pixels. Fall back to the existing detector on failure. Bound input and output; stop the helper with its worker.
- For a visually detected panel, read its title and protected area separately at original size; if either label is unclear, check the complete panel at double size. Keep grid safety OCR at double size.
- Before a grid click, independently verify the full grid visually and check the target text; a supplied rectangle alone cannot establish that Confirm is absent.
- Allow small border-measurement differences when the independently detected grid matches the supplied grid; reject materially different bounds.
- The layout controls delays and decides what to recheck after a pointer interruption. Resuming input requires Continue and a fresh target check.
- Treat pointer movement during a click as an interruption; report a changed window or obstructed target separately.
- Keep the scanner hidden for up to 200 ms between consecutive guarded operations, then restore it. Restore it on disconnect.
- Bind each primitive session to its authenticated overlay. Keep other overlays hidden for the session and restore them when it ends or disconnects. Limit capture and OCR to the game window.
- The Skill Scanner offers a user-started skill scan. The user opens the game's Skills & Professions window on page 1, with all categories and the desired sort order selected.
- If the category selector clearly shows another category, ask the user to select **All Categories**. If fewer than seven pages are visible, explain that seven pages are required. Do not guess when the selector is unclear.
- Automatically detect the grid, row positions, scrollbar, pagination controls, extraction button, panel title and close button, upper-left increment arrow, displayed extraction value, and protected Confirm area at the current game window and scale. Safely close an already-open extraction panel before detecting the grid. Close the panel after reading each skill and when a scan stops if its close control can be verified.
- Detect and protect the same controls on displays with negative screen coordinates. Translate captured image geometry consistently and verify input in screen coordinates; never treat a negative coordinate as a missing boundary. Test grid and panel detection and Confirm protection with negative horizontal and vertical display origins.
- When strong grid-border detection fails, allow a faint-border search only when independent vertical and full-width horizontal boundaries verify one unique grid. Keep OCR, target, and Confirm checks in force and reject ambiguous geometry.
- Locate the grid and extraction panel from separate captures when they overlap. If the grid rectangle or buttons are unclear, search for a verifiable open panel and close it before retrying. Locate visual boundaries before OCR. Use a screen edge for a clipped panel only when its visible borders and required controls can be verified. Reject uncertain results.
- Protect the Confirm area with a margin that covers small differences between independent boundary and OCR measurements. Never click inside the protected area.
- If a scrolled row covers the Skill Name header, locate its column from the category selector and aligned Rank and Points headers.
- Read a compact header first. If its page number is missing, read the page area separately; retry the wider header when identification remains unclear.
- Identify the extraction buttons as a pair of similarly sized, nearly square controls and verify their surrounding window border before choosing between candidates.
- Reject grid candidates shorter than nine button heights; reject remaining ambiguous grids.
- When a scaled button sample includes a one-pixel border, compare its interpolated interior to the reference. Reject unclear or changed buttons.
- When panel borders are ambiguous, read a bounded area around the button and verify the panel labels and protected Confirm boundary. Never retry the button while its location is covered. For an already-open panel, check likely close controls and click only when one unique panel is verified.
- Include panels that open to the right of the extraction button in the bounded label search, including their Confirm label.
- Treat a rectangle far from the extraction button as an ambiguous panel candidate and search for labels in the bounded area instead.
- If a candidate rectangle contains neither the panel heading nor Confirm after both OCR checks, search the bounded area for panel labels before deciding whether to retry.
- After opening the extraction panel, check fresh frames for a delayed panel before retrying or stopping, even when the first capture shows no panel labels. Do not click again during this wait.
- Consider up to 256 panel candidates before rejecting a crowded scene; still reject ambiguous matches.
- If a newly opened panel shows its heading but no Confirm label, wait and check fresh captures for its contents. Stop after a bounded wait if the controls remain unclear.
- If an extraction panel is already open, use the last detection only after verifying the current window, panel text and close control. Close it and verify the closed state before detecting the grid.
- Verify the grid crop spans the full window, including the skill names and points, before OCR. Check for a full-width border when a partial edge begins inside the window, including when the window touches the screen edge.
- When the first page-indicator reading is unclear, retry with enhanced numeric OCR and require a valid page fraction before proceeding.
- Combine neighboring digit boxes on the same extraction-value row when their spacing matches the digit controls; reject separate or ambiguous values.
- If OCR misses the extraction value, locate it from aligned up arrows, digit glyphs, and down arrows. Reject multiple possible rows.
- Verify that the extraction panel is closed using a stable grid boundary when the panel overlaps the grid, rather than changing game scenery.
- Detect a fully visible skill window when its border is faint or interrupted, using independent visual evidence to verify its bounds. Reject ambiguous bounds.
- If the selected row cannot be extracted, safely select a verified extractable skill before opening the extraction panel. If its detail remains blank after selection, recheck the target and retry once. Save the selection click, post-click image, and recognized text in diagnostics. Do not require a particular row to be selected before detection.
- If detection's extraction panel does not open, recheck the selected skill and enabled button, then retry once. Allow up to four pixels of visual border variation. Stop if a check fails.
- Record the receiving and foreground windows for each detection extraction click.
- Protect the Confirm area within the extraction panel, including a safety margin. Keep the increment arrow outside that area and reject ambiguous or overlapping targets.
- Independently verify faint panel bottom borders when protecting Confirm; reject a missing or unclear bottom border.
- When verifying extraction digits, accept OCR separators between digits only if removing them yields the same complete digit sequence as an independent reading; reject disagreement.
- Save the last successful detection and restore it when the scanner or client restarts. Before each scan, quickly verify the current game window, scale, page, and detected control positions without sending game input. If verification fails or is uncertain, require automatic detection again before scanning.
- Restrict scrollbar detection to the skill window and verify its track. Reject ambiguous candidates; ignore game background outside the window.
- During detection and scanning, keep other Entropia Flow overlays hidden through the authenticated relay. Hide the Skill Scanner only when it overlaps a screenshot region or click target; restore its prior visibility after that action. Wait for hiding to be confirmed before capturing or clicking, and do not require game focus.
- Allow up to 15 seconds for the scanner overlay to acknowledge a guarded action; continue immediately when it responds. Stop without input if it does not respond.
- Restore each overlay's previous visibility when detection or scanning ends, is canceled, fails, or loses the relay connection. Handle overlays opening or disconnecting during either operation and report failures; do not identify overlays by native process ID or window title. Stop safely if hiding or restoration fails or the game window changes.
- Use packaged RapidOCR locally for skill detection and scanning, including text coordinates for detection. Enlarge the detection capture to double width and height. Retry missing or uncertain text and numeric reads with packaged Tesseract, including cropped extraction controls during detection. Prefer a valid, unambiguous RapidOCR reading when the engines disagree; use Tesseract when RapidOCR has no valid reading. Stop if the result remains unclear. Report malformed or unavailable OCR output as an OCR error.
- Start the isolated OCR worker while the scanner prepares the game window. Keep models loaded between reads, with two inference threads. Preserve coordinates and confidence scores. Stop and restart the worker after cancellation, timeout, or failure; use the packaged OCR command if the worker is unavailable.
- Build the worker from verified sources. Retry temporary-directory cleanup and report files that remain locked without failing a successful build.
- Prepare and encode OCR crops efficiently without changing their pixels or black padding.
- Reuse visual preprocessing within each capture without changing rectangle checks.
- Match the Skill Name and Points headers with a small edit-distance tolerance and allow a trailing sort-arrow artifact. Require adjacent headers and grid evidence; reject ambiguous candidates without initiating input.
- Locate the boundary between skill names and ranks using the Rank header when available, or a uniquely supported column divider and aligned row text when OCR misses the header. Reject ambiguous boundaries without sending input.
- Identify skill rows from aligned names and point values within the grid, accepting integers and decimals. Ignore OCR outside the grid and artifacts in the icon area. Derive spacing from multiple rows and include every visible position, including an unnamed first row that may contain a skill on another page. Reject ambiguous geometry.
- Preserve small, dim digits when preparing point values for OCR; verify reading the saved single-digit capture.
- Use a local catalog of known skill and attribute names to correct OCR and check the extraction panel, including space-mining skills and long names within the layout execution limit. Accept only an unambiguous match; stop and save a diagnostic for unknown or ambiguous names.
- Check the name image for a blank row, ignoring horizontal line artifacts while preserving faint text. Skip a confirmed unnamed row without requiring points OCR; keep its position available on other pages.
- Capture the full height of point values without clipping digits or including adjacent rows. Reconcile overlapping OCR text boxes before reading points; do not join duplicate text. Prefer a clear RapidOCR reading and retry uncertainty with Tesseract. Stop and save the image and candidates if the result remains unclear.
- Read the page indicator from its captured image without discarding dim colored text. If the first OCR read fails or the fallback produces an invalid page fraction, retry with contrast-preserving preprocessing; accept only an unambiguous page and total, and stop if the result remains unclear or conflicts with a partial reading.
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
- If the first game input is a row selection, click the verified row twice before checking the selected skill.
- Start on page 1; if another page is open, use the previous-page arrow and verify each page change. For every row on pages 1 through 7, read its name and points and select it. For the first skill, skip the selection click only when its name exactly matches the selected-skill detail. If the right-hand extraction button is disabled, record an empty maximum. If enabled, open the panel and locate the upper arrow of the current leftmost digit, including when the number of digits changes. Click the detected arrow ten times in one batch with no capture or OCR between clicks, then capture and read the displayed maximum. If the digit count changes, re-detect the controls on a fresh capture and verify the final value; stop if the count remains unclear. Stop with a diagnostic if the button, arrow, response, or value is unclear. Wait for the interface to respond before reading or advancing.
- On overlapping viewports, identify previously recorded skills for continuity without reading their points again. Still reject duplicate skills on different pages.
- Read the complete extraction value in one OCR request when clear. If the result is uncertain or does not match the detected digit count, read individual digits with the existing fallbacks.
- Verify skill points and extraction values containing 1 or 7 with RapidOCR at double size on the same capture. For extraction values, use the same padded full-value image region as the initial full-value read, including when the initial value required individual digit reads. If readings differ, use double-size Tesseract on the same region and accept a reading only when two agree; otherwise stop and record the candidates.
- For an unreadable individual digit, try Tesseract single-character recognition on the original crop and accept only one digit.
- Read visible skill names together when possible. Accept a batch name only when its text and position uniquely match a known skill and row; read uncertain rows individually.
- Process full-screen text in bounded batches and filter unrelated visual components before comparing extraction-button candidates, including in busy game scenes.
- Save scan timings for capture, visual checks, OCR, native detector work and input transfer, input, and pointer parking. Record each grid safety crop's bounds and time, panel OCR cache hits and misses, and the initial, final, and rechecked digit counts. Record frame IDs, changed grid bands, scrollbar candidates and direction, OCR backend, and model loading and recognition time when available.
- Adapt the first response check separately for each action: start at 200 ms, bounded to 100–2,000 ms. Poll every 200 ms until the expected response or a 5-second timeout. After three first-check successes, reduce the first delay by 50 ms; increase it when a later check succeeds.
- Verify the expected result using the smallest useful region. Handle an unchanged value at maximum and a scrollbar at its end as valid outcomes, without assuming an unconfirmed click succeeded. Reuse panel boundaries only while its visible identity is unchanged; otherwise detect it again. Re-detect digit controls after each batch.
- After selecting a row, verify its name in the detail area before opening extraction. If a different known skill is selected, re-read the viewport and remap the intended row once. Continue only if overlap and the next unscanned row are verified; otherwise stop. Retry an unclear selection once, then stop if it still does not match. Ask the user to move any overlay covering the click target.
- Check the selected name in its expected portion of the detail area first, expanding to the full detail area if needed. Check panel closure at the detected Confirm label and verify that the extraction button is visible again.
- Before an extraction click batch, verify the selected skill, enabled button, game window, and target. Check the pointer and target before each click without another capture. Allow the game to register pointer movement before clicking, and move the pointer away afterward. Stop with a diagnostic if the panel or a safety check is unclear.
- If the extraction panel is not visible after the response wait, verify on a fresh capture that the selected skill and enabled extraction button are unchanged, the target is unobstructed, and no panel or dialog covers it. Retry the opening click once only when all checks pass; wait for and verify the panel again. Stop if the state is ambiguous, a check fails, or the retry does not open it.
- If digit controls are unclear, retry their visual detection on fresh captures for up to five seconds before stopping.
- Close the extraction panel after reading each maximum and verify it is closed before continuing. If it remains open during scanning or detection recovery, re-detect and verify the panel and retry its close button once. Stop if it remains open or the control is unclear. Attempt safe closure when detection or scanning ends.
- Detect row spacing from the points column first; retry with a wider grid read if it is unclear.
- If the points-column read detects an OK dialog covering the grid, stop and ask for it to be dismissed.
- Read visible points from the row-detection OCR. Accept an unambiguous two-decimal value; read other values separately with the existing fallback.
- After scanning visible rows, scroll until those rows are out of view or the scrollbar reaches the bottom. Track partially visible and overlapping rows so none are skipped or recorded twice. After changing pages, verify the page and scroll to its top before reading. Stop after page 7.
- Allow a half-thumb-width rounding tolerance at the scrollbar ends. Stop with a clear error if repeated scrolls leave both the thumb and already-scanned rows unchanged.
- Allow for small OCR bounding-box differences at the grid header when locating the first complete row.
- Never activate the extraction confirmation button. Stop input immediately on user request, a changed or obstructed game window, invalid calibration, unexpected screen state, or a failed read that cannot be resolved safely. Report the reason and retain completed results.
- For click safety, ignore unrelated screen rectangles that cannot cover or approach the click target; continue checking the target and protected area.
- Treat nested borders with matching sides and bottom as one panel. Verify its controls before clicking.
- Detect faint panel borders and small close controls without weakening confirmation protection. Require the top and bottom borders to reach a candidate’s right edge. Resolve competing right edges only when one is continuous and the others are clearly fragmented.
- Allow panel side borders to extend into the background when the panel's horizontal borders independently verify its bounds.
- Read only the panel heading and Confirm regions for click safety, falling back to the wider panel when either label is unclear. Reuse unchanged region reads.
- Search for the close control within the panel. During recovery, prioritize cross-shaped candidates and fall back to all candidates if none verify. Verify a unique panel and recheck it on a fresh capture before clicking.
- Use OCR fallback on the same capture if panel text is unclear; stop if its controls remain unclear.
- Reuse panel geometry when its fixed heading matches. Verify the selected skill when reopening it for another row.
- If the pointer moves, pause input and offer Continue. Keep completed results and resume from the interrupted row after verifying the game window, current page, and click targets. If verification fails, stop with a clear error. Stop remains available while paused.
- Show the current scan step, page, progress, status, and elapsed time. After hiding and restoring overlays, show the active scan step while its work continues. Distinguish page and scrollbar checks, each visible row's name and points, skill verification, selection, panel opening and waiting, increments, maximum reads and fallback, scrolling, and page changes. Include row or skill and counts where applicable. Update the time each second and keep the final time visible. Replace results only when a new scan starts.
- During unattended Windows testing, run detection and scanning automatically in the restored Skill Scanner without opening another window.

## Diagnostics

- Save a diagnostic for every automatic detection attempt without a diagnostic checkbox. Record failures before the relay request locally, including the connection stage and a safe reason. Record the extraction button coordinates and the last capture after opening is attempted.
- Record the scanner client's detection-request, result-received, calibration-saved, and scan-start stages locally so a stalled handoff can be identified. Allow the relay's full detection timeout before closing the request.
- Record scan acceptance, live step and page, and any startup or scan error locally while scanning.
- Accept the validated panel-close region in the detection result when the extraction panel and grid use separate captures.
- When the overlay cannot connect, record the last connection step and a safe failure category without saving credentials. Show an actionable error and allow retry.
- Save the game-window capture, including when detection fails before OCR, an annotated image on success, OCR text and coordinates, header candidates, outcome and rejection reasons in the [diagnostics directory](client-common.md#storage-and-diagnostics-locations). Generate the annotation from the detected regions. Replace the previous diagnostic on the next attempt.
- Record OCR timings for image resizing, PNG encoding, model loading, text-box detection and text recognition, including fallback. Distinguish unavailable timings from zero.
- Record the expected skill and bounded OCR candidates for selected-skill checks so unnecessary selection retries can be diagnosed.
- Package the RapidOCR and Tesseract runtimes, dependencies, and models needed by the skill scanner for offline use. Report missing or failed runtime components clearly; do not download them during a scan.
- Save a separate diagnostic for every scan with its outcome, failing stage, page, row, click position, receiving and foreground windows around each selection and extraction attempt, and relevant image, OCR candidates, and errors when known. Save the exact capture and rectangles for a failed input safety check, and the capture and error for a failed panel search. On failure, save the game-window image after selection and after each extraction attempt. Replace the previous scan diagnostic without overwriting calibration diagnostics.
- Show the saved location or an actionable save error in the Skill Scanner. Keep diagnostics local. A diagnostic save failure does not change scan safety or discard completed results.

## Results

- Do not display the skill results table. Retain completed results with skill name, skill points, and maximum extraction value; distinguish unreadable values from valid zero values.
- Automatically save completed scans and partial scans with recorded rows as CSV, with correct escaping. Do not save an empty partial scan. Show the saved path using the platform's path separators. Do not show a manual Export CSV button. Show an actionable error if saving fails and retain the results for recovery.

## Validation

- Test layout workflow execution, primitive access, cancellation, and cloning, import, and export of the workflow.
- Test scan sequencing, progress after overlay restoration, scrolling past scanned rows or to the bottom without omissions or duplicates, page limit, elapsed time, pointer pause and safe continuation, cancellation while paused, OCR parsing, and automatic CSV saving. Test full-height point captures and incomplete reads against saved captures. Test ten clicks without intermediate captures or OCR, interruption and continuation, and leftmost arrow selection for changing digit counts, including four digits. Test page-indicator OCR against the saved dim capture and ambiguous reads.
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
- Test that both platform catalogs include both scanners in Tools and that standard and custom choosers can open them, including on existing installations. Test macOS permission denial, recovery, capture, OCR, guarded input, overlay restoration, persistence, and CSV saving.
- Verify on Windows with the game that generated input is accepted, calibration works at the user's resolution and scaling, values are read accurately, all rows on the first seven pages are included, and confirmation is never activated. Report unsupported input or unreliable recognition rather than claiming a complete scan.
- Verify the same end-to-end behavior on macOS with the game, including permissions and safe cancellation; report unsupported input or unreliable recognition rather than claiming a complete scan.

## Related specs

- [Common desktop client](client-common.md)
- [Standalone Windows client](standalone-client.md)
