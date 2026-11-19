# Crafting Layout Specification
**Status:** Final contract for the Crafting layout. | **Version:** 1.13.0 | **Last modified:** 2026-11-19

## Contract

- Provide a Crafting layout under the Crafter role in the client.
- Match the Hunting layout's visual style, delta, reset action, and inventory refresh message. Use the same top-left image as Hunting, including its background-dependent appearance.
- Show a diagonal hammer striking glass for the session reset control in both available and unavailable states. Keep its accessible reset label.
- Let the blueprint name span the full width of the delta area. Set the name padding to 0 and the delta rectangle padding to 8 px on all sides. Align the reset icon with the value below the name.
- Show the selected blueprint name in the delta area. Show return, clicks, cost per click, and success rate in the statistics row.
- Place an icon below the Open Blueprint control to toggle between TT and markup valuation. Show the selected mode and apply it consistently to the displayed per-click cost, delta, and return.
- Show an information icon beside return, with a keyboard-accessible tooltip showing total loot and cycle in PED for the selected valuation, consistent with return. Show each known value independently and mark unavailable values as unavailable.
- Count each loot group as one click. For the selected TT or markup valuation:
  - `total loot = sum(recorded session loot)`
  - `delta = inventory change through snapshot + loot after snapshot − click costs after snapshot`
  - `total cycle = total loot − delta`
  - `return (%) = 100 × total loot / total cycle`
- Use the selected blueprint to calculate click costs. A refresh includes earlier clicks without repeating their adjustment. Use matching session boundaries and valuations. Unrelated inventory changes affect delta and cycle. Return is unavailable when cycle is nonpositive.
- For a limited blueprint, `click cost = recipe cost + blueprint wear`; value one PEC of wear in the selected valuation. Record it with each click. Show affected totals as unavailable until refresh if an earlier post-snapshot click lacks recorded wear.
- For successful clicks, `click cost = recipe and wear cost + actual consumed residue value`. Near successes and failures consume no residue. If outcome or residue value is unknown, estimate residue cost as zero. A refresh replaces the estimate; never count residue twice.
- Retain each click's TT and markup costs and loot values as recorded when it occurs. Blueprint, recipe, or markup changes apply to later clicks; toggling valuation uses the recorded values for earlier clicks. Show unavailable results when the selected valuation is unknown, including for older records that lack it.
- Automatically locate the construction window and the blueprint and result regions when the Crafting layout opens. Show detection progress and recognition warnings below the TT/MU control, with accessible tooltips. Reserve their space when hidden so showing or hiding them does not move the layout; do not overlap action warnings or add a scan button.
- Read the detected regions every second without overlapping reads. Capture only the bounded regions needed to verify the window and recognize changes; reuse unchanged observations and perform OCR only when needed.
- On macOS, support the game displayed inside a visible Parallels window using local screen capture and the same blueprint and result recognition, validation, deduplication, and recovery behavior as Windows. Locate the Parallels game window before detection and scan only the display area intersecting that window, then read only the calibrated regions. If the window cannot be located unambiguously, report an actionable status and retry without scanning unrelated displays. Respect macOS screen-recording permission; when capture or OCR is unavailable, report an actionable status and keep the rest of Crafting usable.
- Detect blueprint changes and numbered Success, Near Success, and Failed results on the construction screen. Deduplicate numbered results and match them to clicks only when the match is reliable; keep ambiguous or mismatched screen outcomes unavailable.
- Record screen-only failed attempts when three consecutive preceding screen results uniquely match recorded clicks for the detected blueprint, and either end at the latest click or are followed by a matching result. Support consecutive failures and deduplicate observations. Keep their cost and exact time unknown; financial totals are unavailable until an inventory snapshot taken after observation. Leave ambiguous failures unassigned.
- Calibrate the results region to include the complete result-number, outcome, and value columns. Recognize small result numbers using focused number-column OCR when general OCR misses them, associating each number with its outcome and value only when their row alignment is unambiguous. Recognize outcome labels when OCR joins the words in Near Success, and classify Failed only when its number and value can be matched reliably to the recorded session.
- When a blueprint is reliably detected on the construction screen, select it as the shared Blueprint and Crafting selection. Subsequent clicks use that blueprint's recipe and costs; previously recorded clicks retain their original values. Unreadable or ambiguous detections leave the existing selection unchanged.
- Recognize blueprint names wrapped across multiple lines as well as names on a single line, including names with a limited-item marker before the Blueprint suffix. Accept slight vertical overlap between adjacent OCR boxes when their text and alignment unambiguously form a wrapped name. Calibrate a name region large enough to accommodate wrapping and longer names after a selection change. When a name may be clipped at the region boundary, recover with a wider capture within the verified game window before selecting it; reject incomplete, ambiguous, or distant text combinations rather than selecting a partial or unrelated name.
- Recover missing OCR spaces at number-to-letter and lowercase-to-uppercase boundaries, including before the Blueprint suffix, when the resulting name can be matched unambiguously to a known blueprint. Preserve the catalog spelling and leave the existing selection unchanged when matching is ambiguous or unavailable.
- When the window or regions move, resize, disappear, become obscured, or cannot be read reliably, reject stale readings and automatically detect again. Stop capture and recognition when the layout closes. Use local capture and OCR without sending game input.
- Verify the calibrated construction-window anchor tolerantly so minor capture or rendering variations do not trigger redetection, while a moved, missing, or obscured anchor still rejects stale readings.
- Classify a game-log loot group containing the crafted item as a success, and a loot group without the crafted item as a near success. Update the classification if the crafted item arrives later in the same group. The construction screen is a second source for success, near success, and failed outcomes. Show the success percentage as successful clicks divided by all clicks only when the counts are reliable; otherwise show it as unavailable.
- Provide a tooltip on the success percentage with counts of successes, near successes, and failures. Mark unknown counts as unavailable.
- Show the outcome percentage breakdown only when complete, classified click history is available; otherwise omit the breakdown without a placeholder message.
- Screen recognition must not block the remaining layout functions. If the construction screen is unavailable or unreadable, retain manual Blueprint selection without inventing detected values or repeatedly interrupting the user.
- Keep a control to open the Blueprint layout visible. When no blueprint is selected, show an error and direct the user to that control.
- Show unavailable data or errors rather than inventing a blueprint or a cost. When tracking starts after existing loot groups, require a session reset before showing a complete delta or return.
- Report tracking storage failures in Crafting without preventing the shared session reset. If saved clicks no longer match an empty game log, require a reset before showing complete results.

