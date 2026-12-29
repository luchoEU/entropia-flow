import { keepWindowOnScreen, setOverlayDragging } from "./position";

// The whole hover area is draggable, except for a 5px exclusion margin around
// the window edges. The margin serves two purposes:
//   1. pointerdown in the margin does NOT start a drag
//   2. if the cursor enters the margin while a drag is in progress, the drag
//      is immediately cancelled
// Together these prevent the cursor from ever escaping the window during a
// drag, which is the scenario that causes Neutralino's internal pointerup to
// be lost and leaves the orphaned pointermove handler running (sticky drag).
//
// Cancellation is done by dispatching a synthetic pointercancel event on the
// hover-area — this invokes Neutralino's own cleanup handler `g`, which is
// the only code path that correctly removes the pointermove handler and
// releases the pointer capture. Calling unsetDraggableRegion mid-drag (as
// previous attempts did) leaks the pointermove handler and makes things worse.

const HOVER_AREA_ID = 'entropia-flow-client-hover-area';
const EDGE_MARGIN = 5;
const INTERACTIVE_TARGET = '[data-click], [data-layout], [data-stream-action], [data-state-key], .entropia-flow-client-control, button, input, select, textarea, summary, a[href], [contenteditable="true"], [role="button"]';

let _isDragging = false;
let _capturedPointerId: number | null = null;
let _resetPending = false;
let _minimizedStart: { x: number; y: number } | undefined;
let _suppressRestore = false;
let _handledPointerClick = false;
let _onMoveFinished: (() => void) | undefined;

const CURSOR_ATTRIBUTE = 'data-flow-drag-cursor';

// Overrides the cursors of the hovered content only while pressing it would move the overlay.
function installDragCursorStyle() {
    const style = document.createElement('style');
    style.textContent = ['move', 'grab', 'grabbing']
        .map(cursor => `html[${CURSOR_ATTRIBUTE}="${cursor}"], html[${CURSOR_ATTRIBUTE}="${cursor}"] * { cursor: ${cursor} !important; }`)
        .join('\n');
    (document.head || document.documentElement).appendChild(style);
}

function setDragCursor(visible: boolean) {
    if (!visible) { document.documentElement.removeAttribute(CURSOR_ATTRIBUTE); return; }
    const mac = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin';
    document.documentElement.setAttribute(CURSOR_ATTRIBUTE, !mac ? 'move' : _isDragging ? 'grabbing' : 'grab');
}

function isMinimizedIcon(hoverArea: HTMLElement, target: Element | null): boolean {
    return hoverArea.classList.contains('entropia-flow-client-minimized') && !!target?.closest?.('#entropia-flow-client-minimize');
}

// Whether pressing here moves the overlay.
function canDragFrom(e: PointerEvent, hoverArea: HTMLElement, target: Element | null): boolean {
    if (isMinimizedIcon(hoverArea, target)) return true;
    const hasDragHandle = !!hoverArea.querySelector('[data-flow-drag-handle]');
    const dragHandle = !!target?.closest?.('[data-flow-drag-handle]');
    const selectableText = !dragHandle && Array.from(target?.childNodes || []).some(node => node.nodeType === 3 && !!node.textContent?.trim()) && window.getComputedStyle(target!).userSelect !== 'none';
    return !(isInEdgeMargin(e) || (hasDragHandle && !dragHandle) || target?.closest?.(INTERACTIVE_TARGET) || selectableText || isScrollbarGutter(e, target));
}

// Controls and selectable text keep their own double-click behavior.
function isContentDoubleClick(e: MouseEvent, hoverArea: HTMLElement, target: Element | null): boolean {
    const press = e as PointerEvent;
    if (!target || !hoverArea.contains(target) || hoverArea.classList.contains('entropia-flow-client-minimized')) return false;
    const selectableText = Array.from(target.childNodes).some(node => node.nodeType === 3 && !!node.textContent?.trim()) && window.getComputedStyle(target).userSelect !== 'none';
    return !(e.button !== 0 || isInEdgeMargin(press) || target.closest(`${INTERACTIVE_TARGET}, [data-column-resize]`) || selectableText || isScrollbarGutter(press, target));
}

