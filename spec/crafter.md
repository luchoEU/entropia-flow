# Crafter Role Specification
**Status:** Final contract for the Crafter role; implemented behavior is described below. | **Version:** 1.0.1 | **Last modified:** 2026-10-31

## Purpose

Add a Crafter role where players can search their own blueprints, discover blueprints in the connected catalog, and inspect recipes without entering Legacy mode. The Crafter role includes blueprint discovery, ownership, favorites, recipe planning and editing, material details, inventory-based sessions, and optional Google Sheets budgets.

“All blueprints” means all names returned by the configured catalog plus blueprints found in the player's inventory. The catalog may be incomplete. It does not mean other players' inventories, auction listings, or proof that every blueprint in the game is indexed.

## Legacy behavior and reuse

Paths below are relative to `chrome-extension/`.

| Capability | Existing implementation | Implication for Crafter |
|------------|-------------------------|-------------------------|
| Blueprint list and detail | `src/view/components/craft/CraftPage.tsx` | Preserve the list-to-detail workflow in the role dashboard. |
| Catalog plus owned blueprints | `src/view/application/atoms/craftTables.ts`, `craftBlueprintsItemsAtom` | Reuse the union and quantity aggregation, with explicit scopes. |
| Owned and edited filters | `src/view/components/craft/CraftBlueprintList.tsx` | Replace single-letter controls with clear labels. Edited-only filtering is deferred. |
| Catalog source | `src/web/nexus.background.ts`, `src/background/view/viewTab.ts` | Nexus `/blueprints` API supplies names; the former HTML extraction no longer matches the client-rendered page. Startup loading is conditional; Crafter also requests loads explicitly and receives loading/error responses. |
| Favorites | `src/view/application/atoms/craft.ts`, `staredAtom`, `setBlueprintStaredAtom`; `CraftFavoriteList.tsx` | Share favorites across Legacy and Crafter. Favorites must remain visible without loaded recipe data. |
| Recipe data | `src/web/state.ts`, `BlueprintWebData`; `loadCraftBlueprintAtom` in `atoms/craft.ts` | Load details on selection; names do not require recipe preloading. |
| Recipe editing, material navigation, budget actions | `src/view/components/craft/craftStubs.ts` | Legacy editing callbacks log TODO messages. Crafter uses new validated edit, material-navigation, and budget actions instead. |
| Unloaded detail | `src/view/components/craft/CraftBlueprint.tsx` | The prior missing-blueprint effect contained a TODO and returned empty. Crafter actively loads selections with visible states; Legacy detail selection now also starts a load. |
| Planet selector | `src/view/components/craft/CraftPlanet.tsx` | Legacy has no valid planets. Crafter derives them from real inventory storage locations and resolves nested containers. |
| Click calculations | `src/view/application/atoms/craft.ts`, `blueprintAutoCalcAtom` | Current calculations depend on budget and custom materials, and its `owned` field reflects the list option. Do not use that field as proof of ownership or promise general craftability. |

The legacy ownership helper selects inventory names containing `Blueprint` (`src/view/application/helpers/inventory.ts`, `getBlueprintList`). Reuse this supported inventory representation initially, and cover limited variants and duplicate stacks in tests.

## Role and navigation

- Add `Role.CRAFTER = 'crafter'`, label `Crafter`, and emblem `⚒️` to the role model. Follow existing dashboard-only routing with no Legacy tab bar.
- Selecting Crafter opens `CrafterDashboard` through `DashboardRouter`. Role selection persists through the existing role atom.
- Keep Legacy's crafting routes available and share underlying blueprint/favorite data.
- Use `/dashboard` for the list and `/dashboard/blueprints/:bpName` for Crafter details, gated to the Crafter role. Use existing name encoding helpers.
- Opening a detail directly, refreshing it, and browser Back must work. Returning to the list preserves query, scope, favorites filter, sorting, and scroll position during the current view session.
- Switching to a different role from a Crafter detail returns to that role's dashboard. Verify current route handling and role-change behavior rather than assuming the new nested route is already supported.

## Page layout

Use the existing [roles design system](extension-design-system.md): light surfaces, compact typography, role pills, restrained cards, and Unicode controls. Show the shared inventory/client status; catalog browsing remains available without a connected Windows client or loaded inventory.

