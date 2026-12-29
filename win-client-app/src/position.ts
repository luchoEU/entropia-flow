import { WindowSizePreference, type ViewportSize } from "./windowSizePreference";
import { MINIMIZED_OVERLAY_SIZE } from './overlayLifecycle';

interface OneScreen {
    x: number
    y: number
    width: number
    height: number
}

let _screens: OneScreen[] = [];
let _overlayDragging = false;
let _dragRevision = 0;
function setOverlayDragging(dragging: boolean): void {
    if (_overlayDragging !== dragging) _dragRevision++;
    _overlayDragging = dragging;
}
let _screenConstraint: { original: ViewportSize; applied: ViewportSize } | undefined;
function screensChanged(screens: OneScreen[]) {
    // The stored value is null or an empty object until screen information arrives.
    _screens = Array.isArray(screens) ? screens : [];
    // Screen dimensions can change without moving the pointer. Re-apply the
    // bounds immediately so existing overlay windows follow the new work area.
    keepWindowOnScreen(false);
};

async function selectionScreenSize(): Promise<ViewportSize | undefined> {
    if (!_screens.length) return undefined;
    const pos = await Neutralino.window.getPosition();
    const current = await Neutralino.window.getSize();
    const overlap = (screen: OneScreen) => Math.max(0, Math.min(pos.x + (current.width ?? 0), screen.x + screen.width) - Math.max(pos.x, screen.x)) * Math.max(0, Math.min(pos.y + (current.height ?? 0), screen.y + screen.height) - Math.max(pos.y, screen.y));
    const screen = _screens.reduce((best, candidate) => overlap(candidate) > overlap(best) ? candidate : best, _screens[0]);
    return { width: screen.width, height: screen.height };
}

let _snap = {
    right: false,
    bottom: false,
}
async function keepWindowOnScreen(updateSnap = true) {
    const mac = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin';
    if (_nativeUserResize || mac && _overlayDragging) return;
    const dragRevision = _dragRevision;
    if (!_screens?.find || _screens.length === 0) {
        console.log('No screens information');
        return;
    }

    const epoch = _resizeEpoch;
    const windowSize = await Neutralino.window.getSize();
    const windowPos = await Neutralino.window.getPosition();
    if (_nativeUserResize || mac && (_overlayDragging || dragRevision !== _dragRevision || epoch !== _resizeEpoch)) return;

    let x = windowPos.x;
    let y = windowPos.y;

    const isMac = mac;
    const overlap = (screen: OneScreen) => Math.max(0, Math.min(x + windowSize.width!, screen.x + screen.width) - Math.max(x, screen.x)) *
        Math.max(0, Math.min(y + windowSize.height!, screen.y + screen.height) - Math.max(y, screen.y));
    let targetScreen = isMac
        ? _screens.reduce((best, screen) => overlap(screen) > overlap(best) ? screen : best, _screens[0])
        : _screens.find(screen => overlap(screen) > 0);

    // If not found, fallback to primary screen
    if (!targetScreen) {
        targetScreen = _screens[0];
    }

    if (_screenConstraint && (windowSize.width !== _screenConstraint.applied.width || windowSize.height !== _screenConstraint.applied.height)) _screenConstraint = undefined;
    const desired = isMac && _screenConstraint ? _screenConstraint.original : { width: windowSize.width!, height: windowSize.height! };
    const width = isMac ? Math.min(desired.width, targetScreen.width) : desired.width;
    const height = isMac ? Math.min(desired.height, targetScreen.height) : desired.height;
    if (width !== windowSize.width || height !== windowSize.height) {
        _screenConstraint = width !== desired.width || height !== desired.height ? { original: desired, applied: { width, height } } : undefined;
        const observesViewport = typeof window !== 'undefined';
        if (observesViewport) _screenResizeGeneration++;
        const generation = _screenResizeGeneration;
        if (observesViewport) _screenResizing = true;
        try { await resizeContentWindow({ width, height }, epoch); }
        finally {
            if (observesViewport) setTimeout(() => {
                if (generation !== _screenResizeGeneration) return;
                _sizePreference.recordProgrammatic(viewport());
                _screenResizing = false;
            }, 200);
        }
    }
    if (epoch !== _resizeEpoch || (mac && (_overlayDragging || dragRevision !== _dragRevision))) return;
    const maxX = targetScreen.x + targetScreen.width - width;
    const maxY = targetScreen.y + targetScreen.height - height;

    if (x < targetScreen.x) x = targetScreen.x;
    if (y < targetScreen.y) y = targetScreen.y;
    if (x > maxX) x = maxX;
    if (y > maxY) y = maxY;

    if (x !== windowPos.x || y !== windowPos.y) {
        if (updateSnap) {
            _snap.right = x < windowPos.x;
            _snap.bottom = y < windowPos.y;
        }
        console.log(`Position corrected, screen (${targetScreen.x}, ${targetScreen.y}, ${targetScreen.width}, ${targetScreen.height}) window (${windowPos.x}, ${windowPos.y}) => (${x}, ${y}, ${windowSize.width}, ${windowSize.height})`)
        await Neutralino.window.move(x, y);
    } else {
        if (updateSnap) {
            _snap.right = false;
            _snap.bottom = false;
        }
    }
}

