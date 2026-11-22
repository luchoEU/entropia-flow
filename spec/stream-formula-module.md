# Stream Formula Module Specification
**Status:** Shared formula modules and default inventory-change contract. | **Version:** 2.5.0 | **Last modified:** 2026-11-17

## User-defined formula modules

A module contains:

- An editable unique ID and display name
- Editable description, author, and Markdown help text
- A last-modified timestamp
- JavaScript source
- Declared module dependencies

Users can create, edit, and delete modules. Renaming an ID updates declared module and layout dependencies and Hunter’s module assignment; references in source code and templates must be updated by the user. Persist user edits across restarts. Supply an editable default inventory-change module for Hunter; users own its contents after creation. Upgrades must not silently overwrite user edits.

Provide an editable `traderInventory` module for the Trader Auction layout. Initialize it for new installations and once for existing installations with modules, without replacing a module with the same ID. Preserve an explicitly empty module list and do not restore a module the user later deletes. Report a missing dependency in layouts that require it.

The Trader module exposes `legacyAuction` and `legacyAuctionError` for existing auction consumers. The legacy value retains the former auction rows, owned inventory and favorites shape. Resolve the former unqualified names in each consumer's context without publishing them as common source values; retain user-owned values and report a missing or failed module.

Expose the host's source mode and whether Trader loading was attempted as raw inputs. The inventory-change module derives `inventorySourceError` from the inventory history and source mode; the Trader module derives `sourceError` from its source, attempt state and mode. Existing references to the former unqualified errors resolve in the consumer's context, while user-owned names retain precedence. Recalculate when the mode or source availability changes.

Provide an editable `hunterItems` module that resolves the configured Hunter inventory module and its execution error. The evaluator makes the selected module's isolated output and error available through `sharedModuleOutputs` and `sharedModuleErrors` when evaluating `hunterItems`; it evaluates the selected module first and reports missing, failed, or self-selected modules. The module exports `selectedOutput` and `selectedError`. Hunter's dashboard and bundled layout use these exports. Resolve former unqualified Hunter values in existing consumers without publishing them as common variables, and preserve user-owned modules and names.

Provide an editable `variablesCatalog` module that receives source records and their producer metadata, excluding formula outputs and compatibility aliases. It exposes `values`, `metadata`, and sorted display `rows`; the Variables layout uses the module. Existing layout and module references to `streamVariables`, `streamVariableMetadata`, and `variableRows` resolve in their own contexts, with explicit user values taking precedence. Evaluate the catalog when a consumer or module editor needs it, isolate its source records from editable code, and report a missing or failed module. The unchanged bundled formula may use an equivalent verified native projection.

The unchanged bundled Trader source may use an equivalent native implementation and cache when inputs are verified as safe plain data. For tracked first-party inventory revisions, reuse a validated result without rescanning unchanged inventory; invalidate it when the inventory revision, Trader settings, metadata, errors, source, or locale changes. Edited source and unverifiable inputs use the normal module evaluator. Verify equivalent outputs, cache invalidation and fallback in both modes.

The unchanged bundled game-log event, statistics and summary sources and the layout-navigation source may use equivalent native projections after validating their inputs as ordinary cloneable data. Game-log replay yields between bounded event batches and checks cancellation. Preserve event ordering, retained limits, trade deduplication, statistics and grouping, cancellation and input isolation. Edited source, shadowed globals, malformed input and data that cannot be verified use the normal evaluator. Verify equivalence and fallback with historical checkpoints, restart boundaries and long event streams in both modes.

Journal-owned snapshots may be verified while their detached records are copied in batches. Reuse that verification for the unchanged bundled game-log projections without repeating a full validation and input clone for each projection. Keep the verified snapshot private from editable code and isolate exported results. Unverified, unusual, or user-supplied source values use the normal validation and fallback path.

The event module exposes `recentLines`, the most recent 1,000 parsed records across its checkpoint and subsequent events. Resolve legacy `raw` references from this output when the journal source is present. If the journal source is unavailable, expose the independently retained parsed lines as a fallback source and report the journal failure.