The list includes:

- A title and labeled search input
- A scope selector and optional favorites filter
- A result count and catalog status
- Sortable results
 Keep one results table rather than two independently filtered lists.

### Search and filters

| Control | Required behavior |
|---------|-------------------|
| Search blueprints | Case-insensitive, trimmed, whitespace-separated terms; every term must match the blueprint name in any order. Empty query shows the full current scope. No regex interpretation. |
| My blueprints | Default scope. Includes only names with positive aggregate quantity in the latest loaded inventory. |
| All blueprints | Catalog names union owned names, deduplicated by the exact canonical name. Includes owned blueprints absent from the catalog. |
| Favorites only | Intersects the current scope and query; favorites do not imply ownership. |
| Sorting | Default name ascending; support name, owned quantity, and favorite status with a stable name tie-breaker. |

Search runs locally on names without fetching each recipe. Preserve meaningful name distinctions, including `(L)` variants. Do not merge near-matching names using fuzzy matching. Detail loading may use the existing rename helper without changing the ownership key.

A favorite missing from both catalog and inventory is not injected into All blueprints. Preserve its stored favorite entry so it reappears if the name returns to either source.

### Results

Each row shows:

- Blueprint name
- Ownership status and aggregate owned quantity
- Favorite control and detail action
 Quantity zero means unowned only when inventory is available; otherwise show `Unknown` ownership and `—` quantity. Inventory quantities represent the imported inventory data, not a validated remaining-click count for limited blueprints.

Use the existing sortable/virtualized table infrastructure. Favorite buttons must be reachable by keyboard, have accessible names and pressed state, and must not trigger row navigation. Show focus controls as well as hover controls. Label search and scope controls, and announce loading/error and result-count changes accessibly.

### Empty and unavailable states

- No inventory loaded: My blueprints explains that inventory sync is required and offers a switch to All blueprints. Do not present this as an empty collection.
- Inventory loaded with no blueprints: show “No owned blueprints found.”
- No query/filter matches: show “No matching blueprints” with a clear-filters action.
- Catalog loading: show progress while owned and cached catalog names remain searchable.
- Catalog failed with cache: keep cached names and show stale status with Retry.
- Catalog failed without cache: keep owned names, explain catalog unavailability, and offer Retry. An extraction yielding no names must not silently replace a previously populated cache.
- Inventory/client disconnected with cached inventory: retain results and identify them as the last synced inventory. Ownership is based on that snapshot, not live game verification.

## Blueprint details

Selecting any result, including a catalog-only blueprint, opens a detail with:

- Blueprint name, favorite control, ownership and quantity from inventory.
- Product, type, level, and profession when returned by `BlueprintWebData`.
- Recipe materials with required quantity per attempt and unit TT value when available.
- Owned quantity per material from the same inventory snapshot; show unknown when inventory is unavailable.
- Back-to-results action and explicit loading, unavailable, and retry states.

Keep unavailable numeric values as `—`, never manufactured zeroes. Preserve cached recipe data during refresh, label stale data after failure, and allow retry to issue a real load. A late response for blueprint A must not replace the selected blueprint B. Prevent duplicate concurrent loads for the same name. Opening an unowned recipe must not mutate inventory or mark it owned.

Use custom materials as the effective recipe when present, otherwise the loaded web recipe, and label local overrides. Recipe editing uses a validated local draft with explicit Save, Cancel, and Reset to web recipe actions. Unknown names on a direct detail route show an unavailable result and a Back action instead of a blank page.

## State and implementation boundaries

Reuse `rawInventoryItemsAtom`, `craftWebDataAtom`, `blueprintsAtom`, and `staredAtom`; preserve their storage keys and Legacy compatibility. Keep Crafter scope, query, favorites filter, sorting, and list-return state separate from Legacy's `craftOptionsAtom` so changing scopes does not alter Legacy filters. Persist Crafter scope and sort; retain query and scroll only for the current view session.

Derive a Crafter row model containing canonical name, ownership state, owned quantity, and favorite status. Ownership comes from inventory availability and positive aggregate quantities, independently of `blueprintAutoCalcAtom`. Put matching, merging, and inventory aggregation logic in helpers/derived atoms, not the dashboard component.

