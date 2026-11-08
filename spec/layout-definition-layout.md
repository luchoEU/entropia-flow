# Layout Definition Layout Specification
**Status:** Final contract for the layout definition layout. | **Version:** 1.0.1 | **Last modified:** 2026-11-08

## Contract

- **Layout Definition** is a built-in layout in the chooser, using the same data, JavaScript, templates, interactions, menus, and navigation as other layouts. Its variables are visible in its Definition like any other layout's variables. Opening it from another layout selects that layout's definition. When opened from the chooser without a target, it visibly offers a list of layouts to inspect; selecting one displays its definition. Show an actionable error if the content cannot load. Each overlay has its own target and state and follows its design-system palette.
- Verify chooser access, visible content, normal menus, controls, updates, accessibility, theming, and independent overlay state.

## Related specs

- [Stream layouts](stream-layout.md)
- [Standalone client](standalone-client.md#layouts-used-for-customization)
