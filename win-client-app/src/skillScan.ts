/** Platform-independent sequencing for a calibrated skill scan. */
export interface SkillScanRow {
    name: string;
    points: string;
    page: number;
    maximum: string;
    ambiguity?: { candidates: string[]; rgb: string; width: number; height: number };
}

export function skillScannerLayout() {
    return {
        name: 'Skill Scanner', author: 'Entropia Flow', lastModified: 0, readonly: true,
        roles: ['tools'], resizeMode: 'reflow' as const, scannerWorkflow: BUNDLED_SKILL_SCANNER_WORKFLOW,
        htmlTemplate: '<div class="skill-scanner flow-text" data-skill-scanner></div>',
        cssTemplate: '.layout-root { min-width: 300px; min-height: 220px; } .skill-scanner { width: 100%; height: 100%; min-width: 0; min-height: 0; box-sizing: border-box; overflow: auto; padding: 28px 8px 8px; font-size: 12px; } .skill-scanner p { margin: 4px 0; } .skill-scanner button { margin: 2px; }',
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
    onState: (state: unknown) => void = () => {},
): Promise<unknown> {
    let state: unknown = initialState, result: unknown = null;
    for (let step = 0; step < 100000; step++) {
        signal.throwIfAborted();
        let evaluated: Array<{ name: string; value: unknown }>;
        try { evaluated = evaluate(source, { workflowState: state, workflowResult: result, workflowNow: Date.now() }, 500000); }
        catch (error) {
            if (error instanceof Error && error.message === 'Execution limit exceeded') {
                const phase = state && typeof state === 'object' && typeof (state as { phase?: unknown }).phase === 'string' ? (state as { phase: string }).phase.slice(0, 80) : 'unknown';
                throw new Error(`Execution limit exceeded (phase: ${phase}, state bytes: ${JSON.stringify(state ?? null).length})`);
            }
            throw error;
        }
        const values = Object.fromEntries(evaluated.map(item => [item.name, item.value]));
        if (values.done === true) return values.result;
        if (typeof values.action !== 'string' || !Object.prototype.hasOwnProperty.call(primitives, values.action)) throw new Error('Unknown scanner workflow action');
        const serialized = JSON.stringify(values.state ?? null);
        if (serialized.length > 1_000_000) throw new Error('Scanner workflow state is too large');
        state = JSON.parse(serialized);
        try { onState(state); } catch { /* Diagnostics must not interrupt scanning. */ }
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
function skill(value) { if(value.length >= 4 && value.length <= 7 && value.charAt(0) === 's' && value.slice(-2) === 'll')return true;if(value.length===6)for(var i=1;i<value.length;i++)if(value.slice(0,i)+value.slice(i+1)==='skill')return true;return false; }
function pointsNear(value){var target='points',prev=[],i,j;if(value.length<4||value.length>7)return false;for(j=0;j<=target.length;j++)prev[j]=j;for(i=1;i<=value.length;i++){var next=[i];for(j=1;j<=target.length;j++)next[j]=Math.min(next[j-1]+1,prev[j]+1,prev[j-1]+(value.charAt(i-1)===target.charAt(j-1)?0:1));prev=next;}return prev[target.length]<=2;}
function digits(value) { if (!value) return false; for (var i = 0; i < value.length; i++) if (value.charAt(i) < '0' || value.charAt(i) > '9') return false; return true; }
function middle(rect) { return (rect.top + rect.bottom) / 2; }
function normalTitleText(lines){var items=(lines||[]).slice();items.sort(function(a,b){return a.bounds.left-b.bounds.left;});for(var i=0;i<items.length;i++){var text='';for(var j=i;j<items.length&&j<i+3;j++){if(j>i){var a=items[j-1].bounds,b=items[j].bounds;if(b.left-a.right>Math.max(20,3*(a.bottom-a.top))||Math.abs(middle(a)-middle(b))>10)break;}text+=clean(items[j].text);if(text==='skillsprofessions'||text==='skillsandprofessions')return true;}}return false;}
function extractTitleText(lines){var items=(lines||[]).slice();items.sort(function(a,b){return a.bounds.left-b.bounds.left;});for(var i=0;i<items.length;i++){var text=clean(items[i].text);if(text==='extractskill')return true;if(text==='extract'&&i+1<items.length&&clean(items[i+1].text)==='skill'&&Math.abs(middle(items[i].bounds)-middle(items[i+1].bounds))<=10&&items[i+1].bounds.left-items[i].bounds.right<=30)return true;}return false;}
function categoryNearAll(value) { var target='allcategories',prev=[],i,j;for(j=0;j<=target.length;j++)prev[j]=j;for(i=1;i<=value.length;i++){var next=[i];for(j=1;j<=target.length;j++)next[j]=Math.min(next[j-1]+1,prev[j]+1,prev[j-1]+(value.charAt(i-1)===target.charAt(j-1)?0:1));prev=next;}return prev[target.length]<=2; }
if (!s.step) return act('hideOverlays', 'hidden');
if (s.step === 'hidden') { if (!r || !r.window || !r.window.bounds) throw new Error('Game window is unavailable'); s.window = r.window.bounds; return act('components', 'visualComponents', { region:s.window,colorFilter:{minRed:35,minBlue:24,redGreenPercent:105,blueAtLeastGreen:true} }); }
if(s.step==='visualComponents'){if(!r||!r.components)throw new Error('Could not inspect window controls');s.rawComponents=r.components;s.visualItems=[];s.visualIndex=0;return act('wait','visualFilter',0);}
if(s.step==='visualFilter'){
 var end=Math.min(s.rawComponents.length,s.visualIndex+80);for(var i=s.visualIndex;i<end;i++){var item=s.rawComponents[i],b=item.bounds,w=b.right-b.left,h=b.bottom-b.top;if(w>=8&&h>=8&&w<=120&&h<=120&&w*4>=h*3&&h*4>=w*3&&item.pixels>=w*h/4)s.visualItems.push(b);}
 s.visualIndex=end;if(end<s.rawComponents.length)return act('wait','visualFilter',0);s.rawComponents=null;if(s.visualItems.length>150)throw new Error('Window controls are ambiguous');s.visualPairs=[];s.pairI=0;s.pairJ=0;return act('wait','visualPairs',0);
}
if(s.step==='visualPairs'){
 var work=0;while(s.pairI<s.visualItems.length&&work<30){var a=s.visualItems[s.pairI],b=s.visualItems[s.pairJ],aw=a.right-a.left,ah=a.bottom-a.top,bw=b.right-b.left,bh=b.bottom-b.top;if(b.left>a.right&&b.left-a.right<=3*aw&&Math.abs(aw-bw)<=aw/2&&Math.abs(ah-bh)<=ah/2&&Math.abs(middle(a)-middle(b))<=ah/2)s.visualPairs.push({left:a,right:b});s.pairJ++;if(s.pairJ>=s.visualItems.length){s.pairJ=0;s.pairI++;}work++;}
 if(s.pairI<s.visualItems.length&&s.visualItems.length)return act('wait','visualPairs',0);if(!s.visualPairs.length||s.visualPairs.length>30)return act('components','normalCandidates',{region:s.window,colorFilter:{minRed:90,minGreen:90,minBlue:90}});s.pairIndex=0;s.visualMatches=[];s.step='visualNext';
}
if(s.step==='visualNext'){if(s.pairIndex>=s.visualPairs.length){if(!s.visualMatches.length)return act('components','normalCandidates',{region:s.window,colorFilter:{minRed:90,minGreen:90,minBlue:90}});if(s.visualMatches.length!==1){s.visualTitleIndex=0;s.visualTitleMatches=[];return act('wait','visualTitleNext',0);}var match=s.visualMatches[0];s.gridRect=match.rectangle;s.visualButtons=match.buttons;var height=s.gridRect.bottom-s.gridRect.top,bh=match.buttons.right.bottom-match.buttons.right.top;s.headerWideRegion={left:s.gridRect.left,top:s.gridRect.top,right:s.gridRect.right,bottom:Math.min(s.gridRect.bottom,s.gridRect.top+Math.max(1,Math.ceil(height*0.45)))};s.headerRegion={left:s.gridRect.left,top:s.gridRect.top,right:s.gridRect.right,bottom:Math.min(s.headerWideRegion.bottom,s.gridRect.top+Math.max(Math.ceil(height*0.30),9*bh))};s.pageRegion={left:s.gridRect.left+Math.floor((s.gridRect.right-s.gridRect.left)*0.70),top:s.gridRect.top,right:s.gridRect.right,bottom:Math.min(s.headerRegion.bottom,s.gridRect.top+Math.max(Math.ceil(height*0.25),7*bh))};return act('ocr','headers',{region:s.headerRegion});}var pair=s.visualPairs[s.pairIndex];s.step='visualRectangle';return {action:'rectangle',state:s,args:{region:s.window,anchor:pair.right,rectangleMode:'enclosing'},recover:true};}
if(s.step==='visualTitle'||s.step==='visualTitleFallback'){var titleLines=r&&r.lines||[],valid=extractTitleText(titleLines)||normalTitleText(titleLines);if(!valid&&s.step==='visualTitle'){s.step='visualTitleFallback';return {action:'ocr',state:s,args:{region:s.visualTitleRegion,engine:'tesseract'},recover:true};}if(valid)s.visualTitleMatches.push(s.visualMatches[s.visualTitleIndex]);s.visualTitleIndex++;s.step='visualTitleNext';}
if(s.step==='visualTitleNext'){if(s.visualTitleIndex>=s.visualMatches.length){if(s.visualTitleMatches.length!==1)throw new Error('Could not uniquely identify the grid rectangle');s.visualMatches=s.visualTitleMatches;return act('wait','visualNext',0);}var candidate=s.visualMatches[s.visualTitleIndex],g=candidate.rectangle,h=candidate.buttons.right.bottom-candidate.buttons.right.top;s.visualTitleRegion={left:g.left,top:g.top,right:g.right,bottom:Math.min(g.bottom,g.top+Math.max(4*h,Math.ceil((g.bottom-g.top)*0.10)))};s.step='visualTitle';return {action:'ocr',state:s,args:{region:s.visualTitleRegion},recover:true};}
if(s.step==='visualRectangle'){if(r&&r.rectangle){var rect=r.rectangle,pair=s.visualPairs[s.pairIndex],buttonHeight=pair.right.bottom-pair.right.top;if(rect.bottom<s.window.bottom&&rect.bottom-rect.top>=9*buttonHeight&&rect.left<=pair.left.left&&rect.right>=pair.right.right&&rect.top<=pair.left.top&&rect.bottom>=pair.right.bottom&&(rect.left!==s.window.left||rect.top!==s.window.top||rect.right!==s.window.right||rect.bottom!==s.window.bottom))s.visualMatches.push({rectangle:rect,buttons:pair});}s.pairIndex++;s.step='visualNext';return act('wait','visualNext',0);}
if(s.step==='normalCandidates'){s.normalRaw=r&&r.components||[];s.normalItems=[];s.normalIndex=0;return act('wait','normalFilter',0);}
if(s.step==='normalFilter'){var end=Math.min(s.normalRaw.length,s.normalIndex+80);for(var ni=s.normalIndex;ni<end;ni++){var c=s.normalRaw[ni],b=c.bounds,w=b.right-b.left,h=b.bottom-b.top;if(w>=6&&w<=20&&h>=8&&h<=24&&w*2>=h&&w<=h+3&&c.pixels>=20&&c.pixels*4>=w*h&&c.pixels*4<=3*w*h)s.normalItems.push(b);}s.normalIndex=end;if(end<s.normalRaw.length)return act('wait','normalFilter',0);s.normalRaw=null;if(s.normalItems.length>500)throw new Error('Could not uniquely identify window controls');s.normalShapeIndex=0;s.normalShapes=[];return act('wait','normalShapeNext',0);}
if(s.step==='normalShapeNext'){if(s.normalShapeIndex>=s.normalItems.length){s.normalItems=s.normalShapes;s.normalShapes=null;s.normalIndex=0;s.normalMatches=[];return act('wait','normalNext',0);}return act('sample','normalShapeRead',{region:s.normalItems[s.normalShapeIndex],stride:1});}
if(s.step==='normalShapeRead'){var g=s.normalItems[s.normalShapeIndex],w=g.right-g.left,h=g.bottom-g.top,raw=String(r&&r.rgb||''),alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',cells=[0,0,0,0,0,0,0,0,0];if(raw.length===w*h*4){for(var y=0;y<h;y++)for(var x=0;x<w;x++){var at=4*(y*w+x),aa=alphabet.indexOf(raw.charAt(at)),bb=alphabet.indexOf(raw.charAt(at+1)),cc=alphabet.indexOf(raw.charAt(at+2)),dd=alphabet.indexOf(raw.charAt(at+3));if(aa<0||bb<0||cc<0||dd<0)continue;var rgb=(aa<<18)|(bb<<12)|(cc<<6)|dd;if((rgb>>16&255)>=90&&(rgb>>8&255)>=90&&(rgb&255)>=90)cells[3*Math.floor(y*3/h)+Math.floor(x*3/w)]++;}if(cells[0]>0&&cells[2]>0&&cells[4]>0&&cells[6]>0&&cells[8]>0&&cells[4]>=2*(cells[3]+cells[5]+1))s.normalShapes.push(g);}s.normalShapeIndex++;return act('wait','normalShapeNext',0);}
if(s.step==='normalNext'){if(s.normalIndex>=s.normalItems.length){if(s.normalMatches.length!==1)throw new Error('Could not uniquely identify window controls (Skills & Professions matches: '+s.normalMatches.length+')');var match=s.normalMatches[0],g=match.rectangle,h=match.anchor.bottom-match.anchor.top,right=g.right-Math.max(3,Math.ceil(h/2)),bottom=g.bottom-Math.max(3,Math.ceil(h/2));s.gridRect=g;s.mode='skills';s.gridAnchor=match.anchor;s.visualButtons={right:{left:right-h,top:bottom-h,right:right,bottom:bottom},left:{left:right-3*h,top:bottom-h,right:right-2*h,bottom:bottom}};var height=g.bottom-g.top;s.headerWideRegion={left:g.left,top:g.top,right:g.right,bottom:Math.min(g.bottom,g.top+Math.max(1,Math.ceil(height*0.45)))};s.headerRegion={left:g.left,top:g.top,right:g.right,bottom:Math.min(s.headerWideRegion.bottom,g.top+Math.max(Math.ceil(height*0.30),9*h))};s.pageRegion={left:g.left+Math.floor((g.right-g.left)*0.70),top:g.top,right:g.right,bottom:Math.min(s.headerRegion.bottom,g.top+Math.max(Math.ceil(height*0.25),7*h))};return act('ocr','headers',{region:s.headerRegion});}s.step='normalRectangle';return {action:'rectangle',state:s,args:{region:s.window,anchor:s.normalItems[s.normalIndex],rectangleMode:'title-enclosing'},recover:true};}
if(s.step==='normalRectangle'){var rect=r&&r.rectangle,a=s.normalItems[s.normalIndex],h=a.bottom-a.top;if(!rect||rect.bottom-rect.top<9*h||rect.right-a.right>5*h||a.top-rect.top>5*h||rect.left===s.window.left&&rect.top===s.window.top&&rect.right===s.window.right&&rect.bottom===s.window.bottom){s.normalIndex++;return act('wait','normalNext',0);}s.normalRectangle=rect;s.normalTitleRegion={left:rect.left,top:rect.top,right:rect.right,bottom:Math.min(rect.bottom,rect.top+Math.max(4*h,Math.ceil((rect.bottom-rect.top)*0.10)))};s.step='normalTitle';return {action:'ocr',state:s,args:{region:s.normalTitleRegion},recover:true};}
if(s.step==='normalTitle'||s.step==='normalTitleFallback'){var title=normalTitleText(r&&r.lines);if(!title&&s.step==='normalTitle'){s.step='normalTitleFallback';return {action:'ocr',state:s,args:{region:s.normalTitleRegion,engine:'tesseract'},recover:true};}if(title){var rect=s.normalRectangle,duplicate=false;for(var mi=0;mi<s.normalMatches.length;mi++){var old=s.normalMatches[mi].rectangle;if(Math.abs(old.left-rect.left)<=6&&Math.abs(old.top-rect.top)<=6&&Math.abs(old.right-rect.right)<=6&&Math.abs(old.bottom-rect.bottom)<=6)duplicate=true;}if(!duplicate)s.normalMatches.push({rectangle:rect,anchor:s.normalItems[s.normalIndex]});}s.normalIndex++;return act('wait','normalNext',0);}
if(s.step==='headersPage'){r={lines:(s.lines||[]).concat(r&&r.lines||[])};s.step='headers';}
if(s.step==='headersPointProbe'){var found=[];for(var pi=0;pi<(r&&r.lines||[]).length;pi++){var pl=r.lines[pi];if(clean(pl.text).slice(0,6)==='points'&&clean(pl.text).length<=7)found.push(pl);}r={lines:(s.probeHeaderLines||[]).concat(found)};s.step='headers';}
if (s.step === 'headers' || s.step === 'headersWide' || s.step === 'headersFallback') {
    if (!r || !r.lines) throw new Error('Could not read grid headers');
    s.headerDiagnosticReady=false;s.headerFallback=s.step==='headersFallback';s.categoryChecked=false;s.lines=r.lines;if(s.step==='headers')s.compactHeaderLines=r.lines;if(!s.headerFallback)s.priorHeaderLines=r.lines;else if(s.priorHeaderLines&&s.gridRect){var oldPoints=0,added=[];for(var oi=0;oi<s.priorHeaderLines.length;oi++)if(clean(s.priorHeaderLines[oi].text).slice(0,6)==='points')oldPoints++;for(var fi=0;fi<r.lines.length;fi++){var fb=r.lines[fi].bounds;if(fb.left>=s.gridRect.left+(s.gridRect.right-s.gridRect.left)*0.7&&pointsNear(clean(r.lines[fi].text)))added.push(r.lines[fi]);}if(!oldPoints&&added.length===1)s.lines=s.priorHeaderLines.concat(added);}if(s.headerFallback&&s.compactHeaderLines&&s.gridRect){var cp=[],pp=[],fp=0,fc=0,g=s.gridRect;function pageLine(item){var p=String(item.text).split('/');return p.length===2&&digits(clean(p[0]))&&digits(clean(p[1]))&&Number(clean(p[0]))>=1&&Number(clean(p[0]))<=Number(clean(p[1]))&&Number(clean(p[1]))<=1000;}function pointLine(item){return item.bounds.left>=g.left+(g.right-g.left)*0.7&&pointsNear(clean(item.text));}for(var ci=0;ci<s.compactHeaderLines.length;ci++){var line=s.compactHeaderLines[ci];if(pageLine(line))cp.push(line);if(pointLine(line))pp.push(line);}for(var ci=0;ci<s.lines.length;ci++){if(pageLine(s.lines[ci]))fp++;if(pointLine(s.lines[ci]))fc++;}s.lines=s.lines.slice();if(!fp&&cp.length===1)s.lines.push(cp[0]);if(!fc&&pp.length===1)s.lines.push(pp[0]);s.compactHeaderLines=null;}s.names=[];s.skillParts=[];s.nameParts=[];s.pointsFound=[];s.pages=[];s.allPages=[];s.ranks=[];s.categories=[];s.selectorRaw=[];s.selectorOverflow=false;s.scanIndex=0;return act('wait','headersScan',0);
}
if(s.step==='headersScan'){
    var names=s.names,points=s.pointsFound,pages=s.pages,ranks=s.ranks,categories=s.categories,lines=s.lines,end=Math.min(lines.length,s.scanIndex+8);
    for (var i = s.scanIndex; i < end; i++) {
        var text = clean(lines[i].text), box = lines[i].bounds;
        if ((text.slice(-4) === 'name' && skill(text.slice(0, -4))) || (text.slice(-3) === 'nam' && skill(text.slice(0, -3)))) names.push(box);
        if (skill(text)) s.skillParts.push(box);if(text==='name')s.nameParts.push(box);
        if ((text.slice(0, 6) === 'points' && text.length <= 7) || (s.headerFallback && s.gridRect && box.left>=s.gridRect.left+(s.gridRect.right-s.gridRect.left)*0.7 && pointsNear(text))) points.push(box);
        if (text === 'rank') ranks.push(box);
        if (text === 'allcategories') categories.push(box);
        if(text&&s.gridRect&&box.left>=s.gridRect.left&&box.right<=s.gridRect.left+(s.gridRect.right-s.gridRect.left)*0.3){if(s.selectorRaw.length<64)s.selectorRaw.push({text:text,bounds:box});else s.selectorOverflow=true;}
        var parts = String(lines[i].text).split('/');
        if (parts.length === 2 && digits(clean(parts[0])) && Number(clean(parts[0])) >= 1 && digits(clean(parts[1])) && Number(clean(parts[1])) >= 1 && Number(clean(parts[0])) <= Number(clean(parts[1]))) { s.allPages.push({bounds:box,total:Number(clean(parts[1]))}); if(Number(clean(parts[1]))<=1000)pages.push(box); }
    }
    s.scanIndex=end;if(end<lines.length)return act('wait','headersScan',0);s.pairI=0;s.pairJ=0;return act('wait','headersPairs',0);
}
if(s.step==='headersPairs'){
    var names=s.names,points=s.pointsFound,pages=s.pages,ranks=s.ranks,categories=s.categories,lines=s.lines,processed=0;
    while(s.pairI<s.skillParts.length&&s.nameParts.length&&processed<20){var a=s.skillParts[s.pairI],b=s.nameParts[s.pairJ];if(Math.abs(middle(a)-middle(b))<8&&b.left>=a.right&&b.left-a.right<30)names.push({left:a.left,top:a.top,right:b.right,bottom:Math.max(a.bottom,b.bottom)});s.pairJ++;if(s.pairJ>=s.nameParts.length){s.pairJ=0;s.pairI++;}processed++;}
    if(s.pairI<s.skillParts.length&&s.nameParts.length)return act('wait','headersPairs',0);
    var categoryHeader=names.length===1?names[0]:ranks.length===1?ranks[0]:null;if(categoryHeader&&points.length===1&&s.gridRect){var candidates=[],g=s.gridRect;for(var q=0;q<s.allPages.length&&candidates.length<2;q++){var pg=s.allPages[q],pb=pg.bounds;if(pb.left>=g.left+(g.right-g.left)*0.7&&pb.bottom<points[0].top)candidates.push(pg);}if(candidates.length===1){s.categoryPage=candidates[0];s.categoryHeaderTop=categoryHeader.top;s.categoryIndex=0;s.selectorParts=[];return act('wait','categoryScan',0);}}
    s.step='headersFinalize';
}
if(s.step==='categoryScan'){
    var lines=s.selectorRaw,pg=s.categoryPage,end=Math.min(lines.length,s.categoryIndex+8);for(var k=s.categoryIndex;k<end;k++){var b=lines[k].bounds,t=lines[k].text;if(b.bottom<s.categoryHeaderTop&&Math.abs(middle(b)-middle(pg.bounds))<=15&&s.selectorParts.length<9)s.selectorParts.push({text:t,left:b.left,bounds:b});}s.categoryIndex=end;if(end<lines.length)return act('wait','categoryScan',0);
    if(s.selectorOverflow||!s.selectorParts.length||s.selectorParts.length>8){if(!s.headerFallback)return act('ocr','headersFallback',{region:s.headerWideRegion,engine:'tesseract'});throw new Error('Could not verify All Categories. Select All Categories in the game before scanning.');}s.selectorParts.sort(function(a,b){return a.left-b.left;});var selector='';for(var k=0;k<s.selectorParts.length;k++)selector+=s.selectorParts[k].text;if(selector.length>60||selector.length<2)throw new Error('Could not verify All Categories. Select All Categories in the game before scanning.');var maybeAll='allcategories'.indexOf(selector)===0||'allcategories'.slice(-selector.length)===selector||categoryNearAll(selector);if(maybeAll&&selector.length<8)throw new Error('Could not verify All Categories. Select All Categories in the game before scanning.');if(!maybeAll){if(!s.window||!s.visualButtons||s.categorySelectionAttempts)throw new Error('Select All Categories in the game before scanning.');s.categorySelectionAttempts=1;s.selectorBounds=s.selectorParts[0].bounds;s.categoryTarget={x:Math.floor((s.selectorBounds.left+s.selectorBounds.right)/2),y:Math.floor((s.selectorBounds.top+s.selectorBounds.bottom)/2)};return act('sample','categorySelectorProof',{region:{left:s.categoryTarget.x-2,top:s.categoryTarget.y-2,right:s.categoryTarget.x+3,bottom:s.categoryTarget.y+3},stride:1});}
    s.categoryChecked=true;s.step='headersFinalize';
}
if(s.step==='categorySelectorProof'||s.step==='categoryOptionProof'){var g=s.gridRect,p=s.categoryTarget;return act('click',s.step==='categorySelectorProof'?'categoryOpened':'categorySelected',{point:p,proofRegion:{left:p.x-2,top:p.y-2,right:p.x+3,bottom:p.y+3},proof:r.rgb,forbidden:{left:g.left+1,top:g.top+1,right:g.left+3,bottom:g.top+3},reference:g,anchor:s.gridAnchor||s.visualButtons.right,safetyRegion:g});}
if(s.step==='categoryOpened'){if(!r||!r.ok)throw new Error('Could not open category selector');return act('wait','categoryMenuWait',800);}
if(s.step==='categoryMenuWait')return act('step','categoryMenuCapture',{label:'Selecting All Categories',freshFrame:true});
if(s.step==='categoryMenuCapture'){var g=s.gridRect;return act('ocr','categoryMenu',{region:{left:g.left,top:s.selectorBounds.bottom,right:g.left+Math.ceil((g.right-g.left)*0.4),bottom:g.bottom}});}
if(s.step==='categoryMenu'){var matches=[],items=r&&r.lines||[];for(var i=0;i<items.length;i++){var b=items[i].bounds;if(clean(items[i].text)==='allcategories'&&b.top>=s.selectorBounds.bottom&&b.left>=s.gridRect.left&&b.right<=s.gridRect.left+(s.gridRect.right-s.gridRect.left)*0.4)matches.push(b);}if(matches.length!==1)throw new Error('Could not uniquely identify All Categories in the selector');var b=matches[0];s.categoryTarget={x:Math.floor((b.left+b.right)/2),y:Math.floor((b.top+b.bottom)/2)};return act('sample','categoryOptionProof',{region:{left:s.categoryTarget.x-2,top:s.categoryTarget.y-2,right:s.categoryTarget.x+3,bottom:s.categoryTarget.y+3},stride:1});}
if(s.step==='categorySelected'){if(!r||!r.ok)throw new Error('Could not select All Categories');return act('wait','categoryVerifyWait',800);}
if(s.step==='categoryVerifyWait')return act('step','categoryVerifyCapture',{label:'Verifying All Categories',freshFrame:true});
if(s.step==='categoryVerifyCapture'){s.headerWide=false;s.pageProbe=false;s.pointProbe=false;return act('ocr','headers',{region:s.headerRegion});}
if(s.step==='headersFinalize'&&!s.headerDiagnosticReady){s.headerDiagnosticReady=true;return act('wait','headersDiagnostic',0);}
if(s.step==='headersDiagnostic')s.step='headersFinalize';
if(s.step==='headersFinalize'){
    var names=s.names,points=s.pointsFound,pages=s.pages,ranks=s.ranks,categories=s.categories;
    if (s.headerFallback && names.length === 0 && categories.length === 1 && ranks.length === 1 && points.length === 1 && pages.length === 1) {
        var category=categories[0],rank=ranks[0],page=pages[0];
        if(category.left<rank.left && category.bottom<rank.top && Math.abs(middle(category)-middle(page))<=15 && Math.abs(middle(rank)-middle(points[0]))<=15) names.push({left:category.left,top:rank.top,right:Math.min(category.right,rank.left-1),bottom:rank.bottom});
    }
    if (names.length !== 1 || points.length !== 1 || pages.length !== 1 || names[0].left >= points[0].left || Math.abs(middle(names[0]) - middle(points[0])) > 15 || pages[0].bottom >= points[0].top) {
        if(!s.headerFallback&&!s.headerWide&&!s.pageProbe&&pages.length===0&&names.length===1&&points.length===1){s.pageProbe=true;s.step='headersPage';return {action:'ocr',state:s,args:{region:s.pageRegion},recover:true};}
        if(!s.headerFallback&&!s.headerWide){s.headerWide=true;return act('ocr','headersWide',{region:s.headerWideRegion});}
        if(!s.headerFallback&&!s.pointProbe&&names.length===1&&points.length===0&&pages.length===1&&s.gridRect){var nh=names[0],height=nh.bottom-nh.top,g=s.gridRect;s.pointProbe=true;s.probeHeaderLines=s.lines;s.step='headersPointProbe';return {action:'ocr',state:s,args:{region:{left:g.left+Math.floor((g.right-g.left)*0.7),top:Math.max(g.top,nh.top-2*height),right:g.right,bottom:Math.min(g.bottom,nh.bottom+2*height)}},recover:true};}
        if (!s.headerFallback) return act('ocr', 'headersFallback', { region: s.headerWideRegion, engine: 'tesseract' });
        throw new Error('Could not uniquely identify grid headers and page');
    }
    if(!s.categoryChecked){if(!s.headerFallback)return act('ocr','headersFallback',{region:s.headerWideRegion,engine:'tesseract'});throw new Error('Could not verify All Categories. Select All Categories in the game before scanning.');}
    s.name = names[0]; s.points = points[0]; s.page = pages[0];s.rowPoints=[];s.scanIndex=0;
    s.rank = ranks.length === 1 && ranks[0].left > s.name.right && ranks[0].right < s.points.left && Math.abs(middle(ranks[0]) - middle(s.name)) <= 15 ? ranks[0] : null;
    return act('wait','pointRowsScan',0);
}
if(s.step==='pointRowsScan'){
    var lines=s.lines,ph=s.points.bottom-s.points.top,end=Math.min(lines.length,s.scanIndex+12);
    for(var i=s.scanIndex;i<end;i++){var b=lines[i].bounds;if(b.top<=s.points.bottom||b.left<s.points.left-5*ph||b.right>s.points.right+6*ph)continue;var t=String(lines[i].text).trim(),numeric=true,count=0;for(var j=0;j<t.length;j++){var c=t.charAt(j);if(c>='0'&&c<='9')count++;else if(c!=='.'&&c!==','&&c!==' ')numeric=false;}if(numeric&&count>=2)s.rowPoints.push(b);}
    s.scanIndex=end;if(end<lines.length)return act('wait','pointRowsScan',0);s.lines=null;
    return {done:true,result:{window:s.window,rectangle:s.gridRect,nameHeader:s.name,rankHeader:s.rank,pointsHeader:s.points,pageIndicator:s.page,totalPages:s.categoryPage.total,buttons:s.visualButtons,mode:s.mode,anchor:s.gridAnchor}};
}
if (s.step === 'buttons') {
    if (!r || !r.components) throw new Error('Could not read extraction controls');
    var candidates = [], items = [], raw = r.components;
    for (var i = 0; i < raw.length; i++) { var box=raw[i].bounds,w=box.right-box.left,h=box.bottom-box.top;if(w>=8&&h>=8&&w<=60&&h<=60&&raw[i].pixels>=30)items.push(raw[i]); }
    for (var i = 0; i < items.length; i++) { var a = items[i].bounds, aw = a.right-a.left, ah = a.bottom-a.top;
        for (var j = 0; j < items.length; j++) { var b = items[j].bounds, bw = b.right-b.left, bh = b.bottom-b.top; if (b.left <= a.right) continue;
            if (b.left-a.right > 30 || Math.abs(middle(a)-middle(b)) > 6 || Math.abs(aw-bw) > 8 || Math.abs(ah-bh) > 8) continue;
            candidates.push({ left: a, right: b });
        }
    }
    if(candidates.length>1&&s.rowPoints&&s.rowPoints.length>=2){var near=[];for(var i=0;i<candidates.length;i++){var c=candidates[i],h=c.right.bottom-c.right.top;for(var j=0;j<s.rowPoints.length;j++){var gap=c.right.top-s.rowPoints[j].bottom;if(gap>=0&&gap<=6*h){near.push(c);break;}}}candidates=near;}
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
    s.clicks = 0; return act('increment', 'incremented');
}
if (s.step === 'incremented') { s.clicks++; return s.clicks < 10 ? act('increment', 'incremented') : act('readValue', 'value'); }
if (s.step === 'value') {
    if (!r || !digits(String(r.value))) throw new Error('Extraction value is unreadable');
    s.maximum = r.value; return act('closePanel', 'closed');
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
if(s.step==='hidden'){ s.window=r.window.bounds;if(!s.grid||!s.button)throw new Error('Grid rectangle is unavailable');s.step='panelRectangle';return {action:'rectangle',state:s,args:{region:s.window,anchor:s.button,reference:s.grid,rectangleMode:'overlapping'},recover:true}; }
if(s.step==='panelRectangle'){
 if(r&&r.rectangle){var q=r.rectangle,a=s.button,dx=4*(a.right-a.left),dy=4*(a.bottom-a.top);if(q.left>a.right+dx||q.right<a.left-dx||q.top>a.bottom+dy||q.bottom<a.top-dy)r={error:'could not uniquely identify extraction panel near button'};}
 if(!r||!r.rectangle){var error=String(r&&r.error||'');if(error.indexOf('uniquely identify extraction panel')<0&&error.indexOf('too many possible extraction')<0)throw new Error('Extraction panel rectangle is unclear');return boundedPanelLabels();}
 s.panelRegion=r.rectangle;if(s.panelRegion.left===s.window.left&&s.panelRegion.top===s.window.top&&s.panelRegion.right===s.window.right&&s.panelRegion.bottom===s.window.bottom)throw new Error('Extraction panel rectangle is unclear');return act('ocr','labels',{region:s.panelRegion});
}
function boundedPanelLabels(){s.panelSearchAmbiguous=true;var bw=s.button.right-s.button.left,bh=s.button.bottom-s.button.top;s.panelRegion=s.recovery?{left:Math.max(s.window.left,s.button.left-24*bw),top:Math.max(s.window.top,s.button.top-4*bh),right:Math.min(s.window.right,s.button.right+4*bw),bottom:Math.min(s.window.bottom,s.button.bottom+20*bh)}:{left:Math.max(s.window.left,s.button.left-16*bw),top:Math.max(s.window.top,s.button.top-20*bh),right:Math.min(s.window.right,s.button.right+24*bw),bottom:Math.min(s.window.bottom,s.button.bottom+10*bh)};if(s.panelRegion.left===s.window.left&&s.panelRegion.top===s.window.top&&s.panelRegion.right===s.window.right&&s.panelRegion.bottom===s.window.bottom)throw new Error('Extraction panel search area is unclear');return act('ocr','labels',{region:s.panelRegion});}
if(s.step==='labels'||s.step==='labelsFallback'||s.step==='labelsNarrow') {
  var headings=[], confirms=[], crosses=[], lines=(r.lines||[]).slice();
  if(s.step==='labelsNarrow'&&s.narrowHeading){var hasHeading=false;for(var ni=0;ni<lines.length;ni++)if(clean(lines[ni].text)==='extractskill')hasHeading=true;if(!hasHeading)lines.push(s.narrowHeading);}
  s.labelLines=(s.labelLines||[]).concat(lines||[]);
  for(var i=0;i<lines.length;i++){ var x=clean(lines[i].text), b=lines[i].bounds; if(x==='extractskill') headings.push(b); if(x==='confirm') confirms.push(b); if(x==='x') crosses.push(b); }
  if(headings.length)s.sawPanelHeading=true;if(confirms.length)s.sawConfirm=true;
  if(confirms.length!==1) {
   if(headings.length===1)s.sawPanelHeading=true;
   if(s.step==='labels')return act('ocr','labelsFallback',{region:s.panelRegion,engine:'tesseract'});
   if(s.step==='labelsFallback'&&s.panelSearchAmbiguous&&headings.length===1&&!s.narrowLabelsTried){var anchor=headings[0],height=anchor.bottom-anchor.top,left=Math.max(s.panelRegion.left,anchor.left-6*height),top=Math.max(s.panelRegion.top,anchor.top-2*height);if(height>0&&left> s.panelRegion.left&&left<s.panelRegion.right&&top<s.panelRegion.bottom){s.narrowLabelsTried=true;s.narrowHeading={text:'EXTRACT SKILL',bounds:anchor};return act('ocr','labelsNarrow',{region:{left:left,top:top,right:s.panelRegion.right,bottom:s.panelRegion.bottom},engine:'tesseract'});}}
   if(!s.panelSearchAmbiguous&&!s.sawPanelHeading&&!s.sawConfirm)return boundedPanelLabels();
   if(!s.recovery){
    if(!s.loadingStarted)s.loadingStarted=typeof workflowNow==='number'?workflowNow:0;
    s.loadingRetries=(s.loadingRetries||0)+1;
    if(s.loadingRetries<=10&&(!s.loadingStarted||typeof workflowNow!=='number'||workflowNow-s.loadingStarted<5000))return act('wait','loadingWait',200);
    if(s.sawPanelHeading)throw new Error('Extraction panel did not finish loading');
   }
   throw new Error('Confirm label is unclear');
  }
  var pairs=[];
  for(var i=0;i<headings.length;i++) for(var j=0;j<crosses.length;j++) if(crosses[j].left>headings[i].right && Math.abs(cy(crosses[j])-cy(headings[i]))<15 && headings[i].bottom<confirms[0].top && crosses[j].right>confirms[0].right) pairs.push({heading:headings[i],cross:crosses[j]});
  if(!pairs.length) {
   if(s.step==='labels')return act('ocr','labelsFallback',{region:s.panelRegion,engine:'tesseract'});
   var heading=null;for(var k=0;k<headings.length;k++)if(headings[k].bottom<confirms[0].top&&(!heading||headings[k].top>heading.top))heading=headings[k];
   if(!heading)throw new Error('Panel heading and close control are unclear');
   s.heading=heading;s.confirm=confirms[0];var h=s.heading.bottom-s.heading.top;
   return act('components','closeComponents',{region:{left:Math.max(s.window.left,s.confirm.right-2),top:Math.max(s.window.top,s.heading.top-3),right:s.panelRegion.right,bottom:Math.min(s.window.bottom,s.heading.bottom+3)},colorFilter:{minRed:90,minGreen:90,minBlue:90}});
  }
  if(s.recovery){var matching=[];for(var i=0;i<pairs.length;i++)if(Math.abs((pairs[i].cross.left+pairs[i].cross.right)-(s.button.left+s.button.right))<=20&&Math.abs((pairs[i].cross.top+pairs[i].cross.bottom)-(s.button.top+s.button.bottom))<=20)matching.push(pairs[i]);if(!matching.length){if(s.step==='labels')return act('ocr','labelsFallback',{region:s.panelRegion,engine:'tesseract'});throw new Error('Panel close control does not match candidate');}if(matching.length>1)throw new Error('Panel heading is ambiguous');pairs=matching;}
  var best=pairs[0];for(var i=1;i<pairs.length;i++)if(pairs[i].heading.top>best.heading.top)best=pairs[i];
  s.heading=best.heading;s.close=best.cross;s.confirm=confirms[0];return panelEdges();
}
if(s.step==='loadingWait')return act('step','loadingCapture',{label:'Waiting for extraction panel',freshFrame:true});
if(s.step==='loadingCapture')return act('ocr','labels',{region:s.panelRegion});
if(s.step==='closeComponents'){
 var candidates=[];for(var i=0;i<(r.components||[]).length;i++){var c=r.components[i],b=c.bounds,w=b.right-b.left,h=b.bottom-b.top;if(b.right>s.confirm.right&&w>=4&&w<=16&&h>=5&&h<=18&&c.pixels>=8&&Math.abs(cy(b)-cy(s.heading))<=6)candidates.push(b);}
 if(candidates.length!==1)throw new Error('Panel heading and close control are unclear');
 s.close=candidates[0];if(s.recovery&&(Math.abs((s.close.left+s.close.right)-(s.button.left+s.button.right))>20||Math.abs((s.close.top+s.close.bottom)-(s.button.top+s.button.bottom))>20))throw new Error('Panel close control does not match candidate');return panelEdges();
}
function panelEdges(){
 s.search={left:Math.max(s.window.left,s.heading.left-40),top:Math.max(s.heading.bottom,s.confirm.top-10*(s.confirm.bottom-s.confirm.top)),right:Math.min(s.window.right,s.close.right),bottom:s.confirm.top-10};
 var h=s.confirm.bottom-s.confirm.top;
 s.edgeTop=Math.max(s.window.top,s.heading.bottom+3*h);
 return act('edges','leftEdge',{region:{left:Math.max(s.window.left,s.heading.left-8*h),top:s.edgeTop,right:s.heading.left+3,bottom:s.confirm.bottom},axis:'vertical',threshold:15,coverage:90,offset:2});
}
if(s.step==='leftEdge'||s.step==='leftEdgeWeak'){
 if(!r.edges || !r.edges.length){if(s.step==='leftEdge'){var h=s.confirm.bottom-s.confirm.top;return act('edges','leftEdgeWeak',{region:{left:Math.max(s.window.left,s.heading.left-8*h),top:s.edgeTop,right:s.heading.left+3,bottom:s.confirm.bottom},axis:'vertical',threshold:6,coverage:90,offset:2});}throw new Error('Panel left border is unclear');}
 s.left=r.edges[0].position;for(var i=1;i<r.edges.length;i++)if(r.edges[i].position<s.left)s.left=r.edges[i].position; s.left+=2;
 var h=s.confirm.bottom-s.confirm.top;
 return act('edges','rightEdge',{region:{left:s.confirm.right-3,top:s.edgeTop,right:Math.min(s.window.right,s.confirm.right+8*h),bottom:s.confirm.bottom},axis:'vertical',threshold:15,coverage:90,offset:2});
}
if(s.step==='rightEdge'||s.step==='rightEdgeWeak'){
 var edgeHeight=s.confirm.bottom-s.confirm.top,nearRight=[];for(var i=0;i<(r.edges||[]).length;i++){var pos=r.edges[i].position;if(pos>s.close.right&&pos<=s.close.right+4*edgeHeight&&pos>s.confirm.right)nearRight.push(pos);}
 if(!nearRight.length){if(s.step==='rightEdge'){var h=s.confirm.bottom-s.confirm.top;return act('edges','rightEdgeWeak',{region:{left:s.confirm.right-3,top:s.edgeTop,right:Math.min(s.window.right,s.close.right+4*h),bottom:s.confirm.bottom},axis:'vertical',threshold:6,coverage:90,offset:2});}throw new Error('Panel right border is unclear');}
 s.right=nearRight[0];for(var i=1;i<nearRight.length;i++)if(nearRight[i]>s.right)s.right=nearRight[i];s.right-=1;
 var h=s.confirm.bottom-s.confirm.top;
 return act('edges','bottomEdge',{region:{left:s.left,top:s.confirm.bottom,right:s.right,bottom:Math.min(s.window.bottom,s.confirm.bottom+8*h)},axis:'horizontal',threshold:15,coverage:90,offset:2});
}
if(s.step==='bottomEdge'||s.step==='bottomEdgeWeak'||s.step==='bottomEdgeNarrow'){
 if(!r.edges||!r.edges.length){var h=s.confirm.bottom-s.confirm.top;if(s.step==='bottomEdge')return act('edges','bottomEdgeWeak',{region:{left:s.left,top:s.confirm.bottom,right:s.right,bottom:Math.min(s.window.bottom,s.confirm.bottom+8*h)},axis:'horizontal',threshold:6,coverage:90,offset:2});if(s.step==='bottomEdgeWeak')return act('edges','bottomEdgeNarrow',{region:{left:s.left,top:s.confirm.bottom,right:s.left+Math.floor((s.right-s.left)*0.7),bottom:Math.min(s.window.bottom,s.confirm.bottom+8*h)},axis:'horizontal',threshold:6,coverage:90,offset:2});throw new Error('Panel bottom border is unclear');}
 s.bottom=r.edges[0].position;for(var i=1;i<r.edges.length;i++)if(r.edges[i].position>s.bottom)s.bottom=r.edges[i].position; s.bottom-=1;
 var h=s.confirm.bottom-s.confirm.top;
 var margin=Math.max(4,Math.ceil(h*0.8));s.forbidden={left:Math.max(s.window.left,s.left-margin),top:Math.max(s.window.top,s.confirm.top-3*h-margin),right:Math.min(s.window.right,s.right+margin),bottom:Math.min(s.window.bottom,s.bottom+margin)};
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
 var arrowComponents=raw.concat(green);for(var i=0;i<arrowComponents.length;i++){var z=arrowComponents[i].bounds,w=z.right-z.left,h=z.bottom-z.top;if(!hasGreen&&z.top<controlTop)continue;
  if(w>=4&&h>=3&&w>=h&&w<=h*4&&arrowComponents[i].pixels>=5){
   var near=false;for(var j=0;j<digits.length;j++){var d=digits[j].bounds;if(Math.abs(cx(z)-cx(d))<=40&&Math.abs(cy(z)-cy(d))<=80){near=true;break;}}
   if(!hasGreen||near)arrows.push(arrowComponents[i]);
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
 var verifiedPairs=pairs.slice();for(var ai=0;ai<arrows.length;ai++){var au=arrows[ai].bounds;for(var aj=0;aj<arrows.length;aj++){var ad=arrows[aj].bounds;if(ad.top-au.bottom<15||ad.top-au.bottom>80||Math.abs(cx(au)-cx(ad))>3)continue;var duplicate=false;for(var pi=0;pi<pairs.length;pi++)if(Math.abs(cx(pairs[pi].up)-cx(au))<=3)duplicate=true;if(duplicate)continue;for(var vi=0;vi<verifiedPairs.length;vi++){var known=verifiedPairs[vi],dx=cx(au)-cx(known.up);if(dx>=-7||dx< -40||Math.abs(cy(au)-cy(known.up))>5||Math.abs(cy(ad)-cy(known.down))>5)continue;var kd=known.digit,inferred={left:Math.round(kd.left+dx),right:Math.round(kd.right+dx),top:kd.top,bottom:kd.bottom};pairs.push({up:au,down:ad,digit:inferred});break;}}}
 if(pairs.length>8)throw new Error('Digit controls are ambiguous');
 pairs.sort(function(a,b){return a.up.left-b.up.left;});
 for(var i=1;i<pairs.length;i++)if(Math.abs(cy(pairs[i].up)-cy(pairs[0].up))>5||Math.abs(cy(pairs[i].down)-cy(pairs[0].down))>5||pairs[i].up.left-pairs[i-1].up.right>30)throw new Error('Digit controls are ambiguous');
 var value={left:pairs[0].digit.left-3,top:pairs[0].digit.top-2,right:pairs[pairs.length-1].digit.right+3,bottom:pairs[0].digit.bottom+2};
 if(pairs[0].up.bottom>=s.forbidden.top)throw new Error('Increment overlaps confirmation area');
 return {done:true,result:{rectangle:s.panelRegion,heading:s.heading,close:s.close,confirm:s.confirm,forbidden:s.forbidden,search:s.search,increment:{x:Math.floor(cx(pairs[0].up)),y:Math.floor(cy(pairs[0].up))},value:value,pairs:pairs,labelLines:s.labelLines||[]}};
}
throw new Error('Unknown panel detection step');
`;

/** Layout-side inference of visible row positions from generic OCR results. */
export const SKILL_ROW_DETECTION_WORKFLOW = String.raw`
var s=workflowState||{}, r=workflowResult;
function act(name,next,args){s.step=next;return {action:name,args:args,state:s};}
function center(b){return (b.top+b.bottom)/2;}
function numberText(value){value=String(value).trim(); if(!value)return false;var dot=0, digits=0;for(var i=0;i<value.length;i++){var c=value.charAt(i);if(c>='0'&&c<='9'){digits++;continue;}if(c===','||c===' ')continue;if(c==='.'&&dot++===0)continue;return false;}return digits>0;}
if(!s.step){if(!s.grid||!s.grid.window)throw new Error('Grid is unavailable');var g=s.grid;var bh=g.buttons.right.bottom-g.buttons.right.top;if(g.mode==='skills'){var box=g.rectangle;if(!box)throw new Error('Skill grid rectangle is unavailable');s.dividerRegion={left:box.left+2*bh,top:Math.max(g.nameHeader.bottom+3*bh,box.top+Math.floor((box.bottom-box.top)*0.40)),right:box.right-2*bh,bottom:box.bottom-4*bh};if(s.dividerRegion.right<=s.dividerRegion.left||s.dividerRegion.bottom<=s.dividerRegion.top)throw new Error('Skill detail panel divider is unclear');return act('edges','normalFooter',{region:s.dividerRegion,axis:'horizontal',threshold:8,coverage:70,offset:2});}s.footer=g.buttons.right.top-2*bh;return act('ocr','rows',{region:{left:Math.max(g.window.left,g.pointsHeader.left-3*bh),top:g.nameHeader.bottom,right:Math.min(g.window.right,g.pointsHeader.right+bh),bottom:s.footer}});}
if(s.step==='normalFooter'){var edges=r&&r.edges||[],footer=null;for(var i=0;i<edges.length;i++){var pos=edges[i].position;if(typeof pos==='number'&&pos>s.dividerRegion.top&&pos<s.dividerRegion.bottom&&(footer===null||pos>footer))footer=pos;}if(footer===null)throw new Error('Skill detail panel divider is unclear');s.footer=footer;var g=s.grid,bh=g.buttons.right.bottom-g.buttons.right.top;return act('ocr','rows',{region:{left:Math.max(g.window.left,g.pointsHeader.left-3*bh),top:g.nameHeader.bottom,right:Math.min(g.window.right,g.pointsHeader.right+bh),bottom:footer}});}
if(s.step==='rows'||s.step==='fallback'){
 var g=s.grid, points=[], lines=r.lines||[],bh=g.buttons.right.bottom-g.buttons.right.top,footer=typeof s.footer==='number'?s.footer:g.buttons.right.top-2*bh;
 for(var j=0;j<lines.length;j++){var dialog=lines[j],db=dialog.bounds;if(String(dialog.text).trim().toLowerCase()==='ok'&&db.left>=g.pointsHeader.left-3*bh&&db.right<=g.pointsHeader.right+bh&&db.top>=g.nameHeader.bottom&&db.bottom<footer)throw new Error('A dialog covers the skill grid. Dismiss it and try again');}
 for(var i=0;i<lines.length;i++){var b=lines[i].bounds;if(b.left>=g.pointsHeader.left-3*bh&&b.right<=g.pointsHeader.right+bh&&b.top>=g.nameHeader.bottom&&b.bottom<footer&&numberText(lines[i].text))points.push(center(b));}
 points.sort(function(a,b){return a-b;});
 var gaps=[];for(var i=1;i<points.length;i++){var gap=points[i]-points[i-1];if(gap>=20&&gap<=100)gaps.push(gap);}
 if(gaps.length<2){if(s.step==='rows'){var area={left:g.nameHeader.left,top:g.nameHeader.bottom,right:Math.min(g.window.right,g.pointsHeader.right+bh),bottom:footer};return act('ocr','fallback',{region:area,engine:'tesseract'});}throw new Error('Could not establish skill row spacing');}
 gaps.sort(function(a,b){return a-b;});var height=Math.round(gaps[Math.floor(gaps.length/2)]);
 for(var i=0;i<gaps.length;i++)if(Math.abs(gaps[i]-height)>height*0.2)throw new Error('Ambiguous skill row spacing');
 var top=g.nameHeader.bottom+Math.round(height*0.2), first=points[0];
 while(first-height>=top-height/2)first-=height;
 while(first-height/2<top-height*0.2)first+=height;
 var left=Math.round(g.nameHeader.left+height*0.9),right=g.rankHeader?g.rankHeader.left-4:Math.round(g.nameHeader.left+(g.pointsHeader.left-g.nameHeader.left)*0.235);
 if(right<=left||footer<=top)throw new Error('Invalid skill row columns');
 var rows=[];
 for(var y=first;y+height/2<=footer+2;y+=height){var t=Math.round(y-height/2)+2, b=Math.round(y+height/2)-2;rows.push({position:{x:Math.round((left+right)/2),y:Math.round(y)},nameRegion:{left:left,top:t,right:right,bottom:b},pointsRegion:{left:g.pointsHeader.left-3*bh,top:t,right:Math.min(g.window.right,g.pointsHeader.right+bh),bottom:b}});}
 if(rows.length<2||rows.length>50)throw new Error('Invalid number of skill rows');
 return {done:true,result:{rows:rows,rowHeight:height,top:top,bottom:footer,pointLines:lines}};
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
 var tolerance=Math.max(3,Math.ceil((b.right-b.left)/2));
 return {done:true,result:{track:track,thumb:b,atTop:b.top-track.top<=tolerance+1,atBottom:track.bottom-b.bottom<=Math.max(tolerance,Math.floor((b.right-b.left)/2)+1),point:{x:Math.round((s.grid.nameHeader.right+s.grid.pointsHeader.left)/2),y:Math.round((s.rows.top+s.rows.bottom)/2)}}};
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
 for(;s.i<end;s.i+=4){var at=s.i,pixel=s.i/4,x=pixel%s.referenceWidth,y=Math.floor(pixel/s.referenceWidth),b;if(s.inset){var fx=1+(x+0.5)*(s.width-2)/s.referenceWidth-0.5,fy=1+(y+0.5)*(s.height-2)/s.referenceWidth-0.5,x0=Math.floor(fx),y0=Math.floor(fy),dx=fx-x0,dy=fy-y0;var p00=brightness(s.current,4*(y0*s.width+x0)),p10=brightness(s.current,4*(y0*s.width+x0+1)),p01=brightness(s.current,4*((y0+1)*s.width+x0)),p11=brightness(s.current,4*((y0+1)*s.width+x0+1));b=p00*(1-dx)*(1-dy)+p10*dx*(1-dy)+p01*(1-dx)*dy+p11*dx*dy;}else{if(s.scaled)at=4*(Math.floor((y+0.5)*s.height/s.referenceWidth)*s.width+Math.floor((x+0.5)*s.width/s.referenceWidth));b=brightness(s.current,at);}var a=brightness(s.reference,s.i);s.sa+=a;s.sb+=b;s.aa+=a*a;s.bb+=b*b;s.ab+=a*b;s.n++;}
 if(s.i<s.reference.length)return act('wait','batch',0);
 var n=s.n,va=n*s.aa-s.sa*s.sa,vb=n*s.bb-s.sb*s.sb,ratio=s.sb/s.sa,unclear=s.sa/n<70||va<=0||vb<=0||(n*s.ab-s.sa*s.sb)/Math.sqrt(va*vb)<0.90||(ratio>0.70&&(ratio<0.85||ratio>1.20));
 if(unclear&&!s.inset&&s.width>=10&&s.height>=10){s.inset=true;s.i=0;s.sa=0;s.sb=0;s.aa=0;s.bb=0;s.ab=0;s.n=0;return act('wait','batch',0);}if(unclear)throw new Error('Extraction button state is unclear');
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
function cleanBatch(value){value=String(value).toLowerCase();var out='';for(var i=0;i<value.length;i++){var c=value.charAt(i);if((c>='a'&&c<='z')||(c>='0'&&c<='9'))out+=c;}return out;}
function batchName(row,lines,catalog){var area=row.nameRegion,items=[];for(var i=0;i<(lines||[]).length;i++){var b=lines[i].bounds;if(!b||b.left<area.left||b.right>area.right||b.top<area.top||b.bottom>area.bottom||b.right<=b.left||b.bottom<=b.top)continue;items.push(lines[i]);}items.sort(function(a,b){return a.bounds.left-b.bounds.left;});for(var i=1;i<items.length;i++)if(items[i].bounds.left<items[i-1].bounds.right)return '';var text=cleanBatch(textLines(items)),name='';if(!text)return '';for(var i=0;i<catalog.length;i++)if(catalog[i].normalized===text){if(name)return '';name=catalog[i].name;}return name;}
function validPoints(x){var p=String(x).split('.');if(p.length>2||(p.length===2&&!digits(p[1])))return false;var g=p[0].split(',');if(!digits(g[0])||(g.length>1&&g[0].length>3))return false;for(var i=1;i<g.length;i++)if(g[i].length!==3||!digits(g[i]))return false;return true;}
function columnPoint(row,lines){
 var area=row.pointsRegion,found='';for(var i=0;i<(lines||[]).length;i++){var item=lines[i],b=item.bounds;if(!b||b.right<=area.left||b.left>=area.right||b.bottom<=area.top||b.top>=area.bottom)continue;
  if(b.left<area.left||b.right>area.right||b.top<area.top||b.bottom>area.bottom||found)return '';
  var value=String(item.text||'').split(' ').join('').trim();if(!validPoints(value))return '';
  var parts=value.split('.'),whole=parts[0].split(',').join('');if((whole.length>1&&whole.charAt(0)==='0')||parts.length!==2||parts[1].length!==2)return '';found=value;
 }return found;
}
function finishPoints(value){s.result.push({name:s.name,points:value,position:s.rows[s.index].position});s.index++;return act('wait','next',0);}
function verifyPoints(value){if(value.indexOf('1')<0&&value.indexOf('7')<0)return finishPoints(value);s.pointFirst=value;return act('ocr','pointsVerify',{region:s.rows[s.index].pointsRegion,numeric:true,engine:'rapid',scale:2,diagnostic:'numeric-verification',candidate:value});}
function canonicalPoints(value){return String(value||'').split(',').join('').split(' ').join('').trim();}
function readPoints(){if((s.seen||[]).indexOf(s.name)>=0){s.result.push({name:s.name,position:s.rows[s.index].position});s.index++;return act('wait','next',0);}var row=s.rows[s.index],prior=columnPoint(row,s.previousPoints);if(prior)return verifyPoints(prior);return act('ocr','points',{region:row.pointsRegion,numeric:true});}
if(!s.step){if(!s.rows||!s.catalog)throw new Error('Row geometry or name catalog is unavailable');s.index=0;s.result=[];s.step='next';}
if(s.step==='next'){
 if(s.index>=s.rows.length)return {done:true,result:s.result};
 var cached=batchName(s.rows[s.index],s.batch,s.catalog);if(cached){s.name=cached;return readPoints();}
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
 try{var result=nameMachine(s.nameState);if(!result.done){s.nameState=result.state;return {action:result.action,args:result.args,state:s};}s.name=result.result.name;return readPoints();}
 catch(e){if(!s.nameFallback){s.nameFallback=true;return act('ocr','nameFallback',{region:s.rows[s.index].nameRegion,engine:'tesseract'});}throw new Error('Skill name is unreadable on row '+(s.index+1));}
}
if(s.step==='points'){
 var value=String(r.text||'').trim();if(!validPoints(value))throw new Error('Skill points are unreadable on row '+(s.index+1));
 return verifyPoints(value);
}
if(s.step==='pointsVerify'){s.pointSecond=String(r.text||'').trim();if(validPoints(s.pointSecond)&&canonicalPoints(s.pointSecond)===canonicalPoints(s.pointFirst))return finishPoints(s.pointFirst);return act('ocr','pointsTie',{region:s.rows[s.index].pointsRegion,numeric:true,engine:'tesseract',scale:2,diagnostic:'numeric-verification',candidate:s.pointFirst+' / '+s.pointSecond});}
if(s.step==='pointsTie'){var third=String(r.text||'').trim();if(validPoints(third)){if(canonicalPoints(third)===canonicalPoints(s.pointFirst))return finishPoints(s.pointFirst);if(validPoints(s.pointSecond)&&canonicalPoints(third)===canonicalPoints(s.pointSecond))return finishPoints(s.pointSecond);}throw new Error('Skill points OCR disagreed: '+s.pointFirst+' / '+s.pointSecond+' / '+third);}
throw new Error('Unknown row reading step');
`;

/** Layout-side navigation target detection using generic color components. */
export const SKILL_PAGE_ARROW_WORKFLOW = String.raw`
var s=workflowState||{},r=workflowResult;
function act(name,next,args){s.step=next;return {action:name,args:args,state:s};}
if(!s.step){if(!s.grid)throw new Error('Grid geometry is unavailable');var g=s.grid,h=g.buttons.right.bottom-g.buttons.right.top,prev=s.direction==='previous';s.area={left:prev?Math.max(g.window.left,g.pageIndicator.left-3*h):g.pageIndicator.right+4,top:Math.max(g.window.top,g.pageIndicator.top-5),right:prev?g.pageIndicator.left-4:Math.min(g.window.right,g.pageIndicator.right+3*h),bottom:Math.min(g.window.bottom,g.pageIndicator.bottom+5)};return act('components','arrow',{region:s.area,colorFilter:{minRed:60,minGreen:60,minBlue:60}});}
if(s.step==='arrow'){var items=r.components||[],groups=[],matches=[];if(items.length>128)throw new Error('Page arrow candidates are ambiguous');for(var i=0;i<items.length;i++){var b=items[i].bounds,w=b.right-b.left,h=b.bottom-b.top;if(w>=1&&w<=12&&h>=1&&h<=16&&items[i].pixels>0&&b.left>s.area.left&&b.right<s.area.right&&b.top>=s.area.top&&b.bottom<=s.area.bottom)groups.push({bounds:b,pixels:items[i].pixels});}var changed=true;while(changed){changed=false;for(var i=0;i<groups.length&&!changed;i++)for(var j=i+1;j<groups.length;j++){var a=groups[i].bounds,b=groups[j].bounds,left=Math.min(a.left,b.left),top=Math.min(a.top,b.top),right=Math.max(a.right,b.right),bottom=Math.max(a.bottom,b.bottom);if(a.left<=b.right+1&&b.left<=a.right+1&&a.top<=b.bottom+1&&b.top<=a.bottom+1&&right-left<=12&&bottom-top<=16){groups[i]={bounds:{left:left,top:top,right:right,bottom:bottom},pixels:groups[i].pixels+groups[j].pixels};groups.splice(j,1);changed=true;break;}}}for(var i=0;i<groups.length;i++){var b=groups[i].bounds,w=b.right-b.left,h=b.bottom-b.top;if(w>=3&&h>=4&&h>=w&&groups[i].pixels>=5)matches.push(b);}if(matches.length===0&&!s.dimRetry){s.dimRetry=true;return act('components','arrow',{region:s.area,colorFilter:{minRed:50,minGreen:50,minBlue:50}});}if(matches.length!==1)throw new Error((s.direction==='previous'?'Previous':'Next')+'-page arrow is unclear');var b=matches[0];return {done:true,result:{point:{x:Math.floor((b.left+b.right)/2),y:Math.floor((b.top+b.bottom)/2)},bounds:b}};}
throw new Error('Unknown pagination step');
`;

/** Layout-owned skill scanning state machine. */
export const GENERIC_SKILL_SCAN_BODY = String.raw`
var s=workflowState||{},r=workflowResult;
function act(name,next,args){s.phase=next;if(name==='ocr'&&['panelTitle','panelNameFull','panelNameFullFallback'].indexOf(next)>=0&&args)args.diagnostic='panel-skill-name';var recover=name==='ocr'&&['verifyPage','verifyPageFallback','verifyPageThreshold','verifyPageDigit','verifyBack','verifyBackFallback','verifyBackThreshold','continuePage','continuePageFallback','continuePageThreshold','continuePageDigit'].indexOf(next)>=0;return {action:name,args:args,state:s,recover:recover};}
function clean(value){value=String(value).toLowerCase();var out='';for(var i=0;i<value.length;i++){var c=value.charAt(i);if((c>='a'&&c<='z')||(c>='0'&&c<='9'))out+=c;}return out;}
function dummy(){var w=s.grid.rectangle||s.window.bounds;return {left:w.left+1,top:w.top+1,right:w.left+3,bottom:w.top+3};}
function proof(point,forbidden,next,kind){s.target=point;s.forbidden=forbidden;s.afterInput=next;s.inputKind=kind||'click';s.resume=!!s.resumeAfterRecovery;s.resumeAfterRecovery=false;var label=next==='selected'?'Selecting '+s.row.name:next==='verifyClosed'||next==='recoverClosed'?'Closing extraction panel':next==='pageAdvanced'?'Changing page':next==='pageBackClicked'?'Returning to page 1':next==='scrolled'||next==='captureScrolled'?'Scrolling page '+s.page:next==='pageTopScrolled'?'Returning to top of page '+s.page:next==='sortChanged'?'Sorting Points':s.clicks?'Increasing extraction value':'Opening extraction panel';s.currentLabel=label;return act('step','proofStart',label);}
function containsName(lines,name){var all='';for(var i=0;i<(lines||[]).length;i++)all+=clean(lines[i].text);return all.indexOf(clean(name))>=0;}
function sameBox(a,b){return a&&b&&a.left===b.left&&a.top===b.top&&a.right===b.right&&a.bottom===b.bottom;}
function measurePanelName(lines,name,panel){
 var box=panel.rectangle||s.window.bounds,expected=clean(name),prefix='selecttheamountof',groups=[],used=[];
 if(!expected)return null;
 for(var i=0;i<(lines||[]).length;i++){var b=lines[i].bounds;if(used[i]||!b||b.bottom<=b.top||b.right<=b.left||b.top<panel.heading.bottom||b.bottom>panel.confirm.top)continue;var group=[];for(var j=i;j<lines.length;j++){var q=lines[j].bounds;if(q&&q.top<b.bottom&&q.bottom>b.top){group.push(lines[j]);used[j]=true;}}group.sort(function(a,b){return a.bounds.left-b.bounds.left;});var text='',top=b.top,bottom=b.bottom;for(var k=0;k<group.length;k++){text+=clean(group[k].text);top=Math.min(top,group[k].bounds.top);bottom=Math.max(bottom,group[k].bounds.bottom);}if(text.indexOf(prefix)<0||text.indexOf(expected)<0)continue;var left=group[0].bounds.left,partial='';for(var k=0;k<group.length;k++){partial+=clean(group[k].text);if(partial===prefix&&k+1<group.length){left=group[k].bounds.right;break;}if(partial.length>=prefix.length)break;}var pad=Math.ceil((bottom-top)/4),region={left:Math.max(box.left,left),top:Math.max(panel.heading.bottom,top-pad),right:box.right,bottom:Math.min(panel.confirm.top,bottom+pad)};if(region.left<region.right&&region.top<region.bottom)groups.push(region);}
 return groups.length===1?{rectangle:box,heading:panel.heading,close:panel.close,confirm:panel.confirm,region:groups[0]}:null;
}
function exactDetailName(lines,name){var expected=clean(name);if(!expected)return false;for(var i=0;i<(lines||[]).length;i++)if(clean(lines[i].text)===expected)return true;return false;}
function otherKnownDetail(lines,name){var expected=clean(name),catalog=CATALOG,found='';for(var i=0;i<(lines||[]).length;i++){var value=clean(lines[i].text);for(var j=0;j<catalog.length;j++)if(value===catalog[j].normalized&&value!==expected){if(found&&found!==value)return false;found=value;}}return !!found;}
function mainTitleMode(lines){var items=(lines||[]).slice(),found='';items.sort(function(a,b){return a.bounds.left-b.bounds.left;});for(var i=0;i<items.length;i++){var value='';for(var j=i;j<items.length&&j<i+3;j++){if(j>i){var a=items[j-1].bounds,b=items[j].bounds;if(b.left-a.right>Math.max(20,3*(a.bottom-a.top))||Math.abs((a.top+a.bottom)-(b.top+b.bottom))>20)break;}value+=clean(items[j].text);var mode=value==='extractskill'?'extract':value==='skillsprofessions'||value==='skillsandprofessions'?'skills':'';if(mode){if(found&&found!==mode)return '';found=mode;}}}return found;}
function detailRegions(){s.detail={left:s.rows.rows[0].nameRegion.left,top:s.rows.bottom,right:s.grid.buttons.left.left-8,bottom:Math.min(s.window.bounds.bottom,s.grid.buttons.right.bottom+20)};var bh=s.grid.buttons.right.bottom-s.grid.buttons.right.top;s.detailQuick={left:s.detail.left,top:s.detail.top,right:Math.min(s.detail.right,s.detail.left+30*bh),bottom:Math.min(s.detail.bottom,s.detail.top+Math.ceil(2.5*bh))};}
function numeric(value){value=String(value).trim();if(!value)return false;for(var i=0;i<value.length;i++)if(value.charAt(i)<'0'||value.charAt(i)>'9')return false;return true;}
function pointsNumber(value){var parts=String(value).trim().split('.');if(parts.length>2||!parts[0]||(parts.length===2&&!numeric(parts[1])))return -1;var groups=parts[0].split(',');if(!numeric(groups[0])||(groups.length>1&&groups[0].length>3))return -1;for(var i=1;i<groups.length;i++)if(groups[i].length!==3||!numeric(groups[i]))return -1;var n=Number(groups.join('')+(parts.length===2?'.'+parts[1]:''));return n>=0&&n<=1000000000000?n:-1;}
function pageNumber(value){var parts=String(value).split(' ').join('').split('/');if(parts.length!==2||!numeric(parts[0])||!numeric(parts[1]))return 0;var page=Number(parts[0]),total=Number(parts[1]);if(page<1||total<1||total>1000||page>total||(s.totalPages&&s.totalPages!==total))return 0;s.parsedTotal=total;return page;}
function pageRead(result){if(result.text){var direct=pageNumber(result.text);if(direct){s.observedTotal=s.parsedTotal;return direct;}}var items=(result.lines||[]).slice();items.sort(function(a,b){return a.bounds.left-b.bounds.left;});var found=0,foundTotal=0;for(var i=0;i<items.length;i++){var text='';for(var j=i;j<items.length&&j<i+3;j++){if(j>i){var previous=items[j-1].bounds,current=items[j].bounds;if(current.left-previous.right>Math.max(12,2*(previous.bottom-previous.top))||Math.abs((current.top+current.bottom)-(previous.top+previous.bottom))>20)break;}text+=String(items[j].text).split(' ').join('');var value=pageNumber(text);if(value){if(found&&(found!==value||foundTotal!==s.parsedTotal))return -1;found=value;foundTotal=s.parsedTotal;}}}if(found)s.observedTotal=foundTotal;return found;}

function record(maximum){if(s.sortVerified){var points=pointsNumber(s.row.points);if(points<0)throw new Error('Skill points are unreadable');s.lastPoints=points;if(maximum==='')s.nearCount=0;else{if(!numeric(maximum))throw new Error('Extraction value is unreadable');s.nearCount=Math.abs(points-Number(maximum))<3?(s.nearCount||0)+1:0;}}s.seen.push(s.row.name);s.seenPages.push(s.page);s.cursor++;var row={name:s.row.name,points:s.row.points,maximum:maximum,page:s.page};if(s.ambiguity){row.ambiguity=s.ambiguity;s.ambiguity=null;}return act('record','nextRow',row);}
if(!s.phase){s.page=1;s.seen=[];s.seenPages=[];s.pageStart=true;return act('hideOverlays','hidden');}
if(s.phase==='hidden'){s.window=r.window;s.sub={step:'hidden'};s.pending={window:s.window};s.phase='grid';}
if(s.phase==='grid'||s.phase==='rows'||s.phase==='scrollInfo'||s.phase==='read'||s.phase==='button'||s.phase==='retryOpenButton'||s.phase==='panel'||s.phase==='existingPanel'||s.phase==='recoverPanel'||s.phase==='closedButton'||s.phase==='pageArrow'||s.phase==='pageBackArrow'){
 var out;try{out=s.phase==='grid'?gridMachine(s.sub,s.pending||r):s.phase==='rows'?rowMachine(s.sub,s.pending||r):s.phase==='scrollInfo'?scrollMachine(s.sub,s.pending||r):s.phase==='read'?readMachine(s.sub,s.pending||r):(s.phase==='panel'||s.phase==='existingPanel'||s.phase==='recoverPanel')?panelMachine(s.sub,s.pending||r):(s.phase==='pageArrow'||s.phase==='pageBackArrow')?pageMachine(s.sub,s.pending||r):buttonMachine(s.sub,s.pending||r);}catch(e){var message=String(e.message||e);if(s.phase==='rows'&&message==='Could not establish skill row spacing'){s.resumeRows=true;return act('waitForContinue','continued',{reason:'rows-unclear'});}if(s.phase==='panel'&&!s.closing&&!s.clicks&&!s.panelOpenRetried&&s.sub&&((s.sub.step==='panelRectangle'&&message.indexOf('Extraction panel rectangle is unclear')>=0)||(s.sub.step==='labelsFallback'&&s.sub.panelSearchAmbiguous&&!s.sub.sawPanelHeading&&!s.sub.sawConfirm&&message==='Confirm label is unclear'))){s.panelOpenRetried=true;s.pending=null;return act('step','retryOpenCapture',{label:'Checking extraction button',freshFrame:true});}if(s.phase==='panel'&&s.sub&&s.sub.step==='green'&&s.sub.search&&(message.indexOf('Digit controls are unclear')>=0||message.indexOf('Digit controls are ambiguous')>=0)){if(!s.digitRetryStarted)s.digitRetryStarted=typeof workflowNow==='number'?workflowNow:0;s.digitRetryElapsed=Math.max((s.digitRetryElapsed||0)+200,typeof workflowNow==='number'&&s.digitRetryStarted?workflowNow-s.digitRetryStarted:0);if(s.digitRetryElapsed>=5000)throw new Error('Digit controls remained unclear after retry');s.pending=null;return act('wait','digitRetryRefresh',200);}if(s.phase==='recoverPanel')throw new Error('Could not safely recheck the extraction panel: '+message);throw e;}s.pending=null;
 if(!out.done){if(s.phase==='grid'&&out.action==='ocr'&&out.state&&out.args&&['headers','headersWide','headersFallback','headersPage','headersPointProbe'].indexOf(out.state.step)>=0){out.args.diagnostic='grid-header';out.args.attempt=out.state.step;}s.sub=out.state;var label='';if(s.phase==='grid')label='Detecting skill grid';else if(s.phase==='rows')label='Detecting visible rows';else if(s.phase==='scrollInfo')label='Checking scrollbar';else if(s.phase==='panel')label='Locating extraction controls';else if(s.phase==='read'&&out.state.step==='name')label='Reading row '+(out.state.index+1)+' name';else if(s.phase==='read'&&out.state.step==='points')label='Reading row '+(out.state.index+1)+' points';if(label&&label!==s.currentLabel){s.currentLabel=label;s.queued={phase:s.phase,action:out.action,args:out.args,recover:out.recover};return act('step','performQueued',s.phase==='read'?{label:label,reuseFrame:true}:label);}return {action:out.action,args:out.args,state:s,recover:out.recover===true};}
 if(s.phase==='grid'){s.grid=out.result;if(s.grid.totalPages)s.totalPages=s.grid.totalPages;if(s.grid.mode==='extract'&&!s.existingPanelChecked){s.existingPanelChecked=true;s.phase='existingPanelProbe';return {action:'rectangle',state:s,args:{region:s.window.bounds,anchor:s.grid.buttons.right,reference:s.grid.rectangle,rectangleMode:'observing'},recover:true};}if(s.grid.mode)return act('page','beginPage',s.page);var title=s.grid.rectangle,h=s.grid.buttons.right.bottom-s.grid.buttons.right.top;s.titleRegion={left:title.left,top:title.top,right:title.right,bottom:Math.min(title.bottom,title.top+Math.max(4*h,Math.ceil((title.bottom-title.top)*0.10)))};return act('ocr','mainTitle',{region:s.titleRegion});}
 if(s.phase==='existingPanel'){var p=out.result;s.panel=p;s.recoveryGrid=s.grid;s.recoveryReference=s.grid.rectangle;s.recoveryAnchor=p.close;s.recoveryCloseAttempts=1;var close={x:Math.floor((p.close.left+p.close.right)/2),y:Math.floor((p.close.top+p.close.bottom)/2)};return proof(close,p.forbidden,'recoverClosed');}
 if(s.phase==='recoverPanel'){var p=out.result,a=s.recoveryAnchor;if(Math.abs((p.close.left+p.close.right)-(a.left+a.right))>20||Math.abs((p.close.top+p.close.bottom)-(a.top+a.bottom))>20)throw new Error('Extraction panel close control changed');s.panel=p;s.grid=s.recoveryGrid||{rectangle:s.recoveryReference,buttons:{right:a}};s.recoveryCloseAttempts=(s.recoveryCloseAttempts||0)+1;var close={x:Math.floor((p.close.left+p.close.right)/2),y:Math.floor((p.close.top+p.close.bottom)/2)};return proof(close,p.forbidden,'recoverClosed');}
 if(s.phase==='rows'){s.rows=out.result;s.sub={grid:s.grid,rows:s.rows};return act('wait','scrollInfo',0);}
 if(s.phase==='scrollInfo'){s.scroll=out.result;if(s.grid.mode==='skills'&&s.captureThumb){var oldThumb=s.captureThumb,newThumb=s.scroll.thumb;if(!newThumb||oldThumb.left===newThumb.left&&oldThumb.right===newThumb.right&&oldThumb.top===newThumb.top&&oldThumb.bottom===newThumb.bottom)throw new Error('Scrolling did not advance the captured page');s.captureThumb=null;}s.pageRegion={left:s.grid.pageIndicator.left-5,top:s.grid.pageIndicator.top-5,right:s.grid.pageIndicator.right+5,bottom:s.grid.pageIndicator.bottom+5};return act('ocr','verifyPage',{region:s.pageRegion,numeric:true});}
 if(s.phase==='read'){
  s.visible=out.result;var names=[];for(var i=0;i<s.visible.length;i++)if(s.visible[i].name){if(names.indexOf(s.visible[i].name)>=0)throw new Error('Duplicate skill in viewport');names.push(s.visible[i].name);var old=s.seen.indexOf(s.visible[i].name);if(old>=0&&s.seenPages[old]!==s.page)throw new Error('Skill appeared on multiple pages');}
  if(!names.length)throw new Error('No readable skill rows');
  if(s.started&&!s.sortVerified){var previousPoint=-1,ascending=false,descending=false,pointCount=0;for(var si=0;si<s.visible.length;si++){var item=s.visible[si];if(!item.name)continue;var point=pointsNumber(item.points);if(point<0)throw new Error('Cannot verify Points sort: unreadable points');pointCount++;if(previousPoint>=0){if(point>previousPoint)ascending=true;if(point<previousPoint)descending=true;}previousPoint=point;}if(!ascending&&!descending&&pointCount>1&&previousPoint===1)ascending=true;if(!ascending&&!descending)throw new Error('Cannot verify Points sort: visible points are equal');if(ascending){if((s.sortAttempts||0)>=4)throw new Error('Could not sort Points descending');var h=s.grid.pointsHeader,g=s.grid.rectangle;if(!h||!g||h.left<g.left||h.right>g.right||h.top<g.top||h.bottom>g.bottom||h.right<=h.left||h.bottom<=h.top)throw new Error('Points header is unclear');s.sortAttempts=(s.sortAttempts||0)+1;return proof({x:Math.floor((h.left+h.right)/2),y:Math.floor((h.top+h.bottom)/2)},dummy(),'sortChanged');}s.sortVerified=true;}
  if(s.selectionRecoveryName&&s.previous){var reverseOverlap=0;for(var rn=1;rn<=Math.min(s.previous.length,names.length);rn++){var reverseSame=true;for(var rj=0;rj<rn;rj++)if(names[names.length-rn+rj]!==s.previous[rj])reverseSame=false;if(reverseSame)reverseOverlap=rn;}var allRecorded=true;for(var ri=0;ri<names.length;ri++){var recordedIndex=s.seen.indexOf(names[ri]);if(recordedIndex<0||s.seenPages[recordedIndex]!==s.page)allRecorded=false;}var expectedNext='';for(var rk=0;rk<s.previous.length;rk++)if(s.seen.indexOf(s.previous[rk])<0){expectedNext=s.previous[rk];break;}if(reverseOverlap&&allRecorded&&expectedNext===s.selectionRecoveryName){if(s.scroll.atBottom||(s.selectionRecoveryScrolls||0)>=3)throw new Error('Could not safely remap selected skill '+s.selectionRecoveryName);s.selectionRecoveryScrolls=(s.selectionRecoveryScrolls||0)+1;s.previous=names;s.previousThumb=s.scroll.thumb;s.pendingScrolls=1;s.rollback=0;s.scrollDelta=-(s.scrollStep||120);return proof(s.scroll.point,dummy(),'scrolled','scroll');}}
  if(s.previous){var overlap=0;for(var n=1;n<=Math.min(s.previous.length,names.length);n++){var same=true;for(var j=0;j<n;j++)if(s.previous[s.previous.length-n+j]!==names[j])same=false;if(same)overlap=n;}var prior=s.previousThumb,now=s.scroll&&s.scroll.thumb,sameThumb=prior&&now&&prior.left===now.left&&prior.top===now.top&&prior.right===now.right&&prior.bottom===now.bottom,recoveredPrefix=(s.rollback||0)>0&&sameThumb&&names.length<=s.previous.length;for(var rp=0;rp<names.length&&recoveredPrefix;rp++){var seenIndex=s.seen.indexOf(names[rp]);if(names[rp]!==s.previous[rp]||seenIndex<0||s.seenPages[seenIndex]!==s.page)recoveredPrefix=false;}if(recoveredPrefix)overlap=names.length;if(!overlap){if((s.rollback||0)>=3)throw new Error('Cannot verify scroll overlap');s.rollback=(s.rollback||0)+1;s.scrollDelta=120;return proof(s.scroll.point,dummy(),'scrolledBack','scroll');}var recoveringOvershoot=(s.rollback||0)>0;if(recoveringOvershoot){s.overshootRecoveries=(s.overshootRecoveries||0)+1;if(s.overshootRecoveries>3)throw new Error('Cannot verify scroll overlap');s.scrollStep=40;s.noProgressScrolls=0;}else if(!sameThumb)s.overshootRecoveries=0;var unchanged=!recoveringOvershoot&&sameThumb&&!s.scroll.atBottom&&(recoveredPrefix||s.previous.length===names.length&&overlap===names.length);for(var z=0;z<names.length&&unchanged;z++)if(s.seen.indexOf(names[z])<0)unchanged=false;if(unchanged&&!s.selectionRecoveryName){s.noProgressScrolls=(s.noProgressScrolls||0)+1;if(s.noProgressScrolls>=2){var thumb=s.scroll.thumb,box=s.grid&&s.grid.rectangle,button=s.grid&&s.grid.buttons&&s.grid.buttons.right,width=thumb.right-thumb.left,margin=Math.ceil(width/2)+4;if(!box||!button||s.scroll.track.bottom-thumb.bottom>margin)throw new Error('Scrolling did not advance; check the scrollbar and try again');var bh=button.bottom-button.top,area={left:box.left+2*bh,top:thumb.bottom-4,right:box.right-2*bh,bottom:Math.min(box.bottom,s.scroll.track.bottom+4)};if(area.right<=area.left||area.bottom-area.top<=4)throw new Error('Scrolling did not advance; check the scrollbar and try again');s.visibleNames=names;s.cursor=0;return act('edges','scrollBottomProbe',{region:area,axis:'horizontal',threshold:8,coverage:70,offset:2});}}else s.noProgressScrolls=0;s.previousThumb=null;s.previous=null;s.rollback=0;s.scrollDelta=-120;}
  if(s.selectionRecoveryName){var next='';for(var k=0;k<names.length;k++)if(s.seen.indexOf(names[k])<0){next=names[k];break;}if(!next&&!s.scroll.atBottom){if((s.selectionRecoveryScrolls||0)>=3)throw new Error('Could not safely remap selected skill '+s.selectionRecoveryName);s.selectionRecoveryScrolls=(s.selectionRecoveryScrolls||0)+1;s.previous=names;s.previousThumb=s.scroll.thumb;s.pendingScrolls=1;s.rollback=0;s.scrollDelta=-(s.scrollStep||120);return proof(s.scroll.point,dummy(),'scrolled','scroll');}if(next!==s.selectionRecoveryName)throw new Error('Could not safely remap selected skill '+s.selectionRecoveryName);}
  s.visibleNames=names;s.cursor=0;return act('wait','nextRow',0);
 }
 if(s.phase==='retryOpenButton'){if(!out.result.available)throw new Error('Extraction panel did not open and its button is unavailable');s.button=s.grid.buttons.right;var retryPoint={x:Math.floor((s.button.left+s.button.right)/2),y:Math.floor((s.button.top+s.button.bottom)/2)};return proof(retryPoint,dummy(),'preparePanel');}
 if(s.phase==='button'){if(!out.result.available)return record('');s.button=s.grid.buttons.right;var p={x:Math.floor((s.button.left+s.button.right)/2),y:Math.floor((s.button.top+s.button.bottom)/2)};return proof(p,dummy(),'preparePanel');}
 if(s.phase==='panel'){s.digitRetryElapsed=0;s.digitRetryStarted=0;s.panel=out.result;if(s.quickPanel&&s.clicks>0){s.quickPanel=false;return panelReady();}s.quickPanel=false;var box=s.panel.rectangle||s.window.bounds;if(s.panelNameBand&&sameBox(s.panelNameBand.rectangle,box)&&sameBox(s.panelNameBand.heading,s.panel.heading)&&sameBox(s.panelNameBand.close,s.panel.close)&&sameBox(s.panelNameBand.confirm,s.panel.confirm))return act('ocr','panelTitle',{region:s.panelNameBand.region});s.panelNameBand=measurePanelName(s.panel.labelLines,s.row.name,s.panel);if(s.panelNameBand)return verifiedPanelName();return act('ocr','panelNameFull',{region:box});}
 if(s.phase==='closedButton'){if(!out.result.available)throw new Error('Could not verify the extraction panel closed');return record(s.maximum);}
 if(s.phase==='pageArrow')return proof(out.result.point,dummy(),'pageAdvanced');
 if(s.phase==='pageBackArrow')return proof(out.result.point,dummy(),'pageBackClicked');
}
if(s.phase==='scrollBottomProbe'){var edges=r&&r.edges||[],thumb=s.scroll.thumb,near=Math.ceil((thumb.right-thumb.left)/2),found=false;for(var ei=0;ei<edges.length;ei++){var pos=edges[ei].position;if(pos>=thumb.bottom-2&&pos<=thumb.bottom+near)found=true;}if(!found)throw new Error('Scrolling did not advance; check the scrollbar and try again');s.scroll.atBottom=true;s.previous=null;s.previousThumb=null;s.noProgressScrolls=0;return act('wait','nextRow',0);}
if(s.phase==='mainTitle'||s.phase==='mainTitleFallback'){var mode=mainTitleMode(r&&r.lines);if(!mode){if(s.phase==='mainTitle')return act('ocr','mainTitleFallback',{region:s.titleRegion,engine:'tesseract'});throw new Error('Could not identify the main skill window title. Open Skills & Professions or Extract Skill.');}s.grid.mode=mode;if(mode==='extract'&&!s.existingPanelChecked){s.existingPanelChecked=true;s.phase='existingPanelProbe';return {action:'rectangle',state:s,args:{region:s.window.bounds,anchor:s.grid.buttons.right,reference:s.grid.rectangle,rectangleMode:'observing'},recover:true};}return act('page','beginPage',s.page);}
if(s.phase==='existingPanelProbe'){if(r&&(r.candidateRegion||r.rectangle)){s.existingCandidate=r.candidateRegion||r.rectangle;s.existingCandidateText=false;return act('ocr','existingCandidateFirst',{region:s.existingCandidate});}if(r&&r.error&&String(r.error).indexOf('no extraction panel borders found')<0)throw new Error('Could not safely check for an open extraction panel: '+r.error);return act('page','beginPage',s.page);}
if(s.phase==='existingCandidateFirst'||s.phase==='existingCandidateSecond'){if(!r||r.error||!Array.isArray(r.lines))throw new Error('Could not safely read possible extraction panel');for(var ci=0;ci<r.lines.length;ci++){var ct=clean(r.lines[ci].text);if(ct==='extractskill'||ct==='confirm')s.existingCandidateText=true;}if(s.phase==='existingCandidateFirst')return act('ocr','existingCandidateSecond',{region:s.existingCandidate,engine:'tesseract'});if(s.existingCandidateText){s.sub={step:'hidden',grid:s.grid.rectangle,button:s.grid.buttons.right};s.pending={window:s.window};return act('wait','existingPanel',0);}return act('page','beginPage',s.page);}
if(s.phase==='digitRetryRefresh')return act('step','digitRetryCapture',{label:'Waiting for digit controls',freshFrame:true});
if(s.phase==='digitRetryCapture'){s.sub.step='white';s.phase='panel';return {action:'components',state:s,args:{region:s.sub.search,colorFilter:{minRed:90,minGreen:90,minBlue:90}}};}
if(s.phase==='performQueued'){var queued=s.queued;s.queued=null;s.phase=queued.phase;return {action:queued.action,args:queued.args,state:s,recover:queued.recover===true};}
if(s.phase==='retryOpenCapture')return act('ocr','retryOpenSafety',{region:s.grid.rectangle});
if(s.phase==='retryOpenSafety'){var lines=r&&r.lines||[];for(var i=0;i<lines.length;i++){var value=clean(lines[i].text);if(value==='confirm'||value==='ok')throw new Error('Cannot safely retry opening extraction: dialog or panel may be open');}return act('ocr','retryOpenDetail',{region:s.detail,diagnostic:'selected-skill',expected:s.row.name});}
if(s.phase==='retryOpenDetail'){if(!exactDetailName(r&&r.lines,s.row.name))throw new Error('Cannot safely retry opening extraction: selected skill is unclear');s.sub={region:s.grid.buttons.right,reference:REFERENCE};return act('wait','retryOpenButton',0);}
if(s.phase==='proofStart')return act('sample','proof',{region:{left:s.target.x-2,top:s.target.y-2,right:s.target.x+3,bottom:s.target.y+3},stride:1});
if(s.phase==='beginPage'){s.sub={grid:s.grid};return act('wait','rows',0);}
function partialPageDigit(result,next){var text=String(result&&result.text||'').trim(),parts=text.split('/'),p=s.pageRegion,expected=next==='continuePageDigit'&&!s.resumeRows&&s.afterInput==='pageBackClicked'?s.backPage:s.page;if(parts.length!==2||parts[0].trim()!==''||!numeric(parts[1].trim())||Number(parts[1].trim())!==s.totalPages||expected<1||expected>9||!p)return null;var right=p.left+Math.floor((p.right-p.left)/3);if(right<=p.left||right-p.left>64||p.bottom-p.top>64)return null;return act('ocr',next,{region:{left:p.left,top:p.top,right:right,bottom:p.bottom},numeric:true,engine:'tesseract',singleCharacter:true});}
if(s.phase==='verifyPageDigit'){var readDigit=String(r&&r.text||'').trim();if(readDigit!==String(s.page)&&!(!s.started&&s.page===1&&readDigit.length===1&&numeric(readDigit)&&Number(readDigit)>1&&Number(readDigit)<=s.totalPages))throw new Error('Could not verify page '+s.page);r={text:readDigit+'/'+String(s.totalPages)};s.phase='verifyPage';}
if(s.phase==='verifyPage'||s.phase==='verifyPageFallback'||s.phase==='verifyPageThreshold'){
 var observedPage=pageRead(r);if(!observedPage){if(s.phase==='verifyPage')return act('ocr','verifyPageFallback',{region:s.pageRegion,numeric:true,engine:'page'});var digit=partialPageDigit(r,'verifyPageDigit');if(digit)return digit;if(s.phase==='verifyPageFallback')return act('ocr','verifyPageThreshold',{region:s.pageRegion,numeric:true,engine:'page-threshold'});throw new Error('Could not verify page '+s.page);}if(!s.totalPages)s.totalPages=s.observedTotal;if(observedPage!==s.page){if(!s.started&&s.page===1&&observedPage>1){s.backPage=observedPage;s.backRetries=0;s.sub={grid:s.grid,direction:'previous'};return act('wait','pageBackArrow',0);}throw new Error('Unexpected page while scanning page '+s.page);}s.started=true;
 if(s.pageStart&&!s.scroll.atTop){var topThumb=s.scroll.thumb,topPrior=s.topPreviousThumb;if(topThumb&&topPrior&&topThumb.left===topPrior.left&&topThumb.top===topPrior.top&&topThumb.right===topPrior.right&&topThumb.bottom===topPrior.bottom)s.topNoProgress=(s.topNoProgress||0)+1;else s.topNoProgress=0;if(s.topNoProgress>=2){s.topNoProgress=0;s.topPreviousThumb=null;s.topScrolls=0;s.resumeRows=true;return act('step','topScrollStalled','Scrollbar did not move. Check the game.');}s.topPreviousThumb=topThumb;s.topScrolls=(s.topScrolls||0)+1;if(s.topScrolls>100)throw new Error('Could not return to the top of page '+s.page);s.scrollDelta=120;return proof(s.scroll.point,dummy(),'pageTopScrolled','scroll');}s.pageStart=false;s.topScrolls=0;s.topNoProgress=0;s.topPreviousThumb=null;
 if(s.grid.mode==='skills'){var items=s.rows.rows;if(!items||!items.length)throw new Error('No visible skill rows');var firstRow=items[0],lastRow=items[items.length-1],captureRegion={left:Math.min(firstRow.nameRegion.left,firstRow.pointsRegion.left),top:Math.min(firstRow.nameRegion.top,firstRow.pointsRegion.top),right:Math.max(firstRow.nameRegion.right,firstRow.pointsRegion.right),bottom:Math.max(lastRow.nameRegion.bottom,lastRow.pointsRegion.bottom)};return act('captureFrame','captureQueuedFrame',{region:captureRegion});}
 var rr=s.rows.rows,first=rr[0].nameRegion,last=rr[rr.length-1].nameRegion;s.phase='batchNames';var nameArgs={region:{left:first.left,top:first.top,right:first.right,bottom:last.bottom}};if(s.previous){nameArgs.diagnostic='scroll-overlap';nameArgs.previous=s.previous;nameArgs.rollback=s.rollback||0;}return {action:'ocr',state:s,args:nameArgs,recover:true};
}
if(s.phase==='topScrollStalled')return act('waitForContinue','continued',{reason:'scroll-stalled'});
if(s.phase==='captureQueuedFrame'){if(!r||!r.snapshotId)throw new Error('Could not retain skill capture');s.pendingSnapshot=r.snapshotId;var queued={snapshotId:r.snapshotId,source:READ_SOURCE,state:{rows:s.rows.rows,catalog:CATALOG,previousPoints:s.rows.pointLines||[],seen:[]}};if(s.previousCaptureTask)queued.previousTaskId=s.previousCaptureTask;return act('queueFrameWorkflow','captureQueued',queued);}
if(s.phase==='captureQueued'){if(!r||!r.taskId||!s.pendingSnapshot)throw new Error('Could not queue skill capture');(s.captures||(s.captures=[])).push({taskId:r.taskId,snapshotId:s.pendingSnapshot,page:s.page});s.previousCaptureTask=r.taskId;s.pendingSnapshot=null;if(s.scroll.atBottom){if(s.page===s.totalPages)return act('restoreOverlays','captureRestored');s.sub={grid:s.grid};return act('wait','pageArrow',0);}s.captureThumb=s.scroll.thumb;s.pendingScrolls=1;s.scrollDelta=-120;return proof(s.scroll.point,dummy(),'captureScrolled','scroll');}
if(s.phase==='captureScrolled'){s.sub={grid:s.grid};return act('wait','rows',0);}
if(s.phase==='captureRestored'){s.captureIndex=0;s.processPage=0;s.processPrevious=null;return act('step','processCapture','Capture complete — you can use the game while skills are read.');}
if(s.phase==='processCapture'){if(s.captureIndex>=s.captures.length)return {done:true,result:s.seen};s.processing=s.captures[s.captureIndex];return act('waitFrameWorkflow','processRead',{taskId:s.processing.taskId});}
if(s.phase==='processRead'){if(!r||!r.length)throw new Error('No readable skill rows in captured page '+s.processing.page);var frameNames=[],records=[];for(var pi=0;pi<r.length;pi++){var item=r[pi];if(!item.name)continue;var existing=s.seen.indexOf(item.name);if(existing>=0&&s.seenPages[existing]!==s.processing.page)throw new Error('Skill appeared on multiple pages');var reused=existing>=0;if(!reused&&pointsNumber(item.points)<0)throw new Error('Skill points are unreadable in captured page '+s.processing.page);if(frameNames.indexOf(item.name)>=0)throw new Error('Duplicate skill in captured viewport');frameNames.push(item.name);records.push(item);}if(!frameNames.length)throw new Error('No readable skill rows in captured page '+s.processing.page);var overlap=0;if(s.processPage===s.processing.page&&s.processPrevious){for(var count=1;count<=Math.min(s.processPrevious.length,frameNames.length);count++){var same=true;for(var oi=0;oi<count;oi++)if(s.processPrevious[s.processPrevious.length-count+oi]!==frameNames[oi])same=false;if(same)overlap=count;}if(!overlap)throw new Error('Cannot verify overlap in captured page '+s.processing.page);}for(var vi=overlap;vi<frameNames.length;vi++)if(s.seen.indexOf(frameNames[vi])>=0)throw new Error('Captured viewport revisited an earlier skill on page '+s.processing.page);s.processPage=s.processing.page;s.processPrevious=frameNames;s.processRows=records;s.processRow=0;return act('wait','processNext',0);}
if(s.phase==='processNext'){while(s.processRow<s.processRows.length){var item=s.processRows[s.processRow++],seen=s.seen.indexOf(item.name);if(seen>=0){if(s.seenPages[seen]!==s.processing.page)throw new Error('Skill appeared on multiple pages');continue;}s.seen.push(item.name);s.seenPages.push(s.processing.page);return act('record','processNext',{name:item.name,points:item.points,maximum:'',page:s.processing.page});}return act('dropFrame','processDropped',{snapshotId:s.processing.snapshotId});}
if(s.phase==='processDropped'){s.captureIndex++;return act('wait','processCapture',0);}
if(s.phase==='batchNames'){var recorded=[];for(var i=0;i<s.seen.length;i++)if(s.seenPages[i]===s.page)recorded.push(s.seen[i]);s.sub={rows:s.rows.rows,catalog:CATALOG,batch:(r&&r.lines)||[],previousPoints:s.rows.pointLines||[],seen:recorded};return act('wait','read',0);}
if(s.phase==='nextRow'){
 if(s.sortVerified&&s.nearCount>=3)return act('restoreOverlays','restored');
 while(s.cursor<s.visible.length&&(!s.visible[s.cursor].name||s.seen.indexOf(s.visible[s.cursor].name)>=0))s.cursor++;
 if(s.cursor<s.visible.length){s.row=s.visible[s.cursor];if(s.sortVerified){var currentPoints=pointsNumber(s.row.points);if(currentPoints<0)throw new Error('Skill points are unreadable');if(typeof s.lastPoints==='number'&&currentPoints>s.lastPoints)throw new Error('Points are no longer sorted descending');}s.panelOpenRetried=false;s.selectionAttempts=1;if(s.selectionRecoveryName)return act('step','recoveryRowCapture',{label:'Checking skill position',freshFrame:true});if(!s.selectionProbeDone){s.selectionProbeDone=true;detailRegions();s.currentLabel='Checking selected skill';return act('step','preselectRead',s.currentLabel);}return proof(s.row.position,dummy(),'selected');}
 if(s.scroll.atBottom){if(!s.totalPages)throw new Error('Could not verify the total page count');if(s.page===s.totalPages){if(s.sortVerified)throw new Error('Reached the last page before three consecutive skills met the extraction threshold');return act('restoreOverlays','restored');}s.sub={grid:s.grid};return act('wait','pageArrow',0);}
 s.previous=s.visibleNames;s.previousThumb=s.scroll.thumb;s.pendingScrolls=1;s.rollback=0;s.scrollDelta=-(s.scrollStep||120);return proof(s.scroll.point,dummy(),'scrolled','scroll');
}
if(s.phase==='recoveryRowCapture'){var targetRow=s.rows&&s.rows.rows&&s.rows.rows[s.cursor];if(!targetRow||!targetRow.nameRegion)throw new Error('Could not verify recovered skill position');return act('ocr','recoveryRowName',{region:targetRow.nameRegion});}
if(s.phase==='recoveryRowName'){if(containsName(r&&r.lines,s.row.name))return proof(s.row.position,dummy(),'selected');s.selectionRecoveryAttempts=(s.selectionRecoveryAttempts||1)+1;if(s.selectionRecoveryAttempts>3)throw new Error('Could not safely remap selected skill '+s.selectionRecoveryName);s.previous=s.visibleNames;s.sub={grid:s.grid};return act('wait','rows',0);}
if(s.phase==='preselectRead'){s.phase='preselected';return {action:'ocr',state:s,args:{region:s.detailQuick,diagnostic:'selected-skill',expected:s.row.name},recover:true};}
if(s.phase==='preselected'){if(exactDetailName(r&&r.lines,s.row.name)){s.sub={region:s.grid.buttons.right,reference:REFERENCE};return act('wait','button',0);}return proof(s.row.position,dummy(),'selected');}
if(s.phase==='selected'){detailRegions();return act('ocr','detailQuick',{region:s.detailQuick,diagnostic:'selected-skill',expected:s.row.name});}
if(s.phase==='detailQuick'||s.phase==='detail'||s.phase==='detailFallback'){
 if(!containsName(r.lines,s.row.name)){if(otherKnownDetail(r.lines,s.row.name)){if(s.selectionRecoveryName){s.selectionRecoveryAttempts=(s.selectionRecoveryAttempts||1)+1;if(s.selectionRecoveryAttempts>3)throw new Error('Selected skill does not match '+s.row.name);}else{s.selectionRecoveryName=s.row.name;s.selectionRecoveryAttempts=1;}s.previous=s.visibleNames;s.sub={grid:s.grid};return act('wait','rows',0);}if(s.phase==='detailQuick')return act('ocr','detail',{region:s.detail,diagnostic:'selected-skill',expected:s.row.name});if(s.phase==='detail')return act('ocr','detailFallback',{region:s.detail,engine:'tesseract',diagnostic:'selected-skill',expected:s.row.name});if(s.selectionAttempts<2){s.selectionAttempts++;return proof(s.row.position,dummy(),'selected');}throw new Error('Selected skill does not match '+s.row.name);}
 s.selectionRecoveryName=null;s.selectionRecoveryScrolls=0;s.selectionRecoveryAttempts=0;
 s.sub={region:s.grid.buttons.right,reference:REFERENCE};return act('wait','button',0);
}
if(s.phase==='proof'){
 var data={point:s.target,proofRegion:{left:s.target.x-2,top:s.target.y-2,right:s.target.x+3,bottom:s.target.y+3},proof:r.rgb,forbidden:s.forbidden,resumePointer:s.resume};
 if(s.inputKind==='click'&&s.afterInput==='preparePanel'&&s.batchRemaining>0)data.clickCount=s.batchRemaining;
 if(s.inputKind==='scroll')data.delta=s.scrollDelta||-120;else if(s.afterInput!=='verifyClosed'&&s.afterInput!=='recoverClosed'){var title=s.grid.rectangle;if(!title)throw new Error('Grid rectangle is unavailable');var leavePointer=false;if(s.afterInput==='preparePanel'&&s.batchRemaining===10&&s.panel&&s.panel.value&&s.window&&s.window.bounds){var v=s.panel.value,f=s.panel.forbidden,w=s.window.bounds,c={left:s.target.x-2,top:s.target.y-2,right:s.target.x+24,bottom:s.target.y+24};function intersects(a,b){return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;}var read={left:v.left-4,top:v.top-4,right:v.right+4,bottom:v.bottom+4};leavePointer=!!f&&c.left>=w.left&&c.top>=w.top&&c.right<=w.right&&c.bottom<=w.bottom&&!intersects(c,read)&&!intersects(c,f);}if(!leavePointer)data.park={x:Math.floor((title.left+title.right)/2),y:title.top+8};}if(s.inputKind==='click'){var w=s.window.bounds,g=s.grid.rectangle;if(!g)throw new Error('Grid rectangle is unavailable');data.reference=g;data.anchor=s.grid.anchor||s.grid.buttons.right;data.safetyRegion={left:g.left,top:g.top,right:g.right,bottom:g.bottom};if(s.panel&&(s.afterInput==='verifyClosed'||s.afterInput==='recoverClosed'||s.clicks>0)){var f=s.panel.forbidden,p=s.panel.rectangle||{left:f.left,top:s.panel.heading.top-4,right:f.right,bottom:f.bottom};data.safetyRegion={left:Math.max(w.left,Math.min(f.left,p.left)-2),top:Math.max(w.top,Math.min(f.top,p.top)-2),right:Math.min(w.right,Math.max(f.right,p.right)+2),bottom:Math.min(w.bottom,Math.max(f.bottom,p.bottom)+2)};}}
 s.responseBaseline=null;s.responseKind=null;s.responseRegion=null;
 if(s.afterInput==='selected'&&s.inputActivated&&s.rows&&s.grid.buttons.left){detailRegions();s.responseKind='selected';s.responseRegion=s.detailQuick;}
 else if((s.afterInput==='pageAdvanced'||s.afterInput==='pageBackClicked')&&s.pageRegion){s.responseKind='page';s.responseRegion=s.pageRegion;}
 else if(s.inputKind==='scroll'&&s.scroll&&s.scroll.track){s.responseKind='scroll';s.responseRegion=s.scroll.track;}
 else if((s.afterInput==='verifyClosed'||s.afterInput==='recoverClosed')&&s.panel&&s.panel.confirm){s.responseKind='close';s.responseRegion=s.panel.confirm;}
 else if(s.afterInput==='preparePanel'&&s.batchRemaining>0&&s.panel&&s.panel.value){s.responseKind='increase';s.responseRegion=s.panel.value;}
 else if(s.afterInput==='preparePanel'&&!s.clicks){s.responseKind='open';}
 if(s.responseRegion){s.responseInput=data;return act('sample','responseBaseline',{region:s.responseRegion,stride:1});}
 s.phase='inputDone';return {action:s.inputKind,args:data,state:s,recover:s.inputKind==='click'&&s.afterInput==='preparePanel'&&!s.clicks&&s.panelOpenRetried===true};
}
if(s.phase==='responseBaseline'){if(!r.rgb)throw new Error('Response baseline is unreadable');s.responseBaseline=r.rgb;return act(s.inputKind,'inputDone',s.responseInput);}
function responseLimit(){return s.responseKind==='increase'&&s.previousBatchValue!==undefined&&s.previousBatchValue!==null?1000:5000;}
if(s.phase==='responseWait'){s.responseElapsed=Math.max(s.responseElapsed+s.responseDelay,typeof workflowNow==='number'&&s.responseStarted?workflowNow-s.responseStarted:0);if(s.responseElapsed>=responseLimit()){if(s.responseKind==='increase'){if(s.previousBatchValue===undefined||s.previousBatchValue===null)throw new Error('Extraction value did not change after the first batch');s.responseBaseline=null;return act('wait',s.afterInput,0);}if(s.responseKind==='scroll'){s.pendingScrolls=1;s.responseBaseline=null;return act('wait',s.afterInput,0);}if(s.responseKind!=='open'){s.responseBaseline=null;return act('wait',s.afterInput,0);}if(s.responseKind==='open'){s.responseBaseline=null;s.sub={step:'panelRectangle',window:s.window.bounds,grid:s.grid.rectangle,button:s.grid.buttons.right};s.pending={error:'could not uniquely identify extraction panel borders'};return act('wait','panel',0);}throw new Error('Game did not respond to '+s.currentLabel);}s.responseAttempts=(s.responseAttempts||0)+1;return act('step','responseCapture',{label:'Waiting for game response',freshFrame:true});}
if(s.phase==='responseCapture'){
 if(s.responseKind==='open'){s.phase='responsePanel';return {action:'rectangle',state:s,args:{region:s.window.bounds,anchor:s.grid.buttons.right,reference:s.grid.rectangle,rectangleMode:'overlapping'},recover:true};}
 return act('sample','responseCompare',{region:s.responseRegion,stride:1});
}
if(s.phase==='responsePanel'){var b=r&&r.rectangle,w=s.window.bounds,error=String(r&&r.error||'');if(!b&&(error.indexOf('uniquely identify extraction panel')>=0||error.indexOf('too many possible extraction')>=0)){s.responseBaseline=null;s.sub={step:'panelRectangle',window:w,grid:s.grid.rectangle,button:s.grid.buttons.right};s.pending={error:error};return act('wait','panel',0);}if(!b||(b.left===w.left&&b.top===w.top&&b.right===w.right&&b.bottom===w.bottom)){s.responseDelay=Math.min(200,5000-s.responseElapsed);return act('wait','responseWait',s.responseDelay);}s.phase='responseReady';}
if(s.phase==='responseCompare'){
 if(!r.rgb)throw new Error('Game response image is unreadable');
 if(r.rgb===s.responseBaseline){s.responseDelay=Math.max(0,Math.min(200,responseLimit()-s.responseElapsed));return act('wait','responseWait',s.responseDelay);}s.phase='responseReady';
}
if(s.phase==='responseReady'){
 var timings=s.responseTimings||(s.responseTimings={}),entry=timings[s.responseKind]||{delay:200,first:0};
 if(s.responseAttempts===1){entry.first++;if(entry.first>=3){entry.delay=Math.max(100,entry.delay-50);entry.first=0;}}
 else{entry.delay=Math.min(2000,Math.max(100,s.responseElapsed));entry.first=0;}timings[s.responseKind]=entry;
 s.responseBaseline=null;return act('wait',s.afterInput,0);
}
if(s.phase==='inputDone'){
 if(r&&r.error){if(s.afterInput==='preparePanel'&&!s.clicks&&s.panelOpenRetried&&String(r.error)==='visible panel is outside the verified safety area')return act('step','panelAppeared',{label:'Waiting for extraction panel',freshFrame:true});throw new Error(String(r.error));}
 if(!r.ok){if((r.reason==='pointer-moved'||r.reason==='obstructed')&&s.afterInput==='recoverClosed')return act('waitForContinue','continuedRecovery');if(r.reason==='pointer-moved'||r.reason==='obstructed'){if(s.batchRemaining>0){var completed=r.completed===undefined?0:r.completed;if(typeof completed!=='number'||Math.floor(completed)!==completed||completed<0||completed>=s.batchRemaining)throw new Error('Click batch progress is unclear');s.batchRemaining-=completed;}return act('waitForContinue','continued');}throw new Error('Input was not accepted');}
 if(s.afterInput==='preparePanel'&&s.batchRemaining>0){s.batchRemaining=0;s.valueStarted=typeof workflowNow==='number'?workflowNow:0;s.valueWaitMs=0;}
 if(!s.inputActivated){s.inputActivated=true;if(s.inputKind==='click'&&s.afterInput==='selected')return proof(s.target,dummy(),'selected');}
 if(s.responseKind&&(s.responseBaseline||s.responseKind==='open')){var e=(s.responseTimings||{})[s.responseKind];s.responseDelay=Math.min(e?e.delay:200,responseLimit());s.responseElapsed=0;s.responseAttempts=0;s.responseStarted=typeof workflowNow==='number'?workflowNow:0;return act('wait','responseWait',s.responseDelay);}
 return act('wait',s.afterInput,s.afterInput==='preparePanel'&&!s.clicks?2500:800);
}
if(s.phase==='panelAppeared')return detectPanel();
if(s.phase==='pageBackClicked'){s.phase='verifyBack';return {action:'ocr',state:s,args:{region:s.pageRegion,numeric:true},recover:true};}
if(s.phase==='verifyBackDigit'){var backDigit=String(r&&r.text||'').trim();if(backDigit!==String(s.backPage)&&backDigit!==String(s.backPage-1))throw new Error('Could not verify previous page');r={text:backDigit+'/'+String(s.totalPages)};s.phase='verifyBack';}
if(s.phase==='verifyBack'||s.phase==='verifyBackFallback'||s.phase==='verifyBackThreshold'){
 var previousPage=pageRead(r);if(!previousPage){if(s.phase==='verifyBack')return act('ocr','verifyBackFallback',{region:s.pageRegion,numeric:true,engine:'page'});var digit=partialPageDigit(r,'verifyBackDigit');if(digit)return digit;if(s.phase==='verifyBackFallback')return act('ocr','verifyBackThreshold',{region:s.pageRegion,numeric:true,engine:'page-threshold'});throw new Error('Could not verify previous page');}
 if(previousPage===s.backPage&&s.backRetries<1){s.backRetries++;return proof(s.target,dummy(),'pageBackClicked');}
 if(previousPage!==s.backPage-1)throw new Error('Previous page did not open');
 s.backPage=previousPage;s.backRetries=0;if(previousPage>1){s.sub={grid:s.grid,direction:'previous'};return act('wait','pageBackArrow',0);}return act('page','beginPage',1);
}
if(s.phase==='continuedRecovery'){s.recoveryCloseRetry=true;s.resumeAfterRecovery=true;return act('step','recoverRetryStart',{label:'Rechecking extraction panel',freshFrame:true});}
if(s.phase==='continued')return act('ocr','continuePage',{region:s.pageRegion||{left:s.grid.pageIndicator.left-5,top:s.grid.pageIndicator.top-5,right:s.grid.pageIndicator.right+5,bottom:s.grid.pageIndicator.bottom+5},numeric:true});
if(s.phase==='continuePageDigit'){var expectedPage=!s.resumeRows&&s.afterInput==='pageBackClicked'?s.backPage:s.page;if(String(r&&r.text||'').trim()!==String(expectedPage))throw new Error('Page changed or could not be verified while scan was paused');r={text:String(expectedPage)+'/'+String(s.totalPages)};s.phase='continuePage';}
if(s.phase==='continuePage'||s.phase==='continuePageFallback'||s.phase==='continuePageThreshold'){
 var continuedPage=pageRead(r);if(!continuedPage&&s.phase==='continuePage')return act('ocr','continuePageFallback',{region:s.pageRegion,numeric:true,engine:'page'});if(!continuedPage&&s.phase==='continuePageFallback'){var digit=partialPageDigit(r,'continuePageDigit');if(digit)return digit;return act('ocr','continuePageThreshold',{region:s.pageRegion,numeric:true,engine:'page-threshold'});}if(continuedPage!==(!s.resumeRows&&s.afterInput==='pageBackClicked'?s.backPage:s.page))throw new Error('Page changed or could not be verified while scan was paused');
 if(s.resumeRows){s.resumeRows=false;s.sub={grid:s.grid};return act('wait','rows',0);}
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
if(s.phase==='preparePanel'){if(s.panel&&s.panel.search&&s.panelAnchor)return act('sample','checkPanelAnchor',{region:s.anchorRegion,stride:3});return detectPanel();}
function detectPanel(){s.quickPanel=false;s.sub={step:'hidden',grid:s.grid.rectangle,button:s.grid.buttons.right};s.pending={window:s.window};return act('wait','panel',0);}
if(s.phase==='checkPanelAnchor'){if(!r.rgb||r.rgb!==s.panelAnchor)return detectPanel();var p=s.panel;s.quickPanel=true;s.sub={step:'white',panelRegion:p.rectangle,heading:p.heading,close:p.close,confirm:p.confirm,forbidden:p.forbidden,search:p.search};return act('components','panel',{region:p.search,colorFilter:{minRed:90,minGreen:90,minBlue:90}});}
if(s.phase==='panelTitle'||s.phase==='panelNameFull'||s.phase==='panelNameFullFallback'){
 if(s.phase==='panelTitle'&&containsName(r.lines,s.row.name))return verifiedPanelName();
 if(s.phase==='panelTitle')return act('ocr','panelNameFull',{region:s.panel.rectangle||s.window.bounds});
 s.panelNameBand=measurePanelName(r.lines,s.row.name,s.panel);if(!s.panelNameBand){if(s.phase==='panelNameFull')return act('ocr','panelNameFullFallback',{region:s.panel.rectangle||s.window.bounds,engine:'tesseract'});throw new Error('Extraction panel does not match '+s.row.name);}
 return verifiedPanelName();
}
function verifiedPanelName(){
 if(s.closing){s.closing=false;var close={x:Math.floor((s.panel.close.left+s.panel.close.right)/2),y:Math.floor((s.panel.close.top+s.panel.close.bottom)/2)};return proof(close,s.panel.forbidden,'verifyClosed');}
 s.anchorRegion={left:Math.max(s.window.bounds.left,s.panel.heading.left-10),top:Math.max(s.window.bounds.top,s.panel.heading.top-3),right:Math.min(s.window.bounds.right,s.panel.close.right+3),bottom:Math.min(s.panel.confirm.top,s.panel.heading.bottom+3)};return act('sample','rememberPanelAnchor',{region:s.anchorRegion,stride:3});
}
if(s.phase==='rememberPanelAnchor'){s.panelAnchor=r.rgb;return panelReady();}
function panelReady(){
 s.digitIndex=0;s.digitText='';
 if(!s.batchStarted){s.batchStarted=true;s.initialDigitCount=s.panel.pairs.length;s.batchRemaining=10;s.clicks=10;return proof(s.panel.increment,s.panel.forbidden,'preparePanel');}
 if(s.leadingZeroRetry){s.leadingZeroRetry=false;if(s.panel.pairs.length<s.initialDigitCount)throw new Error('Extraction controls became unclear while retrying the leftmost arrow');s.initialDigitCount=s.panel.pairs.length;s.batchRemaining=10;s.valueVerified=false;return proof(s.panel.increment,s.panel.forbidden,'preparePanel');}
 var count=s.panel.pairs.length;
 if(!s.digitCountRechecking){
  s.finalDigitCount=count;
  if(count!==s.initialDigitCount){s.digitCountRechecking=true;s.digitCountRecheckAttempts=0;s.lastDigitCount=count;return act('step','digitCountRecheck',{label:'Rechecking extraction controls',freshFrame:true,digitCounts:{initial:s.initialDigitCount,final:count}});}
 }else if(count!==s.lastDigitCount){s.recheckedDigitCount=count;s.digitCountRecheckAttempts++;if(s.digitCountRecheckAttempts>=3)return act('step','digitCountMismatch',{label:'Extraction controls unclear',reuseFrame:true,digitCounts:{initial:s.initialDigitCount,final:s.finalDigitCount,rechecked:count}});s.lastDigitCount=count;return act('step','digitCountRecheck',{label:'Rechecking extraction controls',freshFrame:true,digitCounts:{initial:s.initialDigitCount,final:s.finalDigitCount,rechecked:count}});}
 if(count<s.initialDigitCount)throw new Error('Digit count decreased after extraction clicks');
 var counts={initial:s.initialDigitCount,final:s.finalDigitCount};if(s.digitCountRechecking)counts.rechecked=count;
 s.valueStarted=typeof workflowNow==='number'?workflowNow:0;s.valueWaitMs=0;
 return act('step','valueStableBaseline',{label:'Checking extraction value',reuseFrame:true,digitCounts:counts});
}
if(s.phase==='digitCountMismatch')throw new Error('Digit count unclear: initial '+s.initialDigitCount+', final '+s.finalDigitCount+', rechecked '+s.recheckedDigitCount);
if(s.phase==='digitCountRecheck'){var p=s.panel;s.quickPanel=true;s.sub={step:'white',panelRegion:p.rectangle,heading:p.heading,close:p.close,confirm:p.confirm,forbidden:p.forbidden,search:p.search};return act('components','panel',{region:p.search,colorFilter:{minRed:90,minGreen:90,minBlue:90}});}

function valueRegion(){var p=s.panel.value,w=s.window.bounds;return {left:Math.max(w.left,p.left-4),top:Math.max(w.top,p.top-4),right:Math.min(w.right,p.right+4),bottom:Math.min(w.bottom,p.bottom+4)};}
function ambiguous(){s.ambiguityCandidates=(s.valueCandidates||[]).concat([s.valueFirst||'',s.valueSecond||'',s.valueThird||'',s.verifyDigits||'',s.digitText||'']);s.ambiguityRegion=valueRegion();s.phase='ambiguousCapture';return {action:'sample',state:s,args:{region:s.ambiguityRegion,stride:1},recover:true};}
if(s.phase==='ambiguousCapture'){var b=s.ambiguityRegion;s.ambiguity={candidates:s.ambiguityCandidates,rgb:r.rgb||'',width:b.right-b.left,height:b.bottom-b.top};s.maximum='';s.closeAttempts=1;var close={x:Math.floor((s.panel.close.left+s.panel.close.right)/2),y:Math.floor((s.panel.close.top+s.panel.close.bottom)/2)};return proof(close,s.panel.forbidden,'verifyClosed');}
function readFast(){s.valueCandidates=[];s.valueFirst='';s.valueSecond='';s.valueThird='';s.verifyDigits='';s.phase='fastValue';return {action:'ocr',state:s,args:{region:valueRegion(),numeric:true},recover:true};}
if(s.phase==='fastValue'){var fast=String(r.text||'').trim();if(!s.valueCandidates)s.valueCandidates=[];s.valueCandidates.push(fast);if(numeric(fast)&&fast.length===s.panel.pairs.length){s.digitText=fast;s.phase='value';}else s.phase='readDigit';}
if(s.phase==='readDigit'){
 if(s.digitIndex>=s.panel.pairs.length){s.phase='value';}else{var d=s.panel.pairs[s.digitIndex].digit;s.digitRegion={left:d.left-2,top:d.top-2,right:d.right+2,bottom:d.bottom+2};return act('step','startDigit',{label:'Reading extraction digit '+(s.digitIndex+1)+' of '+s.panel.pairs.length,reuseFrame:true});}
}
if(s.phase==='startDigit'){s.phase='digitValue';return {action:'ocr',state:s,args:{region:s.digitRegion,numeric:true},recover:true};}
if(s.phase==='digitValue'||s.phase==='digitFallback'||s.phase==='fullValue'){
 var value=String(r.text||'').trim();if(s.valueCandidates)s.valueCandidates.push(value);
 if(s.phase==='fullValue'){
  if(numeric(value)&&value.length===s.panel.pairs.length&&value.slice(0,s.digitText.length)===s.digitText)value=value.charAt(s.digitIndex);
  else value='';
 }
 if(!numeric(value)||value.length!==1){
  if(s.phase==='digitValue'){s.phase='fullValue';return {action:'ocr',state:s,args:{region:valueRegion(),numeric:true},recover:true};}
  if(s.phase==='fullValue'){var d=s.digitRegion,w=s.window.bounds;s.phase='digitFallback';return {action:'ocr',state:s,args:{region:{left:Math.max(w.left,d.left-4),top:Math.max(w.top,d.top-4),right:Math.min(w.right,d.right+4),bottom:Math.min(w.bottom,d.bottom+4)},engine:'tesseract',numeric:true,singleCharacter:true},recover:true};}
  return ambiguous();
 }
 s.digitText+=value;s.digitIndex++;return act('wait','readDigit',0);
}
if(s.phase==='valueStableBaseline')return act('sample','valueStableStart',{region:s.panel.value,stride:1});
if(s.phase==='valueStableStart'){if(!r.rgb)throw new Error('Extraction value image is unreadable');s.valueStableImage=r.rgb;return act('wait','valueStableRefresh',100);}
if(s.phase==='valueStableRefresh'){s.valueWaitMs=Math.max((s.valueWaitMs||0)+100,typeof workflowNow==='number'&&s.valueStarted?workflowNow-s.valueStarted:0);if(s.valueWaitMs>=5000)throw new Error('Extraction value did not settle');return act('step','valueStableCapture',{label:'Checking extraction value',freshFrame:true});}
if(s.phase==='valueStableCapture')return act('sample','valueStableCompare',{region:s.panel.value,stride:1});
if(s.phase==='valueStableCompare'){s.valueVerified=false;s.oneChecked=false;if(!r.rgb)throw new Error('Extraction value image is unreadable');if(r.rgb!==s.valueStableImage){s.valueStableImage=r.rgb;return act('wait','valueStableRefresh',100);}if(s.verifiedValueImage&&r.rgb===s.verifiedValueImage&&s.previousBatchValue!==undefined&&s.previousBatchValue!==null){s.digitText=s.previousBatchValue;s.valueVerified=true;s.oneChecked=true;s.phase='value';}else{s.digitText='';s.digitIndex=0;return readFast();}}
if(s.phase==='valueWaitBaseline')return act('sample','valueWaitSample',{region:s.panel.value,stride:1});
if(s.phase==='valueWaitSample'){s.valueBaseline=r.rgb;if(!s.valueBaseline)throw new Error('Extraction value image is unreadable');return act('wait','valueWaitRefresh',200);}
if(s.phase==='valueWaitRefresh'){s.valueWaitMs=Math.max((s.valueWaitMs||0)+200,typeof workflowNow==='number'&&s.valueStarted?workflowNow-s.valueStarted:0);if(s.valueWaitMs>=5000)throw new Error('Extraction value did not change from 1');return act('step','valueWaitCapture',{label:'Waiting for extraction value',freshFrame:true});}
if(s.phase==='valueWaitCapture')return act('sample','valueWaitCompare',{region:s.panel.value,stride:1});
if(s.phase==='valueWaitCompare'){if(!r.rgb)throw new Error('Extraction value image is unreadable');if(r.rgb===s.valueBaseline)return act('wait','valueWaitRefresh',200);s.valueStableImage=r.rgb;return act('wait','valueStableRefresh',100);}
if(s.phase==='value'){
 var value=s.digitText;if(!numeric(value)||value.length!==s.panel.pairs.length)throw new Error('Extraction value is unreadable');
 if(Number(value)===1&&!s.oneChecked){s.valueFirst=value;return act('ocr','oneValueFallback',{region:valueRegion(),numeric:true,engine:'tesseract',scale:2,diagnostic:'numeric-verification',candidate:value});}
 if(value.charAt(0)==='0'){s.leadingZeroAttempts=(s.leadingZeroAttempts||0)+1;if(s.leadingZeroAttempts>3)throw new Error('The leftmost extraction digit remained zero after retrying');s.leadingZeroRetry=true;s.previousBatchValue=null;s.stableBatchCount=0;return act('step','leadingZeroRefresh',{label:'Rechecking the leftmost extraction arrow',freshFrame:true});}
 if(Number(value)===1){if(!s.valueWaitMs)s.valueWaitMs=0;return act('step','valueWaitBaseline',{label:'Waiting for extraction value',reuseFrame:true});}
 if(!s.valueVerified&&(value.indexOf('1')>=0||value.indexOf('7')>=0)){s.valueFirst=value;return act('ocr','valueVerify',{region:valueRegion(),numeric:true,engine:'rapid',scale:2,diagnostic:'numeric-verification',candidate:value});}
 s.valueWaitMs=0;
 if(s.clicks!==10)throw new Error('Extraction clicks are incomplete');
 if(s.previousBatchValue!==undefined&&s.previousBatchValue!==null&&Number(value)<Number(s.previousBatchValue))throw new Error('Extraction value decreased after a click batch');
 s.stableBatchCount=s.previousBatchValue!==undefined&&s.previousBatchValue!==null&&Number(value)===Number(s.previousBatchValue)?(s.stableBatchCount||0)+1:0;s.previousBatchValue=value;s.verifiedValueImage=s.valueStableImage;
 if(s.stableBatchCount<1){s.initialDigitCount=s.panel.pairs.length;s.finalDigitCount=0;s.digitCountRechecking=false;s.batchRemaining=1;s.valueVerified=false;return proof(s.panel.increment,s.panel.forbidden,'preparePanel');}
 s.maximum=value;s.closeAttempts=1;var close={x:Math.floor((s.panel.close.left+s.panel.close.right)/2),y:Math.floor((s.panel.close.top+s.panel.close.bottom)/2)};return proof(close,s.panel.forbidden,'verifyClosed');
}
if(s.phase==='leadingZeroRefresh'){var p=s.panel;s.quickPanel=true;s.sub={step:'white',panelRegion:p.rectangle,heading:p.heading,close:p.close,confirm:p.confirm,forbidden:p.forbidden,search:p.search};return act('components','panel',{region:p.search,colorFilter:{minRed:90,minGreen:90,minBlue:90}});}
if(s.phase==='oneValueFallback'){var candidate=String(r.text||'').trim();if(s.valueCandidates)s.valueCandidates.push(candidate);if(!numeric(candidate)||candidate.length!==s.panel.pairs.length)return ambiguous();s.oneChecked=true;if(Number(candidate)===1)return act('wait','value',0);s.valueSecond=candidate;return act('ocr','oneValueConfirm',{region:valueRegion(),numeric:true,engine:'rapid',scale:2,diagnostic:'numeric-verification',candidate:candidate});}
if(s.phase==='oneValueConfirm'){var candidate=String(r.text||'').trim();if(s.valueCandidates)s.valueCandidates.push(candidate);if(candidate===s.valueSecond){s.digitText=candidate;s.valueVerified=true;return act('wait','value',0);}s.valueThird=candidate;s.verifyDigitIndex=0;s.verifyDigits='';s.phase='verifyDigitNext';}
if(s.phase==='valueVerify'){s.valueSecond=String(r.text||'').trim();if(s.valueCandidates)s.valueCandidates.push(s.valueSecond);if(numeric(s.valueSecond)&&s.valueSecond===s.valueFirst){s.valueVerified=true;return act('wait','value',0);}return act('ocr','valueTie',{region:valueRegion(),numeric:true,engine:'tesseract',scale:2,diagnostic:'numeric-verification',candidate:s.valueFirst+' / '+s.valueSecond});}
if(s.phase==='valueTie'){var third=String(r.text||'').trim(),parts=third.split(','),digits=third;if(s.valueCandidates)s.valueCandidates.push(third);if(parts.length>1){digits='';for(var i=0;i<parts.length;i++){if(!numeric(parts[i])){digits='';break;}digits+=parts[i];}}if(numeric(digits)&&digits.length===s.panel.pairs.length){if(digits===s.valueFirst||digits===s.valueSecond){s.digitText=digits;s.valueVerified=true;return act('wait','value',0);}if(numeric(s.valueSecond)&&s.valueSecond.length===s.panel.pairs.length){s.valueThird=third;return ambiguous();}}if(!s.window||!s.window.bounds||!s.panel.pairs.length||!s.panel.pairs[0].digit){s.valueThird=third;return ambiguous();}s.valueThird=third;s.verifyDigitIndex=0;s.verifyDigits='';s.phase='verifyDigitNext';}
if(s.phase==='verifyDigitNext'){if(s.verifyDigitIndex>=s.panel.pairs.length){if(s.verifyDigits!==s.valueFirst&&s.verifyDigits!==s.valueSecond)return ambiguous();s.digitText=s.verifyDigits;s.valueVerified=true;return act('wait','value',0);}var digit=s.panel.pairs[s.verifyDigitIndex].digit,w=s.window.bounds;s.verifyDigitRegion={left:Math.max(w.left,digit.left-6),top:Math.max(w.top,digit.top-6),right:Math.min(w.right,digit.right+6),bottom:Math.min(w.bottom,digit.bottom+6)};s.phase='verifyDigitRead';return {action:'ocr',state:s,args:{region:s.verifyDigitRegion,numeric:true,engine:'tesseract',singleCharacter:true},recover:true};}
if(s.phase==='verifyDigitRead'||s.phase==='verifyDigitRapid'){var digitValue=String(r.text||'').trim();if(s.valueCandidates)s.valueCandidates.push(digitValue);if(!numeric(digitValue)||digitValue.length!==1){if(s.phase==='verifyDigitRead'){s.phase='verifyDigitRapid';return {action:'ocr',state:s,args:{region:s.verifyDigitRegion,numeric:true,engine:'rapid-digit',scale:2},recover:true};}return ambiguous();}s.verifyDigits+=digitValue;s.verifyDigitIndex++;return act('wait','verifyDigitNext',0);}
if(s.phase==='recoverClosed'){var c=s.panel.confirm,w=s.window.bounds;return act('ocr','recoverClosedText',{region:{left:Math.max(w.left,c.left-12),top:Math.max(w.top,c.top-12),right:Math.min(w.right,c.right+12),bottom:Math.min(w.bottom,c.bottom+12)}});}
if(s.phase==='recoverClosedText'){for(var i=0;i<(r.lines||[]).length;i++)if(clean(r.lines[i].text)==='confirm'){if((s.recoveryCloseAttempts||1)>=2)throw new Error('Extraction panel did not close after retry');s.recoveryCloseRetry=true;return act('step','recoverRetryStart',{label:'Rechecking extraction panel',freshFrame:true});}s.panel=null;s.recoveryCloseRetry=false;s.recoveryCloseAttempts=0;s.recoveryGrid=null;s.sub={step:'hidden',recovered:true};s.pending={window:s.window};return act('wait','grid',0);}
if(s.phase==='recoverRetryStart'){s.sub={step:'hidden',grid:s.recoveryReference,button:s.recoveryAnchor,recovery:true};s.pending={window:s.window};return act('wait','recoverPanel',0);}
if(s.phase==='closeSettleWait')return act('step','verifyClosed',{label:'Checking panel close',freshFrame:true});
if(s.phase==='verifyClosed'){var c=s.panel.confirm,w=s.window.bounds;return act('ocr','closedText',{region:{left:Math.max(w.left,c.left-12),top:Math.max(w.top,c.top-12),right:Math.min(w.right,c.right+12),bottom:Math.min(w.bottom,c.bottom+12)}});}
if(s.phase==='closedText'){
 var stillOpen=false;for(var i=0;i<(r.lines||[]).length;i++)if(clean(r.lines[i].text)==='confirm')stillOpen=true;
 if(stillOpen){if((s.closeSettleChecks||0)<4){s.closeSettleChecks=(s.closeSettleChecks||0)+1;return act('wait','closeSettleWait',500);}s.closeSettleChecks=0;if(s.closeAttempts>=2)throw new Error('Extraction panel did not close after retry');s.closeAttempts++;s.closing=true;s.sub={step:'hidden',grid:s.grid.rectangle,button:s.grid.buttons.right};s.pending={window:s.window};return act('wait','panel',0);}
 s.closeSettleChecks=0;s.clicks=0;s.batchStarted=false;s.batchRemaining=0;s.initialDigitCount=0;s.finalDigitCount=0;s.digitCountRechecking=false;s.valueVerified=false;s.previousBatchValue=null;s.verifiedValueImage=null;s.stableBatchCount=0;s.leadingZeroAttempts=0;s.leadingZeroRetry=false;s.sub={region:s.grid.buttons.right,reference:REFERENCE};return act('wait','closedButton',0);
}
if(s.phase==='pageTopScrolled'){s.sub={grid:s.grid};return act('wait','rows',0);}
if(s.phase==='sortChanged'){s.previous=null;s.previousThumb=null;s.noProgressScrolls=0;s.selectionProbeDone=false;s.sub={grid:s.grid};return act('wait','rows',0);}
if(s.phase==='scrolled'){s.pendingScrolls--;if(s.pendingScrolls>0)return proof(s.scroll.point,dummy(),'scrolled','scroll');s.sub={grid:s.grid};return act('wait','rows',0);}
if(s.phase==='scrolledBack'){s.sub={grid:s.grid};return act('wait','rows',0);}
if(s.phase==='pageAdvanced'){s.page++;s.pageStart=true;s.previous=null;s.previousThumb=null;s.scrollStep=0;s.overshootRecoveries=0;s.captureThumb=null;s.previousCaptureTask=null;s.noProgressScrolls=0;return act('page','beginPage',s.page);}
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
    return prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG|REFERENCE|READ_SOURCE/g, token => token === 'CATALOG' ? JSON.stringify(catalog) : token === 'READ_SOURCE' ? JSON.stringify(SKILL_READ_VIEW_WORKFLOW) : JSON.stringify(enabledButtonReference));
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
