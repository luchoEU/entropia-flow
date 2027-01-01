// The host interface of the client pages. The host runs this before each page,
// after setting window.__FLOW_HOST__. Contract: spec/client-native-host.md
(function (root) {
    'use strict';
    const host = root.__FLOW_HOST__;
    const invoke = (method, args) => root.__TAURI__.core.invoke('host', { method, args: args || {} });
    const events = new root.EventTarget();

    root.NL_OS = host.os;
    root.NL_PID = host.id;
    root.NL_HOSTPID = host.pid;
    root.NL_PATH = host.path;
    root.NL_CWD = host.path;
    root.NL_ARGS = host.args;
    root.NL_MODE = 'window';

    const dispatch = (name, detail) => { events.dispatchEvent(new root.CustomEvent(name, { detail })); };
    root.__flowHostEvent = dispatch;

    let ready = false;
    const dragRegions = new Map();
    const region = id => {
        const element = typeof id === 'string' ? root.document.getElementById(id) : id;
        if (!element) throw { code: 'NE_WD_DOMNOTF', message: 'Unable to find DOM element' };
        return element;
    };
    const encode = data => {
        const bytes = new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength);
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return root.btoa(text);
    };
    const decode = text => Uint8Array.from(root.atob(text), character => character.charCodeAt(0)).buffer;

    root.Neutralino = {
        init() {},
        events: {
            on(name, handler) {
                events.addEventListener(name, handler);
                // Some pages subscribe after asynchronous startup work.
                if (name === 'ready' && ready) root.setTimeout(() => handler(new root.CustomEvent('ready')), 0);
                return Promise.resolve();
            },
            off(name, handler) { events.removeEventListener(name, handler); return Promise.resolve(); },
            dispatch(name, detail) { dispatch(name, detail); return Promise.resolve(); },
        },
        app: {
            exit: () => invoke('app.exit'),
            restartProcess: () => invoke('app.restartProcess'),
        },
        storage: {
            getData: key => invoke('storage.getData', { key }),
            setData: (key, data) => invoke('storage.setData', { key, data: data === undefined ? null : data }),
            getKeys: () => invoke('storage.getKeys'),
        },
        filesystem: {
            readFile: path => invoke('filesystem.readFile', { path }),
            readBinaryFile: path => invoke('filesystem.readBinaryFile', { path }).then(decode),
            writeFile: (path, data) => invoke('filesystem.writeFile', { path, data }),
            writeBinaryFile: (path, data) => invoke('filesystem.writeBinaryFile', { path, data: encode(data) }),
            remove: path => invoke('filesystem.remove', { path }),
            createDirectory: path => invoke('filesystem.createDirectory', { path }),
            readDirectory: path => invoke('filesystem.readDirectory', { path }),
            getStats: path => invoke('filesystem.getStats', { path }),
            copy: (source, destination) => invoke('filesystem.copy', { source, destination }),
            move: (source, destination) => invoke('filesystem.move', { source, destination }),
        },
        os: {
            execCommand: command => invoke('os.execCommand', { command }),
            spawnProcess: command => invoke('os.spawnProcess', { command }),
            updateSpawnedProcess: (id, event, data) => invoke('os.updateSpawnedProcess', { id, event, data }),
            getEnv: key => invoke('os.getEnv', { key }),
            getPath: name => invoke('os.getPath', { name }),
            open: url => invoke('os.open', { url }),
            setTray: options => invoke('os.setTray', options),
            showOpenDialog: (title, options) => invoke('os.showOpenDialog', { title, ...options }),
            showSaveDialog: (title, options) => invoke('os.showSaveDialog', { title, ...options }),
            showFolderDialog: (title, options) => invoke('os.showFolderDialog', { title, ...options }),
            showMessageBox: (title, content, choice, icon) => invoke('os.showMessageBox', { title, content, choice, icon }),
            showNotification: (title, content, icon) => invoke('os.showNotification', { title, content, icon }),
        },
        window: {
            create: (url, options) => invoke('window.create', { url, options: options || {} }),
            isAlive: id => invoke('window.isAlive', { id }),
            nativeHandle: id => invoke('window.nativeHandle', id === undefined ? {} : { id }),
            move: (x, y) => invoke('window.move', { x, y }),
            getPosition: () => invoke('window.getPosition'),
            getSize: () => invoke('window.getSize'),
            setSize: options => invoke('window.setSize', options),
            center: () => invoke('window.center'),
            show: () => invoke('window.show'),
            hide: () => invoke('window.hide'),
            focus: () => invoke('window.focus'),
            isVisible: () => invoke('window.isVisible'),
            setTitle: title => invoke('window.setTitle', { title }),
            beginDrag: () => invoke('window.beginDrag'),
            setDraggableRegion(id) {
                return new Promise(resolve => {
                    const element = region(id);
                    if (dragRegions.has(element)) throw { code: 'NE_WD_ALRDREL', message: 'Already a draggable region' };
                    const drag = event => {
                        if (event.button !== 0) return;
                        event.preventDefault();
                        void invoke('window.beginDrag').catch(() => {});
                    };
                    element.addEventListener('pointerdown', drag);
                    dragRegions.set(element, drag);
                    resolve();
                });
            },
            unsetDraggableRegion(id) {
                return new Promise(resolve => {
                    const element = region(id), drag = dragRegions.get(element);
                    if (!drag) throw { code: 'NE_WD_NOTDRRE', message: 'Not a draggable region' };
                    element.removeEventListener('pointerdown', drag);
                    dragRegions.delete(element);
                    resolve();
                });
            },
        },
        clipboard: { writeText: data => invoke('clipboard.writeText', { data }) },
        debug: { log: message => invoke('debug.log', { message }) },
        updater: { checkForUpdates: url => invoke('updater.checkForUpdates', { url }) },
    };

    // Without an inspector, the client log is where page failures are visible.
    const report = (kind, error) => { void invoke('debug.log', { message: `${kind}: ${String((error && error.stack) || error).slice(0, 2000)} (${root.location && root.location.pathname})` }).catch(() => {}); };
    root.addEventListener('error', event => report('Page error', event.error || event.message));
    root.addEventListener('unhandledrejection', event => report('Unhandled rejection', (event.reason && event.reason.message) ? `${event.reason.message}\n${event.reason.stack}` : JSON.stringify(event.reason)));

    // Pages register their handlers while loading.
    root.addEventListener('load', () => { root.setTimeout(() => { ready = true; dispatch('ready'); }, 0); });
})(window);
