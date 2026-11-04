# Hunting Layout Specification
**Status:** Final contract for hunting layout calculation and refresh duration. | **Version:** 3.1.2 | **Last modified:** 2026-11-04

## Contract

- Show how long the most recent hunting layout variable refresh took, in milliseconds, on all supported platforms.
- Center the variable refresh duration and use the same text size as the next refresh countdown.
- Update the duration after each completed variable refresh, even when the values are unchanged. Presentation-only updates do not change it.
- Show an unavailable state until the first variable refresh completes.
- Verify the duration reflects the completed refresh and works independently of inventory sign-in and refreshes.
- Aggregate hunting histories without repeated full scans. Preserve all calculated values, unavailable states, and last-kill and DPS behavior.
- Compare results across representative and boundary cases and measure signed-in macOS performance.

## Related specs

- [Stream layout specification](stream-layout.md)
