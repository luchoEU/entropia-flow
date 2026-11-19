# Hunting Layout Specification
**Status:** Final contract for hunting layout calculation and presentation. | **Version:** 3.2.0 | **Last modified:** 2026-11-19

## Contract

- Build the centered inventory status message from primitive inputs in the layout or a shared module, using RefreshManager's wording. Show a live countdown when scheduled and useful status or error text otherwise.
- Hunting updates remain responsive during sustained sessions. Measure time from game-log receipt through calculation, publication, and visible overlay update, and prevent delays from growing as the session progresses.
- Test sustained representative game-log activity, compare early and later update latency, and verify values remain correct.
- Read hunting histories and inventory timestamps from the shared game-log and current-inventory modules.
- Value session game-log loot consistently with the selected inventory valuation: TT values in TT mode and item markup values in MU mode, using the same markup settings as the hunting inventory delta. Apply the selected valuation to loot on both sides of the inventory snapshot; report affected totals as unavailable when they cannot be valued reliably.
- For the selected TT or markup valuation, calculate:
  - `total loot = sum(recorded session loot)`
  - `current delta = hunting inventory delta through snapshot + loot after snapshot − estimated costs since the last kill strictly before the snapshot`
  - `total cycle = total loot − current delta`
  - `return (%) = 100 × total loot / total cycle`
- Use full precision until display and show return as unavailable when inputs are unavailable or cycle is not positive.
- Estimate costs from damage and missed attacks since the last kill strictly before the snapshot, or since session start if there is no earlier kill. Report incomplete cost history as unavailable. For MU, `estimated MU damage cost = estimated TT damage cost × MU cycle through snapshot / TT cycle through snapshot`. When this ratio is needed but unavailable, show MU totals as unavailable until refresh. Exclude loot items named in the hunting inventory's session or permanent exclusion lists from both total and post-snapshot loot. Respect the hunting inventory calculation's other adjustments; unrelated changes that remain in the hunting delta affect cycle.
- When bounded post-snapshot histories cannot cover the period since the inventory snapshot, show affected calculations as unavailable and request an inventory refresh.
- Calculate `DPP = total session damage through the last kill at or before the inventory snapshot / (TT cycle through inventory snapshot in PED × 100)`, regardless of selected valuation. Initialize automatic DPP to 2.80 when no previous value is available, retain the last valid value across session resets, and update it only on inventory refresh when the kill and inputs are available and the result is positive; otherwise retain the last valid value. Use the displayed DPP for post-snapshot damage-cost estimates: `estimated TT damage cost in PED = damage since the last kill strictly before the snapshot / (displayed DPP × 100)`.
- Update displayed return and its loot and cycle tooltip only when a kill is recorded. Reset clears them. Delta remains live.
- Allow the user to override calculated DPP with a fixed positive finite value. Reveal a pencil control on DPP hover and keyboard focus; activating it edits the value in place with an input styled like the displayed text, without a background or border. Enter saves the value, Escape cancels the edit, and an empty value restores calculated DPP. Preserve the chosen override across layout reloads. Invalid nonempty values are not saved and remain editable with an accessible error. Display the fixed value when set. Use the fixed value for the post-snapshot damage-cost estimate when set; otherwise use automatic DPP. Calculate automatic DPP from snapshot inputs to avoid a circular dependency.
- Aggregate hunting histories without repeated full scans. Preserve all calculated values, unavailable states, and last-kill and DPS behavior.
- Compare results across representative and boundary cases and measure signed-in macOS performance.

- The overlay retains its position through inventory refreshes and content-driven size changes, including near screen edges.

- Item actions follow the shared [item action responsiveness contract](stream-layout.md#item-action-responsiveness), including correlated click-to-paint measurements.
- Reset starts one new tracking session, updates hunting values, and reports failures. Test the dispatch and session update.

## Related specs

- [Stream layout specification](stream-layout.md)
