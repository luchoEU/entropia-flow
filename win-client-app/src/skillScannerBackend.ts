import { collectSkillCalibration, type SkillCalibration, type SkillCapture, type SkillWindow } from './skillScannerCalibration';
import { SkillScannerChannel } from './skillScannerChannel';
import { getOverlayConnectionDiagnostic, getOverlayDirectId } from './messages';
import type { SkillCalibrationPreview, SkillScannerBackend } from './skillScannerUi';
import { runSkillLayoutWorkflow, type SkillScanRow } from './skillScan';
import { clientDataPaths } from './clientDataPaths';

const REQUIRED_PREVIEW_REGIONS = ['Grid', 'Skill name', 'Points', 'Page indicator', 'Scrollbar', 'Scroll point', 'Next page', 'Extract button', 'Panel title', 'Increment arrow', 'Maximum value', 'Confirm protected area'];

function validPreview(value: unknown): value is SkillCalibrationPreview {
    if (!value || typeof value !== 'object') return false;
    const preview = value as SkillCalibrationPreview;
    if (typeof preview.image !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(preview.image) || preview.image.length > 4_000_000 || !Number.isInteger(preview.width) || !Number.isInteger(preview.height) || preview.width < 1 || preview.height < 1 || preview.width > 1200 || preview.height > 4096 || !Array.isArray(preview.regions) || preview.regions.length < REQUIRED_PREVIEW_REGIONS.length || preview.regions.length > REQUIRED_PREVIEW_REGIONS.length + 1) return false;
    const seen = new Set<string>();
    for (const region of preview.regions) {
        if (!region || (!REQUIRED_PREVIEW_REGIONS.includes(region.label) && region.label !== 'Panel close') || seen.has(region.label) || ![region.left, region.top, region.right, region.bottom].every(Number.isFinite) || region.left < 0 || region.top < 0 || region.right > preview.width || region.bottom > preview.height || region.right <= region.left || region.bottom <= region.top) return false;
        seen.add(region.label);
    }
    return REQUIRED_PREVIEW_REGIONS.every(label => seen.has(label));
}

type ConnectionDiagnostic = { step: string; failure?: string };
type ScannerPreflight = { waitMs?: number; intervalMs?: number; connectionDiagnostic?: () => ConnectionDiagnostic; saveFailure?: (stage: string, reason: string, connection?: ConnectionDiagnostic) => Promise<string>; loadCalibration?: () => Promise<string>; saveCalibration?: (value: string) => Promise<void> };
const SAVED_DETECTION_KEY = 'skill-scanner-last-detection';

