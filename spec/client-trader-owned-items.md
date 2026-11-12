# Client Trader Owned Items Layout Specification
**Status:** Final contract for the client Trader Owned Items layout. | **Version:** 1.4.0 | **Last modified:** 2026-11-12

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

## Item usage

The Trader dashboard and the client Trader Owned Items layout provide Item Usage in the selected item's detail panel, using the base item name for aggregated rows. Keep the existing detail fields and editing available. Load usage from the same sources and shared item metadata as Legacy; display loading, empty and error states and a reload action. A failed or unavailable lookup must not prevent the rest of the owned list or item details from working.

Show the blueprints that use the item in Favorite, Owned and Not Owned groups using the same categorization and shared blueprint favorites and ownership data as Legacy. Show each blueprint's name and quantity per click, including an indication when the quantity is unavailable or loading. Support the Legacy favorite actions and blueprint navigation, with changes reflected across Trader and Legacy. Show the Legacy empty message when there are no matching favorite or owned blueprints.

Show refining outputs with the refined material and quantity of the selected ingredient required. Selecting an output opens its item details and usage, allowing traversal of refining chains and return to earlier items. Preserve the selected owned row and its list context while navigating. Provide sortable and filterable usage tables consistent with Legacy, keyboard access, and usable narrow layouts. Share loaded data and saved favorites across views; overlay-specific navigation and presentation state remain independent.

## Table rendering

- Render only visible rows and nearby rows in list and tree views. Filtering, sorting, counts and totals use the full dataset.
- Apply virtualization to the built-in Owned Items table when client styling adds classes to its root element, while preserving the additional classes and leaving unrelated or unsupported layouts unchanged.
- Keep scrolling, keyboard access, expanded details and in-progress edits usable as rows appear and disappear. Preserve the visible position on updates where possible.
- Preserve editable layouts and unrelated layouts.

## Markup editor timing

Measure the Mac client's Trader Owned Items markup editor from the edit-button click through the first painted frame showing the corresponding editable control. Record elapsed milliseconds for the intervening state update and rendering stages and report the results in a timing table, including the total click-to-visible time. Identify the client mode, view, and item count for each measurement; distinguish measured values from unavailable stages. Measurements must not include item names or inventory contents and must not change editing behavior.

Correlate each click across the overlay and standalone client pipeline. Report state-message delivery, queue wait, overlay-state persistence, wait for the refresh, calculation, publication, overlay receipt, and matching render and paint as separately identifiable milestones, with elapsed times and durations where the boundaries are observed. Attribute a refresh only when it contains the requested edit state; report missing, superseded, failed, or overlapping stages honestly rather than assigning unrelated activity to the click. Use a consistent clock across processes or report only valid local durations. Keep diagnostics bounded and anonymous.

Break down publication for the same correlated click into filtering, delta calculation, client snapshot update, serialization, publication queue wait, snapshot storage write, and version storage write. Report each observed duration in the timing table, identify overlapping or unavailable stages, and do not report a publication as belonging to a click unless the published result contains its requested edit state.

