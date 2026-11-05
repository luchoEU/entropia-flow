# Client Hunter Items Layout Specification
**Status:** Final contract for the client Hunter Items layout. | **Version:** 1.1.1 | **Last modified:** 2026-11-04

## Contract

Provide a selectable, reflowing client layout associated with the Hunter role that matches the extension Hunter dashboard's **Items** section. The layout uses the configured Hunter inventory-change module and stream data in both supported client modes. Each overlay owns its presentation state; stream actions change the underlying shared data. Existing layouts and selection remain available.

| Element | Contract |
| --- | --- |
| Header | Show `ITEMS`, the two-decimal PED total, count, and expansion indicator. When collapsed, show the count beside the total; when expanded, show `(count items)` below and the list, tree, and MU controls. Toggle expansion from the header without toggling it when using a control. Count all hunting-difference rows before filtering. The total is the selected hunting delta, with or without markup, less manually added session PEDs. |
| Filter | In the expanded section, filter item names by case-insensitive substring; offer a clear control when text is present. The header count and total remain unfiltered. With no matching rows, retain the filter and omit the table. |
| Table | Show an inclusion-action column, Name, Qty and Value. MU adds +MU, MU and Total. Align numeric columns to the right and visually distinguish excluded rows. Default to Value descending. Sort Name, Qty, Value, +MU and Total by their headers, showing direction and matching the extension's sort rules. |
| List and tree | List shows all filtered rows in sort order. Tree shows nonempty groups in the order Looted, Decayed, Excluded; excluded takes precedence, otherwise positive quantity is Looted and all other quantities are Decayed. Each group independently expands and shows its filtered count and two-decimal PED total, calculated using markup when MU is on. Preserve sorted order within each group. |
| MU | Off by default. +MU is the markup-adjusted value minus raw value; Total is the adjusted value. With no saved markup, show a dash for +MU and MU and the raw value for Total. Edit markup inline, including unit cycling, save and cancel; initialize missing markup to `100` and percent. Leave the editor open on a failed save. |
| Inclusion | Offer exclude on included rows and include on excluded rows. Apply changes through stream actions and update from refreshed data. |

Match the extension's compact card, header, table, filter, controls, and excluded-row presentation. The layout remains usable at narrow sizes with readable overflow, keyboard access, and visible focus. List is the initial view and tree groups initially expand. Display an actionable unavailable or error state for missing, invalid, or failed Hunter module output and report action failures without showing fabricated data or claiming success. Refresh on stream updates. The layout contains only the Items section.

The layout owns the interface and layout-specific calculations, following the [stream variables contract](stream-variables.md). Existing copies that use the legacy Hunter placeholder remain usable without rewriting their source.

- Item actions follow the shared [item action responsiveness contract](stream-layout.md#item-action-responsiveness), including correlated click-to-paint measurements.

## Acceptance coverage

- Verify both client modes with populated, empty, unavailable, expanded, collapsed, filtered, sorted, and updating data.
- Verify list and tree grouping, totals, markup and inclusion actions, action failures, independent overlays, and narrow sizes.

## Related specs

- [Hunter](hunter.md)
- [Stream layouts](stream-layout.md)
- [Standalone client](standalone-client.md)
- [Stream](stream.md)
