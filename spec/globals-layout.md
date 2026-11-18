# Globals Layout Specification
**Status:** Final contract for the globals layout. | **Version:** 1.1.1 | **Last modified:** 2026-11-18

## Contract

- The built-in Globals layout uses reflow resizing so its content adapts to the available space without scaling text and controls. Preserve its data and interactions during resizing; test the definition and resized rendering.
- Read global events and the current avatar from the declared shared game-log and account modules. Show the latest events in All, Mine, and Pin views; show the count and total for filtered views. Handle unavailable data without referencing missing variables or mutating shared event data.
- Verify All, Mine, and Pin actions with a populated game log and the standard built-in layouts on the Mac, with the main window both active and inactive. Measure click-to-visible-result time and calculation and scheduling stages; target under one second for ordinary actions on the development Mac, and report conditions and any unmet target. Cover action ordering, persistence, and scheduling with automated tests; do not expose game-log content in diagnostics.

## Related specs

- [Stream layouts](stream-layout.md)
