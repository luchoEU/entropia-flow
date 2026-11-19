# Chat Trade Layout Specification

Provide a selectable, cloneable **Chat Trade** layout in the Trader role. It presents the legacy Trading tab's Trade card using the current game log's trade messages and updates as new messages arrive.

Show the legacy card's searchable, sortable trade-message table, including Time, Channel, Player and Message. Preserve its filtering and column sorting behavior, including selecting a channel or player to filter the list. Provide the Notify action for the current search and show saved notification filters; selecting a filter applies it and its remove control deletes it. Search and notification filters match WTS against WTS or sell, and WTB against WTB or buy, without regard to case. Other filter terms and matching rules remain in effect. Notification matching and persistence are shared with the legacy card.

Each overlay retains its own presentation and filter state. Support an empty trade log, readable narrow layouts, keyboard access, and clear feedback when required data or a notification action is unavailable. Keep existing layouts and trade notifications intact.

On both macOS and Windows clients, deliver a system notification when a newly received trade message matches a saved filter while the client is running and receiving the game log. Include the matching filter and trade message in the notification. Process each new message without duplicate alerts from repeated log updates or multiple overlays. Preserve saved filters and matching behavior across restarts. Make notification delivery failures visible without interrupting game-log processing. Verify the complete path from a new game-log entry through notification delivery on both client platforms, including failures and duplicate updates.
