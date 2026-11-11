/** Platform-independent sequencing for a calibrated skill scan. */
export interface SkillScanRow {
    name: string;
    points: string;
    page: number;
    maximum: string;
}

export function skillScannerLayout() {
    return {
        name: 'Skill Scanner', author: 'Entropia Flow', lastModified: 0, readonly: true,
        roles: ['tools'], resizeMode: 'reflow' as const, scannerWorkflow: BUNDLED_SKILL_SCANNER_WORKFLOW,
        htmlTemplate: '<div class="skill-scanner flow-text" data-skill-scanner></div>',
        cssTemplate: '.layout-root { min-width: 300px; min-height: 220px; } .skill-scanner { width: 100%; height: 100%; min-width: 0; min-height: 0; box-sizing: border-box; overflow: auto; padding: 28px 8px 8px; background: rgba(0,0,0,.85); color: white; font-size: 12px; } .skill-scanner p { margin: 4px 0; } .skill-scanner button { margin: 2px; }',
    };
}

export interface SkillScanAdapter {
    /** Returns each fully visible row once, accounting for scrolling and overlap. */
    rows(page: number, signal: AbortSignal): AsyncIterable<{ name: string; points: string }>;
    /** Selects the row, opens extraction, increments ten times and reads the result. */
    readMaximum(row: { name: string; points: string }, signal: AbortSignal): Promise<string>;
    nextPage(page: number, signal: AbortSignal): Promise<void>;
}

export async function scanSkills(adapter: SkillScanAdapter, signal: AbortSignal, onRow: (row: SkillScanRow) => void, onPage: (page: number) => void): Promise<void> {
    // Skills are unique across pages. A repeated name can indicate that page
    // navigation or overlap handling failed; stop rather than click it again.
    const names = new Set<string>();
    for (let page = 1; page <= 7; page++) {
        signal.throwIfAborted();
        onPage(page);
        signal.throwIfAborted();
        let pageRows = 0;
        const iterator = adapter.rows(page, signal)[Symbol.asyncIterator]();
        try {
          while (true) {
            // The adapter may scroll or click while finding the next row, so
            // check before requesting it as well as after it returns.
            signal.throwIfAborted();
            const next = await iterator.next();
            signal.throwIfAborted();
            if (next.done) break;
            const row = next.value;
            if (!row.name.trim() || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(row.points.trim())) throw new Error('Could not read a skill row');
            const name = row.name.trim().toLowerCase();
            if (names.has(name)) throw new Error(`Duplicate skill row: ${row.name}`);
            const maximum = await adapter.readMaximum(row, signal);
            signal.throwIfAborted();
            if (!/^\d+$/.test(maximum)) throw new Error(`Could not read the maximum for ${row.name}`);
            names.add(name);
            pageRows++;
            onRow({ ...row, maximum, page });
          }
        } finally {
            await iterator.return?.();
        }
        signal.throwIfAborted();
        if (!pageRows) throw new Error(`No skill rows found on page ${page}`);
        if (page < 7) await adapter.nextPage(page, signal);
    }
}

export function skillScanCsv(rows: SkillScanRow[]): string {
    const escape = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
    return [ ['Skill name', 'Skill points', 'Maximum extraction'],
        ...rows.map(row => [row.name, row.points, row.maximum])
    ].map(row => row.map(escape).join(',')).join('\r\n') + '\r\n';
}

/** Run a layout-authored state machine against explicitly supplied primitives. */
export async function runSkillLayoutWorkflow(
    source: string,
    primitives: Readonly<Record<string, (args: unknown, signal: AbortSignal) => Promise<unknown>>>,
    signal: AbortSignal,
    evaluate: (source: string, context: Record<string, unknown>, maxSteps: number) => Array<{ name: string; value: unknown }>,
    initialState: unknown = null,
    onAction: (action: string) => void = () => {},
): Promise<unknown> {
    let state: unknown = initialState, result: unknown = null;
    for (let step = 0; step < 100000; step++) {
        signal.throwIfAborted();
        const values = Object.fromEntries(evaluate(source, { workflowState: state, workflowResult: result }, 100000).map(item => [item.name, item.value]));
        if (values.done === true) return values.result;
        if (typeof values.action !== 'string' || !Object.prototype.hasOwnProperty.call(primitives, values.action)) throw new Error('Unknown scanner workflow action');
        const serialized = JSON.stringify(values.state ?? null);
        if (serialized.length > 1_000_000) throw new Error('Scanner workflow state is too large');
        state = JSON.parse(serialized);
        onAction(values.action);
        try { result = await primitives[values.action](values.args ?? null, signal); }
        catch (error) {
            if (signal.aborted || values.recover !== true) throw error;
            result = { error: (error instanceof Error ? error.message : String(error)).slice(0, 500) };
        }
        signal.throwIfAborted();
    }
    throw new Error('Scanner workflow step limit reached');
}

/** A verified visible row and its click position, returned by the relay. */
export interface SkillViewportRow { name: string; points: string; position: { x: number; y: number }; page: number }
export interface SkillViewport { page: number; atTop: boolean; atBottom: boolean; rows: SkillViewportRow[] }
export interface SkillViewportOperations {
    viewport(signal: AbortSignal): Promise<SkillViewport>;
    maximum(row: SkillViewportRow, signal: AbortSignal): Promise<string | null>;
    scrollDown(signal: AbortSignal): Promise<void>;
    nextPage(signal: AbortSignal): Promise<void>;
}

/** Traverse verified viewports; the caller owns progress and completed results. */
export async function traverseSkillViewports(ops: SkillViewportOperations, signal: AbortSignal, onRow: (row: SkillScanRow) => void, onPage: (page: number) => void): Promise<void> {
    const seen = new Map<string, number>();
    const points = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
    const nameOf = (row: SkillViewportRow) => row.name.trim();
    async function advance(start: SkillViewport): Promise<SkillViewport> {
        let current = start;
        for (let attempts = 0; attempts < 100; attempts++) {
            signal.throwIfAborted();
            await ops.scrollDown(signal);
            const next = await ops.viewport(signal);
            if (next.page !== start.page || !next.rows.length) throw new Error(`Unexpected viewport while scrolling page ${start.page}`);
            let overlap = 0;
            for (let n = 1; n <= Math.min(current.rows.length, next.rows.length); n++) {
                if (current.rows.slice(-n).every((row, i) => row.name === next.rows[i].name)) overlap = n;
            }
            if (!overlap) throw new Error(`Cannot verify row overlap on page ${start.page}`);
            const moved = current.rows.length - overlap;
            if (!moved && !next.atBottom) throw new Error(`Scroll did not advance on page ${start.page}`);
            if (current.rows.slice(0, moved).some(row => !seen.has(nameOf(row)))) throw new Error(`Unscanned row moved out of view on page ${start.page}`);
            if (next.atBottom || !next.rows.some(row => seen.has(nameOf(row))) || next.rows.some((row, i) => !seen.has(nameOf(row)) && i < moved)) return next;
            current = next;
        }
        throw new Error(`Scroll limit reached on page ${start.page}`);
    }
    for (let page = 1; page <= 7; page++) {
        signal.throwIfAborted(); onPage(page);
        let first = true, pending: SkillViewport | undefined;
        for (;;) {
            signal.throwIfAborted();
            const view = pending ?? await ops.viewport(signal); pending = undefined;
            if (view.page !== page || (first && !view.atTop) || !view.rows.length) throw new Error(`Unexpected viewport on page ${page}`);
            const visible = new Set<string>();
            for (const row of view.rows) {
                const name = nameOf(row);
                if (!name || !points.test(row.points) || visible.has(name)) throw new Error(`Unreadable or duplicate row on page ${page}`);
                if (seen.has(name) && seen.get(name) !== page) throw new Error(`Skill ${name} appeared on multiple pages`);
                visible.add(name);
            }
            let added = 0;
            for (const row of view.rows) {
                if (seen.has(nameOf(row))) continue;
                signal.throwIfAborted();
                const maximum = await ops.maximum(row, signal);
                signal.throwIfAborted();
                if (maximum !== null && !/^\d+$/.test(maximum)) throw new Error(`Unreadable maximum for ${row.name}`);
                seen.set(nameOf(row), page); added++;
                onRow({ name: row.name, points: row.points, maximum: maximum ?? '', page });
                signal.throwIfAborted();
            }
            if (view.atBottom) break;
            if (!first && !added) throw new Error(`Scroll did not advance on page ${page}`);
            first = false; pending = await advance(view);
        }
        if (page < 7) { signal.throwIfAborted(); await ops.nextPage(signal); }
    }
}

