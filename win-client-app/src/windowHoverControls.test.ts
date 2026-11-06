import { describe, expect, it } from "bun:test";
import { setupWindowHoverControls, sizeIndicatorText, setMacResizeMode, setMacOriginalSize } from "./windowHoverControls";
import { readFileSync } from "node:fs";
import { join } from "node:path";

function createMockElement() {
    const listeners = new Map<string, ((event?: any) => void)[]>();
    const classes = new Set<string>();

    return {
        classList: {
            add: (...tokens: string[]) => {
                tokens.forEach((token) => classes.add(token));
            },
            remove: (...tokens: string[]) => {
                tokens.forEach((token) => classes.delete(token));
            },
            toggle: (token: string, force?: boolean) => {
                const shouldAdd = force ?? !classes.has(token);
                if (shouldAdd) {
                    classes.add(token);
                    return true;
                }
                classes.delete(token);
                return false;
            },
            contains: (token: string) => classes.has(token),
        },
        addEventListener: (type: string, listener: (event?: any) => void) => {
            const current = listeners.get(type) ?? [];
            current.push(listener);
            listeners.set(type, current);
        },
        dispatchEvent: (event: { type: string }) => {
            for (const listener of listeners.get(event.type) ?? []) {
                listener(event);
            }
        },
    };
}

describe('window hover controls', () => {
    it('shows a non-interactive inset border only while controls are expanded', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const hoverArea = createMockElement();
        const minimizeButton = createMockElement();
        const css = readFileSync(join(import.meta.dir, '../resources/css/streamView.css'), 'utf8');
        setupWindowHoverControls(hoverArea as any, minimizeButton as any);

        // ============================================================================
        // ACT
        // ============================================================================
        minimizeButton.dispatchEvent({ type: 'mouseenter' });
        const expanded = hoverArea.classList.contains('entropia-flow-client-expanded');
        hoverArea.dispatchEvent({ type: 'mouseleave' });
        const borderRule = css.match(/#entropia-flow-client-hover-area\.entropia-flow-client-expanded::after\s*\{([^}]*)\}/)?.[1] ?? '';

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(expanded).toBe(true);
        expect(hoverArea.classList.contains('entropia-flow-client-expanded')).toBe(false);
        expect(borderRule).toMatch(/border:\s*2px solid/);
        expect(borderRule).toMatch(/inset:\s*0/);
        expect(borderRule).toMatch(/pointer-events:\s*none/);
    });
    it('reports natural Scale size and the opening frame to the native window', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: unknown[] = [];
        const host = { webkit: { messageHandlers: { flowOriginalSize: { postMessage: (value: unknown) => messages.push(value) } } } };
        // ============================================================================
        // ACT
        // ============================================================================
        setMacOriginalSize(host, 'natural', { width: 400, height: 250 });
        setMacOriginalSize(host, 'opening', { width: 500, height: 350 });
        setMacOriginalSize(host, 'natural', { width: 0, height: 350 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toEqual([{ kind: 'natural', width: 400, height: 250 }, { kind: 'opening', width: 500, height: 350 }]);
    });
    it('sends the displayed overlay mode to the Mac resize handler', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: string[] = [];
        const host = { webkit: { messageHandlers: { flowResizeMode: { postMessage: (mode: string) => messages.push(mode) } } } };
        // ============================================================================
        // ACT
        // ============================================================================
        setMacResizeMode(host, true);
        setMacResizeMode(host, false);
        setMacResizeMode({}, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toEqual(['scale', 'reflow']);
    });
    it('keeps the resize indicator active after the pointer leaves until native resizing ends', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const hoverArea = createMockElement();
        const minimizeButton = createMockElement();
        const events = createMockElement();
        setupWindowHoverControls(hoverArea as any, minimizeButton as any, events as any);
        // ============================================================================
        // ACT
        // ============================================================================
        events.dispatchEvent({ type: 'flow-native-resize', detail: true } as any);
        hoverArea.dispatchEvent({ type: 'mouseleave' });
        const during = hoverArea.classList.contains('entropia-flow-client-resizing');
        events.dispatchEvent({ type: 'flow-native-resize', detail: false } as any);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(during).toBe(true);
        expect(hoverArea.classList.contains('entropia-flow-client-resizing')).toBe(false);
    });
    it('formats the current scale and reflow viewport for the indicator', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const viewport = { width: 320.4, height: 180.7 };

        // ============================================================================
        // ACT
        // ============================================================================
        const natural = sizeIndicatorText('scale', viewport.width, viewport.height, '');
        const scaled = sizeIndicatorText('scale', viewport.width, viewport.height, 'scale(1.256)');
        const reflow = sizeIndicatorText('reflow', viewport.width, viewport.height, '');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(natural).toBe('100%');
        expect(scaled).toBe('126%');
        expect(reflow).toBe('320 × 181 px');
    });

    it('should show the close button when hovering the window chrome', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const hoverArea = createMockElement();
        const minimizeButton = createMockElement();

        // ============================================================================
        // ACT
        // ============================================================================
        setupWindowHoverControls(hoverArea as any, minimizeButton as any);
        hoverArea.dispatchEvent({ type: 'mouseenter' });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(hoverArea.classList.contains('entropia-flow-client-close-visible')).toBe(true);
    });

    it('should clear the close visibility when the pointer leaves the window', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const hoverArea = createMockElement();
        const minimizeButton = createMockElement();

        // ============================================================================
        // ACT
        // ============================================================================
        setupWindowHoverControls(hoverArea as any, minimizeButton as any);
        hoverArea.dispatchEvent({ type: 'mouseenter' });
        hoverArea.dispatchEvent({ type: 'mouseleave' });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(hoverArea.classList.contains('entropia-flow-client-close-visible')).toBe(false);
        expect(hoverArea.classList.contains('entropia-flow-client-expanded')).toBe(false);
    });

    it('should still expand the full controls when hovering the minimize icon', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const hoverArea = createMockElement();
        const minimizeButton = createMockElement();

        // ============================================================================
        // ACT
        // ============================================================================
        setupWindowHoverControls(hoverArea as any, minimizeButton as any);
        minimizeButton.dispatchEvent({ type: 'mouseenter' });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(hoverArea.classList.contains('entropia-flow-client-expanded')).toBe(true);
    });
});