/** Keep relay-owned overlay visibility active for an entire layout workflow. */
export async function withScannerPrimitives<T>(channel: SkillScannerChannel, overlayId: string, signal: AbortSignal, run: (window: unknown, primitives: Readonly<Record<string, (args: unknown, signal: AbortSignal) => Promise<unknown>>>) => Promise<T>, onDiagnostic: (message: string) => void = () => {}, pause?: () => Promise<void>, resumed?: () => void, stepFrame?: () => number, evaluateFrame?: (source: string, context: Record<string, unknown>, maxSteps: number) => Array<{ name: string; value: unknown }>): Promise<T> {
    let begun = false, panelOpen = false, outcome = 'Scan completed', lastAction = '', failedStage = '';
    const abort = () => channel.close();
    signal.addEventListener('abort', abort, { once: true });
    try {
        await channel.open(signal);
        const request = async (action: string, data: Record<string, unknown>, operationSignal: AbortSignal): Promise<unknown> => {
            operationSignal.throwIfAborted();
            lastAction = action;
            for (;;) {
                try {
                    const framed = stepFrame && ['primitive-capture', 'primitive-capture-frame', 'primitive-sample', 'primitive-components', 'primitive-edges', 'primitive-rectangle', 'primitive-ocr', 'primitive-click', 'primitive-scroll-at', 'primitive-save-diagnostic'].includes(action) ? { ...data, frameId: stepFrame() } : data;
                    const value = await channel.request(action, framed); operationSignal.throwIfAborted(); return value;
                }
                catch (error) {
                    if ((action === 'primitive-click' || action === 'primitive-scroll-at') && error instanceof Error && /pointer moved during scan/i.test(error.message)) throw error;
                    if (!pause || operationSignal.aborted || !(error instanceof Error) || !/pointer moved during scan/i.test(error.message)) throw error;
                    await pause(); operationSignal.throwIfAborted();
                    await channel.request('primitive-rearm'); operationSignal.throwIfAborted(); resumed?.();
                }
            }
        };
        const hideOverlays = async (_args: unknown, operationSignal: AbortSignal) => {
            if (begun) throw new Error('Overlays are already hidden');
            const response = await request('primitive-hide-overlays', { overlayId }, operationSignal) as { window?: unknown };
            begun = true;
            if (!response?.window) throw new Error('Could not identify the game window');
            return response;
        };
        const restoreOverlays = async (_args: unknown, operationSignal: AbortSignal) => {
            operationSignal.throwIfAborted();
            if (!begun) throw new Error('Overlays are not hidden');
            if (panelOpen) { await channel.request('primitive-close-panel'); panelOpen = false; }
            const result = await channel.request('primitive-restore-overlays', { outcome, failedStage }) as { diagnostic?: unknown };
            begun = false;
            if (typeof result?.diagnostic === 'string') onDiagnostic(result.diagnostic);
            return result;
        };
        const call = (action: string) => (region: unknown, operationSignal: AbortSignal) => request(action, { region }, operationSignal);
        const selectSkill = async (name: unknown, operationSignal: AbortSignal) => {
            if (typeof name !== 'string') throw new Error('Invalid skill name');
            return request('primitive-select-skill', { name }, operationSignal);
        };
        const sample = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid image sample request');
            const { region, stride } = args as { region?: unknown; stride?: unknown };
            return request('primitive-sample', { region, stride }, operationSignal);
        };
        const components = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid image component request');
            const { region, colorFilter } = args as { region?: unknown; colorFilter?: unknown };
            return request('primitive-components', { region, colorFilter }, operationSignal);
        };
        const edges = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid edge analysis request');
            const { region, axis, threshold, coverage, offset } = args as Record<string, unknown>;
            return request('primitive-edges', { region, axis, threshold, coverage, offset }, operationSignal);
        };
        const rectangle = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid rectangle request');
            const { region, anchor, reference, rectangleMode } = args as Record<string, unknown>;
            return request('primitive-rectangle', { region, anchor, reference, rectangleMode }, operationSignal);
        };
        const ocr = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid OCR request');
            const value = args as { region?: unknown; numeric?: unknown; engine?: unknown; singleCharacter?: unknown; scale?: unknown; diagnostic?: unknown; candidate?: unknown };
            return request('primitive-ocr', { region: value.region ?? args, numeric: value.numeric === true, engine: value.engine, ...(value.singleCharacter === true ? { singleCharacter: true } : {}), ...(value.scale === 2 ? { scale: 2 } : {}) }, operationSignal);
        };
        const captureFrame = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid frame capture request');
            return request('primitive-capture-frame', { region: (args as { region?: unknown }).region }, operationSignal);
        };
        const ocrFrame = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid frame OCR request');
            const value = args as { snapshotId?: unknown; region?: unknown; numeric?: unknown; engine?: unknown; singleCharacter?: unknown; scale?: unknown };
            if (!Number.isSafeInteger(value.snapshotId) || (value.snapshotId as number) < 1) throw new Error('Invalid scanner frame');
            return request('primitive-ocr-frame', { snapshotId: value.snapshotId, region: value.region, numeric: value.numeric === true, engine: value.engine, ...(value.singleCharacter === true ? { singleCharacter: true } : {}), ...(value.scale === 2 ? { scale: 2 } : {}) }, operationSignal);
        };
        const componentsFrame = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid frame component request');
            const value = args as { snapshotId?: unknown; region?: unknown; colorFilter?: unknown };
            if (!Number.isSafeInteger(value.snapshotId) || (value.snapshotId as number) < 1) throw new Error('Invalid scanner frame');
            return request('primitive-components-frame', { snapshotId: value.snapshotId, region: value.region, colorFilter: value.colorFilter }, operationSignal);
        };
        const dropFrame = async (args: unknown, operationSignal: AbortSignal) => {
            const snapshotId = (args as { snapshotId?: unknown } | null)?.snapshotId;
            if (!Number.isSafeInteger(snapshotId) || (snapshotId as number) < 1) throw new Error('Invalid scanner frame');
            return request('primitive-drop-frame', { snapshotId }, operationSignal);
        };
        let nextFrameTask = 0, frameWork = Promise.resolve();
        const frameTasks = new Map<number, Promise<{ result?: unknown; error?: unknown }>>();
        const queueFrameWorkflow = async (args: unknown, operationSignal: AbortSignal) => {
            if (!evaluateFrame || !args || typeof args !== 'object') throw new Error('Frame processing is unavailable');
            const value = args as { snapshotId?: unknown; previousTaskId?: unknown; source?: unknown; state?: unknown };
            if (!Number.isSafeInteger(value.snapshotId) || (value.snapshotId as number) < 1 || typeof value.source !== 'string' || value.source.length > 300000 || frameTasks.size >= 2048 || JSON.stringify(value.state ?? null).length > 1000000) throw new Error('Invalid frame processing request');
            const previous = value.previousTaskId === undefined ? undefined : frameTasks.get(value.previousTaskId as number);
            if (value.previousTaskId !== undefined && (!Number.isSafeInteger(value.previousTaskId) || !previous || !value.state || typeof value.state !== 'object' || Array.isArray(value.state))) throw new Error('Invalid previous frame processing task');
            const snapshotId = value.snapshotId as number, source = value.source;
            const id = ++nextFrameTask;
            const task = frameWork.then(async () => {
                operationSignal.throwIfAborted();
                let initialState = value.state;
                if (previous) {
                    const prior = await previous;
                    if (prior.error) throw prior.error;
                    if (!Array.isArray(prior.result)) throw new Error('Previous frame results are unclear');
                    const seen = prior.result.flatMap(row => row && typeof row.name === 'string' && row.name ? [row.name] : []);
                    initialState = { ...(value.state as object), seen };
                }
                const offline = {
                    ocr: (input: unknown, taskSignal: AbortSignal) => ocrFrame({ ...(input as object), snapshotId }, taskSignal),
                    components: (input: unknown, taskSignal: AbortSignal) => componentsFrame({ ...(input as object), snapshotId }, taskSignal),
                    wait,
                };
                return await runSkillLayoutWorkflow(source, offline, operationSignal, evaluateFrame, initialState);
            }).then(result => ({ result }), error => ({ error }));
            frameTasks.set(id, task);
            frameWork = task.then(() => {});
            return { taskId: id };
        };
        const waitFrameWorkflow = async (args: unknown, operationSignal: AbortSignal) => {
            operationSignal.throwIfAborted();
            const id = (args as { taskId?: unknown } | null)?.taskId;
            if (!Number.isSafeInteger(id) || !frameTasks.has(id as number)) throw new Error('Invalid frame processing task');
            const outcome = await frameTasks.get(id as number)!;
            frameTasks.delete(id as number);
            operationSignal.throwIfAborted();
            if (outcome.error) throw outcome.error;
            return outcome.result;
        };
        const bindRegions = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid scanner region request');
            const { region, button } = args as { region?: unknown; button?: unknown };
            return request('primitive-bind-regions', { region, button }, operationSignal);
        };
        let pointerResumePermitted = false;
        let pointerInterrupted = false;
        const input = (action: string) => async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid input request');
            const { point, proofRegion, proof, forbidden, safetyRegion, reference, anchor, delta, park, resumePointer, clickCount } = args as Record<string, unknown>;
            if (resumePointer === true && !pointerResumePermitted) throw new Error('Continue is required before resuming pointer input');
            try {
                const result = await request(action, { point, proofRegion, proof, forbidden, safetyRegion, reference, anchor, delta, park, resumePointer, ...(clickCount === undefined ? {} : { clickCount }) }, operationSignal);
                if ((result as { ok?: boolean; reason?: string })?.ok === false && ['pointer-moved', 'obstructed'].includes((result as { reason?: string }).reason ?? '')) { pointerInterrupted = true; pointerResumePermitted = false; return result; }
                if (resumePointer === true) { pointerResumePermitted = false; pointerInterrupted = false; resumed?.(); }
                return result;
            }
            catch (error) {
                if (!operationSignal.aborted && error instanceof Error && /pointer moved during scan/i.test(error.message)) { pointerInterrupted = true; pointerResumePermitted = false; return { ok: false, reason: 'pointer-moved' }; }
                throw error;
            }
        };
        const waitForContinue = async (args: unknown, operationSignal: AbortSignal) => {
            if (!pause) throw new Error('Continue is unavailable');
            const reason = (args as { reason?: unknown } | null)?.reason;
            const visualRecovery = reason === 'scroll-stalled' || reason === 'rows-unclear';
            if (!pointerInterrupted && !visualRecovery) throw new Error('Pointer input is not paused');
            operationSignal.throwIfAborted();
            await pause(); operationSignal.throwIfAborted();
            await channel.request('primitive-reactivate'); operationSignal.throwIfAborted();
            if (pointerInterrupted) pointerResumePermitted = true;
            else { await channel.request('primitive-rearm'); operationSignal.throwIfAborted(); resumed?.(); }
            return {};
        };
        const wait = async (args: unknown, operationSignal: AbortSignal) => {
            if (typeof args !== 'number' || !Number.isInteger(args) || args < 0 || args > 5000) throw new Error('Invalid workflow delay');
            operationSignal.throwIfAborted();
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => { operationSignal.removeEventListener('abort', abortWait); resolve(); }, args);
                const abortWait = () => { clearTimeout(timer); reject(operationSignal.reason); };
                operationSignal.addEventListener('abort', abortWait, { once: true });
            });
            operationSignal.throwIfAborted();
            return null;
        };
        const saveDiagnostic = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid diagnostic request');
            const { outcome, failedStage, page, row } = args as Record<string, unknown>;
            return request('primitive-save-diagnostic', { outcome, failedStage, page, row }, operationSignal);
        };
        const openPanel = async (args: unknown, operationSignal: AbortSignal) => {
            const result = await call('primitive-open-panel')(args, operationSignal) as { available?: boolean };
            panelOpen = result?.available === true;
            return result;
        };
        const closePanel = async (args: unknown, operationSignal: AbortSignal) => {
            const result = await call('primitive-close-panel')(args, operationSignal);
            panelOpen = false;
            return result;
        };
        return await run(undefined, { hideOverlays, restoreOverlays, capture: call('primitive-capture'), captureFrame, ocrFrame, componentsFrame, dropFrame, queueFrameWorkflow, waitFrameWorkflow, sample, components, edges, rectangle, ocr, click: input('primitive-click'), scroll: input('primitive-scroll-at'), saveDiagnostic, wait, waitForContinue, bindRegions, referenceButton: call('primitive-reference-button'), findGrid: call('primitive-find-grid'), findPanel: call('primitive-find-panel'), openPanel, closePanel, readValue: call('primitive-read-value'), increment: call('primitive-increment'), readRows: call('primitive-read-rows'), selectSkill, verifySelected: call('primitive-verify-selected'), legacyScroll: call('primitive-scroll'), nextPage: call('primitive-next-page') });
    } catch (error) {
        outcome = error instanceof Error ? error.message : String(error);
        failedStage = lastAction;
        throw error;
    } finally {
        signal.removeEventListener('abort', abort);
        try {
            if (begun && !signal.aborted) {
                let cleanupError: unknown;
                try { if (panelOpen) await channel.request('primitive-close-panel'); }
                catch (error) { cleanupError = error; outcome += `; panel cleanup failed: ${error instanceof Error ? error.message : String(error)}`; }
                const result = await channel.request('primitive-restore-overlays', { outcome, failedStage }) as { diagnostic?: unknown };
                if (typeof result?.diagnostic === 'string') onDiagnostic(result.diagnostic);
                if (cleanupError) throw new Error(outcome);
            }
        }
        finally { channel.close(); }
    }
}