let _deltaW = 0;
let _deltaH = 0;
const _sizePreference = new WindowSizePreference();
let _programmaticResize = false;
let _nativeUserResize = false;
let _nativeResizeEndTimer: ReturnType<typeof setTimeout> | undefined;
let _screenResizing = false;
let _screenResizeGeneration = 0;
let _minimizedSize = false;
let _pendingResize: { content: ViewportSize; minimized: boolean; constrained: boolean; onSettled?: (size: ViewportSize) => void } | undefined;
let _lastSettled: { requested: ViewportSize; actual: ViewportSize; minimized: boolean } | undefined;
let _resizeEpoch = 0;
function viewport(): ViewportSize { return { width: window.innerWidth, height: window.innerHeight }; }
function captureUserResize(): void {
    if (!_programmaticResize && !_screenResizing && !_minimizedSize &&
        (typeof NL_OS === 'undefined' || NL_OS !== 'Darwin' || _nativeUserResize)) _sizePreference.observe(viewport());
}
function nativeResizeChanged(active: boolean): void {
    if (_nativeResizeEndTimer) clearTimeout(_nativeResizeEndTimer);
    if (active) {
        _nativeUserResize = true; _resizeEpoch++; _screenResizeGeneration++; _screenResizing = false; _pendingResize = undefined; _programmaticResize = false; _screenConstraint = undefined;
    }
    else if (_nativeUserResize) _nativeResizeEndTimer = setTimeout(() => {
        captureUserResize(); _nativeUserResize = false; _nativeResizeEndTimer = undefined;
        if (typeof window.dispatchEvent === 'function') window.dispatchEvent(new Event('flow-native-resize-settled'));
    }, 150);
}
if (typeof window !== 'undefined') {
    window.addEventListener('resize', captureUserResize);
    window.addEventListener('flow-native-resize', (event) => nativeResizeChanged((event as CustomEvent<boolean>).detail === true));
}
function getUserContentSize(): ViewportSize | undefined { captureUserResize(); return _sizePreference.saved(); }
function acceptNativeSizeChoice(size: ViewportSize): void {
    if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) return;
    _sizePreference.restore(size); _lastSettled = undefined; _screenConstraint = undefined;
}
function restoreUserContentSize(size?: ViewportSize): void { if (_nativeResizeEndTimer) clearTimeout(_nativeResizeEndTimer); _nativeResizeEndTimer = undefined; _nativeUserResize = false; _screenConstraint = undefined; _lastSettled = undefined; _deltaW = 0; _deltaH = 0; _sizePreference.restore(size); }
function isProgrammaticResize(): boolean { return _programmaticResize || _screenResizing; }
function isNativeUserResize(): boolean { return _nativeUserResize; }

async function resizeContentWindow(size: ViewportSize, epoch: number): Promise<void> {
    const mac = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin';
    const handler = mac && typeof window !== 'undefined'
        ? (window as any).webkit?.messageHandlers?.flowResizeFromTopLeft : undefined;
    if (handler) {
        if (epoch === _resizeEpoch) handler.postMessage(size);
        return;
    }
    const original = mac ? await Neutralino.window.getPosition() : undefined;
    if (epoch !== _resizeEpoch) return;
    await Neutralino.window.setSize(size);
    if (!original || epoch !== _resizeEpoch) return;
    const actual = await Neutralino.window.getPosition();
    if (epoch !== _resizeEpoch) return;
    if (actual.x !== original.x || actual.y !== original.y) await Neutralino.window.move(original.x, original.y);
}

