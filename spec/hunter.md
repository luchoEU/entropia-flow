# Hunter specification: stream data and auction separation
**Status:** Final contract for the stream-based Hunter dashboard and auction separation. | **Version:** 3.1.0 | **Last modified:** 2026-12-19

## Stream-based Hunter dashboard

Hunter uses common stream data and shared formula outputs for:

- Session differences and totals
- Auction activity
- Game-log statistics and player-specific globals
- Stream hunt metrics, where available

The dashboard provides:

- Item filtering, sorting, and grouping
- Markup display and editing
- Item inclusion and exclusion
- Session reset and undo

The dashboard reads kill statistics from `gameLogStats.statistics`, player globals from `gameLogEvents.globalEvents`, the inventory avatar from `currentInventory.snapshotAvatar`, and markup settings from `inventorySettings.markupSettings`. Show an unavailable state when required game-log outputs or their source are unavailable.

The dashboard must not read or modify domain data directly. Read domain data through stream variables and shared formula outputs, and use stream actions for every domain-data change. Local view state may hold presentation choices such as filters, sorting, grouping, and expansion.

| Interaction | Responsibility |
| --- | --- |
| Filter, sort, group, or expand displayed data | Update local view state. |
| Include or exclude an item | Invoke a stream action. |
| Edit markup | Invoke a stream action. |
| Reset or undo a session | Invoke a stream action. |

Display action failures without pretending the requested change succeeded. Refresh the view from stream data after an action; do not mutate domain data in the dashboard as a shortcut.

The dashboard and Inventory Change layout consume the editable `hunterItems` projection of the configured inventory-change module. Document the outputs Hunter requires in the module editor. Show a clear unavailable/error state rather than stale or fabricated results when the selected module or the projection:

- Is deleted
- Fails to run
- Produces missing or invalid outputs

Let the user repair or restore the default without automatically overwriting their source.

## Auction separation

For each consecutive snapshot comparison since the session baseline, if one or more items leave the `AUCTION` container as sales:

- Put those item changes in an auction entry.
- Assign the entire PED Card change from that update to the entry, even when other changes are mixed in.
- Count the PED change once per update, including when several auction items leave; record zero if there is no PED Card change.

An auction-to-carried transfer is not a sale merely because an item left auction.

History pruning must not merge a sale with other updates. Since the session baseline, keep the snapshots immediately before and after every update that lowers an item's `AUCTION` quantity, even beyond the history limit. PED changes from other updates, such as repairs, stay in hunting however long the session lasts. Snapshots already pruned cannot be recovered.

Exclude the separated auction item changes and associated PED Card changes from Hunter's hunting changes and hunting delta; show them together separately. Other changes in the update remain in the hunting calculation. Preserve the user's exclusions and markup behavior for the remaining items. Retain enough per-update detail to avoid attributing PED changes from unrelated updates to an auction. If history is incomplete and a consecutive comparison cannot be made reliably, report the limitation instead of inventing an attribution.

In Inventory Change, render each sale's item rows and a distinct `PED Card` sale-proceeds row, including a zero value when no PED Card change was recorded. Keep auction rows separate from hunting rows and totals.

## Acceptance coverage

- Hunter uses shared stream data and formula outputs while preserving the dashboard capabilities listed above.
- Domain changes invoke stream actions and update the display from refreshed stream data. Filtering and sorting remain local view state.
- Missing or invalid required module outputs are visibly reported. Editing the module refreshes Hunter independently of the selected layout.
- A mixed update with one or multiple auction sales separates all sale items and one full PED Card change; unrelated changes stay in Hunter.
- Auction tests cover no PED change, negative PED change, transfers, and updates without sales.
- In a session longer than the history limit, a repair before or after a sale stays in the hunting delta.

## Related specs

- [Stream formula modules](stream-formula-module.md)
- [Stream](stream.md)
- [Roles](roles.md)
