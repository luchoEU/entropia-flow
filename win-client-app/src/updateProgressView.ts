export function updateProgressView(doc: Document, data: { pct: number; status: string }): void {
    const bar = doc.getElementById('bar') as HTMLProgressElement | null;
    const status = doc.getElementById('status');
    if (bar) bar.value = Number.isFinite(data.pct) ? Math.max(0, Math.min(100, data.pct)) : 0;
    if (status) status.textContent = typeof data.status === 'string' ? data.status : '';
}

/** Fit the outer window to its content while retaining a compact minimum. */
export function updateProgressHeight(outerHeight: number, viewportHeight: number, contentHeight: number): number {
    return Math.max(116, Math.ceil(outerHeight + contentHeight - viewportHeight));
}