## Diagnostics

- Save local diagnostics for every screen-scan attempt in the [client diagnostics directory](client-common.md#storage-and-diagnostics-locations). Replace the previous scan report and preserve the latest failed attempt separately.
- Record the scan time, elapsed time, stage, outcome, errors, display bounds, OCR engines and recognized text, blueprint and result candidates, and rejection reasons when available.
- Save detection captures and bounded reading captures, with annotated images showing detected regions, recognized text bounds, and result candidates when available. Keep captures and reports local.
- Keep diagnostic locations out of the Crafting interface. Successful recognition shows no diagnostic message or error icon. Show an error icon when recognition, actions, or diagnostic saving fails, with the actionable error message available in its tooltip; omit diagnostic paths from the message. A diagnostic failure must not prevent crafting tracking or discard a valid scan result.

## Validation

- Verify the layout presentation, reset and refresh behavior, selection sharing, navigation, click cost, return, success percentage and outcome counts, and missing blueprint or cost states. Verify the shared image renders through the client renderer on opening and refresh, including light and dark backgrounds.
- Verify the hammer-and-glass reset icon is visible and accessible in both available and unavailable states and triggers the session reset.
- Verify the blueprint name spans the delta area with the specified padding and spacing, and the reset icon aligns with the delta value.
- Verify the return information tooltip shows the correct loot and cycled cost for TT and markup valuations and handles unavailable values.
- Verify detection progress and recognition warnings appear below the TT/MU control with accessible tooltips, do not overlap action warnings, and retain their space when hidden.
- Verify TT and markup toggling, current click cost, historical values, unknown older records, blueprint and recipe changes, and behavior across inventory refreshes.
- Verify that detecting a blueprint and switching blueprints in the construction window updates the shared selection and subsequent click costs, while preserving earlier click values and retaining the current selection for unreadable or ambiguous readings.
- Verify detection and subsequent bounded reads of single-line and wrapped blueprint names, including slightly overlapping OCR boxes, limited-item markers before the Blueprint suffix, longer names clipped by the initial region, and ambiguous or unrelated neighboring text.
- Verify missing OCR spaces are recovered for an unambiguous catalog match and that ambiguous or unknown names do not change the selection.
- Verify bounded results captures include row numbers and that focused number-column OCR recovers small numbers missed by general OCR. Verify Failed and joined NearSuccess labels are read and matched without assigning ambiguous or misaligned results to clicks.
- Verify game-log classification of loot with and without the crafted item, and screen classification of success, near success, and failure. Verify automatic detection, one-second non-overlapping reads, bounded captures and OCR reuse, result deduplication, blueprint changes, movement, resizing, obscured screens, automatic recovery, and cleanup when the layout closes. Leave ambiguous screen matches unavailable and verify continued operation without recognition.
- Test successful and failed scan diagnostics, image and annotation output, multiple displays, replacement and preservation, OCR and capture errors, cancellation, and diagnostic-save failure. Verify macOS detection scans only the visible Parallels window area, including when it spans or moves between displays, and handles missing or ambiguous windows, screen-recording permission, display scaling, resizing, occlusion, and automatic recovery.
- Verify successful scans display neither a diagnostic path nor an error icon, and failures show an error icon with an actionable tooltip and no diagnostic path. Verify repeated scans do not duplicate messages.

## Related specs

- [Blueprint layout](craft-blueprint-layout.md)
- [Hunting layout](hunting-layout.md)
- [Stream layouts](stream-layout.md)
