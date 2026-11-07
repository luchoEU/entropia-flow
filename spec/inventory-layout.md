# Inventory Layout Specification
**Status:** Final contract for the inventory layout. | **Version:** 1.1.0 | **Last modified:** 2026-11-07

## Contract

- Show the total PED value across the complete current inventory and the total number of items, calculated from item quantities. Label both totals clearly and update them when inventory changes. Searching does not change these overall totals.
- Show Item, Location, Qty, and PED columns. Each column is sortable in ascending and descending order by selecting its header; show the current sort column and direction. Sort quantities and PED numerically and text columns case-insensitively. Keep sorting and search state independent for each overlay.
- Filter display rows case-insensitively in layout JavaScript using independent overlay state. Apply sorting to the filtered rows and retain search and sort when data refreshes.
- Test totals with multiple quantities and PED values, empty inventory, filtered results, numeric and text sorting in both directions, and independent overlays.

## Related specs

- [Stream layouts](stream-layout.md)
