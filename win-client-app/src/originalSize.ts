import { saveScrollPositions, restoreScrollPositions } from '../../chrome-extension/src/stream/scroll';
import type { ViewportSize } from './windowSizePreference';

export const MINIMUM_ORIGINAL_SIZE: ViewportSize = { width: 100, height: 50 };

/** The size a layout has with no saved or user-chosen size, within the screen. */
export function originalContentSize(root: HTMLElement, mode: string | undefined, bounds?: ViewportSize): ViewportSize {
    const { width, height } = root.style;
    // Stretched to its full size there is nothing to scroll, so the browser resets the positions.
    const scrollPositions = saveScrollPositions(root);
    root.style.width = 'max-content';
    root.style.height = 'max-content';
    const natural = { width: Math.max(MINIMUM_ORIGINAL_SIZE.width, root.offsetWidth), height: Math.max(MINIMUM_ORIGINAL_SIZE.height, root.offsetHeight) };
    root.style.width = width;
    root.style.height = height;
    restoreScrollPositions(root, scrollPositions);
    if (!bounds) return natural;
    // A reflow layout has no zoom, so each dimension is limited on its own.
    if (mode === 'reflow') return { width: Math.min(natural.width, bounds.width), height: Math.min(natural.height, bounds.height) };
    const scale = Math.min(1, bounds.width / natural.width, bounds.height / natural.height);
    return { width: Math.round(natural.width * scale), height: Math.round(natural.height * scale) };
}

/** Toggle between the original size and the one it replaced. */
export function toggleOriginalSize(current: ViewportSize, original: ViewportSize, previous?: ViewportSize): { target: 'original' | 'previous'; previous?: ViewportSize } {
    const atOriginal = Math.abs(current.width - original.width) <= 1 && Math.abs(current.height - original.height) <= 1;
    if (!atOriginal) return { target: 'original', previous: { ...current } };
    return { target: previous ? 'previous' : 'original', previous };
}
