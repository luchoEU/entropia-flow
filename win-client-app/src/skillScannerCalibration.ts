export type ScreenPoint = { x: number; y: number };
export type ScreenRect = { left: number; top: number; right: number; bottom: number };
export type SkillWindow = { id: number; title: string; bounds: ScreenRect };
export type SkillCapture = { window: SkillWindow; position: ScreenPoint; color: { r: number; g: number; b: number } };
export const SKILL_CALIBRATION_STEPS = 23;
export type SkillCalibration = {
    input: { window: SkillWindow; grid: ScreenRect; forbidden: ScreenRect; extract: ScreenPoint; increment: ScreenPoint; nextPage: ScreenPoint };
    name: ScreenRect; points: ScreenRect; pageIndicator: ScreenRect; panelTitle: ScreenRect; selectedName?: ScreenRect; extractButton?: ScreenRect; enabledButton?: string; maximum: ScreenRect;
    scrollbar: ScreenRect; rowHeight: number; rowCount: number; scrollPoint: ScreenPoint;
    thumbColor: { r: number; g: number; b: number };
};

const equalRect = (a: ScreenRect, b: ScreenRect) => a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
const inRect = (p: ScreenPoint, r: ScreenRect) => p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom;
const containsRect = (outer: ScreenRect, inner: ScreenRect) => inner.left >= outer.left && inner.top >= outer.top && inner.right <= outer.right && inner.bottom <= outer.bottom;
const intersects = (a: ScreenRect, b: ScreenRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Collect physical screen coordinates without performing any game input. */
export async function collectSkillCalibration(
    signal: AbortSignal,
    prompt: (instruction: string) => Promise<void>,
    capture: (signal: AbortSignal) => Promise<SkillCapture>,
): Promise<SkillCalibration> {
    let selected: SkillWindow | undefined;
    const sample = async (instruction: string): Promise<SkillCapture> => {
        signal.throwIfAborted();
        await prompt(`${instruction}. Click Record, then focus the game and place the pointer within three seconds.`);
        signal.throwIfAborted();
        const result = await capture(signal);
        signal.throwIfAborted();
        const { window, position } = result;
        if (!Number.isSafeInteger(window.id) || window.id <= 0 || !Number.isInteger(position.x) || !Number.isInteger(position.y) || !inRect(position, window.bounds)) throw new Error('The captured point is outside the game window.');
        if (typeof window.title !== 'string' || !window.title) throw new Error('The game window title is unavailable.');
        if (!selected) selected = { id: window.id, title: window.title, bounds: { ...window.bounds } };
        else if (selected.id !== window.id || selected.title !== window.title || !equalRect(selected.bounds, window.bounds)) throw new Error('Game window or its position changed during calibration.');
        return result;
    };
    const point = async (instruction: string) => (await sample(instruction)).position;
    const rect = async (name: string): Promise<ScreenRect> => {
        const first = await point(`Point at the top-left corner of ${name}`);
        const last = await point(`Point just outside the bottom-right corner of ${name}`);
        if (first.x >= last.x || first.y >= last.y) throw new Error(`Invalid ${name} rectangle.`);
        return { left: first.x, top: first.y, right: last.x, bottom: last.y };
    };

    const grid = await rect('the scrollable skill grid');
    const name = await rect('the skill name on the first fully visible row');
    const points = await rect('the points on the first fully visible row');
    if (!containsRect(grid, name) || !containsRect(grid, points)) throw new Error('The first row must be completely inside the skill grid.');
    const second = await point('Point at the center of the skill name on the second row');
    const last = await point('Point at the center of the skill name on the last fully visible row');
    const firstCenter = (name.top + name.bottom) / 2;
    const rowHeight = Math.round(second.y - firstCenter);
    const rowCount = Math.round((last.y - firstCenter) / rowHeight) + 1;
    if (!Number.isSafeInteger(rowHeight) || rowHeight <= 0 || !Number.isSafeInteger(rowCount) || rowCount < 2 || rowCount > 100 || Math.abs(last.y - firstCenter - (rowCount - 1) * rowHeight) > rowHeight / 4 || !inRect(second, grid) || !inRect(last, grid)) throw new Error('Invalid row geometry.');
    if (![name, points].every(r => containsRect(grid, { ...r, top: r.top + (rowCount - 1) * rowHeight, bottom: r.bottom + (rowCount - 1) * rowHeight }))) throw new Error('The last row must be completely inside the skill grid.');
    const scrollbar = await rect('the entire scrollbar track');
    const thumb = await sample('Point at the center of the scrollbar thumb');
    if (!inRect(thumb.position, scrollbar)) throw new Error('The scrollbar thumb sample is outside the track.');
    const scrollPoint = await point('Point inside the skill grid where scrolling is safe');
    if (!inRect(scrollPoint, grid)) throw new Error('The scrolling point is outside the grid.');
    const pageIndicator = await rect('the page indicator');
    const extract = await point('Point at the right-hand pink extract button');
    const panelTitle = await rect('the complete "Select the amount of ..." line in the open extraction panel, including the selected skill name (open the panel and keep it open for the remaining panel steps)');
    const increment = await point('With the extraction panel open, point at the upper-left increment arrow');
    const maximum = await rect('the extraction value in the open panel');
    const nextPage = await point('Point at the next-page arrow');
    const forbidden = await rect('the entire Confirm button in the open extraction panel, including a safety margin');
    if (intersects(grid, forbidden) || [extract, increment, nextPage, scrollPoint].some(p => inRect(p, forbidden))) throw new Error('A control overlaps the protected Confirm area.');
    if (!selected) throw new Error('The game window was not captured.');
    return { input: { window: selected, grid, forbidden, extract, increment, nextPage }, name, points, pageIndicator, panelTitle, maximum, scrollbar, rowHeight, rowCount, scrollPoint, thumbColor: thumb.color };
}