/** Layout-side grid identification, expressed only in generic operations. */
export const SKILL_GRID_DETECTION_WORKFLOW = String.raw`
var s = workflowState || {}, r = workflowResult;
function act(name, next, args) { s.step = next; return { action: name, args: args, state: s }; }
function clean(value) { value = String(value).toLowerCase(); var out = ''; for (var i = 0; i < value.length; i++) { var c = value.charAt(i); if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) out += c; } return out; }
function skill(value) { return value.length >= 4 && value.length <= 7 && value.charAt(0) === 's' && value.slice(-2) === 'll'; }
function digits(value) { if (!value) return false; for (var i = 0; i < value.length; i++) if (value.charAt(i) < '0' || value.charAt(i) > '9') return false; return true; }
function middle(rect) { return (rect.top + rect.bottom) / 2; }
if (!s.step) return act('hideOverlays', 'hidden');
if (s.step === 'hidden') { if (!r || !r.window || !r.window.bounds) throw new Error('Game window is unavailable'); s.window = r.window.bounds; return act('ocr', 'headers', { region: s.window }); }
if (s.step === 'headers' || s.step === 'headersFallback') {
    if (!r || !r.lines) throw new Error('Could not read grid headers');
    var names = [], points = [], pages = [], ranks = [], categories = [], lines = r.lines;
    for (var i = 0; i < lines.length; i++) {
        var text = clean(lines[i].text), box = lines[i].bounds;
        if (text.slice(-4) === 'name' && skill(text.slice(0, -4))) names.push(box);
        if (skill(text)) for (var j = 0; j < lines.length; j++) if (clean(lines[j].text) === 'name' && Math.abs(middle(box) - middle(lines[j].bounds)) < 8 && lines[j].bounds.left >= box.right && lines[j].bounds.left - box.right < 30) names.push({ left: box.left, top: box.top, right: lines[j].bounds.right, bottom: Math.max(box.bottom, lines[j].bounds.bottom) });
        if (text.slice(0, 6) === 'points' && text.length <= 7) points.push(box);
        if (text === 'rank') ranks.push(box);
        if (text === 'allcategories') categories.push(box);
        var parts = String(lines[i].text).split('/');
        if (parts.length === 2 && digits(clean(parts[0])) && Number(clean(parts[0])) >= 1 && digits(clean(parts[1])) && Number(clean(parts[1])) >= 7 && Number(clean(parts[0])) <= Number(clean(parts[1]))) pages.push(box);
    }
    if (s.step === 'headersFallback' && names.length === 0 && categories.length === 1 && ranks.length === 1 && points.length === 1 && pages.length === 1) {
        var category=categories[0],rank=ranks[0],page=pages[0];
        if(category.left<rank.left && category.bottom<rank.top && Math.abs(middle(category)-middle(page))<=15 && Math.abs(middle(rank)-middle(points[0]))<=15) names.push({left:category.left,top:rank.top,right:Math.min(category.right,rank.left-1),bottom:rank.bottom});
    }
    if (names.length !== 1 || points.length !== 1 || pages.length !== 1 || names[0].left >= points[0].left || Math.abs(middle(names[0]) - middle(points[0])) > 15 || pages[0].bottom >= points[0].top) {
        if (s.step === 'headers') return act('ocr', 'headersFallback', { region: s.window, engine: 'tesseract' });
        throw new Error('Could not uniquely identify grid headers and page');
    }
    s.name = names[0]; s.points = points[0]; s.page = pages[0];
    s.rank = ranks.length === 1 && ranks[0].left > s.name.right && ranks[0].right < s.points.left && Math.abs(middle(ranks[0]) - middle(s.name)) <= 15 ? ranks[0] : null;
    var width = s.window.right - s.window.left;
    var region = { left: Math.max(s.window.left, Math.floor(s.points.left - width * 0.15)), top: s.points.bottom, right: Math.min(s.window.right, Math.ceil(s.points.right + width * 0.08)), bottom: s.window.bottom };
    return act('components', 'buttons', { region: region, colorFilter: { minRed: 35, minBlue: 24, redGreenPercent: 105, blueAtLeastGreen: true } });
}
if (s.step === 'buttons') {
    if (!r || !r.components) throw new Error('Could not read extraction controls');
    var candidates = [], items = r.components;
    for (var i = 0; i < items.length; i++) { var a = items[i].bounds, aw = a.right-a.left, ah = a.bottom-a.top; if (aw < 8 || ah < 8 || aw > 60 || ah > 60 || items[i].pixels < 30) continue;
        for (var j = 0; j < items.length; j++) { var b = items[j].bounds, bw = b.right-b.left, bh = b.bottom-b.top; if (b.left <= a.right || bw < 8 || bh < 8 || bw > 60 || bh > 60 || items[j].pixels < 30) continue;
            if (b.left-a.right > 30 || Math.abs(middle(a)-middle(b)) > 6 || Math.abs(aw-bw) > 8 || Math.abs(ah-bh) > 8) continue;
            candidates.push({ left: a, right: b });
        }
    }
    if (candidates.length !== 1) throw new Error('Could not uniquely identify extraction controls');
    return { done: true, result: { window: s.window, nameHeader: s.name, rankHeader: s.rank, pointsHeader: s.points, pageIndicator: s.page, buttons: candidates[0] } };
}
throw new Error('Unknown grid detection step');
`;

/** Editable workflow source stored in the Skill Scanner layout definition. */
export const DEFAULT_SKILL_SCANNER_WORKFLOW = String.raw`
var s = workflowState;
var r = workflowResult;
function act(name, next, args) { s.step = next; return { action: name, args: args, state: s }; }
function digits(value) { if (!value) return false; for (var i = 0; i < value.length; i++) if (value.charAt(i) < '0' || value.charAt(i) > '9') return false; return true; }
function validPoints(value) {
    var parts = String(value).split('.'); if (parts.length > 2 || (parts.length === 2 && !digits(parts[1]))) return false;
    var groups = parts[0].split(','); if (!digits(groups[0]) || (groups.length > 1 && groups[0].length > 3)) return false;
    for (var i = 1; i < groups.length; i++) if (groups[i].length !== 3 || !digits(groups[i])) return false;
    return true;
}
function normalized(value) { value = String(value); while (value.length > 1 && value.charAt(0) === '0') value = value.slice(1); return value; }
function record(value) {
    var row = s.view.rows[s.index];
    var result = { name: row.name, points: row.points, maximum: value, page: s.page };
    s.rows.push(result); s.names.push(row.name); s.namePages.push(s.page); s.index++;
    return act('record', 'row', result);
}
if (!s.started) {
    s = { started: true, page: 1, first: true, names: [], namePages: [], rows: [], step: 'start' };
    return act('hideOverlays', 'hidden');
}
if (s.step === 'hidden') { if (!r || !r.window) throw new Error('Game window is unavailable'); s.window = r.window; return act('findGrid', 'grid'); }
if (s.step === 'restored') return { done: true, result: s.rows };
if (s.step === 'grid') return act('page', 'pageReported', s.page);
if (s.step === 'pageReported') return act('readRows', 'view');
if (s.step === 'view') {
    if (!r || r.page !== s.page || !r.rows || !r.rows.length || (s.first && !r.atTop)) throw new Error('Unexpected skill viewport');
    var visible = [];
    for (var i = 0; i < r.rows.length; i++) {
        var row = r.rows[i];
        if (!row.name || !validPoints(row.points) || visible.indexOf(row.name) >= 0) throw new Error('Unreadable or duplicate skill row');
        var found = s.names.indexOf(row.name);
        if (found >= 0 && s.namePages[found] !== s.page) throw new Error('Skill appeared on multiple pages');
        visible.push(row.name);
    }
    if (s.previous) {
        var oldRows = s.previous.rows, overlap = 0;
        for (var n = 1; n <= Math.min(oldRows.length, r.rows.length); n++) {
            var same = true;
            for (var j = 0; j < n; j++) if (oldRows[oldRows.length - n + j].name !== r.rows[j].name) same = false;
            if (same) overlap = n;
        }
        if (!overlap) throw new Error('Cannot verify scroll overlap');
        var moved = oldRows.length - overlap;
        if (!moved && !r.atBottom) throw new Error('Scroll did not advance');
        for (var k = 0; k < moved; k++) if (s.names.indexOf(oldRows[k].name) < 0) throw new Error('An unread row moved out of view');
    }
    s.view = r; s.previous = null; s.index = 0; s.first = false; s.step = 'row';
}
if (s.step === 'selected') return act('verifySelected', 'verified');
if (s.step === 'verified') {
    if (!r || typeof r.matches !== 'boolean') throw new Error('Selected skill is unclear');
    if (!r.matches) {
        if (s.selectionAttempts >= 2) throw new Error('Selected skill could not be verified');
        s.selectionAttempts++; return act('selectSkill', 'selected', s.view.rows[s.index].name);
    }
    s.openAttempts = 0; return act('openPanel', 'opened');
}
if (s.step === 'opened') {
    if (!r || typeof r.available !== 'boolean') throw new Error('Extraction button is unclear');
    if (!r.available) return record('');
    s.openAttempts++;
    return act('findPanel', 'panel');
}
if (s.step === 'panel') {
    if (!r || typeof r.found !== 'boolean') throw new Error('Extraction panel is unclear');
    if (!r.found) { if (s.openAttempts >= 2) throw new Error('Extraction panel did not open'); return act('openPanel', 'opened'); }
    return act('readValue', 'initialValue');
}
if (s.step === 'initialValue') {
    if (!r || !digits(String(r.value))) throw new Error('Extraction value is unreadable');
    s.previousValue = r.value; s.clicks = 0; return act('increment', 'incremented');
}
if (s.step === 'incremented') { s.clicks++; return act('readValue', 'value'); }
if (s.step === 'value') {
    if (!r || !digits(String(r.value))) throw new Error('Extraction value is unreadable');
    if (normalized(r.value) === normalized(s.previousValue) || s.clicks >= 10) { s.maximum = r.value; return act('closePanel', 'closed'); }
    s.previousValue = r.value; return act('increment', 'incremented');
}
if (s.step === 'closed') return record(s.maximum);
if (s.step === 'scrolled') return act('readRows', 'view');
if (s.step === 'nextPage') { s.page++; s.first = true; s.previous = null; return act('page', 'pageReported', s.page); }
if (s.step === 'row') {
    while (s.index < s.view.rows.length && s.names.indexOf(s.view.rows[s.index].name) >= 0) s.index++;
    if (s.index < s.view.rows.length) { s.selectionAttempts = 1; return act('selectSkill', 'selected', s.view.rows[s.index].name); }
    if (s.view.atBottom) {
        if (s.page === 7) return act('restoreOverlays', 'restored');
        return act('nextPage', 'nextPage');
    }
    s.previous = s.view;
    return act('legacyScroll', 'scrolled');
}
throw new Error('Unknown scanner workflow step');
`;