Extend catalog state with load status, error, and last successful refresh time while accepting the existing persisted `simpleBlueprintList` shape. Request catalog loading when Crafter needs it, including when the background startup flag is disabled; add a retry request and success/error response through the existing background/view messaging boundary. Keep the last successful list on failure. Timestamp existing cache as unknown until a successful refresh.

Use `loadCraftBlueprintAtom` as the starting point for detail loading. The shared loader now deduplicates concurrent requests, preserves cached data, and stores visible errors. `reloadBlueprintAtom` issues a real load, and favoriting a catalog-only name creates a shared blueprint entry for Legacy.

## Expanded blueprint details

All capabilities listed in the Legacy comparison are included in the detail implementation. Working controls replace Legacy placeholders; disabled Legacy purchase columns and unwired session actions are not treated as completed behavior.

### Recipe planning and costs

Show the following for each material:

- Material type and precise unit TT
- Quantity per attempt, available quantity, and per-material attempts
- Row TT cost, saved markup with its unit, and row cost including markup

Totals show:

- TT and markup cost per attempt
- Material-limited attempts and limiting ingredients
- Executable attempts when blueprint ownership and uses are known
 Zero-quantity optional materials do not limit attempts. Unknown prices stay unknown, rather than becoming zero.

Each recipe markup cell has a Hunter-style pencil action visible on row hover or keyboard focus (always visible on touch). Inline editing supports live recalculation, cycling the unit, Save/Enter, and Cancel/Escape. Cancel restores both the original value and unit. Blank resets to the default TT price, and invalid or negative values are not saved. Editing an unset markup starts with 100%.

Markup semantics match the shared item model: percent multiplies TT by percentage/100, plus adds the saved PED amount per item, and PED per thousand prices quantity/1000. Local item type/value overrides take precedence over web data; web recipe values remain available for custom recipes by matching material name. Preserve up to 15 significant digits with at least two fractional digits and without a fixed four-decimal cap; suppress binary floating-point arithmetic noise.

Limited blueprint stack quantity is not assumed to be remaining attempts. Provide an explicit remaining-uses input for limited blueprints; cap the executable-attempt total only with that value. Material-limited attempts remain visible independently.

### Planet inventory and locations

Provide All locations plus planets found in imported `STORAGE (Planet …)` or `STORAGE (…)` locations. A selected planet includes carried items and storage on that planet, including items nested in containers resolved by reference/name. Exclude auction and unknown locations from planet-specific availability; All locations preserves the full snapshot. Ownership and material availability use the same chosen scope. Show individual matching stacks with quantity, TT value, and full container breadcrumbs.

### Residue calculator

Show residue top-up PED and units for one successful output using explicit target TT, crafted TT before residue, and residue unit TT inputs. Prefill target TT from product maximum TT when available. Do not invent crafted TT, compatible residue types, success probability, or automatic residue consumption per attempted click. Show unknown units until a valid positive unit TT is supplied. Label this as a top-up estimate for the entered outcome.

### Material and product details

Make every ingredient and the product expandable. Include:

- Saved markup and its unit, and editable notes
- Local type/value override Save/Reset
- Raw-material breakdown with load/retry/source states
- Inventory locations and a source link when supplied by the loader
 Reuse shared item state so changes appear in other roles. Changing or clearing an override must immediately recalculate the recipe.

For craftable ingredients, list matching blueprints from the loaded catalog and owned names. Follow a recipe without losing the parent; maintain a breadcrumb trail with Back. Guard self-references and cycles, and let the user return directly to search. Lazy-load only selected recipes/materials.

### Recipe editing

Initialize a draft from effective recipe materials. Support material-name suggestions, quantity changes, add, remove, reorder, Save, Cancel, and Reset to web recipe. Validate nonempty names, unique names, finite nonnegative quantities, and at least one positive requirement. Invalid drafts must not update the saved recipe. Save persists through shared `blueprintsAtom`; refresh must preserve it. Reset removes only local recipe overrides.

### Crafting sessions