type ScannerOperationTiming = { extractionPart?: string; workflowPhase?: string; action: string; startedAt: string; frameId?: number; durationMs?: number; outcome?: 'ok' | 'error'; parts?: Record<string, number>; observation?: Record<string, unknown> };

function diagnosticRect(value: unknown): { left: number; top: number; right: number; bottom: number } | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const rect = value as Record<string, unknown>;
    if (!['left', 'top', 'right', 'bottom'].every(key => typeof rect[key] === 'number' && Number.isFinite(rect[key]))) return undefined;
    return {left: rect.left as number, top: rect.top as number, right: rect.right as number, bottom: rect.bottom as number};
}

/** Keep bounded observations needed to diagnose scanner decisions. */
export function scannerTimingObservation(action: string, args: unknown, result: unknown): Record<string, unknown> | undefined {
    if (!args || typeof args !== 'object') return undefined;
    const input = args as { region?: unknown; colorFilter?: { maxSpread?: unknown }; point?: unknown; delta?: unknown; diagnostic?: unknown; expected?: unknown };
    if (action === 'ocr' && input.diagnostic === 'panel-skill-name' && input.region) return { kind: 'panel-skill-name', region: diagnosticRect(input.region) };
    if (action === 'ocr' && input.diagnostic === 'grid-header' && input.region) {
        const value = result && typeof result === 'object' ? result as {lines?: unknown} : {};
        const lines = Array.isArray(value.lines) ? value.lines : [];
        return { kind: 'grid-header-ocr', attempt: typeof (args as any).attempt === 'string' ? (args as any).attempt.slice(0, 40) : '', engine: typeof (args as any).engine === 'string' ? (args as any).engine.slice(0, 40) : 'auto', region: diagnosticRect(input.region), totalLines: lines.length, lines: lines.slice(0, 64).filter((line: any) => line && typeof line.text === 'string').map((line: any) => ({text: line.text.slice(0, 160), bounds: diagnosticRect(line.bounds)})) };
    }
    if (action === 'ocr' && input.diagnostic === 'scroll-overlap' && input.region) {
        const value = result && typeof result === 'object' ? result as { lines?: unknown } : {};
        const lines = Array.isArray(value.lines) ? value.lines : [];
        const previous = (args as { previous?: unknown }).previous;
        const rollback = (args as { rollback?: unknown }).rollback;
        return { kind: 'scroll-overlap', region: diagnosticRect(input.region), previous: Array.isArray(previous) ? previous.slice(0, 32).filter((name): name is string => typeof name === 'string').map(name => name.slice(0, 160)) : [], rollback: Number.isInteger(rollback) && (rollback as number) >= 0 ? Math.min(rollback as number, 100) : 0, lines: lines.slice(0, 32).filter((line: any) => line && typeof line.text === 'string').map((line: any) => ({ text: line.text.slice(0, 160), bounds: diagnosticRect(line.bounds) })) };
    }
    if (action === 'ocr' && input.diagnostic === 'selected-skill' && input.region && result && typeof result === 'object') {
        const lines = (result as { lines?: Array<{ text?: unknown; bounds?: unknown }> }).lines;
        return { region: input.region, expected: typeof input.expected === 'string' ? input.expected.slice(0, 160) : '', lines: Array.isArray(lines) ? lines.slice(0, 8).filter(line => line && typeof line.text === 'string').map(line => ({ text: (line.text as string).slice(0, 160), bounds: line.bounds })) : [] };
    }
    if (action === 'ocr' && input.diagnostic === 'numeric-verification') return { region: input.region, engine: (args as any).engine, scale: (args as any).scale, candidate: typeof (args as any).candidate === 'string' ? (args as any).candidate.slice(0, 32) : '', text: typeof (result as any)?.text === 'string' ? (result as any).text.slice(0, 32) : '' };
    if ((action === 'click' || action === 'scroll') && result && typeof result === 'object' && typeof (result as any).ok === 'boolean') {
        const value = result as {ok: boolean; reason?: unknown; completed?: unknown};
        const count = (args as {clickCount?: unknown}).clickCount;
        return { ...(input.point ? {point: input.point} : {}), ...(typeof input.delta === 'number' ? {delta: input.delta} : {}), ...(Number.isInteger(count) ? {requested: count} : {}), accepted: value.ok, ...(typeof value.reason === 'string' ? {reason: value.reason.slice(0, 100)} : {}), ...(Number.isInteger(value.completed) ? {completed: value.completed} : {}) };
    }
    if (action === 'scroll' && input.point && typeof input.delta === 'number') return { point: input.point, delta: input.delta };
    if (action !== 'components' || input.colorFilter?.maxSpread !== 35 || !input.region || !result || typeof result !== 'object') return undefined;
    const components = (result as { components?: Array<{ bounds?: { left: number; top: number; right: number; bottom: number }; pixels?: number }> }).components;
    if (!Array.isArray(components)) return undefined;
    const scrollbarCandidates = components.filter(item => {
        if (!item || typeof item !== 'object') return false;
        const b = item.bounds; if (!b || !Number.isFinite(item.pixels)) return false;
        const width = b.right - b.left, height = b.bottom - b.top;
        return width >= 5 && width <= 30 && height >= 3 * width && item.pixels! >= 3 * width * width;
    }).slice(0, 10).map(item => ({ bounds: item.bounds, pixels: item.pixels }));
    return { region: input.region, scrollbarCandidates };
}
/** Capture the layout's actual header candidates before it decides whether to retry. */
export function scannerGridObservation(value: unknown): Record<string, unknown> | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const state = value as {phase?: unknown; sub?: Record<string, any>};
    const sub = state.sub;
    if (state.phase !== 'grid' || !sub || !['headersFinalize', 'headersDiagnostic', 'categoryScan'].includes(sub.step)) return undefined;
    const fields = { names: 'names', points: 'pointsFound', pages: 'pages', ranks: 'ranks', categories: 'categories' } as const;
    const counts: Record<string, number> = {}, candidates: Record<string, unknown[]> = {}, reasons: string[] = [];
    for (const [label, field] of Object.entries(fields)) {
        const items = Array.isArray(sub[field]) ? sub[field] : [];
        counts[label] = items.length; candidates[label] = items.slice(0, 12).map(diagnosticRect).filter(Boolean);
        if (['names', 'points', 'pages'].includes(label)) {
            if (items.length === 0) reasons.push(`${label}-missing`);
            else if (items.length !== 1) reasons.push(`${label}-ambiguous`);
        }
    }
    if (counts.names === 1 && counts.points === 1 && counts.pages === 1) {
        const n = sub.names[0], p = sub.pointsFound[0], page = sub.pages[0];
        if (n.left >= p.left) reasons.push('name-not-left-of-points');
        if (Math.abs((n.top+n.bottom)-(p.top+p.bottom)) > 30) reasons.push('headers-not-aligned');
        if (page.bottom >= p.top) reasons.push('page-not-above-points');
    }
    if (sub.headerFallback && !sub.categoryChecked) reasons.push('all-categories-unverified');
    const pageBounds = diagnosticRect(sub.categoryPage?.bounds), selectorRaw = Array.isArray(sub.selectorRaw) ? sub.selectorRaw : [];
    const selectorCandidates = pageBounds && Number.isFinite(sub.categoryHeaderTop) ? selectorRaw.filter((item: any) => {
        const b = diagnosticRect(item?.bounds);
        return b && b.bottom < sub.categoryHeaderTop && Math.abs((b.top+b.bottom)-(pageBounds.top+pageBounds.bottom)) <= 30;
    }) : [];
    if (sub.step === 'categoryScan') {
        if (sub.selectorOverflow || selectorCandidates.length > 8) reasons.push('category-selector-ambiguous');
        else if (selectorCandidates.length === 0) reasons.push('category-selector-missing');
    }
    return { kind: 'grid-header-candidates', stage: sub.step, counts, candidates, reasons, selectorCandidateCount: selectorCandidates.length, selectorCandidates: selectorCandidates.slice(0, 8).map((item: any) => ({text: typeof item?.text === 'string' ? item.text.slice(0, 160) : '', bounds: diagnosticRect(item?.bounds)})), headerFallback: sub.headerFallback === true, categoryChecked: sub.categoryChecked === true, selectorParts: Array.isArray(sub.selectorParts) ? sub.selectorParts.slice(0, 8).map((item: any) => ({text: typeof item?.text === 'string' ? item.text.slice(0, 160) : '', bounds: diagnosticRect(item?.bounds)})) : [], selectorRaw: Array.isArray(sub.selectorRaw) ? sub.selectorRaw.slice(0, 12).map((item: any) => ({text: typeof item?.text === 'string' ? item.text.slice(0, 160) : '', bounds: diagnosticRect(item?.bounds)})) : [] };
}

