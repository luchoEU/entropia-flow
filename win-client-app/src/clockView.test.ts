import { expect, it } from 'bun:test';
const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
import layout from '../../chrome-extension/src/view/application/helpers/layout/clock.entropiaflow.layout.json';
import { ClockHistory } from './clock';
import { ClockView } from './clockView';

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

it('records the sun only with a current radar position, by pointer or keyboard', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const values = new Map<string, string>();
    const history = new ClockHistory({ getData: async key => values.get(key)!, setData: async (key, value) => { values.set(key, value); } });
    const window = new JSDOM(layout.htmlTemplate).window;
    const root = window.document.querySelector('[data-clock]') as HTMLElement;
    let time = Date.parse('2026-05-01T22:50:00.000Z'), copied = '';
    const view = new ClockView(history, async text => { copied = text; }, () => time);
    const arc = root.querySelector('[data-clock-arc]') as any;
    arc.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 110 });
    const click = (clientX: number, clientY: number) => arc.dispatchEvent(new window.MouseEvent('click', { clientX, clientY, bubbles: true }));
    const press = (key: string) => arc.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));
    const reading = { location: 'Port Atlantis', longitude: 'LON 61234', latitude: 'LAT 75012' };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);
        await settle();
        const empty = root.textContent!;
        click(10, 100);
        view.setReading(reading);
        time += 11000;
        click(10, 100);
        await settle();
        const stale = (await history.load()).length;
        view.setReading(reading);
        click(190, 100);
        await settle();
        press('ArrowLeft');
        const preview = root.querySelector('[data-clock-preview]')!;
        const beside = [preview.textContent, preview.getAttribute('x')];
        press('Enter');
        await settle();
        (root.querySelector('[data-clock-copy]') as HTMLElement).click();
        await settle();
        const rows = await history.load();
        const list = root.querySelector('[data-clock-list]')!.textContent!;
        (root.querySelector('.clock-row button') as HTMLElement).click();
        await settle();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(empty).toContain('No measures yet.');
        expect(stale).toBe(0);
        expect(beside[0]).toStartWith('5° falling · ');
        expect(Number(beside[1])).toBeGreaterThan(100);
        expect(root.querySelector('[data-clock-time]')!.textContent).toContain('(1 measure here)');
        expect(rows.map(row => `${row.height} ${row.direction}`).sort()).toEqual(['0 falling', '5 falling']);
        expect(list).toContain('Port Atlantis · LON 61234 · LAT 75012');
        expect(copied.split('\n')).toHaveLength(3);
        expect(await history.load()).toHaveLength(1);
    } finally { view.dispose(); window.close(); }
});

it('keeps the name while moving, until changed or near another place', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const values = new Map<string, string>();
    const history = new ClockHistory({ getData: async key => values.get(key)!, setData: async (key, value) => { values.set(key, value); } });
    const window = new JSDOM(layout.htmlTemplate).window;
    const root = window.document.querySelector('[data-clock]') as HTMLElement;
    const view = new ClockView(history, async () => {});
    const input = root.querySelector('[data-clock-place]') as HTMLInputElement;
    const at = (longitude: number) => ({ location: 'Calypso', longitude: `LON ${longitude}`, latitude: 'LAT 5000' });
    await history.add({ id: '1', time: '2026-05-01T22:50:00.000Z', height: 10, direction: 'rising', ...at(10000) });
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);
        view.setReading(at(10200));
        await settle();
        input.value = 'Port';
        input.dispatchEvent(new window.Event('input'));
        view.setReading(at(10300));
        const typed = input.value;
        (root.querySelector('[data-clock-place-save]') as HTMLElement).click();
        await settle();
        const list = root.querySelector('[data-clock-list]')!.textContent!;
        view.setReading(at(20000));
        const away = input.value;
        (root.querySelector('[data-clock-none]') as HTMLElement).click();
        await settle();
        input.value = 'Camp';
        input.dispatchEvent(new window.Event('input'));
        (root.querySelector('[data-clock-place-save]') as HTMLElement).click();
        await settle();
        const measured = (await history.load()).find(row => row.direction === 'none')!;
        view.setReading(at(10900));
        const header = root.querySelector('[data-clock-time]')!.textContent!;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(typed).toBe('Port');
        expect(list).toContain('UTC · Port · Calypso · LON 10000');
        expect(away).toBe('Port');
        expect(measured.name).toBe('Port');
        expect(header).toContain('(1 measure at Port)');
        expect(input.value).toBe('Port');
    } finally { view.dispose(); window.close(); }
});
