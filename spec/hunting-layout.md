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
  - `current delta = hunting inventory delta through snapshot + loot after snapshot − estimated costs after snapshot`
  - `total cycle = total loot − current delta`
  - `return (%) = 100 × total loot / total cycle`
- Use full precision until display and show return as unavailable when inputs are unavailable or cycle is not positive.
- Estimate post-snapshot costs from damage and missed attacks until a later inventory refresh incorporates them. For MU, `estimated MU damage cost = estimated TT damage cost × MU cycle through snapshot / TT cycle through snapshot`. When this ratio is needed but unavailable, show MU totals as unavailable until refresh. Make the estimate apparent in the layout. Exclude loot items named in the hunting inventory's session or permanent exclusion lists from both total and post-snapshot loot. Respect the hunting inventory calculation's other adjustments; unrelated changes that remain in the hunting delta affect cycle.
- Use the complete session damage total for DPP. When bounded post-snapshot histories cannot cover the period since the inventory snapshot, show affected calculations as unavailable and request an inventory refresh.
- Calculate `DPP = total recorded damage / (total TT cycle in PED × 100)`, regardless of the selected valuation. Calculate TT cycle from TT loot and TT delta using the same session boundaries as return. Show calculated DPP as unavailable when its inputs are unavailable or TT cycle is not positive, and treat DPP as an estimate while TT cycle includes estimated post-snapshot costs.
- Allow the user to override calculated DPP with a fixed positive finite value. Reveal a pencil control on DPP hover and keyboard focus; activating it edits the value in place with an input styled like the displayed text, without a background or border. Enter saves the value, Escape cancels the edit, and an empty value restores calculated DPP. Preserve the chosen override across layout reloads. Invalid nonempty values are not saved and remain editable with an accessible error. Display the fixed value when set. Use the fixed value for the post-snapshot damage-cost estimate when set and the existing 2.8 estimate otherwise, avoiding a circular dependency on calculated DPP. An unavailable calculated DPP must not prevent the user from entering a fixed value.
- Aggregate hunting histories without repeated full scans. Preserve all calculated values, unavailable states, and last-kill and DPS behavior.
- Compare results across representative and boundary cases and measure signed-in macOS performance.

- The overlay retains its position through inventory refreshes and content-driven size changes, including near screen edges.

- Item actions follow the shared [item action responsiveness contract](stream-layout.md#item-action-responsiveness), including correlated click-to-paint measurements.
- Reset starts one new tracking session, updates hunting values, and reports failures. Test the dispatch and session update.

## Related specs

- [Stream layout specification](stream-layout.md)