function extractionTimingPart(value: unknown, action: string): string | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const s = value as Record<string, any>, phase = typeof s.phase === 'string' ? s.phase : '';
    if (s.responseKind === 'increase' && ['responseWait','responseCapture','responseCompare','responseReady','inputDone'].includes(phase)) return action === 'click' ? 'click-batch' : 'game-response';
    if (s.afterInput === 'preparePanel' && s.batchRemaining > 0 && ['proofStart','proof','responseBaseline','inputDone'].includes(phase)) return 'click-batch';
    if ((s.clicks > 0 || s.batchStarted) && (phase === 'panel' || phase.startsWith('digitCount') || phase === 'digitRetryCapture' || phase === 'digitRetryRefresh')) return 'digit-controls';
    if (phase.startsWith('valueStable') || phase.startsWith('valueWait')) return 'image-settling';
    if (['readDigit','startDigit','digitValue'].includes(phase)) return 'value-ocr';
    return undefined;
}

export async function runWindowsSkillWorkflow(channel: SkillScannerChannel, overlayId: string, source: string, signal: AbortSignal, evaluate: (source: string, context: Record<string, unknown>, maxSteps: number) => Array<{ name: string; value: unknown }>, onRow: (row: SkillScanRow) => void = () => {}, onPage: (page: number) => void = () => {}, onStep: (step: string) => void = () => {}, onDiagnostic: (message: string) => void = () => {}, pause?: () => Promise<void>, resumed?: () => void, genericOnly = true, onTiming: (event: ScannerOperationTiming) => void = () => {}): Promise<unknown> {
    let frameId = 0, activeStep = 'Preparing scan', workflowState: unknown;
    const currentFrame = () => frameId || ++frameId;
    const showStep = (label: string, keepBase = false) => { if (!keepBase) activeStep = label; onStep(label); };
    const nextFrame = (label: string) => { frameId++; showStep(label); };
    return withScannerPrimitives(channel, overlayId, signal, (window, primitives) => runSkillLayoutWorkflow(source, {
        ...Object.fromEntries(Object.entries(genericOnly ? Object.fromEntries(['hideOverlays', 'restoreOverlays', 'capture', 'captureFrame', 'ocrFrame', 'componentsFrame', 'dropFrame', 'queueFrameWorkflow', 'waitFrameWorkflow', 'sample', 'components', 'edges', 'rectangle', 'ocr', 'click', 'scroll', 'saveDiagnostic', 'wait', 'waitForContinue'].map(name => [name, primitives[name]])) : primitives).map(([name, operation]) => [name, async (args: unknown, operationSignal: AbortSignal) => {
            const usesFrame = genericOnly && ['capture', 'captureFrame', 'sample', 'components', 'edges', 'rectangle', 'ocr', 'click', 'scroll', 'saveDiagnostic'].includes(name);
            const part = extractionTimingPart(workflowState, name), phase = (workflowState as {phase?: unknown} | undefined)?.phase;
            const started = Date.now(), event: ScannerOperationTiming = { action: name, ...(part ? { extractionPart: part } : {}), ...(typeof phase === 'string' ? { workflowPhase: phase.slice(0, 80) } : {}), startedAt: new Date(started).toISOString(), ...(usesFrame ? { frameId: currentFrame() } : {}) };
            onTiming(event);
            try { const result = await operation(args, operationSignal); const parts = (result as { timings?: Record<string, number> } | null)?.timings; const observation = scannerTimingObservation(name, args, result); onTiming({ ...event, durationMs: Date.now() - started, outcome: 'ok', ...(parts ? { parts } : {}), ...(observation ? { observation } : {}) });
                if (genericOnly && (name === 'click' || name === 'scroll')) nextFrame('Waiting for game response');
                else if (genericOnly && name === 'wait' && typeof args === 'number' && args > 0) showStep(`${activeStep} — waiting`, true);
                else if (genericOnly && name === 'waitForContinue') nextFrame('Checking game after continuing');
                return result; }
            catch (error) { const observation = scannerTimingObservation(name, args, undefined); if (observation?.kind === 'grid-header-ocr') observation.error = error instanceof Error ? error.message.slice(0, 300) : 'OCR failed'; onTiming({ ...event, durationMs: Date.now() - started, outcome: 'error', ...(observation ? { observation } : {}) }); throw error; }
        }])),
        record: async (value, operationSignal) => {
            operationSignal.throwIfAborted();
            const row = value as SkillScanRow;
            if (!row || typeof row.name !== 'string' || typeof row.points !== 'string' || typeof row.maximum !== 'string' || !Number.isInteger(row.page) || row.page < 1 || row.page > 1000) throw new Error('Invalid scanner result');
            onRow(row); return null;
        },
        page: async (value, operationSignal) => {
            operationSignal.throwIfAborted();
            if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 1000) throw new Error('Invalid scanner page');
            onPage(value as number); return null;
        },
        step: async (value, operationSignal) => {
            operationSignal.throwIfAborted();
            const detail = value && typeof value === 'object' ? value as { label?: unknown; reuseFrame?: unknown; freshFrame?: unknown; digitCounts?: unknown } : undefined;
            const label = detail ? detail.label : value;
            if (typeof label !== 'string' || !label.trim() || label.length > 160 || /[\r\n]/.test(label) || (detail && ((detail.reuseFrame === true) === (detail.freshFrame === true)))) throw new Error('Invalid scanner step');
            if (detail?.freshFrame === true) nextFrame(label); else showStep(label);
            if (detail?.digitCounts && typeof detail.digitCounts === 'object') {
                const counts = detail.digitCounts as Record<string, unknown>;
                const observation: Record<string, number> = {};
                for (const key of ['initial', 'final', 'rechecked']) if (Number.isInteger(counts[key]) && (counts[key] as number) > 0 && (counts[key] as number) <= 16) observation[key] = counts[key] as number;
                if (Object.keys(observation).length) onTiming({ action: 'digit-counts', startedAt: new Date().toISOString(), frameId: currentFrame(), outcome: 'ok', observation });
            }
            return null;
        },
    }, signal, evaluate, { window }, action => { const label = ({ findGrid: 'Detecting skill grid', readRows: 'Reading page and rows', selectSkill: 'Selecting skill', verifySelected: 'Verifying selected skill', openPanel: 'Opening extraction panel', findPanel: 'Waiting for extraction panel', readValue: 'Reading extraction value', increment: 'Increasing extraction value', closePanel: 'Closing extraction panel', scroll: 'Scrolling', nextPage: 'Changing page' } as Record<string, string>)[action]; if (label) onStep(label); }, state => { workflowState = state; const observation = scannerGridObservation(state); if (observation) onTiming({ action: 'grid-header-candidates', startedAt: new Date().toISOString(), frameId: currentFrame(), durationMs: 0, outcome: 'ok', observation }); }), onDiagnostic, pause, resumed, genericOnly ? currentFrame : undefined, evaluate);
}

