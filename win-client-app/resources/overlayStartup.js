(function (root) {
    'use strict';
    function createOverlayStartup(api) {
        let timer, done = false, initialized = false, current;
        function stage(value) {
            if (done || current === value) return;
            if (value === 'initialization received') initialized = true;
            current = value;
            if (api.update) api.update(value);
            api.record(value);
            if (timer !== undefined) api.cancel(timer);
            timer = api.schedule(function () { timer = undefined; api.record('stalled: ' + current); api.show(current); }, 30000);
        }
        function complete() {
            if (done || !initialized) return;
            done = true;
            if (timer !== undefined) api.cancel(timer);
            api.record('rendered');
            api.hide();
        }
        return { stage, complete, current: () => current };
    }
    function canRetryStalledOverlay(stage) { return stage === 'page opened' || stage === 'Neutralino script loaded'; }
    function retryStalledOverlay(target, stage) {
        if (!canRetryStalledOverlay(stage)) return false;
        target.location.reload();
        return true;
    }
    function closeStalledOverlay(target) {
        const native = target.webkit && target.webkit.messageHandlers && target.webkit.messageHandlers.flowCloseStalledOverlay;
        if (native) { try { native.postMessage('close'); return; } catch (_) {} }
        try { target.close(); } catch (_) {}
        try { if (target.Neutralino && target.Neutralino.window) Promise.resolve(target.Neutralino.window.close()).catch(function () {}); } catch (_) {}
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = { createOverlayStartup, closeStalledOverlay, retryStalledOverlay };
    if (!root || !root.document) return;
    const pending = [];
    const launch = new URLSearchParams(root.location.search).get('launch') || 'unassigned';
    const spare = new URLSearchParams(root.location.search).get('spare') === '1';
    let logger;
    function record(stage) {
        const message = 'Overlay startup: ' + JSON.stringify({ launch, stage, time: Date.now() });
        if (logger) { try { Promise.resolve(logger(message)).catch(function () {}); } catch (_) {} }
        else if (pending.length < 32) pending.push(message);
    }
    const startup = createOverlayStartup({
        // A hidden spare waits for its initialization indefinitely.
        schedule: (fn, ms) => root.setTimeout(() => { if (!spare || root.__overlayStartup.current() === 'initialization received') fn(); }, ms), cancel: id => root.clearTimeout(id), record,
        update: function (stage) {
            const retry = root.document.getElementById('overlay-startup-retry');
            if (retry) retry.hidden = !canRetryStalledOverlay(stage);
        },
        show: function (stage) {
            let panel = root.document.getElementById('overlay-startup-warning');
            if (!panel) {
                panel = root.document.createElement('div');
                panel.id = 'overlay-startup-warning';
                panel.setAttribute('role', 'alert');
                panel.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#e7f1f6;color:#16202a;padding:8px;overflow:auto;font:13px system-ui;box-sizing:border-box';
                const message = root.document.createElement('div'); message.id = 'overlay-startup-message'; panel.appendChild(message);
                const retry = root.document.createElement('button'); retry.id = 'overlay-startup-retry'; retry.textContent = 'Retry'; retry.onclick = () => retryStalledOverlay(root, startup.current()); panel.appendChild(retry);
                const close = root.document.createElement('button'); close.textContent = 'Close'; close.onclick = () => closeStalledOverlay(root); panel.appendChild(close);
                root.document.body.appendChild(panel);
            }
            root.document.getElementById('overlay-startup-message').textContent = 'Overlay startup is taking too long. Last completed: ' + stage + '.';
            root.document.getElementById('overlay-startup-retry').hidden = !canRetryStalledOverlay(startup.current());
        },
        hide: function () { const panel = root.document.getElementById('overlay-startup-warning'); if (panel) panel.remove(); }
    });
    startup.enableLogging = function (log) { logger = log; pending.splice(0).forEach(message => { try { Promise.resolve(logger(message)).catch(function () {}); } catch (_) {} }); };
    root.__overlayStartup = startup;
    startup.stage('page opened');
})(typeof window === 'undefined' ? undefined : window);
