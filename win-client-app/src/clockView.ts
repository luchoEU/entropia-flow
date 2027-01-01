import { ClockHistory, compareWithEstimate, describeSun, estimateAt, findPlace, gameClock, measureName, measuresCsv, NO_SUN, sunAt, type ClockMeasure, type ClockPlace, type SunObservation } from './clock';
import type { MiningReading } from './miningReader';

/** A reading older than this no longer says where the player is. */
const FRESH_MS = 10000;
const utc = (time: string) => `${time.slice(0, 19).replace('T', ' ')} UTC`;

/** Record where the sun is at the current radar position and list what was recorded. */
export class ClockView {
    private root?: HTMLElement;
    private timer?: ReturnType<typeof setInterval>;
    private reading?: { value: MiningReading; at: number };
    private rows: ClockMeasure[] = [];
    private arc = 90;
    private pointed = false;
    private places: ClockPlace[] = [];
    /** An unsaved name must survive new radar readings. */
    private typing = false;
    /** Follows the player until another name applies. */
    private name = '';
    private named = false;
    constructor(
        private readonly history: ClockHistory = new ClockHistory(),
        private readonly copy: (text: string) => Promise<void> = text => Neutralino.clipboard.writeText(text),
        private readonly now: () => number = Date.now,
    ) {}

    mount(root: HTMLElement): void {
        if (this.root !== root) {
            this.root = root;
            this.typing = false;
            this.pointed = false;
            this.bind(root);
            this.paintList();
            void this.reload();
        }
        this.tick();
        if (!this.timer) this.timer = setInterval(() => this.tick(), 1000);
    }

    dispose(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
        this.root = undefined;
        this.reading = undefined;
    }

    setReading(value?: MiningReading): void {
        this.reading = value && { value, at: this.now() };
        this.tick();
    }

    private current(): MiningReading | undefined {
        return this.reading && this.now() - this.reading.at <= FRESH_MS ? this.reading.value : undefined;
    }

    private find<T extends Element = HTMLElement>(name: string): T | null | undefined {
        return this.root?.querySelector<T>(`[data-clock-${name}]`);
    }

    private text(name: string, value: string): void {
        const target = this.find(name);
        if (target && target.textContent !== value) target.textContent = value;
    }

    private tick(): void {
        if (!this.root) return;
        const time = this.now();
        if (this.pointed) this.showSun();
        const ready = !!this.current();
        this.find('arc')?.setAttribute('aria-disabled', String(!ready));
        const none = this.find<HTMLButtonElement>('none');
        if (none) none.disabled = !ready;
        this.text('hint', ready ? '' : 'Waiting for the radar position…');
        const save = this.find<HTMLButtonElement>('place-save');
        if (save) save.disabled = !ready;
        const name = this.find<HTMLInputElement>('place');
        const position = this.current();
        if (name && !this.typing) {
            this.name = (position && findPlace(this.places, position)?.name) || this.name;
            name.value = this.name;
        }
        const { minutes, measures } = estimateAt(time, this.rows, this.places, this.name, this.current());
        const basis = measures ? `${measures} ${measures === 1 ? 'measure' : 'measures'} ${this.name ? `at ${this.name}` : 'here'}` : 'formula only';
        this.text('time', `${new Date(time).toISOString().slice(11, 19)} UTC · ≈ ${gameClock(minutes)} game (${basis})`);
    }

    private bind(root: HTMLElement): void {
        const arc = this.find<SVGElement & HTMLElement>('arc');
        const at = (event: MouseEvent): number | undefined => {
            const box = arc!.getBoundingClientRect();
            if (!box.width || !box.height) return;
            // The view box is 200 × 110 with the horizon's centre at (100, 100).
            const x = (event.clientX - box.left) / box.width * 200 - 100;
            const y = Math.max(0, 100 - (event.clientY - box.top) / box.height * 110);
            return Math.atan2(y, -x) * 180 / Math.PI;
        };
        const point = (angle: number) => {
            this.arc = Math.min(180, Math.max(0, angle));
            this.pointed = true;
            this.showSun();
        };
        arc?.addEventListener('mousemove', event => { const angle = at(event); if (angle !== undefined) point(angle); });
        arc?.addEventListener('click', event => {
            const angle = at(event);
            if (angle === undefined) return;
            point(angle);
            void this.record(sunAt(this.arc));
        });
        arc?.addEventListener('keydown', event => {
            const step = ({ ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 } as Record<string, number>)[event.key];
            if (step) point(this.arc + step);
            else if (event.key === 'Enter' || event.key === ' ') void this.record(sunAt(this.arc));
            else return;
            event.preventDefault();
        });
        this.find('none')?.addEventListener('click', () => void this.record(NO_SUN));
        this.find('place')?.addEventListener('input', () => { this.typing = true; });
        this.find('place')?.addEventListener('keydown', event => { if ((event as KeyboardEvent).key === 'Enter') void this.saveName(); });
        this.find('place-save')?.addEventListener('click', () => void this.saveName());
        root.querySelector('[data-clock-copy]')?.addEventListener('click', () => {
            void this.copy(measuresCsv(this.rows, this.places)).then(() => this.text('status', `Copied ${this.rows.length} measures.`), () => this.text('status', 'Could not copy the measures.'));
        });
    }

