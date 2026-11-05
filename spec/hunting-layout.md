# Hunting Layout Specification
**Status:** Final contract for hunting layout calculation and presentation. | **Version:** 3.1.4 | **Last modified:** 2026-11-05

## Contract

- Build the centered inventory status message from primitive inputs in the layout or a shared module, using RefreshManager's wording. Show a live countdown when scheduled and useful status or error text otherwise. Do not show variable refresh duration.
- Aggregate hunting histories without repeated full scans. Preserve all calculated values, unavailable states, and last-kill and DPS behavior.
- Compare results across representative and boundary cases and measure signed-in macOS performance.

- The overlay retains its position through inventory refreshes and content-driven size changes, including near screen edges.

- Item actions follow the shared [item action responsiveness contract](stream-layout.md#item-action-responsiveness), including correlated click-to-paint measurements.

## Related specs

- [Stream layout specification](stream-layout.md)
