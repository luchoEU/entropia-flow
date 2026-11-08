# Client Hunter Items Layout Specification
**Status:** Final contract for the client Hunter Items layout. | **Version:** 1.4.0 | **Last modified:** 2026-11-08

## Contract

Provide a selectable, reflowing Hunter Items layout using the configured Hunter inventory-change module and stream data. Each overlay owns its presentation state; stream actions change shared data. Existing layouts remain available.

| Element | Contract |
| --- | --- |
| Header | Show `ITEMS` as plain, non-collapsible text with the two-decimal PED total and count. Keep the list, tree, and MU controls visible. Count all hunting-difference rows before filtering. The total is the selected hunting delta, with or without markup, less manually added session PEDs. |
| Copy | Offer the extension copy icon. Match the legacy Current Session export: copy all session item changes, including excluded items, as tab-separated name, quantity, and raw value, one item per line. Respect the decimal-separator setting. Show success or an actionable failure. |
| Session reset | Offer Reset Session and the same five-second Undo behavior as the extension Hunter dashboard. Reset starts a new Hunter session; Undo restores its prior session snapshot. Report failures and do not claim success when an action fails. |
| Filter | Filter item names by case-insensitive substring; offer a clear control when text is present. The header count and total remain unfiltered. With no matching rows, retain the filter and omit the table. |
| Table | Show an inclusion-action column, Name, Qty and Value. MU adds +MU, MU and Total. Align numeric columns to the right and visually distinguish excluded rows. Default to Value descending. Sort Name, Qty, Value, +MU and Total by their headers, showing direction and matching the extension's sort rules. |
| List and tree | List shows all filtered rows in sort order. Tree shows nonempty groups in the order Looted, Decayed, Excluded; excluded takes precedence, otherwise positive quantity is Looted and all other quantities are Decayed. Each group independently expands and shows its filtered count and two-decimal PED total, calculated using markup when MU is on. Preserve sorted order within each group. |
| MU | Off by default. +MU is the markup-adjusted value minus raw value; Total is the adjusted value. With no saved markup, show a dash for +MU and MU and the raw value for Total. Edit markup inline, including unit cycling, save and cancel; initialize missing markup to `100` and percent. Leave the editor open on a failed save. |
| Inclusion | Offer exclude on included rows and include on excluded rows. Apply changes through stream actions and update from refreshed data. |

Match the extension's compact card, header, table, filter, controls, and excluded-row presentation. The layout remains usable at narrow sizes with readable overflow, keyboard access, and visible focus. List is the initial view and tree groups initially expand. Display an actionable unavailable or error state for missing, invalid, or failed Hunter module output and report action failures without showing fabricated data or claiming success. Refresh on stream updates. The layout contains only the Items section.

The layout owns the interface and layout-specific calculations, following the [stream variables contract](stream-variables.md). Existing copies that use the legacy Hunter placeholder remain usable without rewriting their source.

- Item actions follow the shared [item action responsiveness contract](stream-layout.md#item-action-responsiveness), including correlated click-to-paint measurements.

## Acceptance coverage

- Verify populated, empty, unavailable, filtered, sorted, and updating data.
- Verify list and tree grouping, totals, markup and inclusion actions, reset and undo including expiry and failures, independent overlays, and narrow sizes.
- Verify copy matches the legacy session export, including filtered and excluded items, decimal separators, empty data, and clipboard errors.

## Related specs

- [Hunter](hunter.md)
- [Stream layouts](stream-layout.md)
- [Standalone client](standalone-client.md)
- [Stream](stream.md)
