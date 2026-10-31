# Stream specification: shared formulas and inventory history
**Status:** Final contract for shared formula modules and inventory history. | **Version:** 4.0.4 | **Last modified:** 2026-10-31

The Stream view shown across screens contains each starred layout once. Unstarred layouts, including the built-in default, do not appear there.

## User-defined formula modules

A module contains:

- An editable unique ID and display name
- Editable description, author, and Markdown help text
- A last-modified timestamp
- JavaScript source
- Declared module dependencies

Users can create, edit, and delete modules. Renaming an ID updates declared module and layout dependencies and Hunter’s module assignment; references in source code and templates must be updated by the user. Persist user edits across restarts. Supply an editable default inventory-change module for Hunter; users own its contents after creation. Upgrades must not silently overwrite user edits.

Evaluate modules independently of the selected stream layout. A module receives common raw stream variables and the outputs of its declared dependencies. Expose its results under its ID, for example `inventoryChanges.deltaItems` and `inventoryChanges.auctionChanges`, to both layout formulas/templates and the Hunter dashboard. Namespaces prevent collisions with common variables and other modules. Treat changed top-level variables as module exports, using the same evaluation rules as layout JavaScript. List them as formula variables using their module-qualified names in the shared stream. The layout and module editors share the Variables table; the module editor shows its own exported variables by local name. Module outputs must support the arrays and objects needed for inventory differences. JavaScript formulas use stream variables and functions defined in their own source; no runtime helper functions are injected.

Layouts can declare module dependencies using the same comma-separated ID field as modules. Persist dependencies through export and import, make their qualified outputs available in layout JavaScript and the Variables table, and report missing or failed dependencies in the layout. Existing layouts continue to access shared outputs without declarations.

Evaluate dependencies before dependents. Surface an actionable error naming affected modules for:

- Missing dependencies
- Cyclic dependencies
 A failing module must not prevent unrelated modules from working. Recompute affected results when inputs or module definitions change, including:

- Inventory updates
- Session reset and undo
- Exclusion and markup changes
 Initial implementation may recompute all modules on an update. Previously saved disabled modules are evaluated normally.

Show current common variables, declared dependency outputs, and the selected module's current local exports or evaluation error in the shared Variables table. Keep live stream variables in memory rather than browser local storage so large inventory histories do not exceed its quota, and yield to browser events between calculations. If a required module is deleted, fails, or produces missing or invalid outputs, Hunter displays a clear unavailable/error state rather than silently presenting stale or fabricated results. Allow the user to repair or restore the default module without overwriting their source automatically.

Send the initial view state without waiting for stream formulas. Request a fresh calculation on connection or reload, deliver its results separately, and yield during long module calculations so the view remains responsive.

Reuse parsed JavaScript programs across evaluations, with a fresh interpreter for each execution. Load only referenced stream values when global access is statically apparent; retain the full context for dynamic global access. Reuse the unchanged default inventory module's results while its inventory history, session boundary, session settings, and markups are unchanged. Recalculate after any of those inputs change; custom module source is evaluated normally.

## Raw inventory history

The stream exposes `inventoryHistory`, `inventorySessionBoundary`, `inventorySessionSettings`, `inventoryMarkups`, and `inventoryAvatarName`. The default module defines its inventory comparison logic in editable JavaScript.

Expose `inventoryHistory` in common stream data. It must contain the session baseline and each valid inventory snapshot through the latest, with enough original item and snapshot information to apply the same comparison rules as the legacy History page. Preserve the following:

- Item names, quantities, PED values, and containers
- Snapshot timestamps and deterministic ordering even when timestamps match
 Preserve the original value representation needed for accurate differences. Distinguish inventory snapshots from log-only entries; do not compare an invalid or missing item list as an empty inventory.

Expose the selected session boundary and the exclusion and markup inputs needed to reproduce Hunter calculations. The module must be able to determine whether a valid baseline and latest snapshot exist. Existing `items`, `inventoryTime`, game-log variables, and layout-local formulas retain their documented meanings. Reuse existing variables when they supply the required raw data; expose avatar identity if necessary to filter the existing `global` data.

The baseline-to-latest comparison produces the session difference using the existing legacy comparison semantics. A separate comparison of consecutive valid snapshots is required to attribute auction activity to the update in which it occurred. Repeated timestamps must not collapse distinct snapshots. Reset selects the current inventory as baseline; undo restores the prior boundary and inputs.

## Default inventory-change module and migration

Provide an editable user-owned default module that derives session inventory differences from `inventoryHistory` using the legacy History comparison rules. Its output includes the rows and exclusion information needed by consumers. The module can expose additional per-update results for the Hunter auction behavior specified in [hunter.md](hunter.md).

Remove the built-in common `deltaItems` stream variable once the shared formula replacement is available. It currently contains only non-excluded rows; consumers that need those semantics must filter the replacement accordingly. Audit bundled layouts and update them. Custom layouts may reference the removed name: provide a migration notice and instructions to reference the shared module output, without silently changing the meaning of an existing name. Do not change the semantics of existing shared delta variables for other roles or layouts as a side effect of the Hunter migration.

## Stream actions

Stream actions support inclusion, exclusion, markup, session reset, and undo. Reset and undo require background acknowledgement and report failures.

Expose stream actions for domain-data changes needed by stream consumers, including Hunter. Reuse existing actions where they provide the required behavior; extend the action interface where necessary. At minimum, support:

- Item inclusion and exclusion
- Markup changes
- Session reset and undo

Actions must report success or failure and cause affected stream variables and formulas to refresh after successful changes. Consumers read the resulting domain state from the stream rather than modifying it directly. Presentation-only choices such as filtering and sorting can remain local to the consumer.

## Acceptance coverage

- Two layouts consume the same module output; editing the module updates both regardless of the selected layout.
- Dependencies run in order; missing, cyclic, and failing modules are reported without breaking unrelated modules. Module edits survive restart and upgrade.
- History comparisons match legacy behavior, including unchanged snapshots, duplicate timestamps, invalid entries, reset, and undo. Exclusion and markup changes refresh derived results.
- Existing layout-local formulas continue to run, and migration guidance covers removed `deltaItems` references.
- Stream actions report errors and refresh affected values on success; presentation-only state does not alter domain data.

## Related specs

- [Hunter](hunter.md)
- [Roles](roles.md)