/** Layout-side identification of the current extraction digit controls. */
export const SKILL_PANEL_DETECTION_WORKFLOW = String.raw`
var s = workflowState || {}, r = workflowResult;
function act(name, next, args) { s.step = next; return { action:name, state:s, args:args }; }
function clean(value) { value = String(value).toLowerCase(); var out = ''; for (var i=0;i<value.length;i++){ var c=value.charAt(i); if(c>='a'&&c<='z') out+=c; } return out; }
function cx(b){return (b.left+b.right)/2;}
function cy(b){return (b.top+b.bottom)/2;}
if(!s.step) return act('hideOverlays','hidden');
if(s.step==='hidden'){ s.window=r.window.bounds; return act('ocr','labels',{region:s.window}); }
if(s.step==='labels'||s.step==='labelsFallback') {
  var headings=[], confirms=[], crosses=[], lines=r.lines;
  for(var i=0;i<lines.length;i++){ var x=clean(lines[i].text), b=lines[i].bounds; if(x==='extractskill') headings.push(b); if(x==='confirm') confirms.push(b); if(x==='x') crosses.push(b); }
  if(confirms.length!==1) { if(s.step==='labels')return act('ocr','labelsFallback',{region:s.window,engine:'tesseract'});throw new Error('Confirm label is unclear'); }
  var pairs=[];
  for(var i=0;i<headings.length;i++) for(var j=0;j<crosses.length;j++) if(crosses[j].left>headings[i].right && Math.abs(cy(crosses[j])-cy(headings[i]))<15 && headings[i].bottom<confirms[0].top && crosses[j].right>confirms[0].right) pairs.push({heading:headings[i],cross:crosses[j]});
  if(!pairs.length) {
   if(s.step==='labels')return act('ocr','labelsFallback',{region:s.window,engine:'tesseract'});
   var heading=null;for(var k=0;k<headings.length;k++)if(headings[k].bottom<confirms[0].top&&(!heading||headings[k].top>heading.top))heading=headings[k];
   if(!heading)throw new Error('Panel heading and close control are unclear');
   s.heading=heading;s.confirm=confirms[0];var h=s.heading.bottom-s.heading.top;
   return act('components','closeComponents',{region:{left:Math.max(s.window.left,s.confirm.right-2),top:Math.max(s.window.top,s.heading.top-3),right:s.window.right,bottom:Math.min(s.window.bottom,s.heading.bottom+3)},colorFilter:{minRed:90,minGreen:90,minBlue:90}});
  }
  var best=pairs[0];for(var i=1;i<pairs.length;i++)if(pairs[i].heading.top>best.heading.top)best=pairs[i];
  s.heading=best.heading;s.close=best.cross;s.confirm=confirms[0];return panelEdges();
}
if(s.step==='closeComponents'){
 var candidates=[];for(var i=0;i<(r.components||[]).length;i++){var c=r.components[i],b=c.bounds,w=b.right-b.left,h=b.bottom-b.top;if(b.right>s.confirm.right&&w>=4&&w<=16&&h>=5&&h<=18&&c.pixels>=8&&Math.abs(cy(b)-cy(s.heading))<=6)candidates.push(b);}
 if(candidates.length!==1)throw new Error('Panel heading and close control are unclear');
 s.close=candidates[0];return panelEdges();
}
function panelEdges(){
 s.search={left:Math.max(s.window.left,s.heading.left-40),top:Math.max(s.heading.bottom,s.confirm.top-10*(s.confirm.bottom-s.confirm.top)),right:Math.min(s.window.right,s.close.right),bottom:s.confirm.top-10};
 var h=s.confirm.bottom-s.confirm.top;
 s.edgeTop=Math.max(s.window.top,s.heading.bottom+3*h);
 return act('edges','leftEdge',{region:{left:Math.max(s.window.left,s.heading.left-8*h),top:s.edgeTop,right:s.heading.left+3,bottom:s.confirm.bottom},axis:'vertical',threshold:15,coverage:90,offset:2});
}
if(s.step==='leftEdge'){
 if(!r.edges || !r.edges.length) throw new Error('Panel left border is unclear');
 s.left=r.edges[0].position;for(var i=1;i<r.edges.length;i++)if(r.edges[i].position<s.left)s.left=r.edges[i].position; s.left+=2;
 var h=s.confirm.bottom-s.confirm.top;
 return act('edges','rightEdge',{region:{left:s.confirm.right-3,top:s.edgeTop,right:Math.min(s.window.right,s.confirm.right+8*h),bottom:s.confirm.bottom},axis:'vertical',threshold:15,coverage:90,offset:2});
}
if(s.step==='rightEdge'){
 if(!r.edges||!r.edges.length)throw new Error('Panel right border is unclear');
 s.right=r.edges[0].position;for(var i=1;i<r.edges.length;i++)if(r.edges[i].position>s.right)s.right=r.edges[i].position; s.right-=1;
 var h=s.confirm.bottom-s.confirm.top;
 return act('edges','bottomEdge',{region:{left:s.left,top:s.confirm.bottom,right:s.right,bottom:Math.min(s.window.bottom,s.confirm.bottom+8*h)},axis:'horizontal',threshold:15,coverage:90,offset:2});
}
if(s.step==='bottomEdge'){
 if(!r.edges||!r.edges.length)throw new Error('Panel bottom border is unclear');
 s.bottom=r.edges[0].position;for(var i=1;i<r.edges.length;i++)if(r.edges[i].position>s.bottom)s.bottom=r.edges[i].position; s.bottom-=1;
 var h=s.confirm.bottom-s.confirm.top;
 s.forbidden={left:s.left,top:s.confirm.top-3*h,right:s.right,bottom:s.bottom};
 if(s.left>=s.confirm.left||s.right<=s.confirm.right||s.bottom<=s.confirm.bottom||s.forbidden.top<=s.heading.bottom)throw new Error('Confirm protection is unclear');
 return act('components','white',{region:s.search,colorFilter:{minRed:90,minGreen:90,minBlue:90}});
}
if(s.step==='white'){s.white=r.components;return act('components','green',{region:s.search,colorFilter:{minGreen:109,greenRedPercent:120,greenBluePercent:140}});}
if(s.step==='green') {
 var raw=s.white, green=r.components||[], arrows=[], digits=[], pairs=[];
 for(var i=0;i<green.length;i++){var z=green[i].bounds;if(green[i].pixels>=4&&z.right-z.left<=20&&z.bottom-z.top>=4&&z.bottom-z.top<=25)digits.push(green[i]);}
 var hasGreen=digits.length>0,controlTop=s.heading.top+(s.confirm.top-s.heading.top)*0.5;
 for(var i=0;i<raw.length;i++){var z=raw[i].bounds,w=z.right-z.left,h=z.bottom-z.top;if(!hasGreen&&z.top<controlTop)continue;
  if(raw[i].pixels>=4&&w<=20&&h>=4&&h<=25){
   var aligned=!hasGreen, overlaps=false;for(var j=0;j<green.length;j++){var d=green[j].bounds;if(Math.abs(cy(z)-cy(d))<=4)aligned=true;if(z.left<d.right&&z.right>d.left&&z.top<d.bottom&&z.bottom>d.top)overlaps=true;}
   if(aligned&&!overlaps)digits.push(raw[i]);
  }
 }
 for(var i=0;i<raw.length;i++){var z=raw[i].bounds,w=z.right-z.left,h=z.bottom-z.top;if(!hasGreen&&z.top<controlTop)continue;
  if(w>=4&&h>=3&&w>=h&&w<=h*4&&raw[i].pixels>=5){
   var near=false;for(var j=0;j<digits.length;j++){var d=digits[j].bounds;if(Math.abs(cx(z)-cx(d))<=5&&Math.abs(cy(z)-cy(d))<=80){near=true;break;}}
   if(!hasGreen||near)arrows.push(raw[i]);
  }
 }
 if(arrows.length>32||digits.length>64)throw new Error('Digit controls are ambiguous');
 for(var i=0;i<arrows.length;i++){
  var a=arrows[i].bounds;
  for(var j=0;j<arrows.length;j++){var b=arrows[j].bounds;if(b.top-a.bottom<15||b.top-a.bottom>80||Math.abs(cx(a)-cx(b))>3)continue;
   var hits=[];for(var k=0;k<digits.length;k++){var d=digits[k],z=d.bounds;if(z.bottom-z.top>=4&&z.top>a.bottom&&z.bottom<b.top&&Math.abs(cx(z)-cx(a))<=5)hits.push(z);}
   if(hits.length===1)pairs.push({up:a,down:b,digit:hits[0]});
  }
 }
 if(pairs.length===0||pairs.length>8)throw new Error('Digit controls are unclear');
 pairs.sort(function(a,b){return a.up.left-b.up.left;});
 for(var i=1;i<pairs.length;i++)if(Math.abs(cy(pairs[i].up)-cy(pairs[0].up))>5||Math.abs(cy(pairs[i].down)-cy(pairs[0].down))>5||pairs[i].up.left-pairs[i-1].up.right>30)throw new Error('Digit controls are ambiguous');
 var value={left:pairs[0].digit.left-3,top:pairs[0].digit.top-2,right:pairs[pairs.length-1].digit.right+3,bottom:pairs[0].digit.bottom+2};
 if(pairs[0].up.bottom>=s.forbidden.top)throw new Error('Increment overlaps confirmation area');
 return {done:true,result:{heading:s.heading,close:s.close,confirm:s.confirm,forbidden:s.forbidden,increment:{x:Math.floor(cx(pairs[0].up)),y:Math.floor(cy(pairs[0].up))},value:value,pairs:pairs}};
}
throw new Error('Unknown panel detection step');
`;