function saveFinishedMove() {
    setTimeout(() => { void keepWindowOnScreen().then(() => _onMoveFinished?.()).catch(error => console.warn('Could not finish moving overlay', error)); }, 50);
}

function isInEdgeMargin(e: PointerEvent): boolean {
    return e.clientX < EDGE_MARGIN
        || e.clientY < EDGE_MARGIN
        || e.clientX > window.innerWidth - EDGE_MARGIN
        || e.clientY > window.innerHeight - EDGE_MARGIN;
}

// Leave native scrollbar gutters interactive in every scrollable layout.
function isScrollbarGutter(e: PointerEvent, target: Element | null): boolean {
    for (let element = target as HTMLElement | null; element; element = element.parentElement) {
        const style = window.getComputedStyle(element);
        const bounds = element.getBoundingClientRect();
        const vertical = Math.max(0, element.offsetWidth - element.clientWidth);
        const horizontal = Math.max(0, element.offsetHeight - element.clientHeight);
        const scrollY = /^(auto|scroll)$/.test(style.overflowY || style.overflow);
        const scrollX = /^(auto|scroll)$/.test(style.overflowX || style.overflow);
        if (scrollY && element.scrollHeight > element.clientHeight && vertical > 0 && e.clientX >= bounds.right - vertical && e.clientX < bounds.right) return true;
        if (scrollX && element.scrollWidth > element.clientWidth && horizontal > 0 && e.clientY >= bounds.bottom - horizontal && e.clientY < bounds.bottom) return true;
    }
    return false;
}

// Neutralino's setDraggableRegion rejects if the element is already registered,
// so we must unset first. --neu-non-draggable-region CSS is not implemented in
// this Neutralino version and has no effect.
//
// Guarded against running during an active drag: calling unsetDraggableRegion
// mid-drag leaves the pointermove handler orphaned on the element (Neutralino
// bug — unset removes pointerdown/up/cancel but not pointermove).
function setDraggableRegion() {
    if (_isDragging) {
        _resetPending = true;
        return;
    }
    Neutralino.window.unsetDraggableRegion(HOVER_AREA_ID)
        .catch(() => {}) // ignore if not yet registered
        .finally(() => {
            Neutralino.window.setDraggableRegion(HOVER_AREA_ID);
        });
}

function runPendingReset() {
    if (_resetPending) {
        _resetPending = false;
        setDraggableRegion();
    }
}

function cancelActiveDrag() {
    if (!_isDragging || _capturedPointerId === null) return;
    const el = document.getElementById(HOVER_AREA_ID);
    if (el) {
        try {
            el.dispatchEvent(new PointerEvent('pointercancel', {
                pointerId: _capturedPointerId,
                bubbles: false,
                cancelable: false,
            }));
        } catch {
            // ignore — Neutralino's handler is best-effort
        }
    }
    _isDragging = false;
    _capturedPointerId = null;
    setDragCursor(false);
    setOverlayDragging(false);
    runPendingReset();
    saveFinishedMove();
}

// Manual user-triggered recovery (dblclick / right-click). Kept as a
// defense-in-depth escape hatch; the edge-margin cancellation should make
// this path unreachable in practice.
function cancelDrag() {
    Neutralino.window.unsetDraggableRegion(HOVER_AREA_ID)
        .catch(() => {})
        .finally(() => {
            setTimeout(() => {
                Neutralino.window.setDraggableRegion(HOVER_AREA_ID);
            }, 200);
        });
}

