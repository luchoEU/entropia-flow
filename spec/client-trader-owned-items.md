# Client Trader Owned Items Layout Specification
**Status:** Final contract for the client Trader Owned Items layout. | **Version:** 1.2.0 | **Last modified:** 2026-11-05

## Contract

Provide a selectable, reflowing client layout associated with the Trader role that matches the extension Trader dashboard's **Owned Items** section. Support both client modes. The layout contains only this section; existing layouts and selection remain available. Each overlay owns its presentation state; changes to Trader preferences and item data are shared with the active mode.

| Element | Contract |
| --- | --- |
| Header | Show `OWNED ITEMS`, the two-decimal PED total, item count, and expansion indicator. Toggle expansion from the header; controls do not toggle it. The count and total use enriched owned rows before text and favorites filtering, excluding favorite placeholders. The total sums raw values, or markup-adjusted values where available when MU is enabled. |
| Controls | Provide list/tree, favorites, MU, reserve deductions (R), hide auction items (A), and aggregate refined materials (G) controls. Apply R, A, and G using the same Trader inventory enrichment and saved settings as the extension. |
| Filter | Filter names or containers by case-insensitive substring; offer a clear control when text is present. Retain the filter and omit the table when no rows match. |
| Favorites | Show only favorite names when enabled, with a star action and an `AUC` badge for auction rows. Include a zero-quantity, `0.00` value, `NOT OWNED` placeholder for each favorite absent from the enriched rows. Automatically show favorites when there are no owned rows and favorites exist. Star actions update shared favorites. |
| Hidden items | Each row has a hide/show action by name. Apply existing name, container, and value hide criteria. When criteria exist, provide show/hide hidden rows and unhide all controls; show hidden rows grayed. Unhide all clears all criteria and turns off showing hidden rows. |
| Table | Show action, Name, Qty, Value, and, in list view, Container. Mark auction rows with `AUC`. MU adds +MU, MU, and Total. Right-align numeric values. Default to Value descending; sortable headers show direction and follow the extension's sorting rules. MU itself is not sortable. |
| Tree | Group filtered rows by container in alphabetical order, using `(no container)` for an empty container. Show each group's filtered count and raw two-decimal PED total. Groups expand independently; provide expand all and collapse all controls. Preserve the selected sort order within groups. |
| Markup | Show markup-adjusted value minus raw value as +MU, the saved markup and unit as MU, and adjusted value as Total. Without markup show dashes for +MU and MU and the raw value for Total. Support inline editing, unit cycling, save and cancel; initialize missing markup to `100` percent. |
| Details | Selecting an item name toggles its inline detail panel. Show Type, Value, Markup, Reserve and Notes, with a dash for unavailable values. Use the base item for aggregated names. Allow editing markup, reserve in PED, and notes, with save and cancel; markup supports unit cycling and initializes missing values to `100` percent. |

Match the extension's compact card, controls, table, badges, selected row and detail panel. Keep the layout usable at narrow sizes with readable overflow, keyboard access and visible focus. List view, expanded section and MU off are the initial presentation defaults. Refresh on inventory, settings, favorites and item metadata updates. An empty inventory and empty favorites are valid. Show an actionable error when required data is unavailable or processing fails; report failed changes without claiming success and retain edits for retry.

## Table rendering

- Render only visible rows and nearby rows in list and tree views. Filtering, sorting, counts and totals use the full dataset.
- Keep scrolling, keyboard access, expanded details and in-progress edits usable as rows appear and disappear. Preserve the visible position on updates where possible.
- Preserve editable layouts and unrelated layouts.

## Hide responsiveness

- Show the requested hide or show change immediately in the originating overlay as pending, including affected rows, totals and groups. Reconcile with shared saved state; other overlays update from that state.
- Preserve newer actions when earlier responses or snapshots arrive. On a confirmed save failure, restore the affected state and show a readable error; reconcile an unknown outcome with saved state.
- Follow the shared [item action responsiveness contract](stream-layout.md#item-action-responsiveness), including correlated measurements.

## Data and layout ownership

Follow the [stream variables contract](stream-variables.md). Use the latest valid inventory snapshot, Trader preferences and favorites, and item metadata for the active mode. Expose their availability and errors through the client rendering pipeline; the layout and shared modules calculate and display the owned view. Preserve existing user edits and keep unrelated layouts usable when Trader data fails.

Reuse the inventory-change result when its inputs are unchanged, including after a Trader preference or favorite change. Recalculate Trader results when their inputs change. Invalidate cached results when relevant inputs change, and preserve the behavior of custom modules and layouts when safe reuse cannot be established.

## Acceptance coverage

- Verify both client modes with populated, empty, unavailable and updating inputs; expanded and collapsed sections; filtering and sorting; and independent overlays.
- Verify favorites and unowned placeholders, hidden criteria and actions, R/A/G enrichment, markup calculations and editing, and persisted shared changes including failure handling.
- Verify list and tree groups, totals, group expansion, auction badges, item details and edits, aggregated names, narrow sizes and keyboard access.
- Test scrolling, filtering, sorting, hiding and editing with thousands of items in both views. Compare render and click-to-visible-change timings with the baseline.
- Verify pending hide and show actions, failures, unknown outcomes, repeated actions, stale updates and multiple overlays in both views and client modes.
- Verify cache reuse and invalidation through the client rendering path, including custom layouts and modules. Measure correlated click-to-feedback, save, publication and final paint before and after the change.
- Exercise data publication and rendering in both modes, including changes and failures; verify cloned layouts, source edits and dependencies without affecting unrelated layouts.

## Related specs

- [Client Trader Auction](client-trader-auction.md)
- [Stream layouts](stream-layout.md)
- [Stream variables](stream-variables.md)
- [Standalone client](standalone-client.md)
- [Roles](roles.md)
