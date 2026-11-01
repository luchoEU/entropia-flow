import { STORE_UPDATE_PROGRESS } from "./const";
import { updateProgressView } from "./updateProgressView";

Neutralino.init();

Neutralino.events.on('ready', () => {
    let _lastData = '';
    const timer = setInterval(async () => {
        try {
            const data = await Neutralino.storage.getData(STORE_UPDATE_PROGRESS);
            if (data === _lastData) return;
            _lastData = data;
            const progress = JSON.parse(data);
            updateProgressView(document, progress);
            if (progress.close === true) {
                clearInterval(timer);
                await Neutralino.app.exit();
            }
        } catch {}
    }, 300);
});