    /** The sun on the arc, with what would be saved beside it. */
    private showSun(): void {
        const sun = sunAt(this.arc);
        const radians = this.arc * Math.PI / 180;
        const across = Math.cos(radians), up = Math.sin(radians);
        const marker = this.find('marker');
        marker?.setAttribute('cx', String(100 - 90 * across));
        marker?.setAttribute('cy', String(100 - 90 * up));
        const label = `${describeSun(sun)} · ${compareWithEstimate(this.now(), sun)}`;
        // Inside the arc, next to the sun, without running off either side.
        const preview = this.find('preview');
        preview?.setAttribute('x', String(Math.min(150, Math.max(50, 100 - 68 * across))));
        preview?.setAttribute('y', String(Math.min(92, Math.max(24, 100 - 68 * up))));
        this.text('preview', label);
        const arc = this.find('arc');
        arc?.setAttribute('aria-valuenow', String(Math.round(this.arc)));
        arc?.setAttribute('aria-valuetext', label);
    }

    private async saveName(): Promise<void> {
        const input = this.find<HTMLInputElement>('place');
        const position = this.current();
        if (!input) return;
        if (!position) { this.text('status', 'Not saved: there is no current radar position.'); return; }
        const name = input.value.trim();
        try {
            await this.history.namePlace(position, name);
            this.typing = false;
            this.name = name;
            this.text('status', name ? `Named this place ${name}.` : 'Removed the name of this place.');
        } catch { this.text('status', 'Could not save the name. Please retry.'); }
        await this.reload();
    }

    private async record(sun: SunObservation): Promise<void> {
        const reading = this.current();
        const name = this.find<HTMLInputElement>('place')?.value.trim();
        if (!reading) { this.text('status', 'Not saved: there is no current radar position.'); return; }
        const time = new Date(this.now()).toISOString();
        try {
            await this.history.add({ id: `${time}|${Math.random().toString(36).slice(2)}`, time, location: reading.location, longitude: reading.longitude, latitude: reading.latitude, ...(name ? { name } : {}), ...sun });
            if (name) this.name = name;
            this.text('status', `Saved ${describeSun(sun)}.`);
        } catch { this.text('status', 'Could not save the measure. Please retry.'); }
        await this.reload();
    }

    private async reload(): Promise<void> {
        try { [this.rows, this.places] = await Promise.all([this.history.load(), this.history.places()]); }
        catch { this.text('status', 'Unable to load the measures.'); return; }
        // After a restart, carry on with the name last used.
        if (!this.named) this.name ||= this.rows[0]?.name ?? this.places[this.places.length - 1]?.name ?? '';
        this.named = true;
        this.paintList();
        this.tick();
    }

    private paintList(): void {
        const list = this.find('list');
        if (!list) return;
        const element = (tag: string, content = '') => {
            const node = list.ownerDocument.createElement(tag);
            node.textContent = content;
            return node;
        };
        list.replaceChildren();
        if (!this.rows.length) { list.textContent = 'No measures yet.'; return; }
        for (const row of this.rows) {
            const container = element('div'); container.className = 'clock-row';
            const content = element('div'); content.className = 'clock-row-content';
            content.append(
                element('strong', `${describeSun(row)} · ${compareWithEstimate(Date.parse(row.time), row)}`),
                element('small', [utc(row.time), measureName(row, this.places), row.location, row.longitude, row.latitude].filter(Boolean).join(' · ')),
            );
            const button = element('button', 'Delete') as HTMLButtonElement;
            button.type = 'button';
            button.setAttribute('aria-label', `Delete measure at ${utc(row.time)}`);
            button.addEventListener('click', () => {
                button.disabled = true;
                void this.history.delete(row.id).then(() => this.reload()).catch(() => { button.disabled = false; this.text('status', 'Could not delete the measure. Please retry.'); });
            });
            container.append(content, button);
            list.append(container);
        }
    }
}
