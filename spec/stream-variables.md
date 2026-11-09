# Stream Variables Specification
**Status:** Final contract for stream data and layout calculation ownership. | **Version:** 1.1.0 | **Last modified:** 2026-11-05

## Contract

- Expose source data as raw or minimally normalized variables, with availability and errors.
- `layoutNavigation` exposes layout metadata, trash metadata, available roles, and per-role favorites as common stream data for any layout. Layout-specific filtering and presentation belong in layout JavaScript and templates.
- `designSystemData` exposes design-system and trash metadata, the selected system, and status to layouts; management presentation and filtering live in the layout definition.
- The current overlay group is available to layout calculations as `activeOverlayRole`, synchronized when the active role changes.
- General layout actions support selecting a layout in the current overlay, opening a layout Definition, switching the active overlay role, and toggling a layout favorite; they are available to any layout rather than tied to a chooser.
- Put reusable calculations in shared formula modules and layout-specific calculations in layout JavaScript.
- Define each layout's complete visible content and controls in its HTML and CSS. Use general layout actions for interactions and overlay state; client code does not inject layout-specific presentation or processing. Application window chrome remains separate.
- Apply these rules to bundled layouts and editable copies in both client modes. Definitions expose their source, variables and module dependencies; clones retain them and can be edited independently.
- Preserve user-authored definitions and edits. Supported legacy layouts remain usable without silently rewriting their source.
- `traderSource` supplies the active mode's saved Trader favorites, options and hidden criteria. `traderItemMetadata` supplies raw item metadata, and `inventorySourceError` and `traderSourceError` identify unavailable inputs. These inputs are available to shared modules and layouts independently of inventory availability.
- The bundled `traderInventory` module exposes each owned row's `hidden` flags (`name`, `container`, `value`, and `any`), computed after aggregation and before reserve deductions.
- Expose the desktop client’s resolved storage and diagnostics directory paths as a common stream variable, with descriptive metadata and explicit availability. Layouts that display or use these locations consume the variable instead of constructing platform-specific paths. The variable reflects the actual paths used by the client on macOS and Windows; report it as unavailable where no desktop path is available. Exposing paths does not grant layout code filesystem access.
- The Variables layout receives source inputs as `streamVariables` and source and description metadata as `streamVariableMetadata`; legacy copies also retain `variableRows`. Do not replace user-defined values with these built-in inputs.
- Variables shows source inputs with Source, Name, Value, Schema, and Description. Exclude shared module outputs and their aliases. Each variable identifies its actual source. Leave unavailable descriptions empty, and show object schemas as `{ field: type }`. Search covers all displayed fields.
- The Variables layout reflows to use the available overlay width and height when resized, with scrolling for overflow. Preserve the search and scroll position during updates and resizing.
- Columns are resizable. Value and Schema show the beginning of their content on one line, with an ellipsis and expand button only when it overflows. Long content retains a readable beginning. Update overflow controls on resize. Expanded content fills the window; format JSON with indentation and syntax colors. Back restores the table, search, scroll position, and column widths. Each overlay has independent state.
- Each column sorts the table in ascending or descending order. Keep the selected sort independent per overlay and preserve it during updates, search, and resizing.

## Acceptance coverage

- Verify raw inputs and availability, module and layout calculations, layout-authored presentation, and actions in both client modes. Verify the directory paths match actual client locations on macOS and Windows, appear with metadata in Variables, are consumed by applicable layouts, and are unavailable outside the desktop client.
- Verify independent overlay state, editable clones, export and import, and existing user-owned and legacy layouts.
- Verify previews and overflow-dependent expansion for Value and Schema, formatted and syntax-highlighted JSON, and returning to the table during stream updates and resizing.
- Verify sorting each column in both directions, the source of every displayed variable, and exclusion of shared module outputs and their aliases.

## Related specs

- [Stream layouts](stream-layout.md)
- [Stream formula modules](stream-formula-module.md)
- [Stream inventory history and actions](stream.md)