let scannerStageWrite: Promise<void> = Promise.resolve();
function saveScannerClientStage(stage: string, detail?: string, extra?: { page: number; step: string; csvPath?: string }): Promise<void> {
    scannerStageWrite = scannerStageWrite.then(() => writeScannerClientStage(stage, detail, extra));
    return scannerStageWrite;
}

async function writeScannerClientStage(stage: string, detail?: string, extra?: { page: number; step: string; csvPath?: string }): Promise<void> {
    try {
        const paths = await clientDataPaths();
        const sep = paths.base.includes('\\') ? '\\' : '/';
        const fs = Neutralino.filesystem as any;
        const dir = `${paths.diagnostics}${sep}skill-calibration`;
        try { await fs.createDirectory(dir); }
        catch (error) { const stat = await fs.getStats(dir).catch(() => null); if (!stat || stat.isDirectory !== true) throw error; }
        await fs.writeFile(`${dir}${sep}client-stage.json`, JSON.stringify({ timestamp: new Date().toISOString(), stage, ...(detail ? { detail: detail.slice(0, 500) } : {}), ...(extra ? { page: extra.page, step: extra.step.slice(0, 500), ...(extra.csvPath ? { csvPath: extra.csvPath } : {}) } : {}) }));
    } catch { /* Diagnostics must not interrupt scanning. */ }
}