Measure direct command and update delivery under the [desktop client communication contract](client-common.md#relay-and-game-log-monitoring). Show the transport, any fallback, and click-to-visible time alongside the storage-based baseline; mark unused stages as not applicable.

For the matching direct update, measure main-process snapshot preparation and relay serialization, send, relay receipt and forwarding, overlay message arrival, parsing and matching. Record the message size and identify each process and correlation; report local durations and only compare timestamps when their clocks are comparable. Show missing or overlapping stages honestly without logging snapshot contents or item names.

Break down the matching editor render into virtual-list preparation, template rendering and HTML conversion, virtual-node conversion, DOM patching, focus and scroll restoration, layout sizing, and virtualization setup. Report correlated elapsed times and per-stage durations through editor DOM readiness, including any unaccounted time; distinguish nested measurements and unavailable stages. Record paint separately and do not expose item data.

For that render, report whether Owned Items virtualization is active and the number of rendered item rows and spacer rows. Break layout sizing down into viewport fitting, content width and height reads, resize calculation, and style updates, with durations and unavailable operations identified. Keep the sizing total separate from its constituent measurements and avoid additional layout reads that could distort the result.

## Hide responsiveness

- Show the requested hide or show change immediately in the originating overlay as pending, including affected rows, totals and groups. Reconcile with shared saved state; other overlays update from that state.
- On the development Mac with at least 2,380 owned items, show the updated list within 500 ms of a hide click. Measure through the first painted frame containing the changed list, not merely the pending indicator or publication.
- Preserve newer actions when earlier responses or snapshots arrive. On a confirmed save failure, restore the affected state and show a readable error; reconcile an unknown outcome with saved state.
- Follow the shared [item action responsiveness contract](stream-layout.md#item-action-responsiveness), including correlated measurements.

## Data and layout ownership

Follow the [stream variables contract](stream-variables.md). Use the latest valid inventory snapshot, Trader preferences and favorites, and item metadata for the active mode. Expose their availability and errors through the client rendering pipeline; the layout and shared modules calculate and display the owned view. Preserve existing user edits and keep unrelated layouts usable when Trader data fails.

Reuse the inventory-change result when its inputs are unchanged, including after a Trader preference or favorite change. Recalculate Trader results when their inputs change. Invalidate cached results when relevant inputs change, and preserve the behavior of custom modules and layouts when safe reuse cannot be established.

## Acceptance coverage

- Verify both client modes with populated, empty, unavailable and updating inputs; expanded and collapsed sections; filtering and sorting; and independent overlays.
- Verify favorites and unowned placeholders, hidden criteria and actions, R/A/G enrichment, markup calculations and editing, and persisted shared changes including failure handling.
- Verify list and tree groups, totals, group expansion, auction badges, item details and edits, aggregated names, narrow sizes and keyboard access.
- Verify Item Usage in the Trader dashboard and both client modes: loading, reload, empty and error states; favorite, owned and other blueprint categories and quantities; shared favorite updates and blueprint navigation; refining output traversal and return; aggregated names; sorting, filtering and independent overlays.
- Test scrolling, filtering, sorting, hiding and editing with thousands of items in both views. Compare render and click-to-visible-change timings with the baseline.
- Exercise the client-styled built-in layout through the rendering path and verify that list and tree views retain styling and render a bounded set of rows.
- Verify pending hide and show actions, failures, unknown outcomes, repeated actions, stale updates and multiple overlays in both views and client modes.
- Measure hide click to the painted updated list on the development Mac with at least 2,380 items; report the item count, view, client mode and measured latency.
- Verify cache reuse and invalidation through the client rendering path, including custom layouts and modules. Measure correlated click-to-feedback, save, publication and final paint before and after the change.
- Verify that markup editor timing begins at the edit click, ends only after the matching control is painted, and produces a correlated timing table for the Mac client without exposing inventory data.
- Verify the breakdown across message delivery, persistence, refresh, calculation and publication, including concurrent actions, superseded updates and missing milestones.
- Verify publication stage timings against the same click, including queued writes, unchanged results, concurrent publications, failures, and superseded edit state.
- Verify the direct-update breakdown and message size for the matching click, including multiple overlays, missing stages, reconnects and overlapping updates, without exposing inventory data.
- Verify the render-stage breakdown for the matching editor, including overlapping renders and missing or superseded clicks, without exposing inventory data.
- Verify virtualization status and DOM row counts and the individual sizing measurements for the matching render, including layouts where virtualization or sizing is unavailable.
- Exercise data publication and rendering in both modes, including changes and failures; verify cloned layouts, source edits and dependencies without affecting unrelated layouts.

## Related specs

- [Client Trader Auction](client-trader-auction.md)
- [Stream layouts](stream-layout.md)
- [Stream variables](stream-variables.md)
- [Standalone client](standalone-client.md)
- [Roles](roles.md)
