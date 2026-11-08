# Client Inventory History Layout Specification
**Status:** Final contract for the Inventory History layout. | **Version:** 1.2.1 | **Last modified:** 2026-11-08

## Contract

- Expand and collapse each snapshot immediately in the local view without waiting for a stream recalculation. Keep the control keyboard accessible and its expanded state accurate.
- Preserve each overlay's independent expanded rows across layout refreshes and restore its saved choices when reopened.
- Show the extension copy icon at the right of each entry header with changes, on hover or keyboard focus. Copy that entry’s changes as tab-separated item name, quantity, and raw value, one item per line. Respect the decimal-separator setting.
- Place the copy button inside the entry header, with a white icon and the same blue background as the row.
- Show success or an actionable clipboard failure. Do not offer copying when a comparison is unavailable or has no changes.

## Validation

- Verify each white copy icon sits inside its blue row and copies only its own entry, including when entries are collapsed. Cover hover, keyboard focus, decimal separators, empty or unavailable comparisons, and clipboard errors.
- Verify immediate independent row toggles without a stream recalculation, keyboard operation, refresh retention, saved-state restoration, and isolation between overlays.

## Related specs

- [Hunter Items layout](client-hunter-items.md)
- [Stream](stream.md)