For audited direct evaluation with tracked first-party inventory, reuse the inventory-history safety validation while its tracked source revision is unchanged, even when settings or other module inputs change. Validate those other inputs independently and recalculate their dependent results. Revalidate history when its source revision changes; unsafe, untracked, or unaudited inputs retain the normal validation and fallback behavior. Cover Trader and inventory-change actions, changed revisions, unsafe inputs, and native equivalence.

Evaluate modules needed by active consumers and their dependencies; when consumption cannot be determined safely, evaluate the broader module set. The extension and module editors retain the complete shared module view. A module receives common raw stream variables and the outputs of its declared dependencies. Expose its results under its ID, for example `inventoryChanges.deltaItems` and `inventoryChanges.auctionChanges`, to both layout formulas/templates and the Hunter dashboard. Namespaces prevent collisions with common variables and other modules. Treat changed top-level variables as module exports under the existing shared-module rules; the layout-specific return-object contract does not change module exports. List them using their module-qualified names in the shared stream. The layout and module editors share the Variables table. Each shared module output shows Source `module:<module ID>` (for example, `module:inventoryChanges`), including the selected module’s own exports shown by local name; layout-defined JavaScript variables use Source `local`. Sorting and filtering use the displayed source label. Preserve module-qualified names for shared outputs and the module editor’s existing prioritization of its own exports. Module outputs must support the arrays and objects needed for inventory differences. JavaScript formulas use stream variables and functions defined in their own source; no runtime helper functions are injected.

Provide an editable `overlayAppearance` module whose input includes the current overlay's background type and image assets. Evaluate it and its dependent modules with each overlay's own inputs when needed, and expose those per-overlay outputs to its formulas, templates, and inspection view. Legacy aliases of those outputs use the same overlay-specific results and follow the layout's declared dependencies. Preserve layout-specific image overrides and user-owned definitions. An unchanged bundled appearance formula may use an equivalent verified native projection; edited or unverifiable inputs use the normal evaluator.

Provide an editable `layoutVersions` module that compares the selected layout's saved definition snapshots for each overlay and its opening preview. Supply isolated snapshots and version selections, excluding conversation history and unrelated saved state. Preserve history, selection behavior, image-change summaries and user-owned module source. Existing layouts can access the comparison through `layoutVersionData`; the bundled comparison uses the module namespace. Report a missing or failed module without inventing comparison results. The unchanged bundled formula may use an equivalent native comparison for verified plain inputs; edited or unverifiable inputs use the normal evaluator.

Layouts declare module dependencies using the same comma-separated ID field as modules. Persist dependencies through export and import. A layout can access a module's qualified outputs and its legacy aliases in JavaScript, templates, and the Variables table only when it directly declares that module. A transitive dependency does not grant access to its outputs. Do not expose undeclared module outputs through common data, compatibility aliases, dynamic access, previews, snapshots, or another active layout. Common raw inputs and layout-local values remain available independently of module dependencies. Report missing or failed declared dependencies in the layout, and identify undeclared module references with an actionable instruction to add the dependency when they can be identified. Surface that instruction in the editor and layout validation as well as the rendered layout.

Resolve name collisions within each layout's available inputs. An undeclared module does not hide a raw input, image namespace, or legacy alias supplied by a declared module. When a layout declares a module whose ID is also a legacy alias, its module namespace takes precedence over that alias. Preserve the same resolution in previews and snapshots.

Bundled layouts declare every module whose outputs or legacy aliases they use, and clones retain those declarations. Preserve existing user-owned definitions and dependency lists; a user can add the required dependencies to restore access. Apply the same access rules in extension and standalone runtimes, including editor previews and Definition variables. Module-to-module dependency rules remain unchanged, and consumers outside layouts retain the outputs they require.

Evaluate dependencies before dependents. Surface an actionable error naming affected modules for:

