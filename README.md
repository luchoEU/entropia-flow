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

If the module is unavailable, restore it in **Stream → Shared formula modules** or repair its source. Existing scalar delta variables retain their meanings.
