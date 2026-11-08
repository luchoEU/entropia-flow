import { STORE_UPDATE_PROGRESS } from "./const";
import { updateProgressHeight, updateProgressView } from "./updateProgressView";

Neutralino.init();

// This is a separate progress process; closing it must not close the main client.
Neutralino.events.on('windowClose', () => { void Neutralino.app.exit().catch(() => {}); });

Neutralino.events.on('ready', () => {
    let _lastData = '';
    let sizing = Promise.resolve();
    const timer = setInterval(async () => {
        try {
            const data = await Neutralino.storage.getData(STORE_UPDATE_PROGRESS);
            if (data === _lastData) return;
            _lastData = data;
            const progress = JSON.parse(data);
            updateProgressView(document, progress);
            sizing = sizing.then(async () => {
                const size = await Neutralino.window.getSize();
                const contentHeight = document.body.getBoundingClientRect().height;
                if (!size.height || !window.innerHeight || !contentHeight) return;
                const height = updateProgressHeight(size.height, window.innerHeight, contentHeight);
                if (Math.abs(height - size.height) > 1) await Neutralino.window.setSize({ height });
            }).catch(() => {});
            if (progress.close === true) {
                clearInterval(timer);
                await Neutralino.app.exit();
            }
        } catch {}
    }, 300);
});