- Missing dependencies
- Cyclic dependencies
 A failing module must not prevent unrelated modules from working. Recompute affected results when inputs or module definitions change, including:

- Inventory updates
- Session reset and undo
- Exclusion and markup changes
 An update may recompute all modules. Previously saved disabled modules remain eligible for evaluation.

Show current common variables, declared dependency outputs, and the selected module's current local exports or evaluation error in the shared Variables table. Keep live stream variables in memory rather than browser local storage so large inventory histories do not exceed its quota, and yield to browser events between calculations. If a required module is deleted, fails, or produces missing or invalid outputs, Hunter displays a clear unavailable/error state rather than silently presenting stale or fabricated results. Allow the user to repair or restore the default module without overwriting their source automatically.

Send the initial view state without waiting for stream formulas. Request a fresh calculation on connection or reload, deliver its results separately, and yield during long module calculations so the view remains responsive.

Reuse parsed JavaScript programs across evaluations, with a fresh execution environment for each execution. Load only referenced stream values when global access is statically apparent; retain the full context for dynamic global access. In first-party plain-data stream contexts, reuse an inventory module's results when its parsed program matches the bundled implementation and its inventory history, session boundary, session settings, markups, relevant globals, and locale are unchanged. Recalculate after any of those inputs change; callers without that trusted context evaluate it normally. A custom module is eligible for reuse only when its syntax and complete context can be verified as deterministic, ordinary data; otherwise evaluate it normally. Do not add inspections of untrusted contexts for bundled-module cache reuse beyond normal evaluation.

For this bundled implementation, log-only history entries retain their positions in the cache key but their unread contents do not affect the result. Recompute when a change affects the position or contents of an inventory entry, or changes an entry between log-only and inventory data. Ordinary shared references and absent optional inputs do not prevent safe reuse; unsafe or unverified contexts remain ineligible.

- Avoid copying unchanged data on trusted inventory-module cache hits. Fall back to validation when changes cannot be tracked safely.
- Verify cache invalidation and fallback. Measure signed-in macOS cache-hit time before and after.
- Reuse unchanged inventory comparisons when a new snapshot arrives. Recalculate affected results after history, baseline, exclusion, or markup changes; use the full calculation when reuse cannot be verified safely.
- Verify incremental results match full calculations for sales, transfers, duplicate stacks, resets, and incomplete history. Measure signed-in macOS refresh performance.

Bound asynchronous module evaluation by interpreter steps. Outside standalone mode, also bound it by elapsed time. Standalone calculations have no elapsed-time deadline and finish even when they exceed the responsiveness target; an interpreter step limit remains an execution error rather than a lateness deadline. A module that exceeds an applicable limit reports a clear module error and releases the calculation so unrelated modules and layouts can continue. Stopping or replacing a stream cancels its in-progress evaluation promptly; retries do not leave obsolete interpreters running or publish obsolete results. Preserve user-owned source and data. Do not reuse a custom module's result unless its complete inputs and dependencies are known to be unchanged.

Execute shared module JavaScript natively in a restricted, cancellable environment when it preserves module exports, dependency ordering, input isolation, errors and applicable execution limits. Deny user code access to application storage, network, credentials and host APIs. When native evaluation cannot establish equivalent behavior and isolation, use the bounded interpreter in a disposable worker where supported, or the yielding interpreter otherwise. Terminate obsolete work on cancellation and report errors without blocking unrelated modules.

Measure module evaluation, input preparation, cache validation, cache hits and fallback without logging values. Verify bundled and edited Trader modules, representative custom and dependent modules, cache invalidation, security restrictions, cancellation, execution limits, and equivalent outputs. Measure signed-in Mac refresh performance before and after.

Worker eligibility supports ordinary acyclic contexts containing shared object references and explicit undefined values, including game-log variables. Preserve these values when transferring the context. Cache eligibility remains conservative and independent of worker eligibility.