async function setContentSize(content: ViewportSize, minimized = false, constrained = false, onSettled?: (size: ViewportSize) => void): Promise<ViewportSize> {
    if (!minimized && !_minimizedSize) captureUserResize();
    _minimizedSize = minimized;
    if (_nativeUserResize) return viewport();
    const size = minimized ? { width: MINIMIZED_OVERLAY_SIZE, height: MINIMIZED_OVERLAY_SIZE }
        : constrained ? content : _sizePreference.target(content, false);
    if (constrained && !minimized && (typeof NL_OS === 'undefined' || NL_OS !== 'Darwin')) _sizePreference.constrain(size);
    if (_programmaticResize) { _pendingResize = { content, minimized, constrained, onSettled }; return size; }
    const last = _lastSettled;
    if (typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' && last && last.minimized === minimized &&
        last.requested.width === size.width && last.requested.height === size.height &&
        last.actual.width === window.innerWidth && last.actual.height === window.innerHeight) return size;
    const deltaX = window.innerWidth - size.width;
    const deltaY = window.innerHeight - size.height;
    if (deltaX === 0 && deltaY === 0) { _sizePreference.recordProgrammatic(viewport()); onSettled?.(viewport()); return size; }

    const guessSize = { width: size.width + _deltaW, height: size.height + _deltaH };
    let screenLimited = false;
    let adoptLimitedSize = false;
    const epoch = _resizeEpoch;
    _programmaticResize = true;
    try {
        if (typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' && _screens.length) {
            const pos = await Neutralino.window.getPosition();
            if (epoch !== _resizeEpoch) return viewport();
            const overlap = (screen: OneScreen) => Math.max(0, Math.min(pos.x + guessSize.width, screen.x + screen.width) - Math.max(pos.x, screen.x)) *
                Math.max(0, Math.min(pos.y + guessSize.height, screen.y + screen.height) - Math.max(pos.y, screen.y));
            const screen = _screens.reduce((best, candidate) => overlap(candidate) > overlap(best) ? candidate : best, _screens[0]);
            if (guessSize.width > screen.width || guessSize.height > screen.height) {
                screenLimited = true;
                adoptLimitedSize = !_sizePreference.saved();
                _screenConstraint = adoptLimitedSize ? undefined : { original: { ...guessSize }, applied: { width: Math.min(guessSize.width, screen.width), height: Math.min(guessSize.height, screen.height) } };
            }
        }
        await resizeContentWindow(guessSize, epoch);
        if (epoch !== _resizeEpoch) return viewport();
        if (_snap.right && deltaX !== 0 || _snap.bottom && deltaY !== 0) {
            const pos = await Neutralino.window.getPosition();
            if (epoch !== _resizeEpoch) return viewport();
            await Neutralino.window.move(pos.x + (_snap.right ? deltaX : 0), pos.y + (_snap.bottom ? deltaY : 0));
        }
        void keepWindowOnScreen(false);
        // Keep the guard until the native resize settles; this is not a user resize.
        setTimeout(async () => {
            if (epoch !== _resizeEpoch) return;
            try {
                const current = viewport();
                if (screenLimited) {
                    _deltaW = 0; _deltaH = 0;
                    if (adoptLimitedSize) _sizePreference.restore(current);
                } else if (current.width !== size.width || current.height !== size.height) {
                    _deltaW = guessSize.width - current.width;
                    _deltaH = guessSize.height - current.height;
                    await resizeContentWindow({ width: size.width + _deltaW, height: size.height + _deltaH }, epoch);
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            } catch (error) {
                console.warn('Could not adjust overlay size', error);
            } finally {
                if (epoch !== _resizeEpoch) return;
                _lastSettled = { requested: { ...size }, actual: viewport(), minimized };
                _sizePreference.recordProgrammatic(viewport());
                _programmaticResize = false;
                onSettled?.(viewport());
                const pending = _pendingResize;
                _pendingResize = undefined;
                if (pending) void setContentSize(pending.content, pending.minimized, pending.constrained, pending.onSettled).catch(error => console.warn('Could not resize overlay', error));
            }
        }, 100);
    } catch (error) { if (epoch === _resizeEpoch) _programmaticResize = false; throw error; }
    return size;
}

export {
    screensChanged,
    selectionScreenSize,
    setContentSize,
    getUserContentSize,
    isProgrammaticResize,
    isNativeUserResize,
    acceptNativeSizeChoice,
    nativeResizeChanged,
    restoreUserContentSize,
    setOverlayDragging,
    keepWindowOnScreen
}
