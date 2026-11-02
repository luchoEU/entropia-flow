# Entropia Flow Chrome Extension

![Entropia Flow Logo](assets/banner.jpg)

**Entropia Flow** helps you track and manage your activity in *Entropia Universe* with ease.  
This project includes both a Chrome Extension and a Windows Client to enhance your in-game experience.

[**→ View on Chrome Web Store**](https://chromewebstore.google.com/detail/entropia-flow/clgamgiafgcghpoeodbbplnaiplhgecd)

---

## Features

- Track item drops and loot in real time
- Sync your session data locally or with the Windows client
- Easy-to-use and lightweight interface

## Repository Structure

- [Chrome Extension](chrome-extension/README.md)
- [Windows Client](win-client-app/README.md)

## Getting Started

Installation and usage instructions are available in each component's README.

---

**Contributions are welcome!**  
Feel free to open issues or submit pull requests.

### Stream layout migration: `deltaItems`

The built-in `deltaItems` stream variable has been removed. The editable `inventoryChanges` shared module exposes `inventoryChanges.deltaItems`, including excluded items. To retain the old non-excluded list in a custom layout, add this to its JavaScript formulas:

```javascript
var deltaItems = inventoryChanges.deltaItems.filter(item => !item.excluded);
```

If the module is unavailable, restore it in **Stream → Shared formula modules** or repair its source. All modules run, including modules previously saved as disabled. Module IDs, metadata, and Markdown help are editable, and the module editor uses the same Variables table as the layout editor, showing its exports by local name alongside current stream variables and declared dependencies. Select the formula modules a layout depends on in its editor; their variables are available by module ID in JavaScript and the Variables table. Renaming an ID updates declared dependencies and Hunter’s assignment; update references in JavaScript and templates yourself. Existing scalar delta variables retain their meanings.

The built-in **Entropia Flow Hunting** layout uses `inventoryChanges` for its hunting delta and excludes auction activity from that calculation.

### Formula helper migration

Formula JavaScript uses stream variables directly. Shared modules export their top-level variables under the module ID. Layout JavaScript exposes properties of an explicitly returned object; legacy layouts without a top-level return retain automatic exports. Existing modules using an `output` object remain supported. The runtime no longer injects `item()`, `param()`, `inventorySessionChanges()`, or `inventoryUpdateComparisons()`. Replace `param('name')` with a value defined in JavaScript, and implement any item lookup or inventory comparison in the formula source. Unedited older default inventory modules are migrated automatically; edited modules retain their source and can be repaired in the module editor.