export function scannerTimingRecorder(context: () => { page: number; step: string }): (event: ScannerOperationTiming) => void {
    const events: Array<ScannerOperationTiming & { page: number; step: string }> = [];
    const gridDetection: Array<ScannerOperationTiming & { page: number; step: string }> = [];
    const viewportObservations: Array<ScannerOperationTiming & { page: number; step: string }> = [];
    const extractionTimings: Record<string, Record<string, {count: number; durationMs: number}>> = {};
    let active: (ScannerOperationTiming & { page: number; step: string }) | undefined, pending = '', writing = false;
    const write = async () => {
        writing = true;
        try {
            const paths = await clientDataPaths(), sep = paths.base.includes('\\') ? '\\' : '/';
            const fs = Neutralino.filesystem as any, dir = `${paths.diagnostics}${sep}skill-scan`;
            try { await fs.createDirectory(dir); } catch (error) { const stat = await fs.getStats(dir).catch(() => null); if (!stat || stat.isDirectory !== true) throw error; }
            while (pending) { const snapshot = pending; pending = ''; await fs.writeFile(`${dir}${sep}timings.json`, snapshot); }
        } catch { pending = ''; /* Diagnostics must not interrupt scanning. */ }
        finally { writing = false; if (pending) void write(); }
    };
    return event => {
        const item = { ...event, ...context() };
        if (event.durationMs === undefined) active = item;
        else { active = undefined; events.push(item); if (events.length > 200) events.shift(); }
        if (event.durationMs !== undefined && (event.observation?.kind === 'grid-header-ocr' || event.observation?.kind === 'grid-header-candidates')) { gridDetection.push(item); if (gridDetection.length > 32) gridDetection.shift(); }
        if (event.durationMs !== undefined && event.observation?.kind === 'scroll-overlap') { viewportObservations.push(item); if (viewportObservations.length > 1024) viewportObservations.shift(); }
        if (event.extractionPart && event.durationMs !== undefined && Number.isFinite(event.durationMs) && event.durationMs >= 0) {
            const part = extractionTimings[event.extractionPart] ??= {};
            const total = part[event.action] ??= { count: 0, durationMs: 0 };
            total.count++; total.durationMs += event.durationMs;
        }
        pending = JSON.stringify({ active, events, gridDetection, viewportObservations, extractionTimings });
        if (!writing) void write();
    };
}

/** Save failures that occur before the relay can write its own diagnostic. */
export async function saveScannerPreflightFailure(stage: string, reason: string, connection?: ConnectionDiagnostic): Promise<string> {
    try {
        const paths = await clientDataPaths();
        const sep = paths.base.includes('\\') ? '\\' : '/';
        const fs = Neutralino.filesystem as any;
        const base = paths.base;
        const diagnostics = paths.diagnostics, dir = `${diagnostics}${sep}skill-calibration`;
        for (const path of [base, diagnostics, dir]) {
            try { await fs.createDirectory(path); }
            catch (error) { const stat = await fs.getStats(path).catch(() => null); if (!stat || stat.isDirectory !== true) throw error; }
        }
        const path = `${dir}${sep}client-failure.json`;
        await fs.writeFile(path, JSON.stringify({ timestamp: new Date().toISOString(), stage, reason, ...(connection ? { connection } : {}) }, null, 2));
        return `Diagnostic saved: ${path}`;
    } catch { return 'Diagnostic could not be saved'; }
}

export async function waitForScannerOverlayId(signal: AbortSignal, getId: () => string | undefined, waitMs = 10000, intervalMs = 100): Promise<string> {
    const deadline = Date.now() + waitMs;
    for (;;) {
        signal.throwIfAborted();
        const id = getId(); if (id) return id;
        if (Date.now() >= deadline) throw new Error('The scanner overlay is not connected. Wait for it to reconnect, then try detection again');
        await new Promise<void>((resolve, reject) => {
            const finish = () => { signal.removeEventListener('abort', abort); resolve(); };
            const timer = setTimeout(finish, Math.min(intervalMs, Math.max(1, deadline - Date.now())));
            const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
            signal.addEventListener('abort', abort, { once: true });
            if (signal.aborted) abort();
        });
    }
}

/** Uses only the authenticated relay channel. Disconnecting cancels the relay run. */
export class WindowsSkillScannerBackend implements SkillScannerBackend {
    private channel?: SkillScannerChannel;
    private calibration?: SkillCalibration;
    private calibrationGeneration = 0;
    private activeScan?: { channel: SkillScannerChannel; id: string };
    private workflowContinue?: () => void;
    private layoutWorkflow?: { source: string; evaluate: (source: string, context: Record<string, unknown>, maxSteps: number) => Array<{ name: string; value: unknown }> };

