import { WindowSizePreference, type ViewportSize } from "./windowSizePreference";

interface OneScreen {
    x: number
    y: number
    width: number
    height: number
}

let _screens: OneScreen[] = [];
function screensChanged(screens: OneScreen[]) {
    _screens = screens;
    // Screen dimensions can change without moving the pointer. Re-apply the
    // bounds immediately so existing overlay windows follow the new work area.
    keepWindowOnScreen(false);
};

let _snap = {
    right: false,
    bottom: false,
}
async function keepWindowOnScreen(updateSnap = true) {
    if (!_screens?.find || _screens.length === 0) {
        console.log('No screens information');
        return;
    }

    const windowSize = await Neutralino.window.getSize();
    const windowPos = await Neutralino.window.getPosition();

    let x = windowPos.x;
    let y = windowPos.y;

    // Clamp the window to the nearest screen where it's partially or mostly visible
    let targetScreen = _screens.find(screen => {
        return (
            x + windowSize.width! > screen.x &&
            x < screen.x + screen.width &&
            y + windowSize.height! > screen.y &&
            y < screen.y + screen.height
        );
    });

    // If not found, fallback to primary screen
    if (!targetScreen) {
        targetScreen = _screens[0];
    }

    const maxX = targetScreen.x + targetScreen.width - windowSize.width!;
    const maxY = targetScreen.y + targetScreen.height - windowSize.height!;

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
let _minimizedSize = false;
let _pendingResize: { content: ViewportSize; minimized: boolean; constrained: boolean } | undefined;
function viewport(): ViewportSize { return { width: window.innerWidth, height: window.innerHeight }; }
function captureUserResize(): void {
    if (!_programmaticResize && !_minimizedSize) _sizePreference.observe(viewport());
}
if (typeof window !== 'undefined') window.addEventListener('resize', captureUserResize);
function getUserContentSize(): ViewportSize | undefined { captureUserResize(); return _sizePreference.saved(); }
function restoreUserContentSize(size?: ViewportSize): void { _sizePreference.restore(size); }

async function setContentSize(content: ViewportSize, minimized = false, constrained = false): Promise<ViewportSize> {
    if (!minimized && !_minimizedSize) captureUserResize();
    _minimizedSize = minimized;
    const size = constrained && !minimized ? content : _sizePreference.target(content, minimized);
    if (constrained && !minimized) _sizePreference.constrain(size);
    if (_programmaticResize) { _pendingResize = { content, minimized, constrained }; return size; }
    const deltaX = window.innerWidth - size.width;
    const deltaY = window.innerHeight - size.height;
    if (deltaX === 0 && deltaY === 0) { _sizePreference.recordProgrammatic(viewport()); return size; }

    const guessSize = { width: size.width + _deltaW, height: size.height + _deltaH };
    _programmaticResize = true;
    try {
        await Neutralino.window.setSize(guessSize);
        if (_snap.right && deltaX !== 0 || _snap.bottom && deltaY !== 0) {
            const pos = await Neutralino.window.getPosition();
            await Neutralino.window.move(pos.x + (_snap.right ? deltaX : 0), pos.y + (_snap.bottom ? deltaY : 0));
        }
        void keepWindowOnScreen(false);
        // Keep the guard until the native resize settles; this is not a user resize.
        setTimeout(async () => {
            try {
                const current = viewport();
                if (current.width !== size.width || current.height !== size.height) {
                    _deltaW = guessSize.width - current.width;
                    _deltaH = guessSize.height - current.height;
                    await Neutralino.window.setSize({ width: size.width + _deltaW, height: size.height + _deltaH });
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            } catch (error) {
                console.warn('Could not adjust overlay size', error);
            } finally {
                _sizePreference.recordProgrammatic(viewport());
                _programmaticResize = false;
                const pending = _pendingResize;
                _pendingResize = undefined;
                if (pending) void setContentSize(pending.content, pending.minimized, pending.constrained).catch(error => console.warn('Could not resize overlay', error));
            }
        }, 100);
    } catch (error) { _programmaticResize = false; throw error; }
    return size;
}

export {
    screensChanged,
    setContentSize,
    getUserContentSize,
    restoreUserContentSize,
    keepWindowOnScreen
}