/** Layout-side inference of visible row positions from generic OCR results. */
export const SKILL_ROW_DETECTION_WORKFLOW = String.raw`
var s=workflowState||{}, r=workflowResult;
function act(name,next,args){s.step=next;return {action:name,args:args,state:s};}
function center(b){return (b.top+b.bottom)/2;}
function numberText(value){value=String(value).trim(); if(!value)return false;var dot=0, digits=0;for(var i=0;i<value.length;i++){var c=value.charAt(i);if(c>='0'&&c<='9'){digits++;continue;}if(c===','||c===' ')continue;if(c==='.'&&dot++===0)continue;return false;}return digits>0;}
if(!s.step){if(!s.grid||!s.grid.window)throw new Error('Grid is unavailable');var g=s.grid;var bh=g.buttons.right.bottom-g.buttons.right.top;return act('ocr','rows',{region:{left:g.nameHeader.left,top:g.nameHeader.bottom,right:Math.min(g.window.right,g.pointsHeader.right+bh),bottom:g.buttons.right.top-2*bh}});}
if(s.step==='rows'||s.step==='fallback'){
 var g=s.grid, points=[], lines=r.lines||[],bh=g.buttons.right.bottom-g.buttons.right.top,footer=g.buttons.right.top-2*bh;
 for(var i=0;i<lines.length;i++){var b=lines[i].bounds;if(b.left>=g.pointsHeader.left-3*bh&&b.right<=g.pointsHeader.right+bh&&b.top>=g.nameHeader.bottom&&b.bottom<footer&&numberText(lines[i].text))points.push(center(b));}
 points.sort(function(a,b){return a-b;});
 var gaps=[];for(var i=1;i<points.length;i++){var gap=points[i]-points[i-1];if(gap>=20&&gap<=100)gaps.push(gap);}
 if(gaps.length<2){if(s.step==='rows'){var area={left:g.nameHeader.left,top:g.nameHeader.bottom,right:Math.min(g.window.right,g.pointsHeader.right+bh),bottom:footer};return act('ocr','fallback',{region:area,engine:'tesseract'});}throw new Error('Could not establish skill row spacing');}
 gaps.sort(function(a,b){return a-b;});var height=Math.round(gaps[Math.floor(gaps.length/2)]);
 for(var i=0;i<gaps.length;i++)if(Math.abs(gaps[i]-height)>height*0.2)throw new Error('Ambiguous skill row spacing');
 var top=g.nameHeader.bottom+Math.round(height*0.2), first=points[0];
 while(first-height>=top-height/2)first-=height;
 while(first-height/2<top-2)first+=height;
 var left=Math.round(g.nameHeader.left+height*0.9),right=g.rankHeader?g.rankHeader.left-4:Math.round(g.nameHeader.left+(g.pointsHeader.left-g.nameHeader.left)*0.235);
 if(right<=left||footer<=top)throw new Error('Invalid skill row columns');
 var rows=[];
 for(var y=first;y+height/2<=footer+2;y+=height){var t=Math.round(y-height/2)+2, b=Math.round(y+height/2)-2;rows.push({position:{x:Math.round((left+right)/2),y:Math.round(y)},nameRegion:{left:left,top:t,right:right,bottom:b},pointsRegion:{left:g.pointsHeader.left-3*bh,top:t,right:Math.min(g.window.right,g.pointsHeader.right+bh),bottom:b}});}
 if(rows.length<2||rows.length>50)throw new Error('Invalid number of skill rows');
 return {done:true,result:{rows:rows,rowHeight:height,top:top,bottom:footer}};
}
throw new Error('Unknown row detection step');
`;

/** Layout-side scrollbar observation using generic color components. */
export const SKILL_SCROLLBAR_WORKFLOW = String.raw`
var s=workflowState||{}, r=workflowResult;
function act(name,next,args){s.step=next;return {action:name,args:args,state:s};}
if(!s.step){
 if(!s.grid||!s.rows)throw new Error('Grid geometry is unavailable');
 var g=s.grid,h=g.buttons.right.bottom-g.buttons.right.top;
 s.track={left:g.pointsHeader.right,top:Math.max(g.window.top,g.nameHeader.top-Math.round(h/2)),right:Math.min(g.window.right,g.buttons.right.right+h),bottom:s.rows.bottom};
 return act('components','thumb',{region:s.track,colorFilter:{minRed:65,minGreen:65,minBlue:65,maxChannel:210,maxSpread:35}});
}
if(s.step==='thumb'){
 var candidates=[], items=r.components||[];
 for(var i=0;i<items.length;i++){var b=items[i].bounds,w=b.right-b.left,h=b.bottom-b.top;if(w>=5&&w<=30&&h>=3*w&&items[i].pixels>=3*w*w)candidates.push(b);}
 if(candidates.length!==1)throw new Error('Scrollbar thumb is unclear');
 var b=candidates[0], track=s.track;
 if(b.left<=track.left||b.right>=track.right||b.top<track.top||b.bottom>track.bottom)throw new Error('Scrollbar thumb is outside its track');
 var tolerance=Math.max(3,Math.floor((b.right-b.left)/2));
 return {done:true,result:{track:track,thumb:b,atTop:b.top-track.top<=tolerance,atBottom:track.bottom-b.bottom<=tolerance,point:{x:Math.round((s.grid.nameHeader.right+s.grid.pointsHeader.left)/2),y:Math.round((s.rows.top+s.rows.bottom)/2)}}};
}
throw new Error('Unknown scrollbar detection step');
`;

/** Layout-side comparison of a button against a verified enabled reference. */
export const SKILL_BUTTON_WORKFLOW = String.raw`
var s=workflowState||{},r=workflowResult;
function act(name,next,args){s.step=next;return {action:name,args:args,state:s};}
function brightness(text,i){var c='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',a=c.indexOf(text.charAt(i)),b=c.indexOf(text.charAt(i+1)),d=c.indexOf(text.charAt(i+2)),e=c.indexOf(text.charAt(i+3)),v=(a<<18)|(b<<12)|(d<<6)|e;return ((v>>16&255)+(v>>8&255)+(v&255))/3;}
if(!s.step){if(!s.region||!s.reference)throw new Error('Button reference unavailable');return act('sample','check',{region:s.region,stride:1});}
if(s.step==='check'){
 if(s.reference.length<100||s.reference.length>16384||s.reference.indexOf('=')>=0)throw new Error('Button reference size changed');
 s.width=s.region.right-s.region.left;s.height=s.region.bottom-s.region.top;s.referenceWidth=Math.sqrt(s.reference.length/4);
 if(r.rgb.length!==s.width*s.height*4||s.width<8||s.height<8||s.width>60||s.height>60)throw new Error('Button reference size changed');
 if(s.reference.length!==r.rgb.length&&(s.referenceWidth!==Math.floor(s.referenceWidth)||Math.abs(s.width-s.height)>Math.max(2,s.width/5)))throw new Error('Button reference size changed');
 s.scaled=s.reference.length!==r.rgb.length;s.current=r.rgb;s.i=0;s.sa=0;s.sb=0;s.aa=0;s.bb=0;s.ab=0;s.n=0;return act('wait','batch',0);
}
if(s.step==='batch'){
 var end=Math.min(s.i+200,s.reference.length);
 for(;s.i<end;s.i+=4){var at=s.i;if(s.scaled){var pixel=s.i/4,x=pixel%s.referenceWidth,y=Math.floor(pixel/s.referenceWidth);at=4*(Math.floor((y+0.5)*s.height/s.referenceWidth)*s.width+Math.floor((x+0.5)*s.width/s.referenceWidth));}var a=brightness(s.reference,s.i),b=brightness(s.current,at);s.sa+=a;s.sb+=b;s.aa+=a*a;s.bb+=b*b;s.ab+=a*b;s.n++;}
 if(s.i<s.reference.length)return act('wait','batch',0);
 var n=s.n,va=n*s.aa-s.sa*s.sa,vb=n*s.bb-s.sb*s.sb;if(s.sa/n<70||va<=0||vb<=0||(n*s.ab-s.sa*s.sb)/Math.sqrt(va*vb)<0.90)throw new Error('Extraction button state is unclear');
 var ratio=s.sb/s.sa;if(ratio>0.70&&(ratio<0.85||ratio>1.20))throw new Error('Extraction button state is unclear');
 return {done:true,result:{available:ratio>=0.85,ratio:ratio}};
}
throw new Error('Unknown button detection step');
`;