    constructor(private readonly makeChannel: () => SkillScannerChannel = () => new SkillScannerChannel(), private readonly uuid: () => string = () => crypto.randomUUID(), private readonly overlayID: () => string | undefined = getOverlayDirectId, private readonly preflight: ScannerPreflight = {}) {}

    configureWorkflow(source: string | undefined, evaluate: (source: string, context: Record<string, unknown>, maxSteps: number) => Array<{ name: string; value: unknown }>): void {
        this.layoutWorkflow = source ? { source, evaluate } : undefined;
    }

    usesLayoutWorkflow(): boolean { return !!this.layoutWorkflow; }

    async restoreLastDetection(): Promise<boolean> {
        const generation = this.calibrationGeneration;
        try {
            const raw = await (this.preflight.loadCalibration ?? (() => Neutralino.storage.getData(SAVED_DETECTION_KEY)))();
            const calibration = JSON.parse(raw) as SkillCalibration & { verification?: unknown };
            if (generation !== this.calibrationGeneration || !calibration?.input?.window || !Array.isArray(calibration.verification) || calibration.verification.length !== 4) return false;
            this.calibration = calibration;
            return true;
        } catch { return false; }
    }

    dispose(): void { this.calibrationGeneration++; this.channel?.close(); this.channel = undefined; this.calibration = undefined; this.activeScan = undefined; this.workflowContinue = undefined; }

    async resume(): Promise<void> {
        if (this.workflowContinue) { this.workflowContinue(); return; }
        const scan = this.activeScan;
        if (!scan) throw new Error('No scan is paused.');
        await scan.channel.request('continue', { scanId: scan.id });
    }

    async calibrate(signal: AbortSignal, prompt: (instruction: string) => Promise<void>): Promise<string> {
        this.channel?.close(); this.calibration = undefined;
        const channel = this.makeChannel(); this.channel = channel;
        const abort = () => channel.close(); signal.addEventListener('abort', abort, { once: true });
        try {
            await channel.open(signal);
            let expectedWindow: SkillWindow | undefined;
            const calibration = await collectSkillCalibration(signal, prompt, async () => {
                const result = await channel.request('capture', { delayMs: 3000, ...(expectedWindow ? { expectedWindow } : {}) }) as SkillCapture;
                if (!expectedWindow) expectedWindow = result.window;
                return result;
            });
            signal.throwIfAborted();
            this.calibration = calibration;
            return JSON.stringify(calibration, null, 2);
        } catch (error) { channel.close(); this.channel = undefined; throw error; }
        finally { signal.removeEventListener('abort', abort); }
    }

    async autoCalibrate(signal: AbortSignal, progress?: (stage: string) => void): Promise<SkillCalibrationPreview> {
        this.calibrationGeneration++;
        this.channel?.close(); this.channel = undefined; this.calibration = undefined;
        const channel = this.makeChannel(); this.channel = channel;
        const abort = () => channel.close(); signal.addEventListener('abort', abort, { once: true });
        let stage = 'overlay-identity';
        let requested = false;
        try {
            progress?.('Connecting to relay');
            const overlayId = await waitForScannerOverlayId(signal, this.overlayID, this.preflight.waitMs, this.preflight.intervalMs);
            stage = 'scanner-connection';
            progress?.('Connecting to relay');
            await channel.open(signal);
            signal.throwIfAborted();
            stage = 'detection-request';
            requested = true;
            await saveScannerClientStage('detection-request');
            let previous: unknown;
            try { previous = JSON.parse(await (this.preflight.loadCalibration ?? (() => Neutralino.storage.getData(SAVED_DETECTION_KEY)))()); } catch { /* First detection has no saved calibration. */ }
            const result = await channel.request('auto-calibrate', { delayMs: 5000, overlayId, ...(previous ? { calibration: previous } : {}) }, progress) as { calibration?: SkillCalibration; preview?: unknown; diagnostic?: unknown };
            stage = 'detection-result-received';
            await saveScannerClientStage(stage);
            signal.throwIfAborted();
            if (!result?.calibration?.input?.window || !validPreview(result.preview)) throw new Error('The detection result is incomplete or invalid.');
            try { await (this.preflight.saveCalibration ?? (value => Neutralino.storage.setData(SAVED_DETECTION_KEY, value)))(JSON.stringify(result.calibration)); }
            catch { throw new Error('Could not save the detected layout. Check client storage and try detection again.'); }
            this.calibration = result.calibration;
            await saveScannerClientStage('calibration-saved');
            return typeof result.diagnostic === 'string' ? { ...result.preview, diagnostic: result.diagnostic } : result.preview;
        } catch (error) {
            await saveScannerClientStage(`${stage}-failed`);
            channel.close();
            if (this.channel === channel) this.channel = undefined;
            this.calibration = undefined;
            const message = error instanceof Error ? error.message : signal.aborted ? 'Detection cancelled' : 'Scanner connection failed';
            const disconnected = /^Scanner connection (?:is unavailable|closed)/.test(message);
            if (!requested || disconnected) {
                const reason = signal.aborted ? 'cancelled' : stage === 'overlay-identity' ? 'overlay-not-connected' : 'scanner-connection-failed';
                let diagnostic: string;
                const connection = stage === 'overlay-identity' ? (this.preflight.connectionDiagnostic ?? getOverlayConnectionDiagnostic)() : undefined;
                try { diagnostic = await (this.preflight.saveFailure ?? saveScannerPreflightFailure)(stage, reason, connection); }
                catch { diagnostic = 'Diagnostic could not be saved'; }
                const detail = connection?.failure ? ` Connection issue: ${connection.failure}. Restart the client and try again.` : '';
                throw new Error(`${message.replace(/[.\s]+$/, '')}.${detail} ${diagnostic}`);
            }
            throw error;
        } finally { signal.removeEventListener('abort', abort); }
    }