For the unchanged bundled inventory source with unshadowed globals used by its comparison and ordinary inventory rows, omit item-name groups whose ordered rows are identical across every valid inventory snapshot before evaluating comparisons. Preserve normal module-export semantics for `deltaNoMarkup` and `deltaWithMarkup`. Run its bundled comparison algorithm as trusted worker code when using the interpreter. Retain changed groups and all other source inputs. These optimizations do not alter inventory differences, session totals, auction activity, or saved inventory; edited module source receives the original data and uses the normal module evaluator.

Yield interpreter work through an event scheduling mechanism that remains responsive in hidden desktop windows and does not impose a clamped timer delay on every batch; provide a compatible fallback where necessary. Preserve the elapsed-time and step limits and check cancellation across yields. Verify that large custom modules can finish within the limit when their interpreter work fits the budget, that browser events can run, and that slow or cancelled modules remain bounded. Validate with the user's saved module and inventory without changing either.

Avoid repeating expensive custom-module work when the source and every observable input are known to be unchanged. Determine cache eligibility and dependencies conservatively; dynamic global access, time, randomness, side effects, or other untracked observations must not produce a stale cached result. Recompute whenever an observable input changes, preserve the existing JavaScript and dependency semantics, and keep cancellation and failure isolation. Measure first evaluation and repeated updates separately using representative large inventories and user-owned modules; a timeout alone does not constitute usable performance.

Provide an optimized execution path for computationally intensive user-owned modules, including large inventory comparisons, on their first evaluation and after inputs change. Preserve their source, results, dependency and error behavior, cancellation, and execution limits; do not grant network, storage, or host access beyond the existing interpreter. Use the bounded interpreter when equivalent behavior and isolation cannot be established. Validate output equivalence and measure first, unchanged-input, and changed-input evaluations in the desktop runtime using representative saved modules and inventory data.

## Standalone Modules layout

Provide a **Modules** layout in the Design role, styled and navigated like Design systems. List and filter shared modules, with controls to create, edit and delete them. The editor exposes module metadata, dependencies, JavaScript source, help, variables and errors. Changes persist across restarts and apply to all consumers. Validate changes, report failures, and keep the layout usable if a module fails.

Verify navigation, filtering, module management, validation and persistence in the standalone client.

## Default inventory-change module and migration

Provide an editable user-owned default module that derives session inventory differences from `inventoryHistory` using the legacy History comparison rules. Its output includes the rows and exclusion information needed by consumers. The module declares an `inventorySettings` dependency and reads its markup settings as part of the calculation. The module can expose additional per-update results for the Hunter auction behavior specified in [hunter.md](hunter.md).

The built-in common `deltaItems` variable is unavailable; the shared module output supplies inventory differences. The former variable contained only non-excluded rows, so consumers requiring those semantics filter the module output. Bundled layouts use the module output. Custom layouts referencing the removed name receive a migration notice and instructions to reference the module output; an existing name's meaning must not change silently. The shared delta outputs retain their semantics under the `inventoryChanges` module namespace for all roles and layouts.

## Acceptance coverage

- Two layouts consume the same module output; editing the module updates both regardless of the selected layout.
- Dependencies run in order; missing, cyclic, and failing modules are reported without breaking unrelated modules. Verify declared and undeclared qualified outputs and legacy aliases, transitive dependencies, dynamic access, previews, multiple overlays, bundled layouts, and existing user-owned layouts. Module edits survive restart and upgrade.
- Existing layout-local formulas continue to run, and migration guidance covers removed `deltaItems` references.
- Cover elapsed-time limits, cancellation during yielded evaluation, isolated module errors, retry without accumulating obsolete work, and preservation of edited module source. Verify the observed standalone stall recovers with the affected saved module on macOS.
- Exercise the affected inventory module with representative session data in a deterministic regression test. Its first and changed-input evaluations must produce valid inventory results within the execution limit, without reporting a module time-limit error.

## Related specs

- [Stream](stream.md)
- [Stream layouts](stream-layout.md)
- [Hunter](hunter.md)
