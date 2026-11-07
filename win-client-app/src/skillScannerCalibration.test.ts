import { expect, it } from 'bun:test';
import { collectSkillCalibration, SKILL_CALIBRATION_STEPS, type ScreenPoint, type SkillCapture } from './skillScannerCalibration';

const positions: ScreenPoint[] = [
    { x: 10, y: 100 }, { x: 500, y: 500 }, // grid
    { x: 20, y: 120 }, { x: 200, y: 140 }, // first row name
    { x: 350, y: 120 }, { x: 450, y: 140 }, // first row points
    { x: 100, y: 170 }, { x: 100, y: 490 }, // second and last fully visible row
    { x: 480, y: 100 }, { x: 499, y: 500 }, // scrollbar
    { x: 490, y: 160 }, { x: 300, y: 300 }, // thumb and scroll point
    { x: 300, y: 50 }, { x: 360, y: 75 }, // page indicator
    { x: 450, y: 550 }, // extract button
    { x: 600, y: 520 }, { x: 800, y: 550 }, // panel title
    { x: 700, y: 650 }, // increment
    { x: 700, y: 660 }, { x: 730, y: 680 }, // value
    { x: 380, y: 60 }, // next page
    { x: 700, y: 750 }, { x: 800, y: 800 }, // protected Confirm area
];
const captureFor = (position: ScreenPoint, id = 12): SkillCapture => ({ window: { id, title: 'Entropia Universe', bounds: { left: 0, top: 0, right: 1000, bottom: 1000 } }, position, color: { r: 100, g: 110, b: 120 } });

it('builds a reviewed calibration from guided window-relative captures', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prompts: string[] = [];
    let i = 0;
    // ============================================================================
    // ACT
    // ============================================================================
    const calibration = await collectSkillCalibration(new AbortController().signal, async text => { prompts.push(text); }, async () => captureFor(positions[i++]));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(prompts).toHaveLength(positions.length);
    expect(prompts).toHaveLength(SKILL_CALIBRATION_STEPS);
    expect(calibration.rowHeight).toBe(40);
    expect(calibration.rowCount).toBe(10);
    expect(calibration.thumbColor).toEqual({ r: 100, g: 110, b: 120 });
    expect(calibration.input.forbidden).toEqual({ left: 700, top: 750, right: 800, bottom: 800 });
});

it('rejects a changed foreground window during calibration', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let i = 0;
    // ============================================================================
    // ACT
    // ============================================================================
    const calibration = collectSkillCalibration(new AbortController().signal, async () => {}, async () => captureFor(positions[i], ++i === 2 ? 13 : 12));
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(calibration).rejects.toThrow('Game window or its position changed');
});
