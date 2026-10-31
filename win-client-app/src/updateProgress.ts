import { STORE_UPDATE_PROGRESS } from "./const";
import { updateProgressView } from "./updateProgressView";

Neutralino.init();

Neutralino.events.on('ready', () => {
    let _lastData = '';
    setInterval(async () => {
        try {
            const data = await Neutralino.storage.getData(STORE_UPDATE_PROGRESS);
            if (data === _lastData) return;
            _lastData = data;
            updateProgressView(document, JSON.parse(data));
        } catch {}
    }, 300);
});
