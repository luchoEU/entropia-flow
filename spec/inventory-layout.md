# Inventory Layout Specification
**Status:** Final contract for the inventory layout. | **Version:** 1.2.0 | **Last modified:** 2026-11-08

## Contract

- Show the total PED value across the complete current inventory and the total number of items, calculated from item quantities. Label both totals clearly and update them when inventory changes. Searching does not change these overall totals.
- Show Item, Location, Qty, and PED columns. Each column is sortable in ascending and descending order by selecting its header; show the current sort column and direction. Sort quantities and PED numerically and text columns case-insensitively. Keep sorting and search state independent for each overlay.
- Filter rows locally in the overlay as the user types, without a calculated filtered-inventory variable or a stream recalculation for each edit. Match item, location, quantity, and PED case-insensitively. Keep the search value in independent, persistent overlay variables and reapply it after redraw, data refresh, and restore. Retain sorting and unfiltered totals.
- Test totals, local filtering without stream recalculation, saved search across redraw and restore, numeric and text sorting, and independent overlays.

## Related specs

- [Stream layouts](stream-layout.md)