const Mouse = {
    init: (onMoveFinished?: () => void, onContentDoubleClick?: () => void) => {
        _onMoveFinished = onMoveFinished;
        const hoverArea = document.getElementById(HOVER_AREA_ID);
        installDragCursorStyle();

        // Column resize handles stop their pointerdown before it reaches the hover area.
        const updateDragCursor = (e: PointerEvent) => {
            const target = e.target as Element | null;
            setDragCursor(_isDragging || (!!hoverArea && !!target && hoverArea.contains(target)
                && !target.closest?.('[data-column-resize]') && canDragFrom(e, hoverArea, target)));
        };

        // Registered BEFORE setDraggableRegion so this listener is invoked
        // ahead of Neutralino's sibling pointerdown listener on the same
        // element. Prevent Neutralino's handler from starting a drag on an
        // interactive control or within the edge margin, after the target has
        // already received the event.
        hoverArea?.addEventListener('click', (event) => {
            if (_handledPointerClick && event.detail > 0) {
                _handledPointerClick = false;
                event.preventDefault(); event.stopImmediatePropagation();
                return;
            }
            // Pointer capture by the draggable region can retarget the click
            // from the minimized icon to the hover area itself.
            if (_minimizedStart && event.target === hoverArea) {
                const restore = !_suppressRestore;
                _minimizedStart = undefined;
                _suppressRestore = false;
                if (restore) document.getElementById('entropia-flow-client-minimize')?.click();
                event.preventDefault(); event.stopImmediatePropagation();
                return;
            }
            if (_suppressRestore && (event.target as Element | null)?.closest?.('#entropia-flow-client-minimize')) {
                _suppressRestore = false;
                _minimizedStart = undefined;
                event.preventDefault(); event.stopImmediatePropagation();
            }
            else if ((event.target as Element | null)?.closest?.('#entropia-flow-client-minimize')) _minimizedStart = undefined;
        }, true);
        hoverArea?.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            _handledPointerClick = false;
            const target = e.target as Element | null;
            const minimizedIcon = isMinimizedIcon(hoverArea, target);
            _suppressRestore = false;
            _minimizedStart = minimizedIcon ? { x: e.screenX, y: e.screenY } : undefined;
            if (minimizedIcon) {
                // Native dragging starts a modal move on Windows and can consume
                // the release. Wait for movement before starting that operation.
                _capturedPointerId = e.pointerId;
                e.stopImmediatePropagation();
                return;
            }
            if (!canDragFrom(e, hoverArea, target)) {
                e.stopImmediatePropagation();
                return;
            }
            _isDragging = true;
            _capturedPointerId = e.pointerId;
            setDragCursor(true);
            setOverlayDragging(true);
        });

        setDraggableRegion();

        document.addEventListener('pointermove', (e) => {
            if (_minimizedStart && !_isDragging && Math.hypot(e.screenX - _minimizedStart.x, e.screenY - _minimizedStart.y) >= 4) {
                _suppressRestore = true;
                _isDragging = true;
                setDragCursor(true);
                setOverlayDragging(true);
                const beginDrag = (Neutralino.window as typeof Neutralino.window & { beginDrag(x: number, y: number): Promise<unknown> }).beginDrag;
                void beginDrag(e.screenX, e.screenY).catch(error => console.warn('Could not move minimized overlay', error)).finally(() => {
                    if (_isDragging) { _minimizedStart = undefined; _handledPointerClick = true; endDrag(); }
                });
                return;
            }
            if (!_isDragging) { updateDragCursor(e); return; }
            if (_minimizedStart && Math.hypot(e.screenX - _minimizedStart.x, e.screenY - _minimizedStart.y) >= 4) _suppressRestore = true;
            if (isInEdgeMargin(e)) {
                cancelActiveDrag();
            }
        });

        const endDrag = () => {
            if (!_isDragging) return;
            _isDragging = false;
            _capturedPointerId = null;
            setDragCursor(false);
            setOverlayDragging(false);
            runPendingReset();
            saveFinishedMove();
        };
        document.addEventListener('pointerup', (e) => {
            if (_minimizedStart && e.pointerId === _capturedPointerId) {
                const moved = _suppressRestore || Math.hypot(e.screenX - _minimizedStart.x, e.screenY - _minimizedStart.y) >= 4;
                _minimizedStart = undefined;
                _suppressRestore = false;
                if (!moved) document.getElementById('entropia-flow-client-minimize')?.click();
                _handledPointerClick = true;
            }
            endDrag();
            updateDragCursor(e);
        });
        document.addEventListener('pointercancel', () => {
            if (_minimizedStart) _handledPointerClick = true;
            _minimizedStart = undefined;
            _suppressRestore = false;
            endDrag();
        });

        // Defense-in-depth: manual recovery if a drag ever wedges.
        document.addEventListener('dblclick', event => {
            cancelDrag();
            if (hoverArea && isContentDoubleClick(event, hoverArea, event.target as Element | null)) onContentDoubleClick?.();
        });
        document.addEventListener('contextmenu', () => {
            cancelDrag();
        });
    },
    resetDrag: () => {
        setDraggableRegion();
    },
};

export { Mouse };
