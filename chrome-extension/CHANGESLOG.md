# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Version 0.6.2 - [Unreleased]

### Fixed
- Position client retry controls and status to the right of the Client label and URL input in every role dashboard.
- Retry the client address displayed in the frontend instead of stale background settings; show a persistent, dismissible retry notice with the time, address, and connection result.
- Trim surrounding whitespace from client WebSocket URLs and keep the last retry confirmation visible after connection status changes.
- Show client retry progress and connection errors in all role dashboards, including feedback when the background retry request cannot be delivered.

### Added
- Add a Fishing layout that records caught fish with UTC time, radar location, and place names you choose.
- Add a Fish Catalog layout that lists the Entropia Nexus fish with your Fishing catches, search, and filters.
- Add a Clock layout that records the sun's height at your radar position to estimate the in-game time.
- Add a Trader Owned Items client layout with filtering, grouping, item details, and shared Trader controls.
- Add count tracking to `GameLogSkill` to count how many times a skill has been gained

## Version 0.6.1 - 2025-09-25

### Fixed
- Fix items loading since the Entropia Universe page changed
- Fix that not all blueprints were shown in the item details on trading tab

## Version 0.6.0 - 2025-08-13

### Added
- Add support to client app
- Enable the creation of custom layouts
- Add support to edit blueprints and materials
- Add type and click tt cost columns to favorite blueprint list

### Fixed
- Fix not-owned blueprints load so it is optional and avoids unintended requests

## Version 0.5.3 - 2025-07-04
### Fixed
- Fix frozen tab after it starts loading the items

## Version 0.5.2 - 2025-07-02
### Added
- Show not-owned blueprints in crafting

### Fixed
- Fix loading of items from the Entropia site when the tab was frozen

## Version 0.5.1 - 2025-04-21
### Fixed
- Fix the load of blueprints, which were shown as missing the last item
- Fix the comparison of items with multiple spaces in the name, like some Rocktropia blueprints

## Version 0.5.0 - 2025-04-19
### Added
- Subtitles to sections
- Show/hide sections
- Set items markup and calculate returns using that in monitor and crafting
- Copy items to the clipboard from the current session
- Export all items to a file
- Show items details in list
- Calculator to easily calculate the total from quantity, value and markup
- Show what items limit clicks of a blueprint
- Use URL for navigation (browser back/forward work now)

## Version 0.4.6 - 2024-12-02
### Fixed
- Fix sorted list, increase scroll space so the values are shown correctly

## Version 0.4.5 - 2024-12-02
### Added
- Allow to select the planet for items in crafting
- Read materials and blueprints from entropianexus.com and entropiawiki.com
- Show inventory with needed material in crafting

### Fixed
- Fix no to lose focus when editing a container name

## Version 0.4.4 - 2024-11-05
### Added
- Show related blueprints in Crafting tab

## Version 0.4.3 - 2024-10-30
### Added
- Add planet column in favorite containers

### Fixed
- Improve page layout stability

## Version 0.4.1 - 2024-10-22
### Fixed
- Move Containers to the right of Favorite Containers

## Version 0.4.0 - 2024-10-21
### Added
- Expand/Collapse all in inventory
- New tab Crafting
- 2 background for Stream (Matrix, Fireflies)

## Version 0.3.0 - 2024-10-18
### Added
- Show inventory by containers

### Fixed
- Fix connection issues between the items page and the extension