/** Layout-side matching against a supplied skill-name catalog. */
export const SKILL_NAME_WORKFLOW = String.raw`
var s=workflowState||{};
function act(next){s.step=next;return {action:'wait',args:0,state:s};}
function clean(value){value=String(value).toLowerCase();var out='';for(var i=0;i<value.length;i++){var c=value.charAt(i);if((c>='a'&&c<='z')||(c>='0'&&c<='9'))out+=c;}return out;}
if(!s.step){
 s.input=clean(s.text);if(s.input.length<3||!s.catalog||!s.catalog.length)throw new Error('Skill name is unreadable');
 s.limit=s.input.length<=3?0:Math.min(4,Math.floor(s.input.length/2));s.i=0;s.best='';s.bestDistance=s.limit+1;s.tied=false;return act('match');
}
if(s.step==='match'){
 var end=Math.min(s.i+10,s.catalog.length);
 for(;s.i<end;s.i++){
  var item=s.catalog[s.i],target=item.normalized;
  if(Math.abs(s.input.length-target.length)>s.limit||(s.bestDistance===0&&target!==s.input))continue;
  if(target===s.input){if(s.bestDistance===0)s.tied=true;else{s.best=item.name;s.bestDistance=0;s.tied=false;}continue;}
  s.target=target;s.candidateName=item.name;s.dp=[];for(var j=0;j<=target.length;j++)s.dp[j]=j;s.dpRow=1;return act('distance');
 }
 if(s.i<s.catalog.length)return act('match');
 if(!s.best||s.tied||s.bestDistance>s.limit||(s.bestDistance>2&&clean(s.best).slice(0,3)!==s.input.slice(0,3)))throw new Error('Unknown or ambiguous skill name');
 return {done:true,result:{name:s.best,distance:s.bestDistance}};
}
if(s.step==='distance'){
 var rows=Math.min(s.dpRow+3,s.input.length+1),failed=false;
 for(;s.dpRow<rows;s.dpRow++){
  var q=[s.dpRow],low=q[0];for(var j=1;j<=s.target.length;j++){q[j]=Math.min(q[j-1]+1,s.dp[j]+1,s.dp[j-1]+(s.input.charAt(s.dpRow-1)===s.target.charAt(j-1)?0:1));if(q[j]<low)low=q[j];}
  if(low>s.limit){failed=true;break;}s.dp=q;
 }
 if(!failed&&s.dpRow<=s.input.length)return act('distance');
 var d=failed?s.limit+1:s.dp[s.target.length];
 if(d<s.bestDistance){s.best=s.candidateName;s.bestDistance=d;s.tied=false;}else if(d===s.bestDistance&&d<=s.limit)s.tied=true;
 s.i++;s.dp=null;s.target=null;return act('match');
}
throw new Error('Unknown skill-name matching step');
`;

/** Layout-side reading of visible names and points using generic operations. */
export const SKILL_READ_VIEW_WORKFLOW = String.raw`
function nameMachine(workflowState){
var s=workflowState||{};
function act(next){s.step=next;return {action:'wait',args:0,state:s};}
function clean(value){value=String(value).toLowerCase();var out='';for(var i=0;i<value.length;i++){var c=value.charAt(i);if((c>='a'&&c<='z')||(c>='0'&&c<='9'))out+=c;}return out;}
if(!s.step){
 s.input=clean(s.text);if(s.input.length<3||!s.catalog||!s.catalog.length)throw new Error('Skill name is unreadable');
 s.limit=s.input.length<=3?0:Math.min(4,Math.floor(s.input.length/2));s.i=0;s.best='';s.bestDistance=s.limit+1;s.tied=false;return act('match');
}
if(s.step==='match'){
 var end=Math.min(s.i+10,s.catalog.length);
 for(;s.i<end;s.i++){
  var item=s.catalog[s.i],target=item.normalized;
  if(Math.abs(s.input.length-target.length)>s.limit||(s.bestDistance===0&&target!==s.input))continue;
  if(target===s.input){if(s.bestDistance===0)s.tied=true;else{s.best=item.name;s.bestDistance=0;s.tied=false;}continue;}
  s.target=target;s.candidateName=item.name;s.dp=[];for(var j=0;j<=target.length;j++)s.dp[j]=j;s.dpRow=1;return act('distance');
 }
 if(s.i<s.catalog.length)return act('match');
 if(!s.best||s.tied||s.bestDistance>s.limit||(s.bestDistance>2&&clean(s.best).slice(0,3)!==s.input.slice(0,3)))throw new Error('Unknown or ambiguous skill name');
 return {done:true,result:{name:s.best,distance:s.bestDistance}};
}
if(s.step==='distance'){
 var rows=Math.min(s.dpRow+3,s.input.length+1),failed=false;
 for(;s.dpRow<rows;s.dpRow++){
  var q=[s.dpRow],low=q[0];for(var j=1;j<=s.target.length;j++){q[j]=Math.min(q[j-1]+1,s.dp[j]+1,s.dp[j-1]+(s.input.charAt(s.dpRow-1)===s.target.charAt(j-1)?0:1));if(q[j]<low)low=q[j];}
  if(low>s.limit){failed=true;break;}s.dp=q;
 }
 if(!failed&&s.dpRow<=s.input.length)return act('distance');
 var d=failed?s.limit+1:s.dp[s.target.length];
 if(d<s.bestDistance){s.best=s.candidateName;s.bestDistance=d;s.tied=false;}else if(d===s.bestDistance&&d<=s.limit)s.tied=true;
 s.i++;s.dp=null;s.target=null;return act('match');
}
throw new Error('Unknown skill-name matching step');

}
var s=workflowState||{},r=workflowResult;
function act(name,next,args){s.step=next;return {action:name,args:args,state:s};}
function textLines(lines){var v=(lines||[]).slice();v.sort(function(a,b){return a.bounds.left-b.bounds.left;});var out=[];for(var i=0;i<v.length;i++)if(v[i].text)out.push(String(v[i].text));return out.join(' ').trim();}
function digits(x){if(!x)return false;for(var i=0;i<x.length;i++)if(x.charAt(i)<'0'||x.charAt(i)>'9')return false;return true;}
function validPoints(x){var p=String(x).split('.');if(p.length>2||(p.length===2&&!digits(p[1])))return false;var g=p[0].split(',');if(!digits(g[0])||(g.length>1&&g[0].length>3))return false;for(var i=1;i<g.length;i++)if(g[i].length!==3||!digits(g[i]))return false;return true;}
if(!s.step){if(!s.rows||!s.catalog)throw new Error('Row geometry or name catalog is unavailable');s.index=0;s.result=[];s.step='next';}
if(s.step==='next'){
 if(s.index>=s.rows.length)return {done:true,result:s.result};
 var area=s.rows[s.index].nameRegion;return act('components','blankRed',{region:area,colorFilter:{minRed:65}});
}
if(s.step==='blankRed'||s.step==='blankGreen'||s.step==='blankBlue'){
 var items=r.components||[],area=s.rows[s.index].nameRegion,hasText=false;
 for(var i=0;i<items.length;i++){var b=items[i].bounds;if(items[i].pixels>=2&&b.bottom-b.top>=2&&b.right-b.left<(area.right-area.left)/3)hasText=true;}
 if(!hasText){if(s.step==='blankRed')return act('components','blankGreen',{region:area,colorFilter:{minGreen:65}});if(s.step==='blankGreen')return act('components','blankBlue',{region:area,colorFilter:{minBlue:65}});s.result.push({blank:true,position:s.rows[s.index].position});s.index++;return act('wait','next',0);}
 s.nameFallback=false;return act('ocr','name',{region:area});
}
if(s.step==='name'||s.step==='nameFallback'){
 var text=textLines(r.lines);s.nameState={text:text,catalog:s.catalog};s.nameFallback=s.step==='nameFallback';s.step='match';
}
if(s.step==='match'){
 try{var result=nameMachine(s.nameState);if(!result.done){s.nameState=result.state;return {action:result.action,args:result.args,state:s};}s.name=result.result.name;return act('ocr','points',{region:s.rows[s.index].pointsRegion,numeric:true});}
 catch(e){if(!s.nameFallback){s.nameFallback=true;return act('ocr','nameFallback',{region:s.rows[s.index].nameRegion,engine:'tesseract'});}throw new Error('Skill name is unreadable on row '+(s.index+1));}
}
if(s.step==='points'){
 var value=String(r.text||'').trim();if(!validPoints(value))throw new Error('Skill points are unreadable on row '+(s.index+1));
 s.result.push({name:s.name,points:value,position:s.rows[s.index].position});s.index++;return act('wait','next',0);
}
throw new Error('Unknown row reading step');
`;

