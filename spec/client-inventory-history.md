# Client History Layout Specification
**Status:** Final contract for the History layout. | **Version:** 1.3.0 | **Last modified:** 2026-11-17

## Contract

- Name the built-in layout and its displayed title `History`. Store its definition in `collector-history.entropiaflow.layout.json` and retain the layout ID `entropiaflow.history`.
- Expand and collapse each snapshot immediately in the local view without waiting for a stream recalculation. Keep the control keyboard accessible and its expanded state accurate.
- Preserve each overlay's independent expanded rows across layout refreshes and restore its saved choices when reopened.
- Show the extension copy icon at the right of each entry header with changes, on hover or keyboard focus. Copy that entry’s changes as tab-separated item name, quantity, and raw value, one item per line. Respect the decimal-separator setting.
- Place the copy button inside the entry header, with a white icon and the same blue background as the row.
- Show success or an actionable clipboard failure. Do not offer copying when a comparison is unavailable or has no changes.
- In the editable Inventory History copy, offer a keyboard-accessible action on each valid inventory snapshot to set that snapshot's timestamp as the session start, matching the legacy History tab. Mark the selected snapshot as Session Start and do not offer the action for log entries or unavailable snapshots. Report failures and update the marker and affected session calculations after success.

## Validation

- Verify each white copy icon sits inside its blue row and copies only its own entry, including when entries are collapsed. Cover hover, keyboard focus, decimal separators, empty or unavailable comparisons, and clipboard errors.
- Verify immediate independent row toggles without a stream recalculation, keyboard operation, refresh retention, saved-state restoration, and isolation between overlays.
- Verify selecting historical snapshots, the current session marker, invalid and log entries, keyboard operation, and failed updates in both client modes.

## Related specs

- [Hunter Items layout](client-hunter-items.md)
- [Stream](stream.md)