Start and End request a fresh inventory through the background. Enter active state only after a newer inventory snapshot arrives; keep errors and a bounded timeout visible with Retry/Clear. Allow one active crafting session across blueprints. Persist the following so reloads do not erase a session:

- Baseline, final snapshot, and timestamps
- Locked markup prices and exclusions
- Export identity


While active, compare the latest inventory against the refreshed baseline. Aggregate by canonical item name across locations, so storage transfers do not create profit. Include changed quantities and TT values, including decay with unchanged quantity, output, and byproducts. Let users exclude unrelated changes. TT profit is the sum of included value changes; markup profit prices those changes with the shared markup semantics locked at session start. Label the totals as inventory change, since unrelated trades/actions also affect the snapshot. Exclude blueprint names from default session totals to avoid treating QR changes as craft costs. End freezes results. Clear removes the session only, without resetting the global Hunter/Angler baseline.

### Google Sheets budgets

Keep integration behind the existing Budget feature and configured Sheets credentials. Show useful configuration guidance otherwise. Provide:

- Explicit Create and Refresh actions and stage/error/retry states
- Source URL and actual sheet totals
- Cash balance and per-material budget balance/markup
 Build new sheets from real effective recipe unit values; refuse creation with missing values. Read values using `BudgetSheet.getInfo()` rather than placeholders. Preserve previous budget data on failure.

Provide material Buy/Sell/Move ledger controls with quantity, PED amount, and explicit sale fee input. These record budget entries and never perform in-game trades or move game items. Buying records positive material quantity and negative cash, selling negative quantity and positive proceeds minus fee, and moving records material quantity with zero cash. Export a completed session only on explicit action. Persist transaction drafts and stable entry identities across reloads; a New transaction action clears the completed entry for the next record; scan sheet entry markers to avoid adding the same session or retried transaction twice. New byproduct/material columns are added with known unit values; value-only session changes remain explicit in the exported summary, without inventing cash movements. Sheet writes must be user-triggered, never caused by browsing or inventory refresh.

## Acceptance and validation

1. Crafter appears alongside existing roles, persists selection, and renders its dashboard without Legacy tabs.
2. An inventory with duplicate blueprint entries yields one result with summed quantity. A similarly named limited variant stays separate.
3. My blueprints excludes catalog-only names. All blueprints includes them and retains owned names absent from the catalog.
4. Search matches all name tokens regardless of case or order; clearing it restores the scope. Favorites and scope compose correctly.
5. Favoriting in either Crafter or Legacy updates the other and survives reload, including when recipe data has not been loaded.
6. A catalog-only blueprint loads details on selection. Loading, failure, retry, missing metadata, local overrides, and rapid selection changes render correctly.
7. No inventory, empty inventory, stale inventory, empty matches, and catalog failure each produce the specified state. Catalog browsing works without the Windows client.
8. Browser Back restores list context; encoded blueprint names and direct detail navigation survive reload. Other roles cannot remain on a Crafter detail.
9. Catalog failures retain cached results; Retry requests data again. List search does not load every recipe.
10. Existing roles, Legacy crafting routes, favorites, and persisted data remain compatible.

For implementation, add AAA tests for pure search/merge/ownership helpers, derived state, catalog messaging/cache behavior, detail loading, and role routing. Add focused component coverage for accessible controls, filters, list restoration, and visible error/retry states. Follow the repository's test-first rules for any legacy bugs fixed during implementation. Run `npm run build` and the full `npm test` in `chrome-extension`, then manually test a large catalog and keyboard navigation before requesting a commit.


### Expanded detail validation

Cover markup units, unknown/zero values, fractional material quantities, multiple bottlenecks, limited-use input, planet/container cycles, storage transfers, residue inputs, override persistence, and recipe validation with AAA helper/state tests. Component tests cover material expansion, editing and cancel/reset, source links, chains, sessions with refresh success/failure/retry/timeout, and visible budget configuration/errors. Mock Sheets in automated tests; do not write to a real account during verification. Test that session and transaction retry identities prevent duplicate writes. Run the build and full suite, then visually check the detail on desktop and a narrow viewport.

## Related specs

- [Roles](roles.md)
- [Budget](budget.md)
- [Design System](extension-design-system.md)
