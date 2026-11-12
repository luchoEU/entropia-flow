# Crafter Layout Specification
**Status:** Final contract for the Crafter layout. | **Version:** 1.0.0 | **Last modified:** 2026-11-11

## Contract

- Provide a Crafter layout in the layout chooser under the Crafter role.
- Base blueprint discovery and details on the [Crafter role](crafter.md), using the same catalog, inventory, favorites, recipe overrides, and item data.
- Provide blueprint search, owned and all-blueprint scopes, favorites filtering, sorting, ownership quantities, and selection. Show catalog and inventory loading, unavailable, and stale states without presenting unknown quantities as zero.
- Show the selected blueprint's metadata, effective recipe, ingredient availability, locations, markup and costs, material-limited attempts, and executable attempts when known. Support location selection and explicit remaining uses for limited blueprints.
- Support shared favorite and markup changes, recipe editing, material and product details, and navigation through craftable ingredients. Persist shared edits as in the Crafter role and keep layout navigation and filter state independent between overlays.
- Do not include the residue calculator, crafting sessions, or Google Sheets budgets and their actions in this layout.
- Keep the layout usable when catalog, inventory, or recipe data is unavailable; offer retry where supported. Preserve the current selection and input during data refresh.
- Derive the Crafter source availability message from raw loading facts through the editable `crafterStatus` module; preserve compatibility for layouts using the earlier unqualified error name.

## Validation

- Verify blueprint scopes, search, sorting, favorites, selection, unavailable states, recipe calculations, locations, and limited uses against the Crafter role behavior.
- Verify shared edits persist and appear in the Crafter role, navigation and filters remain independent between overlays, and refreshes preserve active input.
- Verify residue, session, and budget controls are absent.

## Related specs

- [Crafter role](crafter.md)
- [Stream layouts](stream-layout.md)
