# Crafting Layout Specification
**Status:** Final contract for the Crafting layout. | **Version:** 1.3.0 | **Last modified:** 2026-11-15

## Contract

- Provide a Crafting layout under the Crafter role in the client.
- Match the Hunting layout's visual style, delta, reset action, and inventory refresh message. Use a crafting-themed icon in place of the Hunting icon.
- Show return in the second row, together with clicks and the selected blueprint name.
- Count each loot group as one click. Use the blueprint selected in the Blueprint layout to calculate its cost and include click costs in the Crafting delta and return.
- Retain the cost recorded for each click when the selected blueprint or its recipe cost changes; apply the new cost to later clicks.
- Offer an optional screen scan to detect the selected blueprint and numbered Success, Near Success, and Failed results from the game construction screen. Deduplicate numbered results; classify clicks only when a complete sequence matches their loot values.
- A loot group containing the crafted item is a success. Use recognized screen results to classify outcomes when available. Show the success percentage as successful clicks divided by all clicks only when the counts are reliable; otherwise show it as unavailable.
- Provide a tooltip on the success percentage with counts of successes, near successes, and failures. Mark unknown counts as unavailable.
- Screen recognition is optional. If the construction screen is unavailable or unreadable, retain manual Blueprint selection and the remaining layout functions without inventing detected values.
- Keep a control to open the Blueprint layout visible. When no blueprint is selected, show an error and direct the user to that control.
- Show unavailable data or errors rather than inventing a blueprint or a cost. When tracking starts after existing loot groups, require a session reset before showing a complete delta or return.
- Report tracking storage failures in Crafting without preventing the shared session reset. If saved clicks no longer match an empty game log, require a reset before showing complete results.

## Diagnostics

- Save local diagnostics for every screen-scan attempt in the [client diagnostics directory](client-common.md#storage-and-diagnostics-locations). Replace the previous scan report and preserve the latest failed attempt separately.
- Record the scan time, elapsed time, stage, outcome, errors, display bounds, OCR engines and recognized text, blueprint and result candidates, and rejection reasons when available.
- Save each captured display image and an annotated image showing recognized text bounds and result candidates when available. Keep captures and reports local.
- Show the saved diagnostic location or an actionable save error. A diagnostic failure must not prevent crafting tracking or discard a valid scan result.

## Validation

- Verify the layout presentation, reset and refresh behavior, selection sharing, navigation, click cost, return, success percentage and outcome counts, and missing blueprint or cost states. Verify the crafting icon renders through the client renderer on opening and refresh.
- Verify changes of blueprint and recipe cost during a session and behavior across inventory refreshes.
- Verify screen recognition, result deduplication, unreadable and hidden screens, and continued operation without recognition.
- Test successful and failed scan diagnostics, image and annotation output, multiple displays, replacement and preservation, OCR and capture errors, cancellation, and diagnostic-save failure.

## Related specs

- [Blueprint layout](craft-blueprint-layout.md)
- [Hunting layout](hunting-layout.md)
- [Stream layouts](stream-layout.md)
