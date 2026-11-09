const BACKGROUND_CYCLE_ORDER = [0, 1, 2, 3, 4, 6, 7, 5];
const _pendingBackgroundTypes = new Map<string, number>();

function overlayDataForLayout(data: Record<string, any> | undefined, overlayId: string, layoutId: string): Record<string, any> | undefined {
    const instance = data?.[`overlay:${overlayId}`];
    return instance?.__definitionId === layoutId ? instance : undefined;
}

function deferLayoutSizing(layoutId: string, minimized: boolean, instanceData: Record<string, unknown> | undefined): boolean {
    return !minimized && !layoutId.startsWith('entropiaflow.client.') && !instanceData;
}

function nextBackgroundType(currentType?: number, favorites: readonly number[] = []): number {
    const selected = BACKGROUND_CYCLE_ORDER.filter(type => favorites.includes(type));
    const order = selected.length ? selected : BACKGROUND_CYCLE_ORDER;
    const index = order.indexOf(currentType ?? -1);
    return order[(index + 1) % order.length];
}

function setPendingBackgroundType(layoutId: string, backgroundType: number): void {
    _pendingBackgroundTypes.set(layoutId, backgroundType);
}

function reconcilePendingBackgroundTypes(layouts: Record<string, { backgroundType?: number }>): void {
    for (const [layoutId, pendingType] of _pendingBackgroundTypes.entries()) {
        const layout = layouts[layoutId];
        if (!layout) {
            _pendingBackgroundTypes.delete(layoutId);
            continue;
        }

        if (layout.backgroundType === pendingType) {
            _pendingBackgroundTypes.delete(layoutId);
            continue;
        }

        layout.backgroundType = pendingType;
    }
}

export {
    deferLayoutSizing,
    overlayDataForLayout,
    nextBackgroundType,
    reconcilePendingBackgroundTypes,
    setPendingBackgroundType,
};