/** Layout-side navigation target detection using generic color components. */
export const SKILL_PAGE_ARROW_WORKFLOW = String.raw`
var s=workflowState||{},r=workflowResult;
function act(name,next,args){s.step=next;return {action:name,args:args,state:s};}
if(!s.step){if(!s.grid)throw new Error('Grid geometry is unavailable');var g=s.grid,h=g.buttons.right.bottom-g.buttons.right.top;s.area={left:g.pageIndicator.right+4,top:Math.max(g.window.top,g.pageIndicator.top-5),right:Math.min(g.window.right,g.pageIndicator.right+3*h),bottom:Math.min(g.window.bottom,g.pageIndicator.bottom+5)};return act('components','arrow',{region:s.area,colorFilter:{minRed:60,minGreen:60,minBlue:60}});}
if(s.step==='arrow'){var items=r.components||[],matches=[];for(var i=0;i<items.length;i++){var b=items[i].bounds,w=b.right-b.left,h=b.bottom-b.top;if(w>=3&&w<=12&&h>=4&&h<=16&&h>=w&&items[i].pixels>=5&&b.left>s.area.left&&b.right<s.area.right)matches.push(b);}if(matches.length!==1)throw new Error('Next-page arrow is unclear');var b=matches[0];return {done:true,result:{point:{x:Math.floor((b.left+b.right)/2),y:Math.floor((b.top+b.bottom)/2)},bounds:b}};}
throw new Error('Unknown pagination step');
`;

