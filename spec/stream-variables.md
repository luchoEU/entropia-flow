# Stream Variables Specification
**Status:** Final contract for stream data and layout calculation ownership. | **Version:** 1.0.0 | **Last modified:** 2026-11-04

## Contract

- Expose source data as raw or minimally normalized variables, with availability and errors.
- Put reusable calculations in shared formula modules and layout-specific calculations in layout JavaScript.
- Define each layout's complete visible content and controls in its HTML and CSS. Use general layout actions for interactions and overlay state; client code does not inject layout-specific presentation or processing. Application window chrome remains separate.
- Apply these rules to bundled layouts and editable copies in both client modes. Definitions expose their source, variables and module dependencies; clones retain them and can be edited independently.
- Preserve user-authored definitions and edits. Supported legacy layouts remain usable without silently rewriting their source.
- `traderSource` supplies the active mode's saved Trader favorites, options and hidden criteria. `traderItemMetadata` supplies raw item metadata, and `inventorySourceError` and `traderSourceError` identify unavailable inputs. These inputs are available to shared modules and layouts independently of inventory availability.
- The Variables layout receives common data as `streamVariables`; legacy copies also retain `variableRows`. Do not replace user-defined values with these built-in inputs.

## Acceptance coverage

- Verify raw inputs and availability, module and layout calculations, layout-authored presentation, and actions in both client modes.
- Verify independent overlay state, editable clones, export and import, and existing user-owned and legacy layouts.

## Related specs

- [Stream layouts](stream-layout.md)
- [Stream formula modules](stream-formula-module.md)
- [Stream inventory history and actions](stream.md)
