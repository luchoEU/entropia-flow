# Blueprint Layout Specification
**Status:** Final contract for the Blueprint layout. | **Version:** 2.0.3 | **Last modified:** 2026-11-19

## Contract

- Provide a Blueprint layout in the layout chooser under the Crafter role.
- Store the built-in Blueprint layout definition in `crafter-blueprints.entropiaflow.layout.json`, retaining its existing layout identifier.
- Base blueprint discovery and details on the [Crafter role](crafter.md), using the same catalog, inventory, favorites, recipe overrides, and item data.
- Provide blueprint search, owned and all-blueprint scopes, favorites filtering, sorting, ownership quantities, and selection. Show catalog and inventory loading, unavailable, and stale states without presenting unknown quantities as zero.
- Share the latest selected blueprint with Crafting while keeping the Blueprint overlay's navigation and filters local. Automatically load missing recipe details whenever a blueprint becomes selected, including through ingredient navigation, breadcrumbs, or a shared selection. Show loading progress and provide retry on failure; reuse available cached or custom recipes.
- Show the selected blueprint's metadata, effective recipe, ingredient availability, locations, markup and costs, material-limited attempts, and executable attempts when known. Support location selection and explicit remaining uses for limited blueprints.
- Show a Run column for ingredients, limited blueprints, the product, residues, and shrapnel. Display each item's signed net quantity change across inventory locations since the shared Crafting session reset, including changes from any activity. Show zero when complete data has no change and an unavailable indicator when the baseline or inventory history is unavailable or incomplete. Update the column when the baseline or inventory changes.
- Support shared favorite and markup changes, recipe editing, material and product details, and navigation through craftable ingredients. Persist shared edits as in the Crafter role and keep layout navigation and filter state independent between overlays.
- Expose a structured recipe editor with a hidden serialized draft, validated save, cancel, and reset controls. Limited blueprint stack quantity does not substitute for an unknown remaining-uses value.
- Do not include the residue calculator, crafting sessions, or Google Sheets budgets and their actions in this layout.
- Keep the layout usable when catalog, inventory, or recipe data is unavailable; offer retry where supported. Preserve the current selection and input during data refresh.
- The explicit blueprint recipe refresh action reloads its recipe and the individual item data for its effective ingredients and crafted product. Layouts invoking this action receive the resulting shared item data and can show specific material types when available. Retain cached item data if an item refresh fails and make partial failures visible without discarding successful results. Keep shared item edits and the current selection and input intact. Automatic missing-recipe loads do not require item refreshes.
- Blueprint layouts can automatically queue missing recipes in the filtered blueprint list. Use custom or cached recipes when available; show each queued, loading, or failed recipe and offer retry. Remove no-longer-listed items from the queue, retain completed results, and preserve filters, selection, and scroll.
- Download at most three recipes at once across the client and deduplicate requests for the same blueprint. Save results against the latest data without overwriting concurrent loads or edits; retain cached data on failure. Support standalone and extension-connected clients, multiple overlays, and manual loads.
- Expose the queue and per-blueprint states to editable Blueprint layouts and document them in the authoring reference. A layout enables automatic loading for its blueprint list through the supported queue markers.
- Virtualize the standard Blueprint results table before template rendering so that large lists render only visible rows and a buffer, without changing the saved layout definition. Preserve scrolling, keyboard access, selection, focus, filters, sorting, and scroll position across updates. Automatic recipe loading continues to cover the complete filtered list, including rows outside the viewport. Editable or custom layouts that do not support this virtualization render normally.
- Derive the Crafter source availability message from raw loading facts through the editable `crafterStatus` module; preserve compatibility for layouts using the earlier unqualified error name.
- The unchanged bundled formula reads inventory history without mutating or exposing its objects when projected quantities and values are primitive, so it can share tracked inventory and Trader results when history is privately owned and verified. Object-valued quantities or values and edited or custom formulas remain subject to conservative mutation checks.

## Validation

- Verify blueprint scopes, search, sorting, favorites, selection, unavailable states, recipe calculations, locations, and limited uses against the Crafter role behavior. Verify missing selected recipes load automatically through every selection and navigation path, with loading and retry states on failure.
- Verify Run quantities against the shared reset and inventory refreshes, including gains, losses, unchanged items, movement between locations, and missing or incomplete history.
- Verify shared edits persist and appear in the Crafter role, navigation and filters remain independent between overlays, and refreshes preserve active input.
- Verify blueprint refresh retrieves individual ingredient and product data, displays specific types, and preserves cached data and successful results when individual requests fail.
- Test parallel downloads, the three-request limit, deduplication, safe concurrent saves, retries, filter changes, multiple overlays, and navigation in both client modes.
- Verify residue, session, and budget controls are absent.
- Verify inventory cache safety using nested frozen inputs, object-valued projected fields, and an edited formula that mutates inventory.
- Test a blueprint list with thousands of rows in both client modes: verify bounded rendered rows, scrolling and keyboard navigation, selection, focus, filtering, sorting, refresh, and the complete automatic recipe queue. Verify unsupported edited layouts still render correctly. Compare memory footprint and rendered row counts before and after on macOS while preserving separately controllable overlay processes.

## Related specs

- [Crafting layout](crafting-layout.md)
- [Crafter role](crafter.md)
- [Stream layouts](stream-layout.md)
