# Hunting Layout Specification
**Status:** Final contract for hunting layout calculation and presentation. | **Version:** 3.1.9 | **Last modified:** 2026-11-15

## Contract

- Build the centered inventory status message from primitive inputs in the layout or a shared module, using RefreshManager's wording. Show a live countdown when scheduled and useful status or error text otherwise.
- Hunting updates remain responsive during sustained sessions. Measure time from game-log receipt through calculation, publication, and visible overlay update, and prevent delays from growing as the session progresses.
- Test sustained representative game-log activity, compare early and later update latency, and verify values remain correct.
- Read hunting histories and inventory timestamps from the shared game-log and current-inventory modules.
- Aggregate hunting histories without repeated full scans. Preserve all calculated values, unavailable states, and last-kill and DPS behavior.
- Compare results across representative and boundary cases and measure signed-in macOS performance.

- The overlay retains its position through inventory refreshes and content-driven size changes, including near screen edges.

- Item actions follow the shared [item action responsiveness contract](stream-layout.md#item-action-responsiveness), including correlated click-to-paint measurements.
- Reset starts one new tracking session, updates hunting values, and reports failures. Test the dispatch and session update.

## Related specs

- [Stream layout specification](stream-layout.md)
