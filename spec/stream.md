# Stream specification: inventory history and actions
**Status:** Final contract for inventory history and stream actions. | **Version:** 4.0.7 | **Last modified:** 2026-11-01

The Stream view shown across screens contains each starred layout once. Unstarred layouts, including the built-in default, do not appear there.

Shared formula modules and their evaluation are specified in [Stream formula modules](stream-formula-module.md).

The Variables layout and its editable clones receive a `variableRows` list of common stream variable names and display values when needed by their overview or overlay. Cloning preserves that data dependency without relying on the original layout ID. Live values update independently for each layout, and unrelated layouts and explicitly defined user fields retain their behavior. See the [layout specification](stream-layout.md#generated-overview) for overview and clone validation.

## Raw inventory history

The stream exposes `inventoryHistory`, `inventorySessionBoundary`, `inventorySessionSettings`, `inventoryMarkups`, and `inventoryAvatarName`. The default module defines its inventory comparison logic in editable JavaScript.

Expose `inventoryHistory` in common stream data. It must contain the session baseline and each valid inventory snapshot through the latest, with enough original item and snapshot information to apply the same comparison rules as the legacy History page. Preserve the following:

- Item names, quantities, PED values, and containers
- Snapshot timestamps and deterministic ordering even when timestamps match
 Preserve the original value representation needed for accurate differences. Distinguish inventory snapshots from log-only entries; do not compare an invalid or missing item list as an empty inventory.

Expose the selected session boundary and the exclusion and markup inputs needed to reproduce Hunter calculations. The module must be able to determine whether a valid baseline and latest snapshot exist. Existing `items`, `inventoryTime`, game-log variables, and layout-local formulas retain their documented meanings. Reuse existing variables when they supply the required raw data; expose avatar identity if necessary to filter the existing `global` data.

The baseline-to-latest comparison produces the session difference using the existing legacy comparison semantics. A separate comparison of consecutive valid snapshots is required to attribute auction activity to the update in which it occurred. Repeated timestamps must not collapse distinct snapshots. Reset selects the current inventory as baseline; undo restores the prior boundary and inputs.

The default inventory-change module and its migration requirements are specified in [Stream formula modules](stream-formula-module.md).

## Stream actions

Stream actions support inclusion, exclusion, markup, session reset, and undo. Reset and undo require background acknowledgement and report failures.

Expose stream actions for domain-data changes needed by stream consumers, including Hunter. Reuse existing actions where they provide the required behavior; extend the action interface where necessary. At minimum, support:

- Item inclusion and exclusion
- Markup changes
- Session reset and undo

Actions must report success or failure and cause affected stream variables and formulas to refresh after successful changes. Consumers read the resulting domain state from the stream rather than modifying it directly. Presentation-only choices such as filtering and sorting can remain local to the consumer.

## Acceptance coverage

- History comparisons match legacy behavior, including unchanged snapshots, duplicate timestamps, invalid entries, reset, and undo. Exclusion and markup changes refresh derived results.
- Stream actions report errors and refresh affected values on success; presentation-only state does not alter domain data.

The bundled hunting layout requires a finite inventory snapshot timestamp before calculating inventory-based hunting totals. When the timestamp is missing or invalid, it displays an unavailable message and leaves those totals blank; independently computed damage per second remains available.

## Windows stream startup

A stream window remains in its loading state until actual layout data is available. Once ready, unrelated settings updates and late window initialization must not replace the stream with loading. Standalone mode does not depend on extension connection status, describes local startup as such, and shows a startup error if the local stream cannot start; extension mode returns to waiting when its connection is lost or stream data is reset. Render requests arriving during an in-progress render must eventually display the latest state. Shared stream snapshots and their version markers are published in order; an earlier startup reset must not overwrite newer layout data.

## Related specs

- [Stream formula modules](stream-formula-module.md)
- [Hunter](hunter.md)
- [Roles](roles.md)
