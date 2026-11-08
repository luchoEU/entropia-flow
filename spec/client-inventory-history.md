# Client Inventory History Layout Specification
**Status:** Final contract for the Inventory History copy action. | **Version:** 1.1.0 | **Last modified:** 2026-11-08

## Contract

- Show the extension copy icon at the right of each entry header with changes, on hover or keyboard focus. Copy that entry’s changes as tab-separated item name, quantity, and raw value, one item per line. Respect the decimal-separator setting.
- Show success or an actionable clipboard failure. Do not offer copying when a comparison is unavailable or has no changes.

## Validation

- Verify each button copies only its own entry, including when entries are collapsed. Cover hover, keyboard focus, decimal separators, empty or unavailable comparisons, and clipboard errors.

## Related specs

- [Hunter Items layout](client-hunter-items.md)
- [Stream](stream.md)