/** Layout-owned seven-page scanner state machine. */
export const GENERIC_SKILL_SCAN_BODY = String.raw`
var s=workflowState||{},r=workflowResult;
function act(name,next,args){s.phase=next;return {action:name,args:args,state:s};}
function clean(value){value=String(value).toLowerCase();var out='';for(var i=0;i<value.length;i++){var c=value.charAt(i);if((c>='a'&&c<='z')||(c>='0'&&c<='9'))out+=c;}return out;}
function dummy(){var w=s.window.bounds;return {left:w.right-3,top:w.bottom-3,right:w.right-1,bottom:w.bottom-1};}
function proof(point,forbidden,next,kind){s.target=point;s.forbidden=forbidden;s.afterInput=next;s.inputKind=kind||'click';s.resume=false;var label=next==='selected'?'Selecting '+s.row.name:next==='verifyClosed'?'Closing extraction panel':next==='pageAdvanced'?'Changing page':next==='scrolled'?'Scrolling page '+s.page:next==='pageTopScrolled'?'Returning to top of page '+s.page:s.clicks?'Increasing extraction value':'Opening extraction panel';return act('step','proofStart',label);}
function containsName(lines,name){var all='';for(var i=0;i<(lines||[]).length;i++)all+=clean(lines[i].text);return all.indexOf(clean(name))>=0;}
function numeric(value){value=String(value).trim();if(!value)return false;for(var i=0;i<value.length;i++)if(value.charAt(i)<'0'||value.charAt(i)>'9')return false;return true;}
function norm(value){value=String(value);while(value.length>1&&value.charAt(0)==='0')value=value.slice(1);return value;}
function pageNumber(value){var parts=String(value).split(' ').join('').split('/');if(parts.length!==2||!numeric(parts[0])||!numeric(parts[1]))return 0;var page=Number(parts[0]),total=Number(parts[1]);return page>=1&&total>=7&&page<=total?page:0;}
function pageRead(result){if(result.text){var direct=pageNumber(result.text);if(direct)return direct;}var items=(result.lines||[]).slice();items.sort(function(a,b){return a.bounds.left-b.bounds.left;});var found=0;for(var i=0;i<items.length;i++){var text='';for(var j=i;j<items.length&&j<i+3;j++){if(j>i){var previous=items[j-1].bounds,current=items[j].bounds;if(current.left-previous.right>Math.max(12,2*(previous.bottom-previous.top))||Math.abs((current.top+current.bottom)-(previous.top+previous.bottom))>20)break;}text+=String(items[j].text).split(' ').join('');var value=pageNumber(text);if(value){if(found&&found!==value)return -1;found=value;}}}return found;}

function record(maximum){s.seen.push(s.row.name);s.seenPages.push(s.page);s.cursor++;return act('record','nextRow',{name:s.row.name,points:s.row.points,maximum:maximum,page:s.page});}
if(!s.phase){s.page=1;s.seen=[];s.seenPages=[];s.pageStart=true;return act('hideOverlays','hidden');}
if(s.phase==='hidden'){s.window=r.window;s.sub={step:'hidden'};s.pending={window:s.window};s.phase='grid';}
if(s.phase==='grid'||s.phase==='rows'||s.phase==='scrollInfo'||s.phase==='read'||s.phase==='button'||s.phase==='panel'||s.phase==='closedButton'||s.phase==='pageArrow'){
 var out=s.phase==='grid'?gridMachine(s.sub,s.pending||r):s.phase==='rows'?rowMachine(s.sub,s.pending||r):s.phase==='scrollInfo'?scrollMachine(s.sub,s.pending||r):s.phase==='read'?readMachine(s.sub,s.pending||r):s.phase==='panel'?panelMachine(s.sub,s.pending||r):s.phase==='pageArrow'?pageMachine(s.sub,s.pending||r):buttonMachine(s.sub,s.pending||r);s.pending=null;
 if(!out.done){s.sub=out.state;var label='';if(s.phase==='grid')label='Detecting skill grid';else if(s.phase==='rows')label='Detecting visible rows';else if(s.phase==='scrollInfo')label='Checking scrollbar';else if(s.phase==='panel')label='Locating extraction controls';else if(s.phase==='read'&&out.state.step==='name')label='Reading row '+(out.state.index+1)+' name';else if(s.phase==='read'&&out.state.step==='points')label='Reading row '+(out.state.index+1)+' points';if(label&&label!==s.currentLabel){s.currentLabel=label;s.queued={phase:s.phase,action:out.action,args:out.args};return act('step','performQueued',label);}return {action:out.action,args:out.args,state:s};}
 if(s.phase==='grid'){s.grid=out.result;return act('page','beginPage',s.page);}
 if(s.phase==='rows'){s.rows=out.result;s.sub={grid:s.grid,rows:s.rows};return act('wait','scrollInfo',0);}
 if(s.phase==='scrollInfo'){s.scroll=out.result;s.pageRegion={left:s.grid.pageIndicator.left-5,top:s.grid.pageIndicator.top-5,right:s.grid.pageIndicator.right+5,bottom:s.grid.pageIndicator.bottom+5};return act('ocr','verifyPage',{region:s.pageRegion,numeric:true});}
 if(s.phase==='read'){
  s.visible=out.result;var names=[];for(var i=0;i<s.visible.length;i++)if(s.visible[i].name){if(names.indexOf(s.visible[i].name)>=0)throw new Error('Duplicate skill in viewport');names.push(s.visible[i].name);var old=s.seen.indexOf(s.visible[i].name);if(old>=0&&s.seenPages[old]!==s.page)throw new Error('Skill appeared on multiple pages');}
  if(!names.length)throw new Error('No readable skill rows');
  if(s.previous){var overlap=0;for(var n=1;n<=Math.min(s.previous.length,names.length);n++){var same=true;for(var j=0;j<n;j++)if(s.previous[s.previous.length-n+j]!==names[j])same=false;if(same)overlap=n;}if(!overlap){if((s.rollback||0)>=3)throw new Error('Cannot verify scroll overlap');s.rollback=(s.rollback||0)+1;s.scrollDelta=120;return proof(s.scroll.point,dummy(),'scrolledBack','scroll');}s.previous=null;s.rollback=0;s.scrollDelta=-120;}
  s.visibleNames=names;s.cursor=0;return act('wait','nextRow',0);
 }
 if(s.phase==='button'){if(!out.result.available)return record('');s.button=s.grid.buttons.right;var p={x:Math.floor((s.button.left+s.button.right)/2),y:Math.floor((s.button.top+s.button.bottom)/2)};s.openAttempts=1;return proof(p,dummy(),'preparePanel');}
 if(s.phase==='panel'){s.panel=out.result;var title={left:Math.max(s.window.bounds.left,s.panel.heading.left-70),top:s.panel.heading.bottom,right:s.panel.close.right,bottom:Math.min(s.panel.confirm.top,s.panel.heading.bottom+70)};return act('ocr','panelTitle',{region:title});}
 if(s.phase==='closedButton'){if(!out.result.available)throw new Error('Could not verify the extraction panel closed');return record(s.maximum);}
 if(s.phase==='pageArrow')return proof(out.result.point,dummy(),'pageAdvanced');
}
if(s.phase==='performQueued'){var queued=s.queued;s.queued=null;s.phase=queued.phase;return {action:queued.action,args:queued.args,state:s};}
if(s.phase==='proofStart')return act('sample','proof',{region:{left:s.target.x-2,top:s.target.y-2,right:s.target.x+3,bottom:s.target.y+3},stride:1});
if(s.phase==='beginPage'){s.sub={grid:s.grid};return act('wait','rows',0);}
if(s.phase==='verifyPage'||s.phase==='verifyPageFallback'){
 var observedPage=pageRead(r);if(!observedPage){if(s.phase==='verifyPage')return act('ocr','verifyPageFallback',{region:s.pageRegion,engine:'tesseract'});throw new Error('Could not verify page '+s.page);}if(observedPage!==s.page)throw new Error('Unexpected page while scanning page '+s.page);
 if(s.pageStart&&!s.scroll.atTop){s.topScrolls=(s.topScrolls||0)+1;if(s.topScrolls>100)throw new Error('Could not return to the top of page '+s.page);s.scrollDelta=120;return proof(s.scroll.point,dummy(),'pageTopScrolled','scroll');}s.pageStart=false;s.topScrolls=0;
 s.stableRegion={left:s.grid.nameHeader.left,top:s.rows.top,right:s.grid.pointsHeader.right,bottom:s.rows.bottom};s.stableTries=0;return act('sample','stableFirst',{region:s.stableRegion,stride:8});
}
if(s.phase==='stableFirst'){s.stable=r.rgb;return act('wait','stableDelay',500);}
if(s.phase==='stableDelay')return act('sample','stableCheck',{region:s.stableRegion,stride:8});
if(s.phase==='stableCheck'){if(r.rgb!==s.stable){s.stable=r.rgb;s.stableTries++;if(s.stableTries>=8)throw new Error('Skill rows did not settle');return act('wait','stableDelay',500);}s.sub={rows:s.rows.rows,catalog:CATALOG};return act('wait','read',0);}
if(s.phase==='nextRow'){
 while(s.cursor<s.visible.length&&(!s.visible[s.cursor].name||s.seen.indexOf(s.visible[s.cursor].name)>=0))s.cursor++;
 if(s.cursor<s.visible.length){s.row=s.visible[s.cursor];s.selectionAttempts=1;return proof(s.row.position,dummy(),'selected');}
 if(s.scroll.atBottom){if(s.page===7)return act('restoreOverlays','restored');s.sub={grid:s.grid};return act('wait','pageArrow',0);}
 s.previous=s.visibleNames;s.pendingScrolls=3;s.rollback=0;s.scrollDelta=-120;return proof(s.scroll.point,dummy(),'scrolled','scroll');
}
if(s.phase==='selected'){
 s.detail={left:s.rows.rows[0].nameRegion.left,top:s.rows.bottom,right:s.grid.buttons.left.left-8,bottom:Math.min(s.window.bounds.bottom,s.grid.buttons.right.bottom+20)};return act('ocr','detail',{region:s.detail});
}
if(s.phase==='detail'||s.phase==='detailFallback'){
 if(!containsName(r.lines,s.row.name)){if(s.phase==='detail')return act('ocr','detailFallback',{region:s.detail,engine:'tesseract'});if(s.selectionAttempts<2){s.selectionAttempts++;return proof(s.row.position,dummy(),'selected');}throw new Error('Selected skill does not match '+s.row.name);}
 s.sub={region:s.grid.buttons.right,reference:REFERENCE};return act('wait','button',0);
}
if(s.phase==='proof'){
 var data={point:s.target,proofRegion:{left:s.target.x-2,top:s.target.y-2,right:s.target.x+3,bottom:s.target.y+3},proof:r.rgb,forbidden:s.forbidden,resumePointer:s.resume};
 if(s.inputKind==='scroll')data.delta=s.scrollDelta||-120;else if(s.afterInput!=='verifyClosed')data.park={x:s.grid.nameHeader.left+4,y:s.grid.nameHeader.top-5};if(s.inputKind==='click'&&s.panel&&(s.afterInput==='verifyClosed'||s.clicks>0)){var f=s.panel.forbidden,w=s.window.bounds;data.safetyRegion={left:Math.max(w.left,f.left-2),top:Math.max(w.top,s.panel.heading.top-4),right:Math.min(w.right,f.right+2),bottom:Math.min(w.bottom,f.bottom+2)};}
 return act(s.inputKind,'inputDone',data);
}
if(s.phase==='inputDone'){
 if(!r.ok){if(r.reason==='pointer-moved')return act('waitForContinue','continued');throw new Error('Input was not accepted');}
 return act('wait',s.afterInput,800);
}
if(s.phase==='continued')return act('ocr','continuePage',{region:s.pageRegion||{left:s.grid.pageIndicator.left-5,top:s.grid.pageIndicator.top-5,right:s.grid.pageIndicator.right+5,bottom:s.grid.pageIndicator.bottom+5},numeric:true});
if(s.phase==='continuePage'){
 if(pageRead(r)!==s.page)throw new Error('Page changed while scan was paused');
 if(s.afterInput==='selected')return act('ocr','continueName',{region:s.rows.rows[s.cursor].nameRegion});
 if(s.afterInput==='preparePanel'||s.afterInput==='verifyClosed'){
  var area=(s.afterInput==='verifyClosed'||s.clicks>0)?{left:Math.max(s.window.bounds.left,s.panel.heading.left-70),top:s.panel.heading.bottom,right:s.panel.close.right,bottom:Math.min(s.panel.confirm.top,s.panel.heading.bottom+70)}:s.detail;
  return act('ocr','continueName',{region:area});
 }
 s.resume=true;return act('sample','proof',{region:{left:s.target.x-2,top:s.target.y-2,right:s.target.x+3,bottom:s.target.y+3},stride:1});
}
if(s.phase==='continueName'){
 if(!containsName(r.lines,s.row.name))throw new Error('Selected skill changed while scan was paused');
 s.resume=true;return act('sample','proof',{region:{left:s.target.x-2,top:s.target.y-2,right:s.target.x+3,bottom:s.target.y+3},stride:1});
}
if(s.phase==='preparePanel'){s.sub={step:'hidden'};var panelWindow=s.window;if(s.panel&&s.clicks>0){var f=s.panel.forbidden,w=s.window.bounds;panelWindow={bounds:{left:Math.max(w.left,f.left-16),top:Math.max(w.top,s.panel.heading.top-4),right:Math.min(w.right,f.right+16),bottom:Math.min(w.bottom,f.bottom+16)}};}s.pending={window:panelWindow};return act('wait','panel',0);}
if(s.phase==='panelTitle'||s.phase==='panelTitleFallback'){
 if(!containsName(r.lines,s.row.name)){if(s.phase==='panelTitle')return act('ocr','panelTitleFallback',{region:{left:Math.max(s.window.bounds.left,s.panel.heading.left-70),top:s.panel.heading.bottom,right:s.panel.close.right,bottom:Math.min(s.panel.confirm.top,s.panel.heading.bottom+70)},engine:'tesseract'});throw new Error('Extraction panel does not match '+s.row.name);}
 if(s.closing){s.closing=false;var close={x:Math.floor((s.panel.close.left+s.panel.close.right)/2),y:Math.floor((s.panel.close.top+s.panel.close.bottom)/2)};return proof(close,s.panel.forbidden,'verifyClosed');}
 s.digitIndex=0;s.digitText='';s.phase='readDigit';
}
if(s.phase==='readDigit'){
 if(s.digitIndex>=s.panel.pairs.length){s.phase='value';}else{var d=s.panel.pairs[s.digitIndex].digit;s.digitRegion={left:d.left-2,top:d.top-2,right:d.right+2,bottom:d.bottom+2};return act('step','startDigit','Reading extraction digit '+(s.digitIndex+1)+' of '+s.panel.pairs.length);}
}
if(s.phase==='startDigit'){s.phase='digitValue';return {action:'ocr',state:s,args:{region:s.digitRegion,numeric:true},recover:true};}
if(s.phase==='digitValue'||s.phase==='digitFallback'||s.phase==='fullValue'){
 var value='';if(s.phase==='digitFallback'){for(var j=0;j<(r.lines||[]).length;j++)value+=String(r.lines[j].text).trim();}else value=String(r.text||'').trim();
 if(s.phase==='fullValue'){
  if(numeric(value)&&value.length===s.panel.pairs.length&&value.slice(0,s.digitText.length)===s.digitText)value=value.charAt(s.digitIndex);
  else value='';
 }
 if(!numeric(value)||value.length!==1){
  if(s.phase==='digitValue'){var p=s.panel.value,w=s.window.bounds;s.phase='fullValue';return {action:'ocr',state:s,args:{region:{left:Math.max(w.left,p.left-4),top:Math.max(w.top,p.top-4),right:Math.min(w.right,p.right+4),bottom:Math.min(w.bottom,p.bottom+4)},numeric:true},recover:true};}
  if(s.phase==='fullValue'){var d=s.digitRegion,w=s.window.bounds;s.phase='digitFallback';return {action:'ocr',state:s,args:{region:{left:Math.max(w.left,d.left-4),top:Math.max(w.top,d.top-4),right:Math.min(w.right,d.right+4),bottom:Math.min(w.bottom,d.bottom+4)},engine:'tesseract'},recover:true};}
  throw new Error('Extraction digit is unreadable');
 }
 s.digitText+=value;s.digitIndex++;return act('wait','readDigit',0);
}
if(s.phase==='value'){
 var value=s.digitText;if(!numeric(value)||value.length!==s.panel.pairs.length)throw new Error('Extraction value is unreadable');
 if((s.previousValue!==undefined&&norm(value)===norm(s.previousValue))||s.clicks>=10){s.maximum=value;s.closeAttempts=1;var close={x:Math.floor((s.panel.close.left+s.panel.close.right)/2),y:Math.floor((s.panel.close.top+s.panel.close.bottom)/2)};return proof(close,s.panel.forbidden,'verifyClosed');}
 s.previousValue=value;s.clicks=(s.clicks||0)+1;return proof(s.panel.increment,s.panel.forbidden,'preparePanel');
}
if(s.phase==='verifyClosed')return act('ocr','closedText',{region:s.window.bounds});
if(s.phase==='closedText'){
 var stillOpen=false;for(var i=0;i<(r.lines||[]).length;i++)if(clean(r.lines[i].text)==='confirm')stillOpen=true;
 if(stillOpen){if(s.closeAttempts>=2)throw new Error('Extraction panel did not close after retry');s.closeAttempts++;s.closing=true;s.sub={step:'hidden'};s.pending={window:s.window};return act('wait','panel',0);}
 s.previousValue=undefined;s.clicks=0;s.sub={region:s.grid.buttons.right,reference:REFERENCE};return act('wait','closedButton',0);
}
if(s.phase==='pageTopScrolled'){s.sub={grid:s.grid};return act('wait','rows',0);}
if(s.phase==='scrolled'){s.pendingScrolls--;if(s.pendingScrolls>0)return proof(s.scroll.point,dummy(),'scrolled','scroll');s.sub={grid:s.grid};return act('wait','rows',0);}
if(s.phase==='scrolledBack'){s.sub={grid:s.grid};return act('wait','rows',0);}
if(s.phase==='pageAdvanced'){s.page++;s.pageStart=true;s.previous=null;return act('page','beginPage',s.page);}
if(s.phase==='restored')return {done:true,result:s.seen};
throw new Error('Unknown scan step '+s.phase);
`;

