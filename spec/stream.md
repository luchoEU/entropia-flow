# Stream specification: inventory history and actions
**Status:** Final contract for inventory history and stream actions. | **Version:** 4.5.0 | **Last modified:** 2026-12-19

The Stream view shown across screens contains each starred layout once. Unstarred layouts, including the built-in default, do not appear there.

Stream data and calculation ownership are specified in [Stream variables](stream-variables.md). Shared formula modules and their evaluation are specified in [Stream formula modules](stream-formula-module.md).

The Variables layout and its editable clones receive source inputs as `streamVariables` and prepare display rows in layout JavaScript. Shared module outputs and their aliases are excluded. Legacy Variables copies retain their `variableRows` input. Cloning preserves these dependencies without relying on the original layout ID. Live values update independently, and unrelated layouts and explicitly defined user fields retain their behavior. See the [layout specification](stream-layout.md#generated-overview) for validation.

## Account and refresh status

In both client modes, expose primitive account and refresh inputs, including status, monitoring state, next-refresh deadline and actionable errors. Layouts or shared modules construct status messages. Preserve supported legacy layouts. `accountStatus.accountAvatar` is the applicable avatar name, and legacy layouts receive the corresponding compatibility value. Keep inputs current across account and monitoring changes, clear stale values, and discard events from earlier sessions.

The hunting layout uses RefreshManager's wording: `updates in MM:SS` while monitoring, `safe to refresh in MM:SS` when monitoring is paused, and `updates now` or `safe to refresh now` when due. Show this status independently of whether inventory-based hunting totals are available. Update scheduled countdowns at least once per second. A persistent loading or error status takes precedence over the countdown. Never expose credentials or session secrets.

Standalone layouts, including the hunting layout, display consecutive countdown seconds during normal operation even when a full stream calculation takes longer than one second. Derive the displayed value from the actual scheduled deadline and current time; delayed or suspended presentation catches up to the deadline rather than extending it. Account-state and deadline changes promptly replace or remove the countdown. Countdown updates must not change refresh scheduling, suppress other stream updates, or discard common, layout-local, or overlay data.

The status source remains current through stream startup, stream replacement, sign-in, sign-out, pause and resume, refresh, scheduled retries, and account changes. Verify the actual variables and rendered built-in layout with scheduled and unscheduled states, countdown progression, delayed startup, failures, and stale or replaced sessions; do not rely only on settings UI assertions.

Verify the rendered countdown with a deliberately slow full stream calculation, including consecutive seconds, deadline replacement, due-now and unscheduled states, and recovery after a delayed presentation. Verify concurrent changes to other common and layout-local data still reach the correct overlays, and that the scheduled refresh deadline is unchanged. Exercise the hunting layout on macOS.

## Raw inventory history

The stream exposes `inventoryHistory`, `inventorySessionBoundary`, `inventorySessionSettings`, and saved item metadata as source facts. The `currentInventory` and `inventorySettings` modules select the current snapshot and project markup settings; the `inventoryChanges` module defines inventory comparison logic in editable JavaScript.

Expose `inventoryHistory` in common stream data. It must contain the session baseline and each valid inventory snapshot through the latest, with enough original item and snapshot information to apply the same comparison rules as the legacy History page. Preserve the following:

- Item names, quantities, PED values, and containers
- Snapshot timestamps and deterministic ordering even when timestamps match
 Preserve the original value representation needed for accurate differences. Distinguish inventory snapshots from log-only entries; do not compare an invalid or missing item list as an empty inventory.

Expose the selected session boundary and the exclusion and markup inputs needed to reproduce Hunter calculations. The module must be able to determine whether a valid baseline and latest snapshot exist. The current inventory and game-log formula modules provide the documented item, inventory timestamp and game-log outputs; layout-local formulas retain their documented meanings. Expose avatar identity as a source fact where needed to filter global events.

The baseline-to-latest comparison produces the session difference using the existing legacy comparison semantics. A separate comparison of consecutive valid snapshots is required to attribute auction activity to the update in which it occurred. Repeated timestamps must not collapse distinct snapshots. Reset selects the current inventory as baseline; undo restores the prior boundary and inputs.

The default inventory-change module and its migration requirements are specified in [Stream formula modules](stream-formula-module.md).

## Stream actions

Stream actions support inclusion, exclusion, markup, session reset, and undo. Reset and undo require background acknowledgement and report failures.

Expose stream actions for domain-data changes needed by stream consumers, including Hunter. Reuse existing actions where they provide the required behavior; extend the action interface where necessary. At minimum, support:

- Item inclusion and exclusion
- Markup changes
- Session reset and undo
- Select a valid historical inventory snapshot as the session baseline by its timestamp, with the same semantics as the legacy History tab and without resetting the game log.

Actions must report success or failure and cause affected stream variables and formulas to refresh after successful changes. Consumers read the resulting domain state from the stream rather than modifying it directly. Presentation-only choices such as filtering and sorting can remain local to the consumer.

Expose the historical baseline action to layout interactions in both client modes and document its syntax and parameters in the reference available to the customization chat. Validate the timestamp against available inventory snapshots and reject invalid requests without changing the baseline. Verify selection, refresh, errors, and preservation of the game log.

## Acceptance coverage

- History comparisons match legacy behavior, including unchanged snapshots, duplicate timestamps, invalid entries, reset, and undo. Exclusion and markup changes refresh derived results.
- Stream actions report errors and refresh affected values on success; presentation-only state does not alter domain data.
- Game-log events target an update of their derived layout values on screen within 200 milliseconds of entering the standalone client. This is a measured responsiveness objective, not a guarantee when calculations take longer or a cancellation deadline. Finish each calculation already in progress; accumulate events received during it and calculate their combined effects together in a subsequent update rather than queueing a calculation for each event. Aim to batch events at roughly 200 ms intervals without losing effects or indefinitely postponing the latest state. Preserve the complete common, layout-local, and overlay data and existing formula semantics.
- Measure elapsed time from an event entering the standalone client to the affected calculated value appearing in an overlay, using correlated events and an isolated representative hunting layout and game log. Correlate receipt, calculation, publication, and completion of the render that displays the corresponding value across processes; do not record game-log contents, account secrets, or personal data. Report calculation duration and end-to-end latency separately, including under a sustained event stream; verify the displayed values against the input events.
- Measure variable refresh time by source, module, layout, and layout function. Break down cache checks and interpreter setup. Report counts and durations without variable values or personal data. Verify using the running macOS client's production functions and inputs.

The bundled hunting layout requires a finite inventory snapshot timestamp before calculating inventory-based hunting totals. When the timestamp is missing or invalid, it displays an unavailable message and leaves those totals blank; independently computed damage per second remains available.

## Long-session performance

| Case | Requirement |
| --- | --- |
| Built-in Hunting layout open | Unchanged inventory history is not re-validated or re-fingerprinted on each calculation. |
| Only the clock changed (standalone client) | After a calculation ends, rest for as long as it took, up to 1 second, before recalculating. Events and user actions do not wait. |
| A layout or module names a large input, or a word such as `this`, only in a comment | The comment does not count as access, so no large input is copied for it. |
| Game events keep arriving while the log snapshot is prepared (standalone client) | Keep the prepared snapshot; the next calculation adds only the newer events. |
| Diagnostics | Each timing summary includes time per layout phase (input preparation, cache key, script, state, output), plus history snapshot and game-log entry counts. Record no values or personal data. |

Verify with a full-size game log and inventory history: an idle client with the Hunting layout open is not calculating continuously, and results stay unchanged.

## Windows stream startup

A stream window remains in its loading state until actual layout data is available. Once ready, unrelated settings updates and late window initialization must not replace the stream with loading. Standalone mode does not depend on extension connection status, describes local startup as such, and shows a startup error if the local stream cannot start; extension mode returns to waiting when its connection is lost or stream data is reset. Render requests arriving during an in-progress render must eventually display the latest state. Shared stream snapshots and their version markers are published in order; an earlier startup reset must not overwrite newer layout data.

## Related specs

- [Stream formula modules](stream-formula-module.md)
- [Hunter](hunter.md)
- [Roles](roles.md)
