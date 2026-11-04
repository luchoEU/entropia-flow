# Client Trader Auction Layout Specification
**Status:** Final contract for the client Trader auction and favorites layout. | **Version:** 1.2.0 | **Last modified:** 2026-11-04

## Contract

Provide a selectable, reflowing client layout associated with the Trader role that matches the extension Trader dashboard's **On Auction** section, including its optional favorites view. Support both client modes. Each overlay owns its presentation state; favorite actions update the shared favorite names for the active mode. Existing layouts and selection remain available. The layout contains only this section.

| Element | Contract |
| --- | --- |
| Header | Show `ON AUCTION` or, with favorites enabled, `ON AUCTION + FAVORITES`, the two-decimal PED total, count, and expansion indicator. The total sums the raw values of auction rows and the count is their number, unaffected by the filter or favorites view. When collapsed, show the count beside the total; when expanded, show `(count items)` below. Toggle expansion from the header. |
| Filter | When expanded, filter names by case-insensitive substring, with a clear control when text is present. With no matching rows, retain the filter and omit the table. |
| Favorites | The star toggle is off initially. When enabled, show every auction row plus each favorite name absent from auction. For an absent favorite use the first matching enriched owned row; if none exists, show quantity `0`, value `0.00`, and container `NOT OWNED`. Show favorite stars and an `AUC` badge for auction names in this view. Toggling a row's star adds or removes its name from shared favorites. |
| Table | Show Name, Qty and Value, with numeric columns right-aligned. In favorites view, keep the star and auction badge column compact and left-aligned with the table edge, without unused space before the stars. Default to Value descending. Sort by each header, show the direction, toggle direction on repeated selection, and start a newly selected column ascending. Compare names case-insensitively and quantities and values numerically. |

Auction rows come from inventory rows whose container is `AUCTION`; preserve separate rows. Refresh from current inventory and favorites after updates. Match the extension's compact card, header, filter, star toggle, badges, and table. Keep the layout usable at narrow sizes with readable overflow, keyboard access, and visible focus. Show an actionable unavailable or error state when required data cannot be obtained; report favorite action failures without claiming success.

Use the latest valid inventory snapshot and the active mode's saved Trader favorites. An empty inventory or an empty favorites list is valid data and displays an empty section. Propagate these inputs through the client rendering pipeline in both modes and update the overlay when either changes. A failure to load or process one input must not be silently presented as a generic inventory-or-favorites failure: identify the unavailable input or processing failure and offer an action appropriate to the current mode. Keep unrelated layouts usable when Trader data fails.

## Data and layout ownership

Follow the [stream variables contract](stream-variables.md). Expose inventory, Trader favorites and settings with availability and errors; the layout and its shared modules calculate and display the auction view.

Preserve existing user edits. Older copies using the auction placeholder continue to work without rewriting their source. Favorites remain shared and presentation state remains independent per overlay. Unrelated layouts remain unaffected.

## Acceptance coverage

- Verify both client modes with populated, empty, unavailable, expanded, collapsed, filtered, sorted, and updating data.
- Verify auction totals remain unchanged by filtering and favorites, multiple auction rows remain separate, and owned and unowned favorite fallbacks match the extension.
- Verify adding and removing favorites, action failures, independent overlays, and narrow sizes.
- Exercise the complete data publication and client-render path in both modes with populated inventory, empty inputs, updates, and input or processing failures; verify the overlay shows the actual auction and favorite rows.
- Verify newly created and existing Trader Auction clones, including edited copies with the auction view intact, render and update correctly with independent overlay state and shared favorite actions. Verify unrelated layouts and copies without the auction view are unaffected.
- Verify raw inputs, calculations and layout-authored presentation. Test edits to cloned source, clone and export/import dependencies, and existing edited copies.

## Related specs

- [Client Hunter Items](client-hunter-items.md)
- [Stream layouts](stream-layout.md)
- [Standalone client](standalone-client.md)
- [Roles](roles.md)
