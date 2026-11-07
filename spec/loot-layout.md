# Loot Layout Specification
**Status:** Final resize behavior contract for the built-in Loot layout. | **Version:** 1.2.0 | **Last modified:** 2026-11-07

## Contract

- Loot uses mixed resizing: changing the width scales the layout uniformly, while changing the height independently changes the viewport height without changing the scale. A corner resize applies both effects together.
- Keep the chosen width-derived scale when the viewport height changes or the layout updates. Content that exceeds the available height scrolls; extra height remains available to the layout. Restore the chosen scale and viewport dimensions when the overlay is reopened.
- Apply this behavior to existing Loot overlays as well as new ones, without changing other layouts or their resize modes.
- Show the current width and height while resizing or displaying overlay controls. Hide the indicator when minimized.
- Test resizing and the indicator, including existing overlays.

## Related specs

- [Stream layout specification](stream-layout.md)
