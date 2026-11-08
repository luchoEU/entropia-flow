# Inventory Layout Specification
**Status:** Final contract for the inventory layout. | **Version:** 1.2.1 | **Last modified:** 2026-11-08

## Contract

- Show the total PED value across the complete current inventory and label the number of inventory rows as `Items: X`, where X is the number of rows in the complete inventory, not the sum of their quantities. Update both totals when inventory changes. Searching does not change these overall totals.
- Show Item, Location, Qty, and PED columns. Each column is sortable in ascending and descending order by selecting its header; show the current sort column and direction. Sort quantities and PED numerically and text columns case-insensitively. Keep sorting and search state independent for each overlay.
- Filter rows locally in the overlay as the user types, without a calculated filtered-inventory variable or a stream recalculation for each edit. Match item, location, quantity, and PED case-insensitively. Keep the search value in independent, persistent overlay variables and reapply it after redraw, data refresh, and restore. Retain sorting and unfiltered totals.
- Test the inventory row count, including rows with quantities greater than one and searches that hide rows, total PED value, local filtering without stream recalculation, saved search across redraw and restore, numeric and text sorting, and independent overlays.

## Related specs

- [Stream layouts](stream-layout.md)
