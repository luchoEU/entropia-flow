# Chat Trade Layout Specification

Provide a selectable, cloneable **Chat Trade** layout in the Trader role. It presents the legacy Trading tab's Trade card using the current game log's trade messages and updates as new messages arrive.

Show the legacy card's searchable, sortable trade-message table, including Time, Channel, Player and Message. Preserve its filtering and column sorting behavior, including selecting a channel or player to filter the list. Provide the Notify action for the current search and show saved notification filters; selecting a filter applies it and its remove control deletes it. Notification matching and persistence follow the existing trade notification behavior and are shared with the legacy card.

Each overlay retains its own presentation and filter state. Support an empty trade log, readable narrow layouts, keyboard access, and clear feedback when required data or a notification action is unavailable. Keep existing layouts and trade notifications intact.