/** Build an editable scanner workflow from its catalog and verified button reference. */
export function createGenericSkillScanWorkflow(catalog: ReadonlyArray<{ name: string; normalized: string }>, enabledButtonReference: string): string {
    if (!catalog.length || catalog.some(item => !item.name || !item.normalized) || !/^[A-Za-z0-9+/]+$/.test(enabledButtonReference)) throw new Error('Invalid scanner reference data');
    const machines = [
        ['gridMachine', SKILL_GRID_DETECTION_WORKFLOW], ['rowMachine', SKILL_ROW_DETECTION_WORKFLOW],
        ['scrollMachine', SKILL_SCROLLBAR_WORKFLOW], ['readMachine', SKILL_READ_VIEW_WORKFLOW],
        ['buttonMachine', SKILL_BUTTON_WORKFLOW], ['panelMachine', SKILL_PANEL_DETECTION_WORKFLOW],
        ['pageMachine', SKILL_PAGE_ARROW_WORKFLOW],
    ];
    const prefix = machines.map(([name, body]) => `function ${name}(workflowState,workflowResult){\n${body}\n}\n`).join('');
    return prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG|REFERENCE/g, token => token === 'CATALOG' ? JSON.stringify(catalog) : JSON.stringify(enabledButtonReference));
}

/** Names used by the layout to correct OCR. Keep in sync with relay/skill_names.txt. */
export const BUNDLED_SKILL_NAMES = `Agility
Aim
Alertness
Analysis
Anatomy
Angler Intuition
Angling
Animal Lore
Animal Taming
Archaeological Lore
Armor Technology
Artefact Preservation
Athletics
Attachments Technology
Avoidance
Baitfishing
Beauty Sense
Beneficiating
Biology
Bioregenesis
BLP Weaponry Technology
Blueprint Comprehension
Body Sculpting
Botany
Bravado
Butchering
Carpentry
Casting
Clubs
Color Matching
Coloring
Coloring Methodology
Combat Reflexes
Combat Sense
Commando
Computer
Concentration
Cooking
Coolness
Courage
Cryogenics
Deep Ocean Fishing
Deep Space Knowledge
Dexterity
Diagnosis
Dispense Decoy
Doctor
Dodge
Drilling
Drilling Expertise
Electrokinesis
Electronics
Engineering
Enhancer Technology
Equipment Methodology
Ethereal Soul Language
Evade
Explosive Projectile Weaponry Technology
Extraction
Face Sculpting
False Casting
Fashion Design
Filleting
First Aid
Fisherman's Sense
Fishing
Fishing Attachment Technology
Fishing Rod Technology
Fly Fishing
Force Merge
Fracturing
Fragmentating
Gastronomy
Gauss Weaponry Technology
Genetics
Geology
Glamor
Ground Assessment
Gutting
Hair Stylist
Handgun
Health
Heavy Melee Weapons
Heavy Weapons
Industrialist
Inflict Melee Damage
Inflict Ranged Damage
Integrity Analysis
Intelligence
Intuition
Jamming
Kill Strike
Laser Weaponry Technology
Light Melee Weapons
Longblades
Lure Mastery
Machinery
Make Textile
Manufacture Armor
Manufacture Attachments
Manufacture Electronic Equipment
Manufacture Enhancers
Manufacture Mechanical Equipment
Manufacture Metal Equipment
Manufacture Methodology
Manufacture Tools
Manufacture Vehicle
Manufacture Weapons
Marksmanship
Martial Arts
Matching the Hatch
Material Comprehension
Material Extraction Methodology
Mechanics
Medical Therapy
Medicine
Melee Combat
Melee Damage Assessment
Mentor
Metallurgy
Mindforce Harmony
Miner
Mineral Sense
Mining
Mining Laser Operator
Mining Laser Technology
Nutrition
Particle Beamer Technology
Perception
Plasma Weaponry Technology
Plastic Surgery
Power Catalyst
Power Fist
Precision Artefact Extraction
Probing
Promoter Rating
Prospecting
Provisioning
Psyche
Pyrokinesis
Quality Sense
Quickness
Ranged Damage Assessment
Reaping
Reclaiming
Reputation
Resource Gathering
Rifle
Robotology
Salvaging
Sampling
Scan Animal
Scan Human
Scan Mutant
Scan Robot
Scan Technology
Scavenging
Scientist
Scourging
Sea Eyes
Serendipity
Shortblades
Skinning
Spacecraft Engineering
Spacecraft Pilot
Spacecraft Systems
Spacecraft Weaponry
Stamina
Strength
Support Weapon Systems
Surface Composition
Surveying
Sweat Gatherer
Tailoring
Telepathy
Texture Engineering
Texture Pattern Matching
Thermal Drilling
Tier Upgrading
Tools Technology
Translocation
Treasure Sense
Treatment
Vehicle Repairing
Vehicle Technology
Water Reading
Weapon Technology
Weapons Handling
Whip
Wood Carving
Wood Processing
Wounding
Xenobiology
Zoology`.split('\n');

/** A verified enabled extraction button image, encoded as RGB. */
const BUNDLED_EXTRACTION_BUTTON = 'mpub8fHx+/n7uaW5kHaQtqS2+O/49Oj0/Pf8/Pv8/Pz8/Pz8/Pz8/Pz8/Pz8/Pz89vb2tLW1UlVV6Onp/f39//7/zb7Nl3+XlHuUp5CnhW2Fj3iPx7XH8Onw//7//////////////////v7+7e7uh4mJ/P39////////8Ojwsp6yhGqEeV95bFJsc1lzgWmBtKK05t7m//7//////////////////f39lpeX//3///3///3/9e/1sJ2wdlx2alBqaU9pd113knqSknqSrZut3tPe//v///3///3///3///3/mJiZ//T//vT++O74yrvKjniOa1FrZ01nb1VvpIuk0LvQsJiwlHuUppCm2cvZ+vD6/vP+//T///T/mJOZ++T79+H30rzSh26HaU9pZEpkalBqjnSO5czl+OH47NTsuJ64iW+JlXyV1cHV893z+uT6++X7loqX7dPt2L7YfGJ8ZUtlYUdhYEZge2F7zbPN79Xv8dfx8dfx583nvaO9fGJ8eV95y7HL6c/p8dfxkIKRzbPNdVt1XkReW0FbX0VfXUNdb1VvuZ+54cfh48nj48nj4sji3MLcwafBeV95bVNttpy23cPdinyLxavFfGJ8WkBaVjxWWD5YW0FbXkRebVNtpIqky7HL1LrU1LrU07nTw6nDg2mDXkReg2mDvKK8g3aFu6G7fGJ8c1lzXkReVz1XWT9ZXEJcXEJcbFJslnyWuJ64xavFvKK8nYOdZkxmWkBaa1Frpoyme219qpCqj3WPlHqUcFZwXUNdW0FbXUNdXUNdW0FbbFJsi3GLo4mjmoCaclhyWD5YWT9ZcFZwoIagcmR0n4Wfo4mjmH6YhmyGdVt1Z01nX0VfX0VfYUdhYEZgaU9peV95d113XUNdXUNdXUNddVt1jnSOXlBgmX+ZnoSegWeBl32Xk3mTfGJ8alBqZUtlZEpkaU9pZkxmY0ljYkhiZEpkZUtlblRuclhyb1VvRDZFgmiCjXONjnSOlHqUiW+JhmyGiW+JcFZwa1FralBqalBqbFJsbFJsbVNte2F7k3mTjnSOf2V/STxLblRucFZwg2mDg2mDgmiCfGJ8fGJ8inCKclhycFZwcFZwcFZwcVdxeF54jHKMdFp0dFp0f2V/UkRUX0VfYEZgbVNtclhya1Fra1FreF54hWuFg2mDfGJ8eV95eF54fWN9gWeBbFJsYUdhYUdhZEpkQDJCUTdRUjhSVjxWWT9ZVTtVYUdhd113eF54a1FrfmR+gWeBgWeBe2F7aE5oVDpUUjhSUTdRUTdRNCY1PCg9RixGRixGRixGRixGUTdRX0VfXEJcWkBafGJ8eV95clhyZEpkTDJMRixGRixGRSxFPik/Jh0pIholMCAyMB8yMB8xMB8xMSAyMiEzMiEzRTRGWklbTj1PQjFEOik7MB8xMB8xMB8xLx8wJRsnFxQa';

export const BUNDLED_SKILL_SCANNER_WORKFLOW = createGenericSkillScanWorkflow(
    BUNDLED_SKILL_NAMES.map(name => ({ name, normalized: name.toLowerCase().replace(/[^a-z0-9]/g, '') })),
    BUNDLED_EXTRACTION_BUTTON,
);
