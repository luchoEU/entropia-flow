# Client Trader Auction Layout Specification
**Status:** Final contract for the client Trader auction and favorites layout. | **Version:** 1.3.2 | **Last modified:** 2026-11-05

## Contract

Provide a selectable, reflowing client layout associated with the Trader role that matches the extension Trader dashboard's **On Auction** section, including its optional favorites view. Support both client modes. Each overlay owns its presentation state; favorite actions update the shared favorite names for the active mode. Existing layouts and selection remain available. The layout contains only this section.

| Element | Contract |
| --- | --- |
| Header | Show `ON AUCTION` or, with favorites enabled, `ON AUCTION + FAVORITES`, the two-decimal PED total, count, and expansion indicator. The total sums the raw values of auction rows and the count is their number, unaffected by the filter or favorites view. When collapsed, show the count beside the total; when expanded, show `(count items)` below. Toggle expansion from the header. |
| Filter | When expanded, filter names by case-insensitive substring immediately in the overlay as the user types, without waiting for a layout recalculation or an inventory refresh. Provide a clear control when text is present. Retain the query independently for each overlay and reapply it after data or presentation changes. With no matching rows, retain the filter and show no item rows. |
| Favorites | Remember each overlay’s star toggle across restarts; default it to off. When enabled, show all auction rows and favorites not on auction, even when the auction is empty. For an absent favorite use the first matching enriched owned row; if none exists, show quantity `0`, value `0.00`, and container `NOT OWNED`. Show favorite stars and an `AUC` badge for auction names in this view. Toggling a row's star adds or removes its name from shared favorites. |
| Table | Show Name, Qty and Value, with numeric columns right-aligned. In favorites view, keep the star and auction badge column compact and left-aligned with the table edge, without unused space before the stars. Default to Value descending. Sort by each header, show the direction, toggle direction on repeated selection, and start a newly selected column ascending. Compare names case-insensitively and quantities and values numerically. |

Auction rows come from inventory rows whose container is `AUCTION`; preserve separate rows. Refresh from current inventory and favorites after updates. Match the extension's compact card, header, filter, star toggle, badges, and table. Keep the layout usable at narrow sizes with readable overflow, keyboard access, and visible focus. Show an actionable unavailable or error state when required data cannot be obtained. Save favorite changes and refresh the rows. Show a readable error if saving fails.

Use the latest valid inventory snapshot and the active mode's saved Trader favorites. An empty inventory or an empty favorites list is valid data. With an empty inventory, favorites view still displays saved favorite names using the unowned fallback. Propagate these inputs through the client rendering pipeline in both modes and update the overlay when either changes. A failure to load or process one input must not be silently presented as a generic inventory-or-favorites failure: identify the unavailable input or processing failure and offer an action appropriate to the current mode. Keep unrelated layouts usable when Trader data fails.

## Data and layout ownership

Follow the [stream variables contract](stream-variables.md). Expose inventory, Trader favorites and settings with availability and errors; the layout and its shared modules calculate and display the auction view.

Preserve existing user edits. Older copies using the auction placeholder continue to work without rewriting their source. Favorites remain shared and presentation state remains independent per overlay. Unrelated layouts remain unaffected.

- Favorite actions follow the shared [item action responsiveness contract](stream-layout.md#item-action-responsiveness), including correlated click-to-paint measurements.

## Acceptance coverage

- Verify both client modes with populated, empty, unavailable, expanded, collapsed, filtered, sorted, and updating data.
- Verify auction totals remain unchanged by filtering and favorites, multiple auction rows remain separate, and owned and unowned favorite fallbacks match the extension.
- Verify typing and clearing filter names changes visible rows immediately without a layout recalculation, including after redraws and in independent overlays. Verify numeric values and favorite controls do not match a name search.
- Verify favorite changes save and refresh the rows in both modes, and failures show readable errors. Verify narrow sizes and independent overlay preferences that persist across restarts.
- Verify favorites not on auction appear only in favorites view, including with empty auction or inventory data.
- Exercise the complete data publication and client-render path in both modes with populated inventory, empty inputs, updates, and input or processing failures; verify the overlay shows the actual auction and favorite rows.
- Verify newly created and existing Trader Auction clones, including edited copies with the auction view intact, render and update correctly with independent overlay state and shared favorite actions. Verify unrelated layouts and copies without the auction view are unaffected.
- Verify raw inputs, calculations and layout-authored presentation. Test edits to cloned source, clone and export/import dependencies, and existing edited copies.

## Related specs

- [Client Hunter Items](client-hunter-items.md)
- [Stream layouts](stream-layout.md)
- [Standalone client](standalone-client.md)
- [Roles](roles.md)