    async scan(signal: AbortSignal, onRow: (row: SkillScanRow) => void, onPage: (page: number) => void, onDiagnostic?: (message: string) => void, onState?: (state: 'running' | 'paused' | 'resuming') => void, onStep?: (step: string) => void): Promise<void> {
        void saveScannerClientStage('scan-starting');
        if (this.layoutWorkflow) {
            const workflow = this.layoutWorkflow;
            const overlayId = await waitForScannerOverlayId(signal, this.overlayID, this.preflight.waitMs, this.preflight.intervalMs);
            const channel = this.makeChannel();
            this.channel = channel;
            try {
                let page = 0, currentStep = '';
                const recordTiming = scannerTimingRecorder(() => ({ page, step: currentStep }));
                const pause = () => new Promise<void>((resolve, reject) => {
                    onState?.('paused');
                    const cleanup = () => { signal.removeEventListener('abort', abort); this.workflowContinue = undefined; };
                    const abort = () => { cleanup(); reject(signal.reason); };
                    this.workflowContinue = () => { cleanup(); onState?.('resuming'); resolve(); };
                    signal.addEventListener('abort', abort, { once: true });
                    if (signal.aborted) abort();
                });
                await runWindowsSkillWorkflow(channel, overlayId, workflow.source, signal, workflow.evaluate,
                    row => { onRow(row); void saveScannerClientStage('scan-running', `Page ${page}: recorded ${row.name}`); },
                    value => { page = value; onPage(value); void saveScannerClientStage('scan-running', `Page ${value}`); },
                    step => { currentStep = step; onStep?.(step); void saveScannerClientStage('scan-running', `Page ${page}: ${step}`); },
                    onDiagnostic, pause, () => onState?.('running'), true, recordTiming);
                void saveScannerClientStage('scan-completed');
            } catch (error) {
                void saveScannerClientStage('scan-failed', error instanceof Error ? error.message : String(error));
                throw error;
            } finally { this.workflowContinue = undefined; if (this.channel === channel) this.channel = undefined; }
            return;
        }
        const calibration = this.calibration;
        if (!calibration) { void saveScannerClientStage('scan-failed', 'Detect the game window first.'); throw new Error('Detect the game window first.'); }
        let channel = this.channel;
        let overlayId: string | undefined;
        if (!channel) {
            overlayId = await waitForScannerOverlayId(signal, this.overlayID, this.preflight.waitMs, this.preflight.intervalMs);
            channel = this.makeChannel();
            this.channel = channel;
            try { await channel.open(signal); }
            catch (error) { channel.close(); this.channel = undefined; throw error; }
        }
        const scanId = this.uuid();
        this.activeScan = { channel, id: scanId };
        let prior: SkillScanRow[] = [], page = 0;
        let priorState = '', priorStep = '';
        let draining: Promise<void> | undefined;
        const accept = (status: { state?: unknown; stage?: unknown; page?: unknown; rows?: unknown; error?: unknown; diagnostic?: unknown }) => {
            if (!status || !['running', 'paused', 'resuming', 'completed', 'stopped'].includes(String(status.state)) || !Number.isInteger(status.page) || (status.page as number) < 0 || (status.page as number) > 1000 || !Array.isArray(status.rows)) throw new Error('Invalid scan status.');
            if (!signal.aborted && status.state !== priorState && ['running', 'paused', 'resuming'].includes(String(status.state))) { priorState = String(status.state); onState?.(status.state as 'running' | 'paused' | 'resuming'); }
            if (!signal.aborted && typeof status.stage === 'string' && status.stage && status.stage !== priorStep) { priorStep = status.stage; onStep?.(status.stage); void saveScannerClientStage('scan-running', `Page ${status.page}: ${status.stage}`); }
            if (typeof status.diagnostic === 'string' && status.diagnostic) onDiagnostic?.(status.diagnostic);
            const rows = status.rows as SkillScanRow[];
            if (rows.length < prior.length || prior.some((row, index) => JSON.stringify(row) !== JSON.stringify(rows[index])) || rows.some(row => !row || typeof row.name !== 'string' || typeof row.points !== 'string' || typeof row.maximum !== 'string' || !Number.isInteger(row.page) || row.page < 1 || row.page > 1000)) throw new Error('Inconsistent scan results.');
            if (!signal.aborted && status.page !== page && status.page !== 0) { page = status.page as number; onPage(page); }
            rows.slice(prior.length).forEach(onRow); prior = rows;
        };
        const abort = () => {
            const drain = (async () => {
                try {
                    await channel.request('cancel', { scanId });
                    while (true) {
                        const status = await channel.request('status', { scanId }) as { state?: unknown; page?: unknown; rows?: unknown; error?: unknown; diagnostic?: unknown };
                        accept(status);
                        if (status.state === 'completed' || status.state === 'stopped') return;
                        await new Promise(resolve => setTimeout(resolve, 100));
                    }
                } catch { /* Disconnect is the safety fallback. */ }
            })();
            draining = Promise.race([drain, new Promise<void>(resolve => setTimeout(resolve, 2000))]).finally(() => channel.close());
        };
        signal.addEventListener('abort', abort, { once: true });
        try {
            signal.throwIfAborted();
            const started = await channel.request('start', { scanId, delayMs: 0, calibration, ...(overlayId ? { overlayId } : {}) }) as { scanId?: unknown };
            signal.throwIfAborted();
            if (started?.scanId !== scanId) throw new Error('Invalid scan start response.');
            void saveScannerClientStage('scan-accepted');
            for (;;) {
                const status = await channel.request('status', { scanId }) as { state?: unknown; page?: unknown; rows?: unknown; error?: unknown; diagnostic?: unknown };
                signal.throwIfAborted();
                accept(status);
                if (status.state === 'completed') return;
                if (status.state === 'stopped') throw new Error(typeof status.error === 'string' && status.error ? status.error : 'Scan stopped.');
                await new Promise<void>((resolve, reject) => {
                    const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, 1000);
                    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
                    signal.addEventListener('abort', cancel, { once: true });
                    if (signal.aborted) cancel();
                });
            }
        } catch (error) {
            void saveScannerClientStage('scan-failed', error instanceof Error ? error.message : 'Scan cancelled or failed');
            if (signal.aborted && draining) await draining;
            channel.close(); this.channel = undefined;
            if (!signal.aborted && error instanceof Error && /saved detection verification failed/i.test(error.message)) {
                this.calibrationGeneration++;
                this.calibration = undefined;
                try { await (this.preflight.saveCalibration ?? (value => Neutralino.storage.setData(SAVED_DETECTION_KEY, value)))(''); }
                catch { throw new Error(`${error.message.replace(/[.\s]+$/, '')}. Could not clear the saved detection; check client storage.`); }
            }
            throw error;
        } finally { signal.removeEventListener('abort', abort); if (this.activeScan?.id === scanId) this.activeScan = undefined; }
    }
}
