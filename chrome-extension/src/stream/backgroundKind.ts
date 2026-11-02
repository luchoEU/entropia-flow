/** Shared background classification used by rendering and palette selection. */
export function backgroundKind(type: number): 'light' | 'dark' | undefined {
    const kinds: Record<number, 'light' | 'dark'> = { 0: 'light', 1: 'dark', 2: 'dark', 3: 'dark', 4: 'dark', 5: 'dark', 6: 'light', 7: 'dark' };
    return kinds[type];
}
