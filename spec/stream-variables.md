# Stream Variables Specification
**Status:** Final contract for stream data and layout calculation ownership. | **Version:** 1.0.0 | **Last modified:** 2026-11-04

## Contract

- Expose source data as raw or minimally normalized variables, with availability and errors.
- Put reusable calculations in shared formula modules and layout-specific calculations in layout JavaScript.
- Define each layout's complete visible content and controls in its HTML and CSS. Use general layout actions for interactions and overlay state; client code does not inject layout-specific presentation or processing. Application window chrome remains separate.
- Apply these rules to bundled layouts and editable copies in both client modes. Definitions expose their source, variables and module dependencies; clones retain them and can be edited independently.
- Preserve user-authored definitions and edits. Supported legacy layouts remain usable without silently rewriting their source.
- `traderSource` supplies the active mode's saved Trader favorites, options and hidden criteria. `traderItemMetadata` supplies raw item metadata, and `inventorySourceError` and `traderSourceError` identify unavailable inputs. These inputs are available to shared modules and layouts independently of inventory availability.
- The Variables layout receives common data as `streamVariables` and source and description metadata as `streamVariableMetadata`; legacy copies also retain `variableRows`. Do not replace user-defined values with these built-in inputs.
- The Variables layout shows Source, Name, Value, Schema, and Description for each variable. Schema describes the variable's type or structure; identify unavailable metadata rather than inventing it. Search applies to the displayed fields.
- The Variables layout reflows to use the available overlay width and height when resized, with scrolling for overflow. Preserve the search and scroll position during updates and resizing.
- Columns are resizable. Values appear on one line with an ellipsis when they overflow and provide an expand button that displays the complete value using the full overlay window, with a way to return to the table. Keep column widths and the selected value independent per overlay.

## Acceptance coverage

- Verify raw inputs and availability, module and layout calculations, layout-authored presentation, and actions in both client modes.
- Verify independent overlay state, editable clones, export and import, and existing user-owned and legacy layouts.

## Related specs

- [Stream layouts](stream-layout.md)
- [Stream formula modules](stream-formula-module.md)
- [Stream inventory history and actions](stream.md)
