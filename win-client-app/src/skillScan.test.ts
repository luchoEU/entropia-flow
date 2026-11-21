import { readFileSync } from 'node:fs';
import { executeLayoutJavaScript } from '../../chrome-extension/src/background/client/formulaJavaScript';
import { expect, it } from 'bun:test';
import { BUNDLED_SKILL_NAMES, BUNDLED_SKILL_SCANNER_WORKFLOW, skillScannerLayout, scanSkills, skillScanCsv, traverseSkillViewports, runSkillLayoutWorkflow, DEFAULT_SKILL_SCANNER_WORKFLOW, SKILL_GRID_DETECTION_WORKFLOW, SKILL_PANEL_DETECTION_WORKFLOW, SKILL_ROW_DETECTION_WORKFLOW, SKILL_SCROLLBAR_WORKFLOW, SKILL_BUTTON_WORKFLOW, SKILL_NAME_WORKFLOW, SKILL_READ_VIEW_WORKFLOW, SKILL_PAGE_ARROW_WORKFLOW, GENERIC_SKILL_SCAN_BODY, createGenericSkillScanWorkflow, type SkillScanAdapter, type SkillScanRow } from './skillScan';

it('checks the normal window when unrelated extraction-control candidates are abundant', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const window = {left: 0, top: 0, right: 1920, bottom: 1080};
    const state = {step: 'visualPairs', window, visualItems: [], pairI: 0, pairJ: 0, visualPairs: Array.from({length: 31}, () => ({}))};
    const source = `if(workflowState.step==='test')return {action:'wait',args:0,state:${JSON.stringify(state)}};\n` + SKILL_GRID_DETECTION_WORKFLOW;
    let checkedNormal = false;
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, {wait: async () => null, components: async () => {checkedNormal = true; return {components: []};}}, new AbortController().signal, executeLayoutJavaScript, {step: 'test'});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Could not uniquely identify window controls (Skills & Professions matches: 0)');
    expect(checkedNormal).toBe(true);
});

it('identifies the disabled extraction button from generic observations of the saved capture', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const window = { left: 0, top: 0, right: 1512, bottom: 846 };
    const lines = [
        { text: 'ALL CATEGORIES', bounds: { left: 35, top: 153, right: 140, bottom: 163 } },
        { text: 'Sklll', bounds: { left: 42, top: 199, right: 61, bottom: 207 } },
        { text: 'Name', bounds: { left: 65, top: 199, right: 91, bottom: 207 } },
        { text: 'Points', bounds: { left: 1009, top: 199, right: 1037, bottom: 207 } },
        { text: '2/14', bounds: { left: 996, top: 153, right: 1025, bottom: 163 } },
    ];
    const components = [
        { bounds: { left: 1039, top: 613, right: 1059, bottom: 632 }, pixels: 272 },
        { bounds: { left: 1001, top: 615, right: 1021, bottom: 632 }, pixels: 286 },
        { bounds: { left: 1085, top: 253, right: 1086, bottom: 254 }, pixels: 1 },
    ];
    const calls: string[] = [];
    const ocrRegions: unknown[] = [];
    const primitives = {
        hideOverlays: async () => { calls.push('hide'); return { window: { bounds: window } }; },
        ocr: async (args: { region: unknown }) => { calls.push('ocr'); ocrRegions.push(args.region); return { lines }; },
        components: async () => { calls.push('components'); return { components }; },
        rectangle: async () => { calls.push('rectangle'); return { rectangle: { left: 4, top: 3, right: 1080, bottom: 675 } }; },
        wait: async () => null,
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, primitives, new AbortController().signal, executeLayoutJavaScript) as { buttons: { right: typeof window }; totalPages: number };
    expect(calls.indexOf('rectangle')).toBeLessThan(calls.indexOf('ocr'));
    expect(ocrRegions).not.toContainEqual(window);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(calls).toEqual(['hide', 'components', 'rectangle', 'ocr']);
    expect(result.buttons.right).toEqual(components[0].bounds);
    expect(result.totalPages).toBe(14);
});

it('locates Skills & Professions without extraction buttons', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rect = (left: number, top: number, right: number, bottom: number) => ({left, top, right, bottom});
    const window = rect(0, 0, 1000, 700), grid = rect(5, 5, 700, 600), close = rect(680, 20, 690, 32);
    const title = {text: 'Skills & Professions', bounds: rect(40, 20, 180, 32)};
    const headers = [{text: 'ALL CATEGORIES', bounds: rect(25, 70, 145, 82)}, {text: '1/4', bounds: rect(630, 70, 670, 82)}, {text: 'Skill Name', bounds: rect(25, 110, 105, 122)}, {text: 'Rank', bounds: rect(250, 110, 290, 122)}, {text: 'Points', bounds: rect(625, 110, 670, 122)}];
    let componentReads = 0, textReads = 0, rectangleMode = '';
    const source = `if(workflowState&&workflowState.step==='pointRowsScan')return {done:true,result:{mode:workflowState.mode,rectangle:workflowState.gridRect,buttons:workflowState.visualButtons}};\n` + SKILL_GRID_DETECTION_WORKFLOW;
    const pixels = new Uint8Array(10 * 12 * 3);
    for (let y = 0; y < 12; y++) for (let x = 0; x < 10; x++) if (x === Math.round(y * 9 / 11) || x === 9 - Math.round(y * 9 / 11)) pixels.fill(255, (y * 10 + x) * 3, (y * 10 + x + 1) * 3);
    const ops = {hideOverlays: async () => ({window: {bounds: window}}), components: async () => ({components: ++componentReads === 1 ? [] : [{bounds: close, pixels: 55}]}), sample: async () => ({rgb: Buffer.from(pixels).toString('base64')}), rectangle: async (args: any) => {rectangleMode = args.rectangleMode; return {rectangle: grid};}, ocr: async () => ({lines: ++textReads === 1 ? [title] : headers}), wait: async () => null};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.mode).toBe('skills');
    expect(rectangleMode).toBe('title-enclosing');
    expect(result.rectangle).toEqual(grid);
    expect(result.buttons.right.bottom).toBeLessThanOrEqual(grid.bottom);
});

it('replays the saved Skills & Professions reference through layout detection', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const path = process.env.ENTROPIA_SKILLS_REFERENCE_OBSERVATIONS;
    if (!path) return;
    const reference = JSON.parse(readFileSync(path, 'utf8'));
    const source = SKILL_GRID_DETECTION_WORKFLOW;
    const key = (rect: {left:number;top:number;right:number;bottom:number}) => `${rect.left},${rect.top},${rect.right},${rect.bottom}`;
    // ============================================================================
    // ACT
    // ============================================================================
    const grid = await runSkillLayoutWorkflow(source, {
        hideOverlays: async () => ({window:{bounds:reference.window}}),
        components: async (args: any) => ({components:args.colorFilter.minRed === 35 ? reference.purple : reference.white}),
        sample: async (args: any) => ({rgb:reference.samples[key(args.region)]}),
        rectangle: async (args: any) => {const rectangle = reference.rectangles[key(args.anchor)]; if (!rectangle) throw new Error('No verified title rectangle'); return {rectangle};},
        ocr: async (args: any) => {const title = reference.titleReadings[key(args.region)]; return {lines:title ? title[args.engine === 'tesseract' ? 'fallback' : 'auto'] : reference.headerLines};},
        wait: async () => null,
    }, new AbortController().signal, executeLayoutJavaScript) as any;
    const rows = await runSkillLayoutWorkflow(SKILL_ROW_DETECTION_WORKFLOW, {edges: async () => ({edges:reference.edges}), ocr: async () => ({lines:reference.pointLines})}, new AbortController().signal, executeLayoutJavaScript, {grid}) as any;
    const scroll = await runSkillLayoutWorkflow(SKILL_SCROLLBAR_WORKFLOW, {components: async () => ({components:reference.thumbs})}, new AbortController().signal, executeLayoutJavaScript, {grid,rows}) as any;
    const arrow = await runSkillLayoutWorkflow(SKILL_PAGE_ARROW_WORKFLOW, {components: async () => ({components:reference.arrows})}, new AbortController().signal, executeLayoutJavaScript, {grid}) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(grid.mode).toBe('skills');
    expect(grid.totalPages).toBe(14);
    expect(rows.rows).toHaveLength(6);
    expect(rows.bottom).toBeGreaterThanOrEqual(677);
    expect(rows.bottom).toBeLessThanOrEqual(684);
    expect(scroll.atTop).toBe(true);
    expect(scroll.atBottom).toBe(false);
    expect(arrow.point.x).toBeGreaterThan(grid.pageIndicator.right);
}, 120000);

it('combines a small-window Points fallback with the original page and name readings', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const box = (left:number, top:number, right:number, bottom:number) => ({left,top,right,bottom});
    const grid = box(0,40,1040,780), area = box(0,40,1040,300);
    const first = [
        {text:'ALLCATEGORIES',bounds:box(28,145,132,158)},
        {text:'1/14',bounds:box(962,145,993,157)},
        {text:'Skill Name',bounds:box(29,186,82,200)},
        {text:'Rank',bounds:box(279,187,304,199)},
    ];
    const fallback = [
        {text:'ALL CATEGORIES',bounds:box(27,144,131,162)},
        {text:'isu',bounds:box(964,147,991,156)},
        {text:'Sadi Name',bounds:box(31,189,78,197)},
        {text:'Rank',bounds:box(281,189,302,197)},
        {text:'Ports',bounds:box(976,189,1003,197)},
    ];
    const state = {step:'headers',gridRect:grid,window:box(0,0,1512,900),headerWideRegion:area,pageRegion:area,visualButtons:{right:box(1000,730,1020,750)}};
    const source = `if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + SKILL_GRID_DETECTION_WORKFLOW;
    const ops = {ocr:async(args:any)=>({lines:args.engine==='tesseract'?fallback:first}),wait:async()=>null};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{step:'test'}) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.pointsHeader).toEqual(fallback[4].bounds);
    expect(result.pageIndicator).toEqual(first[1].bounds);
    expect(result.totalPages).toBe(14);
    const ambiguous = {ocr:async(args:any)=>({lines:args.engine==='tesseract'?[...fallback,{text:'Points',bounds:box(940,189,970,197)}]:first}),wait:async()=>null};
    await expect(runSkillLayoutWorkflow(source,ambiguous,new AbortController().signal,executeLayoutJavaScript,{step:'test'})).rejects.toThrow('Could not uniquely identify grid headers and page');
});

it('retries a narrow Points header crop when both wide OCR passes miss it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const box = (left:number, top:number, right:number, bottom:number) => ({left,top,right,bottom});
    const grid = box(0,0,1040,660), name = box(29,195,92,210), points = box(975,196,1005,210);
    const first = [{text:'ALL CATEGORIES',bounds:box(28,150,132,165)},{text:'1/14',bounds:box(960,150,994,165)},{text:'Skill Name',bounds:name},{text:'Rank',bounds:box(279,195,305,210)}];
    const state = {step:'headers',gridRect:grid,window:box(0,0,1512,900),headerWideRegion:box(0,0,1040,320),pageRegion:box(728,0,1040,165),visualButtons:{right:box(1000,600,1020,620)}};
    const source = `if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + SKILL_GRID_DETECTION_WORKFLOW;
    const calls:any[] = [];
    const ops = {ocr:async(args:any)=>{calls.push(args); return {lines:args.region?.left>700 ? [{text:'Points',bounds:points}] : first};},wait:async()=>null};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{step:'test'}) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.pointsHeader).toEqual(points);
    expect(result.totalPages).toBe(14);
    expect(calls.some(call=>call.region?.left>700 && call.region.top>name.top-40)).toBe(true);
    const ambiguous = {ocr:async(args:any)=>({lines:args.region?.left>700 ? [{text:'Points',bounds:points},{text:'Points',bounds:box(920,196,950,210)}] : first}),wait:async()=>null};
    await expect(runSkillLayoutWorkflow(source,ambiguous,new AbortController().signal,executeLayoutJavaScript,{step:'test'})).rejects.toThrow('Could not uniquely identify grid headers and page');
});

it('ignores distant game edges when locating the extraction panel right border', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = {step:'rightEdge',window:{left:0,top:0,right:1512,bottom:1000},heading:{left:1100,top:400,right:1200,bottom:412},confirm:{left:1350,top:750,right:1400,bottom:762},close:{left:1404,top:400,right:1414,bottom:412},left:1050};
    const source = `if(workflowState.step==='test')return {action:'edges',args:{},state:${JSON.stringify(state)}};\n` + SKILL_PANEL_DETECTION_WORKFLOW;
    const requests:any[] = [];
    const operations = {edges:async(args:any)=>{requests.push(args); if(!args.region)return {edges:[{position:1425},{position:1511}]}; throw new Error('bottom requested');},wait:async()=>null};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,operations,new AbortController().signal,executeLayoutJavaScript,{step:'test'})).rejects.toThrow('bottom requested');
    expect(requests[1].region.right).toBe(1424);
});

it('recognizes a skill name header with its last letter missing', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const box=(left:number,top:number,right:number,bottom:number)=>({left,top,right,bottom});
    const lines=[{text:'ALL CATEGORIES',bounds:box(25,152,127,166)},{text:'1/14',bounds:box(956,152,988,166)},{text:'Skill Nam',bounds:box(25,197,68,209)},{text:'Rank',bounds:box(274,197,299,210)},{text:'Points',bounds:box(956,197,996,209)}];
    const state={step:'headers',gridRect:box(0,0,1035,700),window:box(0,0,1200,800),visualButtons:{right:box(1000,650,1020,670)},headerWideRegion:box(0,0,1035,315)};
    const source=`if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n`+SKILL_GRID_DETECTION_WORKFLOW;
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    const result=await runSkillLayoutWorkflow(source,{ocr:async()=>({lines}),wait:async()=>null},new AbortController().signal,executeLayoutJavaScript,{step:'test'}) as any;
    expect(result.nameHeader).toEqual(lines[2].bounds);
});

it('retries a partially obscured panel bottom using a narrower left crop', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state={step:'bottomEdgeWeak',left:100,right:500,confirm:{left:400,top:300,right:450,bottom:315},window:{left:0,top:0,right:600,bottom:500}};
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(SKILL_PANEL_DETECTION_WORKFLOW,{workflowState:state,workflowResult:{edges:[]}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('edges');
    expect(result.state.step).toBe('bottomEdgeNarrow');
    expect(result.args.region).toMatchObject({left:100,right:380,top:315});
    expect(result.state.right).toBe(500);
});

it('rejects normal-window candidates that are not shaped like a close control', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const window = {left: 0, top: 0, right: 1000, bottom: 700};
    let reads = 0, rectangles = 0;
    const ops = {hideOverlays: async () => ({window: {bounds: window}}), components: async () => ({components: ++reads === 1 ? [] : [{bounds: {left: 680, top: 20, right: 690, bottom: 32}, pixels: 55}]}), sample: async () => ({rgb: Buffer.alloc(10 * 12 * 3).toString('base64')}), rectangle: async () => {rectangles++; return {};}, wait: async () => null};
    // ============================================================================
    // ACT & ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, ops, new AbortController().signal, executeLayoutJavaScript)).rejects.toThrow('Could not uniquely identify window controls');
    expect(rectangles).toBe(0);
});

it('asks for All Categories when the selector clearly names another category', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const lines = [
        { text: 'Attributes', bounds: box(38, 137, 118, 151) },
        { text: '1/1', bounds: box(1250, 137, 1285, 151) },
        { text: 'Skill Name', bounds: box(40, 192, 115, 205) },
        { text: 'Rank', bounds: box(360, 192, 395, 205) },
        { text: 'Points', bounds: box(1260, 192, 1310, 205) },
    ];
    const state = { step: 'headers', gridRect: box(0, 0, 1358, 770) };
    const source = `if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + SKILL_GRID_DETECTION_WORKFLOW;
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, { ocr: async () => ({ lines }), wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { step: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Select All Categories');
});

it('opens the category selector during detection when another category is selected', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = {step:'categoryScan',selectorRaw:[{text:'combat',bounds:{left:30,top:100,right:90,bottom:112}}],categoryIndex:0,selectorParts:[],categoryPage:{bounds:{left:400,top:100,right:440,bottom:112}},categoryHeaderTop:140,gridRect:{left:0,top:0,right:500,bottom:400},window:{left:0,top:0,right:600,bottom:500},visualButtons:{right:{left:450,top:350,right:470,bottom:370}}};
    const source = SKILL_GRID_DETECTION_WORKFLOW;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('sample');
    expect(result.state.step).toBe('categorySelectorProof');
});

it('selects only a unique All Categories option below the selector', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = {step:'categoryMenu',selectorBounds:{left:30,top:100,right:90,bottom:112},gridRect:{left:0,top:0,right:500,bottom:400}};
    const option = {text:'ALL CATEGORIES',bounds:{left:30,top:130,right:150,bottom:145}};
    const run = (lines:any[]) => Object.fromEntries(executeLayoutJavaScript(SKILL_GRID_DETECTION_WORKFLOW,{workflowState:state,workflowResult:{lines}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = run([option]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('sample');
    expect(result.state.step).toBe('categoryOptionProof');
    expect(() => run([])).toThrow('Could not uniquely identify');
    expect(() => run([option,option])).toThrow('Could not uniquely identify');
});

it('checks categories with many pages without guessing on an unclear All Categories reading', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const state = { step: 'headers', gridRect: box(0, 0, 1358, 770) };
    const source = `if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}}; if(workflowState.step==='pointRowsScan')throw new Error('category accepted');\n` + SKILL_GRID_DETECTION_WORKFLOW;
    const run = (label: string, page: string) => {
        const lines = [{ text: label, bounds: box(38, 137, 160, 151) }, { text: page, bounds: box(1250, 137, 1285, 151) }, { text: 'Skill Name', bounds: box(40, 192, 115, 205) }, { text: 'Rank', bounds: box(360, 192, 395, 205) }, { text: 'Points', bounds: box(1260, 192, 1310, 205) }];
        return runSkillLayoutWorkflow(source, { ocr: async () => ({ lines }), wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { step: 'test' });
    };
    // ============================================================================
    // ACT & ASSERT
    // ============================================================================
    await expect(run('Combat', '1/14')).rejects.toThrow('Select All Categories');
    await expect(run('ALL CATEG0RIES', '1/14')).rejects.toThrow('category accepted');
    await expect(run('ALL CATEG', '1/14')).rejects.toThrow('category accepted');
    await expect(run('ALL CATEGORIES', '1/1')).rejects.toThrow('category accepted');
    await expect(run('', '1/14')).rejects.toThrow('All Categories');
});

it('locates a covered skill header on page two from the category and aligned headers', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const lines = [
        { text: 'ALL CATEGORIES', bounds: bounds(30, 115, 137, 125) },
        { text: '2/14', bounds: bounds(986, 116, 1015, 126) },
        { text: 'Rank', bounds: bounds(288, 163, 310, 170) },
        { text: 'Points', bounds: bounds(985, 163, 1024, 170) },
    ];
    const components = [
        { bounds: bounds(992, 578, 1011, 596), pixels: 272 },
        { bounds: bounds(1030, 577, 1049, 596), pixels: 286 },
    ];
    const primitives = { hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1512, 846) } }), ocr: async () => ({ lines }), components: async () => ({ components }), rectangle: async () => ({ rectangle: bounds(4, 3, 1070, 640) }), wait: async () => null };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, primitives, new AbortController().signal, executeLayoutJavaScript) as { nameHeader: ReturnType<typeof bounds>; rankHeader: ReturnType<typeof bounds> };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.nameHeader).toEqual(bounds(30, 163, 137, 170));
    expect(result.rankHeader).toEqual(bounds(288, 163, 310, 170));
});

it('finds the leftmost increment and full value for mixed-color two- and four-digit controls', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const lines = [
        { text: 'EXTRACT SKILL', bounds: bounds(66, 19, 195, 30) },
        { text: 'EXTRACT SKILL', bounds: bounds(802, 378, 931, 388) },
        { text: 'X', bounds: bounds(1099, 377, 1108, 388) },
        { text: 'CONFIRM', bounds: bounds(1037, 627, 1098, 637) },
    ];
    const run = async (count: number, closeMissing = false, ambiguousClose = false, allWhite = false, loading = false, faint = false, farHud = false, highlightedArrow = false) => {
        const white: unknown[] = [], green: unknown[] = [];
        let reads = 0, waits = 0, fallbackReads = 0, samples = 0;
        // Explanatory text above the controls must not count as digit candidates.
        for (let i = 0; i < 80; i++) white.push({ bounds: bounds(760 + i * 4, 475, 763 + i * 4, 485), pixels: 12 });
        for (let i = 0; i < count; i++) {
            const x = 914 + 26 * i;
            (highlightedArrow && i === 0 ? green : white).push({ bounds: bounds(x, 538, x + 9, 543), pixels: 23 });
            white.push({ bounds: bounds(x, 583, x + 9, 588), pixels: 23 });
            (allWhite || i === 0 ? white : green).push({ bounds: bounds(x + 3, 556, x + 8, 566), pixels: 28 });
        }
        const primitives = {
            hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1512, 846) } }),
            rectangle: async () => ({ rectangle: bounds(737, 360, 1128, 665) }),
            sample: async () => ({ rgb: loading ? `frame-${samples++}` : 'stable' }),
            ocr: async (args: unknown) => { if ((args as { engine?: string }).engine === 'tesseract') fallbackReads++; return { lines: loading && reads++ === 0 ? [] : closeMissing ? lines.filter(line => line.text !== 'X') : lines }; },
            wait: async () => { waits++; return null; },
            edges: async (args: unknown) => {
                const value = args as { axis: string; region: { left: number }; threshold: number };
                if (faint && value.threshold === 15) return { edges: [] };
                const positions = value.axis === 'horizontal' ? [661, 664, 666] : value.region.left < 800 ? [735, 739] : [1124, 1127, 1128];
                return { edges: positions.map(position => ({ position, coverage: 95 })) };
            },
            components: async (args: unknown) => { const input = args as { region: { top: number; right: number }; colorFilter: { minRed?: number } }; return { components: input.colorFilter.minRed ? (input.region.top < 400 ? [{ bounds: bounds(1099, 377, 1107, 388), pixels: 41 }, ...(ambiguousClose ? [{ bounds: bounds(1120, 377, 1128, 388), pixels: 41 }] : []), ...(farHud && input.region.right >= 1473 ? [{bounds:bounds(1468,380,1473,386),pixels:16}] : [])] : white) : green }; },
        };
        const result = await runSkillLayoutWorkflow(SKILL_PANEL_DETECTION_WORKFLOW, primitives, new AbortController().signal, executeLayoutJavaScript, { grid: bounds(4, 3, 1070, 640), button: bounds(1030, 577, 1049, 596) }) as { increment: { x: number; y: number }; value: { left: number; right: number }; forbidden: { left: number; top: number; right: number; bottom: number }; pairs: unknown[] };
        if (loading) { expect(waits).toBe(0); expect(fallbackReads).toBe(1); }
        return result;
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const two = await run(2), four = await run(4), withoutCloseText = await run(2, true), lightOnly = await run(2, false, false, true), afterLoading = await run(2, false, false, false, true), faintBorder = await run(2, false, false, false, false, true), withHud = await run(2, true, false, false, false, false, true), highlighted = await run(2, false, false, false, false, false, false, true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(two.increment).toEqual({ x: 918, y: 540 });
    expect(afterLoading.increment).toEqual(two.increment);
    expect(faintBorder.increment).toEqual(two.increment);
    expect(withHud.increment).toEqual(two.increment);
    expect(two.forbidden).toEqual(bounds(729, 589, 1135, 673));
    expect(four.increment).toEqual(two.increment);
    expect(two.pairs).toHaveLength(2);
    expect(highlighted.pairs).toHaveLength(2);
    expect(highlighted.increment).toEqual(two.increment);
    expect(withoutCloseText.increment).toEqual(two.increment);
    expect(lightOnly.increment).toEqual(two.increment);
    expect(lightOnly.pairs).toHaveLength(2);
    await expect(run(2, true, true)).rejects.toThrow('Panel heading and close control are unclear');
    expect(four.pairs).toHaveLength(4);
    expect(four.value.right).toBeGreaterThan(two.value.right);
    expect(four.value.left).toBe(two.value.left);
});

it('waits for a newly opened panel whose contents are still loading', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let reads = 0, waits = 0, freshFrames = 0;
    const heading = { text: 'EXTRACT SKILL', bounds: { left: 720, top: 370, right: 850, bottom: 385 } };
    const primitives = {
        hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } } }),
        rectangle: async () => ({ rectangle: { left: 700, top: 350, right: 1100, bottom: 650 } }),
        ocr: async () => { reads++; return { lines: reads < 3 ? [heading] : [heading, { text: 'CONFIRM', bounds: { left: 1020, top: 610, right: 1080, bottom: 625 } }, { text: 'X', bounds: { left: 1085, top: 370, right: 1095, bottom: 385 } }] }; },
        wait: async () => { waits++; return null; },
        step: async (value: any) => { if (value.freshFrame) freshFrames++; return null; },
        edges: async () => { throw new Error('panel loaded'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(SKILL_PANEL_DETECTION_WORKFLOW, primitives, new AbortController().signal, executeLayoutJavaScript, { grid: { left: 0, top: 0, right: 1050, bottom: 700 }, button: { left: 1000, top: 600, right: 1020, bottom: 620 } });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('panel loaded');
    expect(waits).toBeGreaterThan(0);
    expect(freshFrames).toBeGreaterThan(0);
    expect(reads).toBe(3);
});

it('stops safely when a panel never finishes loading', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let waits = 0, clicks = 0;
    const primitives = {
        hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } } }),
        rectangle: async () => ({ rectangle: { left: 700, top: 350, right: 1100, bottom: 650 } }),
        ocr: async () => ({ lines: [{ text: 'EXTRACT SKILL', bounds: { left: 720, top: 370, right: 850, bottom: 385 } }] }),
        wait: async () => { waits++; return null; }, step: async () => null,
        click: async () => { clicks++; return null; },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(SKILL_PANEL_DETECTION_WORKFLOW, primitives, new AbortController().signal, executeLayoutJavaScript, { grid: { left: 0, top: 0, right: 1050, bottom: 700 }, button: { left: 1000, top: 600, right: 1020, bottom: 620 } });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('Extraction panel did not finish loading');
    expect(waits).toBe(10);
    expect(clicks).toBe(0);
});

it('retries panel labels in a tighter heading-anchored region when broad OCR misses Confirm', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const heading = { text: 'EXTRACT SKILL', bounds: { left: 1417, top: 363, right: 1560, bottom: 378 } };
    const confirm = { text: 'CONFIRM', bounds: { left: 1699, top: 665, right: 1773, bottom: 680 } };
    const close = { text: 'X', bounds: { left: 1775, top: 363, right: 1785, bottom: 378 } };
    const state = { step: 'labelsFallback', panelSearchAmbiguous: true, panelRegion: { left: 889, top: 238, right: 1873, bottom: 982 }, window: { left: 0, top: 0, right: 1920, bottom: 1080 }, button: { left: 1260, top: 717, right: 1280, bottom: 737 } };
    const source = `if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + SKILL_PANEL_DETECTION_WORKFLOW;
    const regions: any[] = [];
    let reads = 0;
    const ops = { ocr: async (args: any) => { regions.push(args.region); return { lines: ++reads === 1 ? [heading] : [close, confirm] }; }, edges: async () => { throw new Error('panel located'); }, wait: async () => null, step: async () => null };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { step: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('panel located');
    expect(regions[1].left).toBeGreaterThan(state.panelRegion.left);
    expect(regions[1].left).toBeLessThan(heading.bounds.left);
    expect(regions[1].right).toBeGreaterThan(confirm.bounds.right);
});

it('rechecks an ambiguous Confirm reading on a fresh frame without clicking', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { step: 'labelsFallback', panelSearchAmbiguous: true, panelRegion: { left: 700, top: 300, right: 1150, bottom: 750 }, window: { left: 0, top: 0, right: 1200, bottom: 800 }, button: { left: 1000, top: 600, right: 1020, bottom: 620 } };
    const source = `if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + SKILL_PANEL_DETECTION_WORKFLOW;
    const confirm = { text: 'CONFIRM', bounds: { left: 1030, top: 680, right: 1090, bottom: 695 } };
    let reads = 0, clicks = 0;
    const ops = { ocr: async () => ({ lines: ++reads === 1 ? [confirm, confirm] : [{ text: 'EXTRACT SKILL', bounds: { left: 800, top: 350, right: 900, bottom: 365 } }, { text: 'X', bounds: { left: 1100, top: 350, right: 1110, bottom: 365 } }, confirm] }), wait: async () => null, step: async () => null, click: async () => { clicks++; }, edges: async () => { throw new Error('panel located'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { step: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('panel located');
    expect(reads).toBe(2);
    expect(clicks).toBe(0);
});

it('checks fresh frames for a panel that appears after the initial capture', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let rapid = 0, fallback = 0, samples = 0;
    const primitives = {
        hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } } }),
        rectangle: async () => ({ rectangle: { left: 700, top: 350, right: 1100, bottom: 650 } }),
        ocr: async (input: unknown) => { if ((input as { engine?: string }).engine === 'tesseract') fallback++; else rapid++; return { lines: [] }; },
        sample: async () => { samples++; return { rgb: 'unchanged' }; },
        wait: async () => null,
        step: async (input: any) => { if (input.freshFrame) throw new Error('fresh frame requested'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(SKILL_PANEL_DETECTION_WORKFLOW, primitives, new AbortController().signal, executeLayoutJavaScript, { grid: { left: 0, top: 0, right: 1050, bottom: 700 }, button: { left: 1000, top: 600, right: 1020, bottom: 620 } });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('fresh frame requested');
    expect(rapid).toBe(2);
    expect(fallback).toBe(2);
    expect(samples).toBe(0);
});

it('fails safely when the panel is still absent after waiting', async () => {
    // ARRANGE
    let rapid = 0, fallback = 0;
    const primitives = {
        hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } } }),
        rectangle: async () => ({ rectangle: { left: 700, top: 350, right: 1100, bottom: 650 } }),
        ocr: async (input: unknown) => { if ((input as { engine?: string }).engine === 'tesseract') fallback++; else rapid++; return { lines: [] }; },
        sample: async () => ({}), wait: async () => null, step: async () => ({}),
    };
    // ACT
    const result = runSkillLayoutWorkflow(SKILL_PANEL_DETECTION_WORKFLOW, primitives, new AbortController().signal, executeLayoutJavaScript, { grid: { left: 0, top: 0, right: 1050, bottom: 700 }, button: { left: 1000, top: 600, right: 1020, bottom: 620 } });
    // ASSERT
    await expect(result).rejects.toThrow('Confirm label is unclear');
    expect(rapid).toBeGreaterThan(2);
    expect(fallback).toBeGreaterThan(2);
});

it('detects a panel that appears in a fresh frame without another click', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { step: 'labelsFallback', panelSearchAmbiguous: true, panelRegion: { left: 700, top: 300, right: 1150, bottom: 750 }, window: { left: 0, top: 0, right: 1200, bottom: 800 }, button: { left: 1000, top: 600, right: 1020, bottom: 620 } };
    const source = `if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + SKILL_PANEL_DETECTION_WORKFLOW;
    let reads = 0, freshFrames = 0;
    const ops = { ocr: async () => ({ lines: ++reads === 1 ? [] : [{ text: 'EXTRACT SKILL', bounds: { left: 800, top: 350, right: 900, bottom: 365 } }, { text: 'X', bounds: { left: 1100, top: 350, right: 1110, bottom: 365 } }, { text: 'CONFIRM', bounds: { left: 1030, top: 680, right: 1090, bottom: 695 } }] }), wait: async () => null, step: async (args: any) => { if (args.freshFrame) freshFrames++; }, edges: async () => { throw new Error('panel located'); } };
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { step: 'test' })).rejects.toThrow('panel located');
    expect(freshFrames).toBe(1);
    expect(reads).toBe(2);
});

it('uses enhanced numeric OCR when the page fraction is unclear', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'verifyPage', page: 1, grid: {mode: 'extract'}, seen: [], seenPages: [], pageRegion: { left: 10, top: 10, right: 60, bottom: 40 }, scroll: { atTop: true }, rows: { rows: [{ nameRegion: { left: 10, top: 50, right: 50, bottom: 70 } }] } };
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const calls: any[] = [];
    const ops = { ocr: async (args: any) => { calls.push(args); if (calls.length === 1) return { text: '114' }; if (calls.length === 2) return { text: '1/14' }; return { lines: [] }; }, wait: async () => { throw new Error('page verified'); } };
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' })).rejects.toThrow('page verified');
    expect(calls[1]).toMatchObject({ numeric: true, engine: 'page', region: state.pageRegion });
});

it('uses the enhanced page reading when resuming an interrupted scan', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const pageRegion = {left: 10, top: 10, right: 60, bottom: 40};
    const state = {phase:'continuePage', page:1, totalPages:14, pageRegion, target:{x:30,y:80}, afterInput:'sortChanged'};
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const calls: any[] = [];
    const ops = {ocr: async (args: any) => {calls.push(args); return {text: calls.length === 1 ? '114' : '1/14'};}, sample: async () => {throw new Error('page verified');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, {phase:'test'})).rejects.toThrow('page verified');
    expect(calls[1]).toMatchObject({region:pageRegion,numeric:true,engine:'page'});
});

it('falls back when the initial page indicator OCR throws', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const row = {nameRegion:{left:10,top:40,right:50,bottom:55},pointsRegion:{left:55,top:40,right:80,bottom:55}};
    const state = {phase:'scrollInfo', page:1, grid:{mode:'skills',pageIndicator:{left:10,top:10,right:40,bottom:25}}, rows:{rows:[row]}};
    const source = `function scrollMachine(){return {done:true,result:{atTop:true}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const calls: any[] = [];
    const ops = {wait:async()=>null, ocr:async(args:any)=>{calls.push(args); if(calls.length===1) throw new Error('Tesseract fallback could not read the value'); return {text:'1/14'};}, captureFrame:async()=>{throw new Error('page verified');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,state)).rejects.toThrow('page verified');
    expect(calls[1]).toMatchObject({numeric:true,engine:'page'});
});

it('verifies a dim single-digit page separately when the total remains readable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state={phase:'verifyPageFallback',page:2,totalPages:14,pageRegion:{left:0,top:0,right:43,bottom:24},grid:{mode:'extract'},scroll:{atTop:true},pageStart:false,seen:[],seenPages:[],rows:{rows:[{nameRegion:{left:20,top:40,right:100,bottom:55}}]}};
    const source=`function readMachine(){throw new Error('page verified');}\nif(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const calls:any[]=[];
    const ops={ocr:async(args:any)=>{calls.push(args);return calls.length>2?{lines:[]}:{text:args.singleCharacter?'2':'/14'};},wait:async()=>null,step:async()=>{throw new Error('page verified');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('page verified');
    expect(calls[1]).toMatchObject({engine:'tesseract',numeric:true,singleCharacter:true,region:{left:0,top:0,right:14,bottom:24}});
    const wrong={...ops,ocr:async(args:any)=>({text:args.singleCharacter?'3':'/14'})};
    await expect(runSkillLayoutWorkflow(source,wrong,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('Could not verify page 2');
});

it('verifies the dim single-digit page after continuing a paused scan', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const pageRegion = {left:0,top:0,right:43,bottom:24};
    const state = {phase:'continuePageFallback',page:2,totalPages:14,pageRegion,target:{x:30,y:80},afterInput:'sortChanged'};
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const calls: any[] = [];
    const ops = {ocr:async(args:any)=>{calls.push(args);return {text:args.singleCharacter?'2':'/14'};},sample:async()=>{throw new Error('page verified');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('page verified');
    expect(calls[1]).toMatchObject({engine:'tesseract',numeric:true,singleCharacter:true,region:{left:0,top:0,right:14,bottom:24}});
    const wrong = {...ops,ocr:async(args:any)=>({text:args.singleCharacter?'3':'/14'})};
    await expect(runSkillLayoutWorkflow(source,wrong,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('Page changed or could not be verified');
});

it('pauses and rechecks the page when covered rows cannot be detected', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'rows', sub: { step: 'fallback' }, page: 2, totalPages: 14, pageRegion: { left: 0, top: 0, right: 43, bottom: 24 }, grid: { pageIndicator: { left: 0, top: 0, right: 43, bottom: 24 } } };
    const source = `function rowMachine(s){if(s.step==='fallback')throw new Error('Could not establish skill row spacing');throw new Error('rows rechecked');}\nif(workflowState.phase==='test')return {action:'wait',args:0,state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    let pauses = 0;
    const ops = { wait: async () => null, waitForContinue: async () => { pauses++; }, ocr: async () => ({text:'2/14'}) };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, {phase:'test'});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('rows rechecked');
    expect(pauses).toBe(1);
});

it('pauses instead of repeatedly scrolling an unchanged scrollbar toward the top', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const thumb = {left:100,top:80,right:110,bottom:140};
    const state = {phase:'verifyPage',page:1,totalPages:14,started:true,pageStart:true,topNoProgress:1,topPreviousThumb:thumb,scroll:{atTop:false,thumb,point:{x:50,y:70}},grid:{mode:'extract'},pageRegion:{left:0,top:0,right:30,bottom:20}};
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const ops = {ocr:async()=>({text:'1/14'}),waitForContinue:async()=>{throw new Error('paused for recovery');},step:async(label:unknown)=>{expect(label).toBe('Scrollbar did not move. Check the game.');}};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('paused for recovery');
});

it('reuses the measured panel name line and starts after a separately detected prefix', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rectangle={left:100,top:100,right:500,bottom:400};
    const panel={rectangle,heading:{left:120,top:110,right:220,bottom:125},close:{left:470,top:110,right:485,bottom:125},confirm:{left:420,top:360,right:480,bottom:375}};
    const state={phase:'panel',sub:{},window:{bounds:{left:0,top:0,right:1000,bottom:800}},row:{name:'Aim'},panelNameBand:{rectangle,heading:panel.heading,close:panel.close,confirm:panel.confirm,region:{left:270,top:150,right:495,bottom:166}}};
    const source=`function panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toMatchObject({action:'ocr',args:{region:state.panelNameBand.region},state:{phase:'panelTitle'}});
});

it('measures the name line from full-panel OCR and trims only a separately bounded prefix', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rectangle={left:100,top:100,right:500,bottom:400};
    const panel={rectangle,heading:{left:120,top:110,right:220,bottom:125},close:{left:470,top:110,right:485,bottom:125},confirm:{left:420,top:360,right:480,bottom:375},labelLines:[{text:'Select the amount of',bounds:{left:110,top:150,right:270,bottom:162}},{text:'Aim skill you wish to extract',bounds:{left:275,top:150,right:460,bottom:162}}]};
    const state={phase:'panel',sub:{},window:{bounds:{left:0,top:0,right:1000,bottom:800}},row:{name:'Aim'}};
    const source=`function panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.panelNameBand).toEqual({rectangle,heading:panel.heading,close:panel.close,confirm:panel.confirm,region:{left:270,top:147,right:500,bottom:165}});
    expect(result.state.phase).toBe('rememberPanelAnchor');
    const singleLinePanel={...panel,labelLines:[{text:'Select the amount of Aim skill you wish to extract',bounds:{left:110,top:150,right:460,bottom:162}}]};
    const singleSource=`function panelMachine(){return {done:true,result:${JSON.stringify(singleLinePanel)}};}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const single=Object.fromEntries(executeLayoutJavaScript(singleSource,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    expect(single.state.panelNameBand.region.left).toBe(110);
});

it('remeasures the name line when the panel heading moves', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rectangle={left:100,top:100,right:500,bottom:400};
    const panel={rectangle,heading:{left:121,top:110,right:221,bottom:125},close:{left:470,top:110,right:485,bottom:125},confirm:{left:420,top:360,right:480,bottom:375}};
    const state={phase:'panel',sub:{},window:{bounds:{left:0,top:0,right:1000,bottom:800}},row:{name:'Aim'},panelNameBand:{rectangle,heading:{...panel.heading,left:120},close:panel.close,confirm:panel.confirm,region:{left:270,top:150,right:495,bottom:166}}};
    const source=`function panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toMatchObject({action:'ocr',args:{region:rectangle},state:{phase:'panelNameFull'}});
});

it('keeps a complete measured name line from the saved extraction panel OCR', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rectangle={left:1045,top:319,right:1411,bottom:625};
    const panel={rectangle,heading:{left:1105,top:338,right:1227,bottom:349},close:{left:1380,top:338,right:1390,bottom:349},confirm:{left:1323,top:584,right:1385,bottom:598},labelLines:[{text:'Select the amount of Ranged Damage Assessment skill yo_',bounds:{left:1054,top:372,right:1395,bottom:400}}]};
    const state={phase:'panel',sub:{},window:{bounds:{left:0,top:0,right:1512,bottom:846}},row:{name:'Ranged Damage Assessment'}};
    const source=`function panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.panelNameBand.region).toEqual({left:1054,top:365,right:1411,bottom:407});
    expect(result.state.phase).toBe('rememberPanelAnchor');
});

it('reads the full panel again when a measured name line is unavailable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const panel = { heading: {left:100,top:100,right:200,bottom:116}, close:{left:490,top:100,right:505,bottom:116}, confirm:{left:440,top:360,right:490,bottom:375} };
    const state = {phase:'panel',sub:{},window:{bounds:{left:0,top:0,right:1000,bottom:800}},row:{name:'Aim'}};
    const source = `function panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\nif(workflowState.phase==='test')return {action:'wait',args:0,state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const regions: any[] = [];
    const ops = {wait:async()=>null,ocr:async(args:any)=>{regions.push(args.region);if(regions.length===1)return {lines:[]};throw new Error('wider fallback');}};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('wider fallback');
    expect(regions[0]).toEqual({left:0,top:0,right:1000,bottom:800});
    expect(regions[1]).toEqual(regions[0]);
});

it('verifies the current later page after an interrupted return to page one', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const pageRegion={left:0,top:0,right:43,bottom:24};
    const state={phase:'continuePageFallback',page:1,backPage:3,totalPages:14,pageRegion,target:{x:30,y:80},afterInput:'pageBackClicked'};
    const source=`if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const calls:any[]=[];
    const ops={ocr:async(args:any)=>{calls.push(args);return {text:args.singleCharacter?'3':'/14'};},sample:async()=>{throw new Error('page verified');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('page verified');
    expect(calls[1]).toMatchObject({engine:'tesseract',singleCharacter:true});
    const wrong={...ops,ocr:async(args:any)=>({text:args.singleCharacter?'2':'/14'})};
    await expect(runSkillLayoutWorkflow(source,wrong,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('Page changed or could not be verified');
});

it('returns to page one when the initial isolated digit identifies a later page', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = {phase:'verifyPageDigit',page:1,totalPages:14,started:false,grid:{mode:'extract'}};
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const ops = {ocr:async()=>({text:'2'}),wait:async()=>{throw new Error('returning to page one');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('returning to page one');
    const started = {...state,started:true};
    const startedSource = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(started)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    await expect(runSkillLayoutWorkflow(startedSource,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('Could not verify page 1');
});

it('verifies a dim previous-page digit while returning to page one', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state={phase:'verifyBackFallback',page:1,backPage:2,totalPages:14,pageRegion:{left:0,top:0,right:43,bottom:24}};
    const source=`if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const ops={ocr:async(args:any)=>({text:args.singleCharacter?'1':'/14'}),page:async()=>{throw new Error('reached page one');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('reached page one');
    const wrong={...ops,ocr:async(args:any)=>({text:args.singleCharacter?'3':'/14'})};
    await expect(runSkillLayoutWorkflow(source,wrong,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('Could not verify previous page');
});

it('retries page OCR when the initial previous-page reading errors', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state={phase:'pageBackClicked',page:1,backPage:2,totalPages:14,pageRegion:{left:0,top:0,right:43,bottom:24}};
    const source=`if(workflowState.phase==='test')return {action:'wait',args:0,state:${JSON.stringify(state)}};\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    let reads=0;
    const ops={wait:async()=>null,ocr:async()=>{if(++reads===1)throw new Error('invalid number');return {text:'1/14'};},page:async()=>{throw new Error('reached page one');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('reached page one');
    expect(reads).toBe(2);
});

it('retries thresholded page OCR when enhanced OCR misses a digit', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = {phase:'verifyPage',page:1,totalPages:14,seen:[],seenPages:[],grid:{mode:'extract'},pageRegion:{left:0,top:0,right:40,bottom:23},scroll:{atTop:true},rows:{rows:[{nameRegion:{left:10,top:50,right:50,bottom:70}}]}};
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const calls:any[] = [];
    const ops = {ocr:async(args:any)=>{calls.push(args);if(calls.length>3)return {lines:[]};return {text:calls.length===1?'1/':calls.length===2?'1/4':'1/14'};},wait:async()=>{throw new Error('page verified');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('page verified');
    expect(calls[2]).toMatchObject({numeric:true,engine:'page-threshold',region:state.pageRegion});
});

it('rejects a page reading that disagrees with the detected total', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = {phase:'verifyPage',page:1,totalPages:14,grid:{mode:'skills'},pageRegion:{left:10,top:10,right:60,bottom:40}};
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"').replace(/READ_SOURCE/g, '"offline"');
    let reads = 0;
    const ops = {ocr: async () => {reads++; return {text:'1/4'};}};
    // ============================================================================
    // ACT & ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, {phase:'test'})).rejects.toThrow('Could not verify page 1');
    expect(reads).toBe(3);
});

it('counts only three consecutive verified extraction differences below three', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function buttonMachine(){return {done:true,result:{available:workflowState.available}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const step = (count: number, points: string, maximum: string, page = 8) => Object.fromEntries(executeLayoutJavaScript(source, { workflowState: { phase: 'closedButton', available: true, nearCount: count, seen: [], seenPages: [], cursor: 0, row: { name: 'Aim', points }, maximum, page, sortVerified: true }, workflowResult: {} }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const first = step(0, '1,002.50', '1000', 7);
    const second = step(first.state.nearCount, '1002', '1000');
    const third = step(second.state.nearCount, '1000', '1000');
    const boundary = step(2, '1003', '1000');
    const disabledSource = `function buttonMachine(){return {done:true,result:{available:false}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const disabled = Object.fromEntries(executeLayoutJavaScript(disabledSource, { workflowState: { phase: 'button', nearCount: 2, seen: [], seenPages: [], cursor: 0, row: { name: 'Aim', points: '100' }, page: 2, sortVerified: true }, workflowResult: {} }, 100000).map(item => [item.name, item.value])) as any;
    const stopped = Object.fromEntries(executeLayoutJavaScript(GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"'), { workflowState: { phase: 'nextRow', nearCount: 3, sortVerified: true }, workflowResult: {} }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect([first.state.nearCount, second.state.nearCount, third.state.nearCount]).toEqual([1, 2, 3]);
    expect(third.action).toBe('record');
    expect(boundary.state.nearCount).toBe(0);
    expect(disabled.state.nearCount).toBe(0);
    expect(stopped.action).toBe('restoreOverlays');
});

it('verifies descending points before extraction and requests a guarded sort when needed', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:workflowState.testRows};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const run = (points: string[]) => Object.fromEntries(executeLayoutJavaScript(source, { workflowState: { phase: 'read', started: true, page: 1, seen: [], seenPages: [], testRows: points.map((value, i) => ({name: `Skill ${i}`, points: value})), grid: { rectangle: {left: 0, top: 0, right: 100, bottom: 100}, pointsHeader: {left: 70, top: 20, right: 90, bottom: 30} }, window: {bounds: {left: 0, top: 0, right: 100, bottom: 100}} }, workflowResult: {} }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const descending = run(['100.00', '90.00', '80.00']);
    const ascending = run(['80.00', '90.00', '100.00']);
    const nameSorted = run(['1.00', '95.20', '5957.87']);
    const mixed = run(['1.00', '5957.87', '95.20']);
    const ascendingMinimums = run(['1', '1.00', '1']);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(descending.state.sortVerified).toBe(true);
    expect(ascending.state.afterInput).toBe('sortChanged');
    expect(ascending.state.target).toEqual({x: 80, y: 25});
    expect(nameSorted.state.afterInput).toBe('sortChanged');
    expect(mixed.state.afterInput).toBe('sortChanged');
    expect(ascendingMinimums.state.afterInput).toBe('sortChanged');
    expect(ascendingMinimums.state.target).toEqual({x: 80, y: 25});
});

it('allows a third sort click when the first was ignored and the second sorted ascending', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:workflowState.testRows};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = {phase:'read',started:true,page:1,sortAttempts:2,seen:[],seenPages:[],testRows:[{name:'A',points:'1'},{name:'B',points:'1'}],grid:{rectangle:{left:0,top:0,right:100,bottom:100},pointsHeader:{left:70,top:20,right:90,bottom:30}},window:{bounds:{left:0,top:0,right:100,bottom:100}}};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.afterInput).toBe('sortChanged');
    expect(result.state.sortAttempts).toBe(3);
});

it('releases the game before consuming Skills & Professions frame results', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'verifyPage', page: 1, seen: [], seenPages: [], pageRegion: {left: 70, top: 5, right: 95, bottom: 15}, grid: {mode: 'skills', rectangle: {left: 0, top: 0, right: 100, bottom: 100}}, scroll: {atTop: true, atBottom: true}, rows: {rows: [{nameRegion: {left: 5, top: 25, right: 40, bottom: 35}, pointsRegion: {left: 70, top: 25, right: 90, bottom: 35}, position: {x: 20, y: 30}}]} };
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"').replace(/READ_SOURCE/g, '"offline"');
    const calls: string[] = [], rows: SkillScanRow[] = [];
    const ops = { ocr: async () => ({text: '1/1'}), captureFrame: async () => { calls.push('capture'); return {snapshotId: 1}; }, queueFrameWorkflow: async () => { calls.push('queue'); return {taskId: 1}; }, restoreOverlays: async () => { calls.push('restore'); return {}; }, step: async (label: unknown) => { calls.push(String(label)); }, waitFrameWorkflow: async () => { calls.push('read'); return [{name: 'Aim', points: '100.00'}]; }, record: async (row: unknown) => { calls.push('record'); rows.push(row as SkillScanRow); }, dropFrame: async () => { calls.push('drop'); }, wait: async () => null };
    // ============================================================================
    // ACT
    // ============================================================================
    await runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, {phase: 'test'});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(calls.indexOf('restore')).toBeLessThan(calls.indexOf('read'));
    expect(calls.indexOf('record')).toBeLessThan(calls.indexOf('drop'));
    expect(calls.some(item => item.includes('use the game'))).toBe(true);
    expect(rows).toEqual([{name: 'Aim', points: '100.00', maximum: '', page: 1}]);
});

it('reconciles overlapping captured rows and rejects missing overlap', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"').replace(/READ_SOURCE/g, '"offline"');
    const initial = {phase: 'processCapture', captures: [{taskId: 1, snapshotId: 1, page: 1}, {taskId: 2, snapshotId: 2, page: 1}], captureIndex: 0, processPage: 0, seen: [], seenPages: []};
    const run = async (second: Array<{name: string; points?: string}>) => {
        const rows: SkillScanRow[] = [];
        const first = [{name: 'Aim', points: '100.00'}, {name: 'Evade', points: '90.00'}];
        const ops = {waitFrameWorkflow: async (args: any) => args.taskId === 1 ? first : second, record: async (row: unknown) => { rows.push(row as SkillScanRow); }, dropFrame: async () => null, wait: async () => null};
        const task = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, initial);
        return {task, rows};
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const good = await run([{name: 'Evade'}, {name: 'Dodge', points: '80.00'}]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await good.task;
    expect(good.rows.map(row => row.name)).toEqual(['Aim', 'Evade', 'Dodge']);
    const bad = await run([{name: 'Dodge', points: '80.00'}]);
    await expect(bad.task).rejects.toThrow('Cannot verify overlap');
    expect(bad.rows.map(row => row.name)).toEqual(['Aim', 'Evade']);
    const revisited = await run([{name: 'Evade'}, {name: 'Aim'}, {name: 'Dodge', points: '80.00'}]);
    await expect(revisited.task).rejects.toThrow('revisited');
    expect(revisited.rows.map(row => row.name)).toEqual(['Aim', 'Evade']);
});

it('captures overlapping Skills & Professions viewports before reading their rows', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `
function gridMachine(){return {done:true,result:{mode:'skills',window:{left:0,top:0,right:200,bottom:200},rectangle:{left:0,top:0,right:190,bottom:190},nameHeader:{left:10,top:40,right:60,bottom:50},pointsHeader:{left:140,top:40,right:170,bottom:50},pageIndicator:{left:145,top:20,right:170,bottom:30},buttons:{right:{left:165,top:170,right:180,bottom:185}}}};}
function rowMachine(){return {done:true,result:{top:60,bottom:140,rows:[{nameRegion:{left:10,top:60,right:70,bottom:80},pointsRegion:{left:140,top:60,right:170,bottom:80}},{nameRegion:{left:10,top:90,right:70,bottom:110},pointsRegion:{left:140,top:90,right:170,bottom:110}}]}};}
function scrollMachine(){return {done:true,result:{atTop:!s.view,atBottom:!!s.view,thumb:{left:180,right:185,top:s.view?90:50,bottom:s.view?120:80},point:{x:100,y:100}}};}
`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"').replace(/READ_SOURCE/g, '"offline"').replace("if(s.phase==='captureScrolled'){", "if(s.phase==='captureScrolled'){s.view=1;");
    const calls: string[] = [], rows: SkillScanRow[] = [], priorTasks: Array<number | undefined> = [];
    let captured = 0;
    const ops = {hideOverlays: async () => ({window: {bounds: {left:0,top:0,right:200,bottom:200}}}), page: async () => null, wait: async () => null, step: async (label: unknown) => {calls.push(String(label));}, ocr: async () => ({text:'1/1'}), sample: async () => ({rgb:'sample'}), scroll: async () => ({ok:true}), captureFrame: async () => {calls.push('capture'); return {snapshotId:++captured};}, queueFrameWorkflow: async (args: any) => {priorTasks.push(args.previousTaskId); return {taskId:args.snapshotId};}, restoreOverlays: async () => {calls.push('restore'); return {};}, waitFrameWorkflow: async (args: any) => {calls.push('read'); return args.taskId===1?[{name:'Aim',points:'100'},{name:'Evade',points:'90'}]:[{name:'Evade'},{name:'Dodge',points:'80'}];}, record: async (row: unknown) => {rows.push(row as SkillScanRow);}, dropFrame: async () => null };
    // ============================================================================
    // ACT
    // ============================================================================
    await runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(captured).toBe(2);
    expect(priorTasks).toEqual([undefined, 1]);
    expect(calls.lastIndexOf('capture')).toBeLessThan(calls.indexOf('restore'));
    expect(calls.indexOf('restore')).toBeLessThan(calls.indexOf('read'));
    expect(rows.map(row => row.name)).toEqual(['Aim','Evade','Dodge']);
});

it('captures every Skills & Professions page before restoring overlays', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"').replace(/READ_SOURCE/g, '"offline"');
    const finishCapture = (page: number) => Object.fromEntries(executeLayoutJavaScript(source, {workflowState:{phase:'captureQueued',page,totalPages:2,scroll:{atBottom:true},grid:{},captures:[],pendingSnapshot:page},workflowResult:{taskId:page}}, 100000).map(item => [item.name,item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const first = finishCapture(1), last = finishCapture(2);
    const nextPage = Object.fromEntries(executeLayoutJavaScript(source, {workflowState:{phase:'pageAdvanced',page:1,previousCaptureTask:2},workflowResult:{}}, 100000).map(item => [item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first.action).toBe('wait');
    expect(first.state.phase).toBe('pageArrow');
    expect(last.action).toBe('restoreOverlays');
    expect(last.state.captures).toEqual([{taskId:2,snapshotId:2,page:2}]);
    expect(nextPage.state.previousCaptureTask).toBeNull();
});

it('starts the bundled workflow with its embedded offline reader', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const context = {workflowState: null, workflowResult: null, workflowNow: 0};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(BUNDLED_SKILL_SCANNER_WORKFLOW, context, 100000).map(item => [item.name, item.value]));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('hideOverlays');
});

it('identifies the main skill window title and rejects an unclear title', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"').replace(/READ_SOURCE/g, '"offline"');
    const read = (text: string, fallback = false) => Object.fromEntries(executeLayoutJavaScript(source, { workflowState: {phase: fallback ? 'mainTitleFallback' : 'mainTitle', page: 1, existingPanelChecked: true, grid: {rectangle: {left: 0, top: 0, right: 100, bottom: 100}}, titleRegion: {left: 0, top: 0, right: 100, bottom: 20}}, workflowResult: {lines: [{text, bounds: {left: 5, top: 5, right: 70, bottom: 15}}]} }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ACT & ASSERT
    // ============================================================================
    expect(read('Skills & Professions').state.grid.mode).toBe('skills');
    expect(read('Extract Skill').state.grid.mode).toBe('extract');
    expect(read('unknown').action).toBe('ocr');
    expect(() => read('unknown', true)).toThrow('main skill window title');
});

it('ignores small chat-text rectangles when choosing the skill grid', async () => {
    // ARRANGE
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const components = [
        { bounds: bounds(1260, 695, 1284, 716), pixels: 300 }, { bounds: bounds(1307, 693, 1333, 717), pixels: 300 },
        { bounds: bounds(115, 847, 128, 862), pixels: 100 }, { bounds: bounds(143, 851, 157, 862), pixels: 90 }, { bounds: bounds(163, 849, 176, 862), pixels: 100 },
    ];
    const lines = [{ text: 'ALL CATEGORIES', bounds: bounds(30, 140, 150, 150) }, { text: 'Skill Name', bounds: bounds(40, 195, 100, 205) }, { text: 'Points', bounds: bounds(1250, 195, 1290, 205) }, { text: '1/14', bounds: bounds(1250, 140, 1290, 150) }];
    const operations = { hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1920, 1017) } }), components: async () => ({ components }), rectangle: async (input: unknown) => ({ rectangle: (input as { anchor: { left: number } }).anchor.left === 1307 ? bounds(0, 4, 1356, 768) : bounds(18, 767, 190, 863) }), ocr: async () => ({ lines }), wait: async () => null };
    // ACT
    const result = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript) as { buttons: { right: unknown } };
    // ASSERT
    expect(result.buttons.right).toEqual(bounds(1307, 693, 1333, 717));
});

it('rejects two plausible skill grid rectangles', async () => {
    // ARRANGE
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const components = [{ bounds: bounds(1260, 695, 1284, 716), pixels: 300 }, { bounds: bounds(1307, 693, 1333, 717), pixels: 300 }, { bounds: bounds(150, 847, 170, 867), pixels: 200 }, { bounds: bounds(190, 847, 210, 867), pixels: 200 }];
    const operations = { hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1920, 1017) } }), components: async () => ({ components }), rectangle: async (input: unknown) => ({ rectangle: (input as { anchor: { left: number } }).anchor.left === 1307 ? bounds(0, 4, 1356, 768) : bounds(10, 200, 250, 900) }), ocr: async () => ({ lines: [] }), wait: async () => null };
    // ACT
    const result = runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript);
    // ASSERT
    await expect(result).rejects.toThrow('Could not uniquely identify the grid rectangle');
});

it('resolves multiple visual grids using their bounded window titles', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bounds=(left:number,top:number,right:number,bottom:number)=>({left,top,right,bottom});
    const real={rectangle:bounds(0,2,1321,797),buttons:{left:bounds(1228,721,1252,741),right:bounds(1273,719,1296,741)}};
    const background={rectangle:bounds(0,785,297,919),buttons:{left:bounds(242,891,260,907),right:bounds(283,897,297,911)}};
    const state={step:'visualNext',pairIndex:2,visualPairs:[real.buttons,background.buttons],visualMatches:[real,background],window:bounds(0,0,1920,1080)};
    const run=(s:any,r:any)=>Object.fromEntries(executeLayoutJavaScript(SKILL_GRID_DETECTION_WORKFLOW,{workflowState:s,workflowResult:r},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const start=run(state,null);
    const first=run(start.state,null);
    const second=run(first.state,{lines:[{text:'EXTRACT SKILL',bounds:bounds(75,15,200,30)}]});
    const fallback=run(second.state,{lines:[]});
    const result=run(fallback.state,{lines:[]});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first.action).toBe('ocr');
    expect(first.args.region.bottom).toBeLessThan(real.rectangle.bottom);
    expect(second.action).toBe('ocr');
    expect(fallback.args.engine).toBe('tesseract');
    expect(result.state.visualMatches).toEqual([real]);
});

it('rejects a grid candidate clipped by the bottom of the capture', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state={step:'visualRectangle',pairIndex:0,visualPairs:[{left:{left:929,top:1026,right:973,bottom:1066},right:{left:993,top:1024,right:1045,bottom:1065}}],visualMatches:[],window:{left:0,top:0,right:1920,bottom:1080}};
    const rectangle={left:0,top:10,right:1107,bottom:1080};
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(SKILL_GRID_DETECTION_WORKFLOW,{workflowState:state,workflowResult:{rectangle}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.visualMatches).toEqual([]);
});

it('reads the page area separately when compact header OCR misses the indicator', async () => {
    // ARRANGE
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const components = [{ bounds: bounds(991, 577, 1010, 596), pixels: 250 }, { bounds: bounds(1030, 577, 1049, 596), pixels: 250 }];
    const header = [{ text: 'ALL CATEGORIES', bounds: bounds(30, 116, 150, 126) }, { text: 'Skiltl Name', bounds: bounds(32, 163, 82, 171) }, { text: 'Points', bounds: bounds(985, 163, 1012, 171) }];
    const page = { text: '1/14', bounds: bounds(986, 116, 1015, 126) };
    const requests: Array<{ region: { left: number; bottom: number }; engine?: string }> = [];
    const operations = { hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1512, 846) } }), components: async () => ({ components }), rectangle: async () => ({ rectangle: bounds(4, 3, 1070, 640) }), wait: async () => null, ocr: async (input: unknown) => { const request = input as { region: { left: number; bottom: number }; engine?: string }; requests.push(request); return { lines: request.region.left > 4 ? [page] : header }; } };
    // ACT
    const result = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript) as { pageIndicator: unknown };
    const failedPageOps = { ...operations, ocr: async (input: unknown) => { const region = (input as { region: { left: number; bottom: number } }).region; if (region.left > 4) throw new Error('page read failed'); return { lines: region.bottom >= 290 ? [...header, page] : header }; } };
    const recovered = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, failedPageOps, new AbortController().signal, executeLayoutJavaScript) as { pageIndicator: unknown };
    // ASSERT
    expect(result.pageIndicator).toEqual(page.bounds);
    expect(recovered.pageIndicator).toEqual(page.bounds);
    expect(requests).toHaveLength(2);
    expect(requests[0].region.bottom).toBeLessThan(290);
    expect(requests[1].region.left).toBeGreaterThan(4);
    expect(requests.every(request => !request.engine)).toBe(true);
});

it('retains compact page and points when later header OCR misses them', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const b=(left:number,top:number,right:number,bottom:number)=>({left,top,right,bottom});
    const page={text:'1/14',bounds:b(954,437,986,451)},points={text:'Points',bounds:b(955,483,984,494)};
    const compact=[{text:'ALL CATEGORIES',bounds:b(30,437,133,451)},page,{text:'Rank',bounds:b(278,481,304,494)},points];
    const wide=[{text:'ALL CATEGORIES',bounds:b(30,437,133,451)},page,{text:'Ranl',bounds:b(280,484,300,492)}];
    const fallback=[{text:'ALL CATEGORIES',bounds:b(29,437,133,456)},{text:'= Name',bounds:b(33,475,82,496)},{text:'Rank',bounds:b(281,484,301,492)},{text:'Pomts 4',bounds:b(955,482,994,496)},{text:'ju',bounds:b(957,440,984,450)}];
    const state={step:'headers',window:b(5,283,1502,1211),gridRect:b(5,322,1035,981),visualButtons:{right:b(995,910,1019,934),left:b(956,910,980,934)},headerRegion:b(5,322,1035,520),headerWideRegion:b(5,322,1035,620)};
    const source=`if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n`+SKILL_GRID_DETECTION_WORKFLOW;
    let n=0;const ops={wait:async()=>null,ocr:async()=>({lines:[compact,wide,fallback][n++]})};
    // ============================================================================
    // ACT
    // ============================================================================
    const result=await runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{step:'test'}) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.pageIndicator).toEqual(page.bounds);
    expect(result.pointsHeader).toEqual(points.bounds);
    expect(result.totalPages).toBe(14);
});

it('detects the grid using OCR replay from the saved game capture', async () => {
    // ARRANGE
    const path = process.env.ENTROPIA_HEADER_REPLAY;
    if (!path) return;
    const replay = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown[]>;
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const components = [{ bounds: bounds(1260, 695, 1284, 716), pixels: 300 }, { bounds: bounds(1307, 693, 1333, 717), pixels: 300 }];
    const requests: string[] = [];
    const operations = { hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1920, 1017) } }), components: async () => ({ components }), rectangle: async () => ({ rectangle: bounds(0, 4, 1356, 768) }), wait: async () => null, ocr: async (input: unknown) => { const region = (input as { region: { left: number; bottom: number } }).region; const key = region.left > 0 ? 'page' : region.bottom > 300 ? 'wide' : 'compact'; requests.push(key); return { lines: replay[key] }; } };
    // ACT
    const result = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript) as { pageIndicator: { top: number }; nameHeader: { top: number } };
    // ASSERT
    expect(result.pageIndicator.top).toBeLessThan(result.nameHeader.top);
    expect(requests).toEqual(['compact', 'page']);
});

it('retries the wider header when the compact header and page crop are incomplete', async () => {
    // ARRANGE
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const components = [{ bounds: bounds(991, 577, 1010, 596), pixels: 250 }, { bounds: bounds(1030, 577, 1049, 596), pixels: 250 }];
    const header = [{ text: 'ALL CATEGORIES', bounds: bounds(30, 116, 150, 126) }, { text: 'Skill Name', bounds: bounds(32, 163, 82, 171) }, { text: 'Points', bounds: bounds(985, 163, 1012, 171) }];
    const page = { text: '1/14', bounds: bounds(986, 116, 1015, 126) };
    const requests: Array<{ region: { left: number; bottom: number }; engine?: string }> = [];
    const operations = { hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1512, 846) } }), components: async () => ({ components }), rectangle: async () => ({ rectangle: bounds(4, 3, 1070, 640) }), wait: async () => null, ocr: async (input: unknown) => { const request = input as { region: { left: number; bottom: number }; engine?: string }; requests.push(request); return { lines: request.region.left > 4 ? [] : request.region.bottom >= 290 ? [...header, page] : header }; } };
    // ACT
    const result = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript) as { pageIndicator: unknown };
    // ASSERT
    expect(result.pageIndicator).toEqual(page.bounds);
    expect(requests).toHaveLength(3);
    expect(requests[2].region.bottom).toBeGreaterThanOrEqual(290);
    expect(requests.every(request => !request.engine)).toBe(true);
});

it('detects the grid when OCR returns many unrelated lines', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const lines = Array.from({ length: 110 }, (_, i) => ({ text: `Unrelated game scene text ${i} with long descriptions`, bounds: bounds(1200, 200 + i, 1450, 210 + i) }));
    lines.push({ text: 'ALL CATEGORIES', bounds: bounds(30, 116, 150, 126) }, { text: 'Skill Name', bounds: bounds(32, 163, 82, 171) }, { text: 'Points', bounds: bounds(985, 163, 1012, 171) }, { text: '1/14', bounds: bounds(986, 116, 1015, 126) });
    const components = [{ bounds: bounds(991, 577, 1010, 596), pixels: 250 }, { bounds: bounds(1030, 577, 1049, 596), pixels: 250 }];
    const operations = { hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1512, 846) } }), ocr: async () => ({ lines }), components: async () => ({ components }), rectangle: async () => ({ rectangle: bounds(4, 3, 1070, 640) }), wait: async () => null };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript) as { buttons: { right: unknown } };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.buttons.right).toEqual(bounds(1030, 577, 1049, 596));
});

it('finds extraction buttons among many unrelated game-scene components', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const components = Array.from({ length: 581 }, (_, i) => ({ bounds: bounds(800 + i % 300, 200 + i % 600, 801 + i % 300, 201 + i % 600), pixels: 1 }));
    components.push({ bounds: bounds(991, 577, 1010, 596), pixels: 250 }, { bounds: bounds(1030, 577, 1049, 596), pixels: 250 }, { bounds: bounds(997, 810, 1019, 823), pixels: 100 }, { bounds: bounds(1020, 807, 1040, 826), pixels: 100 });
    const lines = [{ text: 'ALL CATEGORIES', bounds: bounds(30, 116, 150, 126) }, { text: 'Skill Name', bounds: bounds(32, 163, 82, 171) }, { text: 'Points', bounds: bounds(985, 163, 1012, 171) }, { text: '1/14', bounds: bounds(986, 116, 1015, 126) }, { text: '8,318.96', bounds: bounds(981, 420, 1031, 432) }, { text: '8,186.4', bounds: bounds(988, 473, 1031, 485) }];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, { hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1512, 846) } }), ocr: async () => ({ lines }), components: async () => ({ components }), rectangle: async (value: unknown) => { if ((value as { anchor: { top: number } }).anchor.top > 700) throw new Error('unrelated rectangle'); return { rectangle: bounds(4, 3, 1070, 640) }; }, wait: async () => null }, new AbortController().signal, executeLayoutJavaScript) as { buttons: { right: unknown } };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.buttons.right).toEqual(bounds(1030, 577, 1049, 596));
});

it('keeps the first complete row when OCR reports a taller header', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const grid = { window: bounds(0, 0, 1512, 846), nameHeader: bounds(30, 160, 83, 176), rankHeader: bounds(288, 162, 311, 171), pointsHeader: bounds(985, 160, 1027, 176), buttons: { right: bounds(1030, 577, 1049, 596) } };
    const lines = [211, 265, 319, 373, 427, 481].map(y => ({ text: '8,146.35', bounds: bounds(981, y - 6, 1031, y + 6) }));
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_ROW_DETECTION_WORKFLOW, { ocr: async () => ({ lines }) }, new AbortController().signal, executeLayoutJavaScript, { grid }) as { rows: Array<{ position: { y: number } }> };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.rows.map(row => row.position.y)).toEqual([211, 265, 319, 373, 427, 481]);
});

it('uses the visible divider above the Skills & Professions detail panel as the row boundary', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const box = (left: number, top: number, right: number, bottom: number) => ({left, top, right, bottom});
    const grid = {mode:'skills',window:box(0,0,1920,1080),rectangle:box(0,80,1262,790),nameHeader:box(36,250,100,265),rankHeader:box(330,250,365,265),pointsHeader:box(1180,250,1215,265),buttons:{right:box(1240,765,1254,779)}};
    const lines = [307,366,425,484,543,602,661].map(y => ({text:'9,140.07',bounds:box(1170,y-6,1220,y+6)}));
    const regions: any[] = [];
    const ops = {edges: async () => ({edges:[{position:455,coverage:100},{position:456,coverage:100},{position:680,coverage:100}]}), ocr: async (args: any) => {regions.push(args.region); return {lines};}, wait: async () => null};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_ROW_DETECTION_WORKFLOW, ops, new AbortController().signal, executeLayoutJavaScript, {grid}) as {bottom:number;rows:Array<{nameRegion:{bottom:number}}>};
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.bottom).toBe(680);
    expect(regions[0].bottom).toBe(680);
    expect(result.rows.every(row => row.nameRegion.bottom < 680)).toBe(true);
    const unclear = runSkillLayoutWorkflow(SKILL_ROW_DETECTION_WORKFLOW, {...ops, edges: async () => ({edges: []})}, new AbortController().signal, executeLayoutJavaScript, {grid});
    await expect(unclear).rejects.toThrow('detail panel divider');
});

it('keeps the unnamed first row and excludes a partially visible row in the saved grid', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const grid = { window: rect(0, 0, 1512, 846), nameHeader: rect(42, 199, 91, 207), pointsHeader: rect(1009, 199, 1037, 207), buttons: { right: rect(1039, 613, 1059, 632) } };
    const observed = [
        ['1', 1034, 241, 1041, 252], ['95.19', 1008, 295, 1041, 305],
        ['5,957.51', 991, 349, 1041, 361], ['3,445.88', 990, 403, 1041, 415],
        ['2,236.04', 991, 457, 1042, 469], ['9,134.07', 990, 510, 1041, 522],
        ['750', 1001, 564, 1022, 570],
    ] as const;
    const lines = observed.map(([text, l, t, r, b]) => ({ text, bounds: rect(l, t, r, b) }));
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_ROW_DETECTION_WORKFLOW, { ocr: async () => ({ lines }) }, new AbortController().signal, executeLayoutJavaScript, { grid }) as { rowHeight: number; rows: Array<{ position: { y: number }; pointsRegion: { top: number; bottom: number } }> };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.rowHeight).toBe(54);
    expect(result.rows).toHaveLength(6);
    expect(result.rows.map(row => row.position.y)).toEqual([247, 301, 355, 409, 463, 517]);
    expect(result.rows[0].pointsRegion.top).toBeLessThan(241);
    expect(result.rows[0].pointsRegion.bottom).toBeGreaterThan(252);
});

it('identifies the scrollbar thumb from the saved grid without using nearby background', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const grid = { window: rect(0, 0, 1512, 846), nameHeader: rect(42, 199, 91, 207), pointsHeader: rect(1009, 199, 1037, 207), buttons: { right: rect(1039, 613, 1059, 632) } };
    const components = [{ bounds: rect(1061, 190, 1074, 404), pixels: 2782 }, { bounds: rect(1037, 295, 1041, 304), pixels: 25 }];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_SCROLLBAR_WORKFLOW, { components: async () => ({ components }) }, new AbortController().signal, executeLayoutJavaScript, { grid, rows: { top: 218, bottom: 575 } }) as { atTop: boolean; atBottom: boolean; thumb: unknown };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.thumb).toEqual(components[0].bounds);
    expect(result.atTop).toBe(true);
    expect(result.atBottom).toBe(false);
});

it('reuses the verified value when the settled digit pixels are unchanged', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source=GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const state={phase:'valueStableCompare',valueStableImage:'same',verifiedValueImage:'same',previousBatchValue:'1234',clicks:10,stableBatchCount:0,panel:{pairs:[{},{},{},{}],value:{left:1,top:1,right:10,bottom:10},close:{left:20,top:20,right:30,bottom:30},forbidden:{}},window:{bounds:{left:0,top:0,right:100,bottom:100}}};
    const run=(rgb:string)=>Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{rgb}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const unchanged=run('same');
    const changed=run('different');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(unchanged.action).toBe('step');
    expect(unchanged.state.afterInput).toBe('verifyClosed');
    expect(unchanged.state.maximum).toBe('1234');
    expect(changed.action).toBe('wait');
    expect(changed.state.maximum).toBeUndefined();
});

it('allows a bounded populated scanner workflow to exceed the former interpreter budget', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `var total=0; for(var i=0;i<6000;i++) total+=i; return {done:true,result:total};`;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(source,{},new AbortController().signal,executeLayoutJavaScript);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe(17997000);
});

it('recognizes the captured scrollbar top within one extra rounding pixel', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid={window:{left:3,top:287,right:1500,bottom:1215},nameHeader:{top:484,right:100},pointsHeader:{left:960,right:995},buttons:{right:{top:880,bottom:900,right:1013}}};
    const rows={top:500,bottom:879};
    const thumb={bounds:{left:1016,top:481,right:1028,bottom:708},pixels:2724};
    const read=(item:typeof thumb)=>runSkillLayoutWorkflow(SKILL_SCROLLBAR_WORKFLOW,{components:async()=>({components:[item]})},new AbortController().signal,executeLayoutJavaScript,{grid,rows}) as Promise<{atTop:boolean;atBottom:boolean}>;
    // ============================================================================
    // ACT
    // ============================================================================
    const atTop=await read(thumb);
    const below=await read({...thumb,bounds:{...thumb.bounds,top:482,bottom:709}});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(atTop.atTop).toBe(true);
    expect(atTop.atBottom).toBe(false);
    expect(below.atTop).toBe(false);
});

it('recognizes the captured scrollbar bottom within one extra rounding pixel', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid={window:{left:3,top:287,right:1500,bottom:1215},nameHeader:{top:484,right:100},pointsHeader:{left:960,right:995},buttons:{right:{top:880,bottom:900,right:1013}}};
    const rows={top:500,bottom:879};
    const thumb={bounds:{left:1016,top:644,right:1028,bottom:872},pixels:2733};
    const read=(item:typeof thumb)=>runSkillLayoutWorkflow(SKILL_SCROLLBAR_WORKFLOW,{components:async()=>({components:[item]})},new AbortController().signal,executeLayoutJavaScript,{grid,rows}) as Promise<{atBottom:boolean}>;
    // ============================================================================
    // ACT
    // ============================================================================
    const bottom=await read(thumb);
    const above=await read({...thumb,bounds:{...thumb.bounds,top:643,bottom:871}});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(bottom.atBottom).toBe(true);
    expect(above.atBottom).toBe(false);
});

it('recognizes the bottom when an odd-width thumb is within half its width', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid = { window: { left: 0, top: 0, right: 1500, bottom: 900 }, nameHeader: { top: 177, right: 100 }, pointsHeader: { left: 1200, right: 1239 }, buttons: { right: { top: 650, bottom: 675, right: 1264 } } };
    const rows = { top: 200, bottom: 614 };
    const components = [{ bounds: { left: 1269, top: 364, right: 1284, bottom: 606 }, pixels: 3630 }];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_SCROLLBAR_WORKFLOW, { components: async () => ({ components }) }, new AbortController().signal, executeLayoutJavaScript, { grid, rows }) as { atBottom: boolean };
    const notAtBottom = await runSkillLayoutWorkflow(SKILL_SCROLLBAR_WORKFLOW, { components: async () => ({ components: [{ ...components[0], bounds: { ...components[0].bounds, bottom: 605 } }] }) }, new AbortController().signal, executeLayoutJavaScript, { grid, rows }) as { atBottom: boolean };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.atBottom).toBe(true);
    expect(notAtBottom.atBottom).toBe(false);
});

it('verifies the actual list border after repeated unchanged bottom scrolls', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const thumb={left:1299,top:388,right:1314,bottom:664};
    const grid={rectangle:{left:0,top:2,right:1321,bottom:797},buttons:{right:{left:1273,top:719,right:1296,bottom:741}}};
    const rows={top:220,bottom:675};
    const state={phase:'read',sub:{},page:1,seen:['Aim','Evade'],seenPages:[1,1],previous:['Aim','Evade'],previousThumb:thumb,scroll:{thumb,track:{left:1255,top:186,right:1318,bottom:675},atBottom:false},noProgressScrolls:1,grid,rows};
    const source=`function readMachine(){return {done:true,result:[{name:'Aim'},{name:'Evade'}]};}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const run=(s:any,r:any)=>Object.fromEntries(executeLayoutJavaScript(source,{workflowState:s,workflowResult:r},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const probe=run(state,{});
    const accepted=run(probe.state,{edges:[{position:666,coverage:100}]});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(probe.action).toBe('edges');
    expect(accepted.state.scroll.atBottom).toBe(true);
    expect(()=>run(probe.state,{edges:[]})).toThrow('Scrolling did not advance');
    expect(()=>run(probe.state,{edges:[{position:650,coverage:100}]})).toThrow('Scrolling did not advance');
    const notNear={...state,scroll:{...state.scroll,track:{...state.scroll.track,bottom:690}}};
    expect(()=>run(notNear,{})).toThrow('Scrolling did not advance');
});

it('identifies the next-page arrow without mistaking the window border for it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid = { window: { left: 0, top: 0, right: 1512, bottom: 846 }, pageIndicator: { left: 986, top: 116, right: 1015, bottom: 126 }, buttons: { right: { left: 1030, top: 577, right: 1049, bottom: 596 } } };
    const components = [{ bounds: { left: 1071, top: 111, right: 1072, bottom: 131 }, pixels: 20 }, { bounds: { left: 1041, top: 117, right: 1046, bottom: 126 }, pixels: 19 }];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_PAGE_ARROW_WORKFLOW, { components: async () => ({ components }) }, new AbortController().signal, executeLayoutJavaScript, { grid }) as { point: { x: number; y: number } };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.point).toEqual({ x: 1043, y: 121 });
});

it('groups a dim next-page arrow split into adjacent components', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid = {window:{left:0,top:0,right:1920,bottom:1080},pageIndicator:{left:1163,top:205,right:1201,bottom:220},buttons:{right:{left:1230,top:750,right:1242,bottom:762}}};
    const components = [{bounds:{left:1228,top:209,right:1229,bottom:210},pixels:1},{bounds:{left:1229,top:210,right:1232,bottom:213},pixels:5},{bounds:{left:1229,top:213,right:1231,bottom:216},pixels:4}];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_PAGE_ARROW_WORKFLOW, {components:async () => ({components})}, new AbortController().signal, executeLayoutJavaScript, {grid}) as {point:{x:number;y:number}};
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.point).toEqual({x:1230,y:212});
    const ambiguous = [...components, {bounds:{left:1210,top:208,right:1214,bottom:216},pixels:10}];
    await expect(runSkillLayoutWorkflow(SKILL_PAGE_ARROW_WORKFLOW, {components:async () => ({components:ambiguous})}, new AbortController().signal, executeLayoutJavaScript, {grid})).rejects.toThrow('arrow is unclear');
});

it('retries a dim page arrow at a lower threshold without accepting ambiguity', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid = {window:{left:-1920,top:-1080,right:0,bottom:0},pageIndicator:{left:-700,top:-939,right:-659,bottom:-922},buttons:{right:{left:-600,top:-500,right:-580,bottom:-476}}};
    const border = {bounds:{left:-595,top:-944,right:-587,bottom:-917},pixels:216};
    const dim = {bounds:{left:-632,top:-934,right:-627,bottom:-926},pixels:16};
    const thresholds: number[] = [];
    const components = async (args: any) => {
        const threshold = args.colorFilter.minRed;
        thresholds.push(threshold);
        return {components: threshold === 60 ? [border, {bounds:{left:-632,top:-934,right:-631,bottom:-933},pixels:1}, {bounds:{left:-629,top:-931,right:-628,bottom:-930},pixels:1}] : [border, dim]};
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_PAGE_ARROW_WORKFLOW, {components}, new AbortController().signal, executeLayoutJavaScript, {grid}) as {point:{x:number;y:number}};
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(thresholds).toEqual([60, 50]);
    expect(result.point).toEqual({x:-630,y:-930});
    const ambiguous = {bounds:{left:-645,top:-934,right:-641,bottom:-926},pixels:12};
    await expect(runSkillLayoutWorkflow(SKILL_PAGE_ARROW_WORKFLOW, {components:async () => ({components:[dim, ambiguous]})}, new AbortController().signal, executeLayoutJavaScript, {grid})).rejects.toThrow('arrow is unclear');
});

it('identifies the previous-page arrow beside the page indicator', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid = { window: { left: 0, top: 0, right: 1512, bottom: 846 }, pageIndicator: { left: 986, top: 116, right: 1015, bottom: 126 }, buttons: { right: { left: 1030, top: 577, right: 1049, bottom: 596 } } };
    const components = [{ bounds: { left: 954, top: 117, right: 959, bottom: 126 }, pixels: 19 }];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_PAGE_ARROW_WORKFLOW, { components: async () => ({ components }) }, new AbortController().signal, executeLayoutJavaScript, { grid, direction: 'previous' }) as { point: { x: number; y: number } };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.point).toEqual({ x: 956, y: 121 });
});

it('distinguishes a dimmed button from its enabled reference and rejects changed imagery', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const pixels = Array.from({ length: 380 }, (_, i) => 80 + i % 140);
    const encode = (values: number[]) => Buffer.from(values.flatMap(value => [value, value, value])).toString('base64');
    const reference = encode(pixels), dimmed = encode(pixels.map(value => Math.round(value * .45))), changed = encode(pixels.map((_, i) => 80 + (i * 53) % 140));
    const run = (rgb: string) => runSkillLayoutWorkflow(SKILL_BUTTON_WORKFLOW, { sample: async () => ({ rgb }), wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { region: { left: 0, top: 0, right: 20, bottom: 19 }, reference });
    // ============================================================================
    // ACT
    // ============================================================================
    const enabled = await run(reference) as { available: boolean }, disabled = await run(dimmed) as { available: boolean };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(enabled.available).toBe(true);
    expect(disabled.available).toBe(false);
    await expect(run(changed)).rejects.toThrow('Extraction button state is unclear');
});

it('compares a scaled extraction button with its square reference', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const referencePixels = Array.from({ length: 19 * 19 }, (_, i) => 80 + (i * 37) % 140);
    const scaledPixels = Array.from({ length: 38 * 38 }, (_, i) => referencePixels[Math.floor(Math.floor(i / 38) / 2) * 19 + Math.floor((i % 38) / 2)]);
    const encode = (values: number[]) => Buffer.from(values.flatMap(value => [value, value, value])).toString('base64');
    const reference = encode(referencePixels);
    const run = (values: number[]) => runSkillLayoutWorkflow(SKILL_BUTTON_WORKFLOW, { sample: async () => ({ rgb: encode(values) }), wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { region: { left: 0, top: 0, right: 38, bottom: 38 }, reference });
    // ============================================================================
    // ACT
    // ============================================================================
    const enabled = await run(scaledPixels) as { available: boolean };
    const disabled = await run(scaledPixels.map(value => Math.round(value * .45))) as { available: boolean };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(enabled.available).toBe(true);
    expect(disabled.available).toBe(false);
});

it('rechecks a bordered button even at the reference size', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = readFileSync('src/skillScan.ts', 'utf8');
    const reference = source.match(/const BUNDLED_EXTRACTION_BUTTON = '([^']+)'/)?.[1];
    if (!reference) throw new Error('Missing button reference');
    const original = Buffer.from(reference, 'base64');
    const capture = Buffer.alloc(19 * 19 * 3);
    for (let y = 0; y < 17; y++) for (let x = 0; x < 17; x++) for (let c = 0; c < 3; c++) {
        const sx = (x + .5) * 19 / 17 - .5, sy = (y + .5) * 19 / 17 - .5;
        const x0 = Math.floor(sx), y0 = Math.floor(sy), dx = sx - x0, dy = sy - y0;
        const at = (xx: number, yy: number) => original[(yy * 19 + xx) * 3 + c];
        capture[((y + 1) * 19 + x + 1) * 3 + c] = Math.round(at(x0,y0)*(1-dx)*(1-dy)+at(x0+1,y0)*dx*(1-dy)+at(x0,y0+1)*(1-dx)*dy+at(x0+1,y0+1)*dx*dy);
    }
    const run = (rgb: string) => runSkillLayoutWorkflow(SKILL_BUTTON_WORKFLOW, {sample:async()=>({rgb}),wait:async()=>null}, new AbortController().signal, executeLayoutJavaScript, {region:{left:0,top:0,right:19,bottom:19},reference});
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await run(capture.toString('base64')) as {available:boolean};
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.available).toBe(true);
    await expect(run(Buffer.from(capture.map((_, i) => i * 37 % 256)).toString('base64'))).rejects.toThrow('Extraction button state is unclear');
});

it('classifies a captured button with a border and rejects unrelated pixels', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const path = process.env.ENTROPIA_SCALED_BUTTON_RGB;
    if (!path) return;
    const capture = JSON.parse(readFileSync(path, 'utf8')) as { width: number; height: number; rgb: string };
    const source = readFileSync('src/skillScan.ts', 'utf8');
    const reference = source.match(/const BUNDLED_EXTRACTION_BUTTON = '([^']+)'/)?.[1];
    if (!reference) throw new Error('Missing button reference');
    const pixels = Buffer.from(capture.rgb, 'base64');
    const run = (rgb: string) => runSkillLayoutWorkflow(SKILL_BUTTON_WORKFLOW, { sample: async () => ({ rgb }), wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { region: { left: 0, top: 0, right: capture.width, bottom: capture.height }, reference });
    // ============================================================================
    // ACT
    // ============================================================================
    const enabled = await run(capture.rgb) as { available: boolean };
    const dimmed = await run(Buffer.from(pixels.map(value => Math.round(value * 0.45))).toString('base64')) as { available: boolean };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(enabled.available).toBe(true);
    expect(dimmed.available).toBe(false);
    await expect(run(Buffer.from(pixels.map((_, i) => (i * 37) % 256)).toString('base64'))).rejects.toThrow('Extraction button state is unclear');
});

it('corrects an unambiguous OCR name and rejects a tie', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const catalog = ['Agility', 'Attack', 'Attach'].map(name => ({ name, normalized: name.toLowerCase() }));
    const run = (text: string) => runSkillLayoutWorkflow(SKILL_NAME_WORKFLOW, { wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { text, catalog });
    // ============================================================================
    // ACT
    // ============================================================================
    const corrected = await run('Agil1ty');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(corrected).toEqual({ name: 'Agility', distance: 1 });
    await expect(run('Attacx')).rejects.toThrow('Unknown or ambiguous skill name');
});

it('reads named rows while treating the visibly blank first position as blank', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const names = ['', 'Agility', 'Aim', 'Alertness', 'Analysis', 'Anatomy'];
    const points = ['', '95.19', '5,957.51', '3,445.88', '2,236.04', '9,134.07'];
    const rows = names.map((_, i) => ({ position: { x: 180, y: 247 + 54 * i }, nameRegion: { left: 91, top: 222 + 54 * i, right: 269, bottom: 272 + 54 * i }, pointsRegion: { left: 952, top: 222 + 54 * i, right: 1056, bottom: 272 + 54 * i } }));
    const catalog = names.slice(1).map(name => ({ name, normalized: name.toLowerCase() }));
    let blankPointsReads = 0;
    const components = async (args: unknown) => {
        const region = (args as { region: { top: number; left: number } }).region;
        return { components: region.top === 222 ? [] : [{ bounds: { left: 95, top: region.top + 10, right: 100, bottom: region.top + 20 }, pixels: 20 }] };
    };
    const ocr = async (args: unknown) => {
        const { region, numeric } = args as { region: { top: number }; numeric?: boolean };
        const i = (region.top - 222) / 54;
        if (numeric) { if (i === 0) blankPointsReads++; return { text: points[i] }; }
        return { lines: [{ text: names[i], bounds: { left: 95, top: region.top + 10, right: 150, bottom: region.top + 20 } }] };
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, { components, ocr, wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { rows, catalog }) as Array<{ blank?: boolean; name?: string; points?: string }>;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result[0].blank).toBe(true);
    expect(blankPointsReads).toBe(0);
    expect(result.slice(1).map(row => [row.name, row.points])).toEqual(names.slice(1).map((name, i) => [name, points[i + 1]]));
});

it('uses an unambiguous column reading and falls back for unclear rows', async () => {
    // ARRANGE
    const rows = [0, 1, 2, 3].map(i => ({ position: { x: 100, y: 25 + i * 50 }, nameRegion: { left: 10, top: i * 50, right: 200, bottom: 45 + i * 50 }, pointsRegion: { left: 250, top: i * 50, right: 320, bottom: 45 + i * 50 } }));
    const catalog = ['Aim', 'Agility', 'Anatomy', 'Athletics'].map(name => ({ name, normalized: name.toLowerCase() }));
    const batch = catalog.map((item, i) => ({ text: item.name, bounds: { left: 15, top: i * 50 + 10, right: 80, bottom: i * 50 + 20 } }));
    const line = (text: string, i: number) => ({ text, bounds: { left: 260, top: i * 50 + 10, right: 310, bottom: i * 50 + 20 } });
    const previousPoints = [line('9,402.73', 0), line('9,134.9', 1), line('8,451.38', 2), line('8,451.38', 2), line('100', 3), line('.25', 3)];
    const reads: number[] = [];
    const operations = { wait: async () => null, ocr: async (input: unknown) => { const top = (input as { region: { top: number } }).region.top; reads.push(top); return { text: ['9,402.73', '9,134.96', '8,451.38', '100.25'][top / 50] }; } };
    // ACT
    const result = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { rows, catalog, batch, previousPoints }) as Array<{ points: string }>;
    // ASSERT
    expect(result.map(row => row.points)).toEqual(['9,402.73', '9,134.96', '8,451.38', '100.25']);
    expect(reads).toEqual([0, 50, 50, 100, 100, 150, 150]);
});

it('falls back for integers, partial decimals, and leading zeros', async () => {
    // ARRANGE
    const rows = [0, 1, 2].map(i => ({ position: { x: 100, y: 25 + i * 50 }, nameRegion: { left: 10, top: i * 50, right: 200, bottom: 45 + i * 50 }, pointsRegion: { left: 250, top: i * 50, right: 320, bottom: 45 + i * 50 } }));
    const catalog = ['Aim', 'Agility', 'Anatomy'].map(name => ({ name, normalized: name.toLowerCase() }));
    const batch = catalog.map((item, i) => ({ text: item.name, bounds: { left: 15, top: i * 50 + 10, right: 80, bottom: i * 50 + 20 } }));
    const values = ['16', '95.1', '0120'];
    const lines = values.map((text, i) => ({ text, bounds: { left: 260, top: i * 50 + 10, right: 310, bottom: i * 50 + 20 } }));
    const reads: number[] = [];
    const operations = { wait: async () => null, ocr: async (input: unknown) => { const top = (input as { region: { top: number } }).region.top; reads.push(top); return { text: top === 0 ? '16' : top === 50 ? '95.1' : '120' }; } };
    // ACT
    const result = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { rows, catalog, batch, previousPoints: lines }) as Array<{ points: string }>;
    // ASSERT
    expect(result.map(row => row.points)).toEqual(['16', '95.1', '120']);
    expect(reads).toEqual([0, 0, 50, 50, 100, 100]);
});

it('reuses uniquely matched batch names and reads ambiguous rows individually', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rows = [0, 1, 2].map(i => ({ position: { x: 100, y: 25 + i * 50 }, nameRegion: { left: 10, top: i * 50, right: 200, bottom: 45 + i * 50 }, pointsRegion: { left: 250, top: i * 50, right: 300, bottom: 45 + i * 50 } }));
    const catalog = ['Laser Weaponry', 'Aim', 'Agility'].map(name => ({ name, normalized: name.toLowerCase().replace(/[^a-z0-9]/g, '') }));
    const batch = [
        { text: 'Laser', bounds: { left: 15, top: 10, right: 50, bottom: 20 } },
        { text: 'Weaponry', bounds: { left: 55, top: 10, right: 115, bottom: 20 } },
        { text: 'Aim', bounds: { left: 15, top: 60, right: 45, bottom: 70 } },
        { text: 'Aim', bounds: { left: 16, top: 60, right: 46, bottom: 70 } },
        { text: 'Agility', bounds: { left: 15, top: 138, right: 60, bottom: 153 } },
    ];
    const nameReads: number[] = [], componentReads: number[] = [];
    const operations = {
        components: async (input: unknown) => { const top = (input as { region: { top: number } }).region.top; componentReads.push(top); return { components: [{ bounds: { left: 15, top: top + 10, right: 20, bottom: top + 20 }, pixels: 10 }] }; },
        ocr: async (input: unknown) => { const request = input as { numeric?: boolean; region: { top: number } }; if (request.numeric) return { text: '100' }; nameReads.push(request.region.top); return { lines: [{ text: request.region.top === 50 ? 'Aim' : 'Agility', bounds: { left: 15, top: request.region.top + 10, right: 60, bottom: request.region.top + 20 } }] }; },
        wait: async () => null,
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { rows, catalog, batch }) as Array<{ name: string }>;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.map(row => row.name)).toEqual(['Laser Weaponry', 'Aim', 'Agility']);
    expect(nameReads).toEqual([50, 100]);
    expect(componentReads).toEqual([50, 100]);
});

it('skips points OCR for already recorded rows while retaining viewport names', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rows = [0, 1].map(i => ({ position: { x: 100, y: 25 + i * 50 }, nameRegion: { left: 10, top: i * 50, right: 200, bottom: 45 + i * 50 }, pointsRegion: { left: 250, top: i * 50, right: 300, bottom: 45 + i * 50 } }));
    const catalog = ['Aim', 'Agility'].map(name => ({ name, normalized: name.toLowerCase() }));
    const batch = catalog.map((entry, i) => ({ text: entry.name, bounds: { left: 15, top: 10 + i * 50, right: 60, bottom: 20 + i * 50 } }));
    const pointReads: number[] = [];
    const operations = { wait: async () => null, ocr: async (input: unknown) => { const top = (input as { region: { top: number } }).region.top; pointReads.push(top); return { text: '100.25' }; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { rows, catalog, batch, seen: ['Aim'] }) as Array<{ name: string; points?: string }>;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.map(row => row.name)).toEqual(['Aim', 'Agility']);
    expect(result[1].points).toBe('100.25');
    expect(pointReads).toEqual([50, 50]);
});

it('matches the captured long skill name against the complete catalog within the execution limit', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const nameRegion = { left: 79, top: 239, right: 284, bottom: 289 };
    const rows = [{ nameRegion, pointsRegion: { left: 950, top: 239, right: 1049, bottom: 289 }, position: { x: 180, y: 264 } }];
    const catalog = BUNDLED_SKILL_NAMES.map(name => ({ name, normalized: name.toLowerCase().replace(/[^a-z0-9]/g, '') }));
    let text = 'Spacecraft Systems';
    const operations = {
        components: async () => ({ components: [{ bounds: { left: 83, top: 250, right: 89, bottom: 260 }, pixels: 20 }] }),
        ocr: async (args: unknown) => (args as { numeric?: boolean }).numeric ? { text: '5,500.00' } : { lines: [{ text, bounds: nameRegion }] },
        wait: async () => null,
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { rows, catalog }) as Array<{ name: string; points: string }>;
    text = 'Explosive Projectile Weaponry Technologv';
    const longest = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { rows, catalog }) as Array<{ name: string }>;
    text = 'Mining Laser Operalor';
    const mining = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { rows, catalog }) as Array<{ name: string }>;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result[0].name).toBe('Spacecraft Systems');
    expect(result[0].points).toBe('5,500.00');
    expect(longest[0].name).toBe('Explosive Projectile Weaponry Technology');
    expect(mining[0].name).toBe('Mining Laser Operator');
});

it('collects seven pages and stops without advancing to page eight', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const pages: number[] = [], advances: number[] = [], results: SkillScanRow[] = [];
    const adapter: SkillScanAdapter = {
        async *rows(page) { yield { name: `Skill ${page}`, points: '9,397.31' }; },
        async readMaximum() { return '16'; },
        async nextPage(page) { advances.push(page); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    await scanSkills(adapter, new AbortController().signal, row => results.push(row), page => pages.push(page));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(advances).toEqual([1, 2, 3, 4, 5, 6]);
    expect(results).toHaveLength(7);
    expect(results[0]).toEqual({ name: 'Skill 1', points: '9,397.31', maximum: '16', page: 1 });
});

it('stops before publishing a result if cancellation occurs during a read', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController(), results: SkillScanRow[] = [];
    const adapter: SkillScanAdapter = {
        async *rows() { yield { name: 'Skill', points: '1' }; },
        async readMaximum() { controller.abort(); return '0'; },
        async nextPage() { throw new Error('unexpected page change'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = scanSkills(adapter, controller.signal, row => results.push(row), () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow();
    expect(results).toEqual([]);
});

it('escapes CSV fields and preserves zero values', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rows = [{ name: 'A, "B"', points: '1,234.50', maximum: '0', page: 1 }];
    // ============================================================================
    // ACT
    // ============================================================================
    const csv = skillScanCsv(rows);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(csv).toBe('"Skill name","Skill points","Maximum extraction"\r\n"A, ""B""","1,234.50","0"\r\n');
});

it('exports an unavailable maximum as empty rather than zero', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rows: SkillScanRow[] = [{ name: 'Agility', points: '95.19', maximum: '', page: 1 }, { name: 'Aim', points: '10', maximum: '0', page: 1 }];
    // ============================================================================
    // ACT
    // ============================================================================
    const csv = skillScanCsv(rows);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(csv).toContain('"Agility","95.19",""\r\n"Aim","10","0"');
});

it('does not request another row after the result callback cancels', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController(), events: string[] = [];
    const adapter: SkillScanAdapter = {
        async *rows() { events.push('first'); yield { name: 'Skill', points: '1' }; events.push('next'); },
        async readMaximum() { return '0'; },
        async nextPage() { events.push('page'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = scanSkills(adapter, controller.signal, () => controller.abort(), () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow();
    expect(events).toEqual(['first']);
});

it('does not begin page traversal when the page callback cancels', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController(), events: string[] = [];
    const adapter: SkillScanAdapter = {
        async *rows() { events.push('rows'); yield { name: 'Skill', points: '1' }; },
        async readMaximum() { events.push('read'); return '0'; },
        async nextPage() { events.push('page'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = scanSkills(adapter, controller.signal, () => {}, () => controller.abort());
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow();
    expect(events).toEqual([]);
});

it('stops before clicking a repeated skill on a later page and keeps prior results', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const results: SkillScanRow[] = [], reads: string[] = [];
    const adapter: SkillScanAdapter = {
        async *rows(page) { yield { name: page === 1 ? 'Skill' : ' skill ', points: '100.00' }; },
        async readMaximum(row) { reads.push(row.name); return '0'; },
        async nextPage() {},
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = scanSkills(adapter, new AbortController().signal, row => results.push(row), () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow('Duplicate skill row');
    expect(reads).toEqual(['Skill']);
    expect(results).toHaveLength(1);
});

it('rejects unreadable points and maximum values rather than treating them as zero', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const results: SkillScanRow[] = [], reads: string[] = [];
    const adapter = (points: string, maximum: string): SkillScanAdapter => ({
        async *rows() { yield { name: 'Skill', points }; },
        async readMaximum() { reads.push(points); return maximum; },
        async nextPage() {},
    });
    // ============================================================================
    // ACT
    // ============================================================================
    const invalidPoints = await scanSkills(adapter('1O0.00', '0'), new AbortController().signal, row => results.push(row), () => {}).catch(error => error);
    const invalidMaximum = await scanSkills(adapter('100.00', 'O'), new AbortController().signal, row => results.push(row), () => {}).catch(error => error);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(invalidPoints.message).toContain('Could not read a skill row');
    expect(invalidMaximum.message).toContain('Could not read the maximum');
    expect(reads).toEqual(['100.00']);
    expect(results).toEqual([]);
});


it('traverses overlapping viewports across seven pages and records disabled extraction', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let page = 1, bottom = false, changes = 0;
    const output: SkillScanRow[] = [], pages: number[] = [];
    const row = (name: string) => ({ name: `${name}${page}`, points: '12.5', position: { x: 1, y: 2 }, page });
    const operations = {
        async viewport() { return { page, atTop: !bottom, atBottom: bottom, rows: bottom ? [row('B'), row('C')] : [row('A'), row('B')] }; },
        async maximum(value: ReturnType<typeof row>) { return value.name.startsWith('B') ? null : '10'; },
        async scrollDown() { bottom = true; },
        async nextPage() { page++; bottom = false; changes++; },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    await traverseSkillViewports(operations, new AbortController().signal, result => output.push(result), value => pages.push(value));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(changes).toBe(6);
    expect(output).toHaveLength(21);
    expect(output.filter(value => value.maximum === '')).toHaveLength(7);
});

it('stops before reading new rows when scrolling loses overlap', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let scrolled = false, reads = 0;
    const row = (name: string) => ({ name, points: '2', position: { x: 1, y: 2 }, page: 1 });
    const operations = {
        async viewport() { return { page: 1, atTop: !scrolled, atBottom: false, rows: scrolled ? [row('C')] : [row('A'), row('B')] }; },
        async maximum() { reads++; return '3'; },
        async scrollDown() { scrolled = true; },
        async nextPage() { throw new Error('Unexpected page change'); },
    };
    const results: SkillScanRow[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = traverseSkillViewports(operations, new AbortController().signal, value => results.push(value), () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow('Cannot verify row overlap');
    expect(results.map(value => value.name)).toEqual(['A', 'B']);
    expect(reads).toBe(2);
});


it('runs a layout-authored sequence using only supplied asynchronous primitives', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `
        if (!workflowState) return { action: 'read', args: 4, state: { step: 1 } };
        return { done: true, result: workflowResult + 1 };
    `;
    const calls: unknown[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(source, { read: async value => { calls.push(value); return 7; } }, new AbortController().signal, executeLayoutJavaScript);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe(8);
    expect(calls).toEqual([4]);
    await expect(runSkillLayoutWorkflow("return { action: 'clickConfirm' };", {}, new AbortController().signal, executeLayoutJavaScript)).rejects.toThrow('Unknown scanner workflow action');
});

it('preserves a scanner workflow through layout export, import, and rendering', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { savedToExportLayout, exportToSavedLayout, savedToRenderLayout } = await import('../../chrome-extension/src/stream/data.convert');
    const source = "return { action: 'capture' };";
    const layout = { name: 'My scanner', author: 'Player', lastModified: 1, scannerWorkflow: source };
    // ============================================================================
    // ACT
    // ============================================================================
    const restored = exportToSavedLayout(savedToExportLayout(layout));
    const rendered = savedToRenderLayout(restored);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(restored.scannerWorkflow).toBe(source);
    expect(rendered.scannerWorkflow).toBe(source);
});

it('does not execute another workflow step after cancellation', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController();
    let calls = 0;
    const source = "return { action: 'capture', state: {} };";
    // ============================================================================
    // ACT
    // ============================================================================
    const running = runSkillLayoutWorkflow(source, { capture: async () => { calls++; controller.abort(); return null; } }, controller.signal, executeLayoutJavaScript);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(running).rejects.toThrow();
    expect(calls).toBe(1);
});

it('lets a layout handle an opted-in primitive failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `if (!workflowState.step) return {action: 'click', recover: true, state: {step: 1}}; if (workflowResult.error) return {action: 'restore', state: {step: 2}}; return {done: true};`;
    const calls: string[] = [];
    const primitives = { click: async () => { calls.push('click'); throw new Error('target changed'); }, restore: async () => { calls.push('restore'); return null; } };
    const evaluator = (program: string, context: Record<string, unknown>, steps: number) => {
        if ((context.workflowState as { step?: number })?.step === 2) return [{ name: 'done', value: true }];
        return executeLayoutJavaScript(program, context, steps);
    };
    // ============================================================================
    // ACT
    // ============================================================================
    await runSkillLayoutWorkflow(source, primitives, new AbortController().signal, evaluator, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(calls).toEqual(['click', 'restore']);
});


it('runs the editable default workflow through seven pages', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let page = 1, value = 1, increments = 0;
    const recorded: unknown[] = [], pages: unknown[] = [];
    const actions = {
        hideOverlays: async () => ({ window: { id: 1 } }), restoreOverlays: async () => ({}), findGrid: async () => ({}), page: async (v: unknown) => { pages.push(v); return {}; },
        readRows: async () => ({ page, atTop: true, atBottom: true, rows: [{ name: `Skill${page}`, points: '123.45', page }] }),
        selectSkill: async () => ({}), verifySelected: async () => ({ matches: true }), openPanel: async () => { value = 1; return { available: page !== 2 }; },
        findPanel: async () => ({ found: true }), readValue: async () => ({ value: String(value) }),
        increment: async () => { increments++; value = 2; return {}; }, closePanel: async () => ({}),
        record: async (row: unknown) => { recorded.push(row); return {}; }, nextPage: async () => { page++; return {}; },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(DEFAULT_SKILL_SCANNER_WORKFLOW, actions, new AbortController().signal, executeLayoutJavaScript, { window: { id: 1 } });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(recorded).toHaveLength(7);
    expect((recorded[1] as SkillScanRow).maximum).toBe('');
    expect((recorded[0] as SkillScanRow).maximum).toBe('2');
    expect(increments).toBe(60);
    expect(result).toEqual(recorded);
});

it('stops the layout workflow after ten changing increments', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let value = 0, increments = 0;
    let recorded: SkillScanRow | undefined;
    const operations = {
        hideOverlays: async () => ({ window: { id: 1 } }), restoreOverlays: async () => ({}), findGrid: async () => ({}), page: async () => ({}),
        readRows: async () => ({ page: 1, atTop: true, atBottom: true, rows: [{ name: 'Aim', points: '10' }] }),
        selectSkill: async () => ({}), verifySelected: async () => ({ matches: true }), openPanel: async () => ({ available: true }),
        findPanel: async () => ({ found: true }), readValue: async () => ({ value: String(value) }),
        increment: async () => { value++; increments++; return {}; }, closePanel: async () => ({}), record: async (row: unknown) => { recorded = row as SkillScanRow; throw new Error('recorded'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(DEFAULT_SKILL_SCANNER_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { window: { id: 1 } });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('recorded');
    expect(recorded?.maximum).toBe('10');
    expect(increments).toBe(10);
});

it('traverses eight pages with overlapping viewports through generic layout actions', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `
function gridMachine(){return {done:true,result:{mode:'extract',window:{left:0,top:0,right:1512,bottom:846},rectangle:{left:4,top:3,right:1070,bottom:640},nameHeader:{left:32,top:163,right:82,bottom:171},pointsHeader:{left:985,top:163,right:1012,bottom:171},pageIndicator:{left:986,top:116,right:1015,bottom:126},buttons:{left:{left:991,top:577,right:1010,bottom:596},right:{left:1030,top:577,right:1049,bottom:596}}}};}
function rowMachine(){s.testRows=(s.testRows||0)+1;return {done:true,result:{top:182,bottom:539,rowHeight:54,rows:[{nameRegion:{left:80},position:{x:180,y:210}},{nameRegion:{left:80},position:{x:180,y:264}}]}};}
function scrollMachine(){return {done:true,result:{atTop:s.testView!==1,atBottom:s.testView===1,point:{x:530,y:340}}};}
function readMachine(){var v=s.testView||0;return {done:true,result:v===0?[{name:'Skill '+s.page+' A',points:String(900-s.page*100),position:{x:180,y:210}},{name:'Skill '+s.page+' B',points:String(890-s.page*100),position:{x:180,y:264}}]:[{name:'Skill '+s.page+' B',points:String(890-s.page*100),position:{x:180,y:210}},{name:'Skill '+s.page+' C',points:String(880-s.page*100),position:{x:180,y:264}}]};}
function buttonMachine(){return {done:true,result:{available:s.row.name.slice(-1)==='A'}};}
function panelMachine(){return {done:true,result:{labelLines:[{text:'Select the amount of '+s.row.name+' skill you wish to extract',bounds:{left:760,top:400,right:1080,bottom:414}}],heading:{left:802,top:378,right:931,bottom:388},close:{left:1099,top:377,right:1108,bottom:388},confirm:{left:1037,top:627,right:1098,bottom:637},forbidden:{left:737,top:597,right:1127,bottom:665},increment:{x:918,y:540},value:{left:914,top:554,right:951,bottom:568},pairs:[{digit:{left:917,top:556,right:922,bottom:566}},{digit:{left:942,top:556,right:948,bottom:566}}]}};}
function pageMachine(){return {done:true,result:{point:{x:1043,y:121}}};}
`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"')
        .replace("if(s.phase==='scrolled'){s.pendingScrolls--;", "if(s.phase==='scrolled'){s.testView=1;s.pendingScrolls--;")
        .replace("if(s.phase==='pageTopScrolled'){", "if(s.phase==='pageTopScrolled'){s.testView=0;")
        .replace("if(s.phase==='restored')return {done:true,result:s.seen};", "if(s.phase==='restored')return {done:true,result:s.testRows};");
    let page = 1, view = 0, selected = '', value = '01', advances = 0, scrolls = 0, revision = 0;
    const rows: SkillScanRow[] = [], pages: number[] = [];
    const bounds = { left: 1, top: 1, right: 2, bottom: 2 };
    const operations = {
        rectangle: async () => ({ rectangle: { left: 700, top: 300, right: 1200, bottom: 700 } }),
        hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } } }),
        restoreOverlays: async () => ({}), wait: async () => null, step: async () => null,
        page: async (n: unknown) => { pages.push(n as number); }, sample: async () => ({ rgb: String(revision) }),
        ocr: async (input: unknown) => {
            const a = input as { numeric?: boolean; engine?: string; region: { left: number; top: number } };
            if (a.engine === 'rapid') return { text: value };
            if (a.region.top < 130) return { text: `${page}/8`, lines: [{ text: `${page}/8`, bounds }] };
            if (a.numeric) return { text: a.region.left < 930 ? value[0] : value[1] };
            if (a.region.left === 0) return { lines: [] };
            return { lines: [{ text: selected, bounds }] };
        },
        click: async (input: unknown) => {
            const { point } = input as { point: { x: number; y: number } }; revision++;
            if (point.x === 1043) { page++; advances++; }
            else if (point.x === 180) selected = `Skill ${page} ${view === 0 ? point.y === 210 ? 'A' : 'B' : point.y === 210 ? 'B' : 'C'}`;
            else if (point.x === 1039) value = '01';
            else if (point.x === 918) value = '11';
            return { ok: true };
        },
        scroll: async (input: unknown) => { const { delta } = input as { delta: number }; view = delta > 0 ? 0 : 1; scrolls++; revision++; return { ok: true }; },
        record: async (row: unknown) => { rows.push(row as SkillScanRow); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow('Reached the last page before three consecutive skills met the extraction threshold');
    expect(rows).toHaveLength(24);
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(advances).toBe(7);
    expect(scrolls).toBe(15);
    expect(rows[0]).toEqual({ name: 'Skill 1 A', points: '800', maximum: '11', page: 1 });
    expect(rows[1].maximum).toBe('');
    expect(rows[23].name).toBe('Skill 8 C');
}, 20000);

it('records the maximum after batches stop increasing the value', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `
function gridMachine(){return {done:true,result:{mode:'extract',window:{left:0,top:0,right:1512,bottom:846},rectangle:{left:4,top:3,right:1070,bottom:640},nameHeader:{left:32,top:163,right:82,bottom:171},pointsHeader:{left:985,top:163,right:1012,bottom:171},pageIndicator:{left:986,top:116,right:1015,bottom:126},buttons:{left:{left:991,top:577,right:1010,bottom:596},right:{left:1030,top:577,right:1049,bottom:596}}}};}
function rowMachine(){return {done:true,result:{top:182,bottom:539,rows:[{nameRegion:{left:80},position:{x:180,y:210}}]}};}
function scrollMachine(){return {done:true,result:{atTop:true,atBottom:true,point:{x:530,y:340}}};}
function readMachine(){return {done:true,result:[{name:'Aim',points:'100',position:{x:180,y:210}},{name:'Evade',points:'90',position:{x:180,y:264}}]};}
function buttonMachine(){return {done:true,result:{available:true}};}
function panelMachine(){return {done:true,result:{labelLines:[{text:'Select the amount of '+s.row.name+' skill you wish to extract',bounds:{left:760,top:400,right:1080,bottom:414}}],heading:{left:802,top:378,right:931,bottom:388},close:{left:1099,top:377,right:1108,bottom:388},confirm:{left:1037,top:627,right:1098,bottom:637},forbidden:{left:737,top:597,right:1127,bottom:665},increment:{x:918,y:540},search:{left:880,top:510,right:980,bottom:580},value:{left:914,top:554,right:951,bottom:568},pairs:[{digit:{left:917,top:556,right:922,bottom:566}},{digit:{left:942,top:556,right:948,bottom:566}}]}};}
function pageMachine(){throw new Error('Unexpected page advance');}
`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let value = 0, increments = 0, fullReads = 0, digitReads = 0, titleReads = 0, componentReads = 0, recorded: SkillScanRow | undefined;
    let revision = 0;
    const operations = {
        rectangle: async () => ({ rectangle: { left: 700, top: 300, right: 1200, bottom: 700 } }),
        hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } } }), wait: async () => null, step: async () => null, page: async () => null, sample: async (args: any) => ({ rgb: args.region && args.region.top === 554 ? String(revision) : 'anchor' }),
        ocr: async (input: unknown) => { const a = input as { numeric?: boolean; region: { left: number; right: number; top: number } }; if (a.region.top < 130) return { text: '1/14' }; if (!a.numeric && a.region.left !== 0 && a.region.top < 600) titleReads++; if (a.numeric) { if (a.region.right - a.region.left > 30) { fullReads++; return { text: value === 1 ? '00' : String(value).padStart(2, '0') }; } digitReads++; return { text: String(value).padStart(2, '0')[a.region.left < 930 ? 0 : 1] }; } return { lines: a.region.left === 0 ? [] : [{ text: 'Aim', bounds: { left: 1, top: 1, right: 2, bottom: 2 } }] }; },
        components: async () => { componentReads++; return {}; },
        click: async (input: unknown) => { revision++; const a = input as { point: { x: number }; clickCount?: number }; if (a.point.x === 918) { value = Math.min(25, value + (a.clickCount || 1)); increments += a.clickCount || 1; } return { ok: true }; },
        record: async (row: unknown) => { recorded = row as SkillScanRow; throw new Error('recorded'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('recorded');
    expect(increments).toBe(26);
    expect(recorded?.maximum).toBe('25');
    expect(fullReads).toBeGreaterThanOrEqual(4);
    expect(digitReads).toBe(0);
    expect(componentReads).toBeGreaterThanOrEqual(1);
    expect(titleReads).toBeGreaterThanOrEqual(1);
});

it('keeps the current capture while reading individual extraction digits', async () => {
    // ARRANGE
    const body = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'readDigit', digitIndex: 0, panel: { pairs: [{ digit: { left: 10, top: 10, right: 15, bottom: 20 } }] } };
    let observed: unknown;
    // ACT
    const run = runSkillLayoutWorkflow(body, { step: async (value: unknown) => { observed = value; throw new Error('observed'); } }, new AbortController().signal, executeLayoutJavaScript, state);
    await expect(run).rejects.toThrow('observed');
    // ASSERT
    expect(observed).toEqual({ label: 'Reading extraction digit 1 of 1', reuseFrame: true });
});

it('waits after input and records the value after ten clicks', async () => {
    // ARRANGE
    const body = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const increment = { x: 918, y: 540 };
    const panel = { increment, forbidden: { left: 737, top: 597, right: 1127, bottom: 665 }, close: { left: 1099, top: 377, right: 1108, bottom: 388 }, value: { left: 914, top: 554, right: 951, bottom: 568 }, pairs: [{ digit: { left: 917, top: 556, right: 922, bottom: 566 } }, { digit: { left: 942, top: 556, right: 948, bottom: 566 } }] };
    const base = { panel, row: { name: 'Aim' }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } }, clicks: 1 };
    const first = `if(workflowState.phase==='test')return {action:'click',args:{},state:${JSON.stringify({ ...base, phase: 'inputDone', afterInput: 'preparePanel', target: increment, inputKind: 'click' })}};\n` + body;
    const waits: number[] = [];
    const firstRun = runSkillLayoutWorkflow(first, { click: async () => ({ ok: true }), wait: async (n: unknown) => { waits.push(n as number); throw new Error('observed wait'); } }, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ACT
    await expect(firstRun).rejects.toThrow('observed wait');
    const second = `if(workflowState.phase==='test')return {action:'wait',args:0,state:${JSON.stringify({ ...base, clicks: 10, phase: 'value', digitText: '11', digitIndex: 2, previousBatchValue:'11', stableBatchCount:1 })}};\n` + body;
    const delayedWaits: number[] = [], steps: string[] = [];
    const secondRun = runSkillLayoutWorkflow(second, {
        wait: async (n: unknown) => { delayedWaits.push(n as number); },
        ocr: async () => ({ text: '11' }),
        step: async (label: unknown) => { steps.push(label as string); throw new Error('next action'); },
    }, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    await expect(secondRun).rejects.toThrow('next action');
    // ASSERT
    expect(waits).toEqual([800]);
    expect(delayedWaits).toEqual([0, 0]);
    expect(steps).toEqual(['Closing extraction panel']);

    const maximumWaits: number[] = [], maximumSteps: string[] = [];
    const maximumRun = runSkillLayoutWorkflow(second, {
        wait: async (n: unknown) => { maximumWaits.push(n as number); },
        ocr: async (input: unknown) => { const value = input as { engine?: string; region: { left: number; right: number } }; if (value.engine === 'rapid') return { text: '11' }; const area = value.region; return { text: area.right - area.left > 30 ? '01' : area.left < 930 ? '0' : '1' }; },
        step: async (label: unknown) => { if (label === 'Closing extraction panel') { maximumSteps.push(label as string); throw new Error('close after recheck'); } },
    }, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    await expect(maximumRun).rejects.toThrow('close after recheck');
    expect(maximumWaits.filter(n => n > 0)).toEqual([]);
    expect(maximumSteps).toEqual(['Closing extraction panel']);
});

it('reads an uncertain digit with original-size single-character Tesseract', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const body = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'fullValue', digitIndex: 1, digitText: '1', digitRegion: { left: 100, top: 100, right: 111, bottom: 117 }, panel: { pairs: [{}, {}, {}, {}] }, window: { bounds: { left: 0, top: 0, right: 300, bottom: 300 } } };
    const source = `if(workflowState.phase==='test')return {action:'wait',args:0,state:${JSON.stringify(state)}};\n` + body;
    let request: any, waits = 0;
    const operations = { wait: async () => { if (++waits > 1) throw new Error('digit accepted'); return { text: '' }; }, ocr: async (args: any) => { request = args; return { text: '0' }; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('digit accepted');
    expect(request).toMatchObject({ engine: 'tesseract', numeric: true, singleCharacter: true, region: { left: 96, top: 96, right: 115, bottom: 121 } });
});

it('parks the pointer away from the sortable skill headers', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const body = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'proof', target: { x: 200, y: 250 }, forbidden: { left: 1, top: 1, right: 3, bottom: 3 }, afterInput: 'selected', inputKind: 'click', grid: { rectangle: { left: 5, top: 5, right: 1005, bottom: 700 }, nameHeader: { left: 35, top: 195, right: 105, bottom: 210 }, buttons: { right: { left: 900, top: 650, right: 920, bottom: 670 } } }, window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } } };
    const source = `if(workflowState.phase==='test')return {action:'sample',args:{},state:${JSON.stringify(state)}};\n` + body;
    let park: any;
    const operations = { sample: async () => ({ rgb: 'proof' }), click: async (args: any) => { park = args.park; throw new Error('click observed'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('click observed');
    expect(park).toEqual({ x: 505, y: 13 });
});

it('keeps the pointer at a safe increase target between batches', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'proof', target: { x: 200, y: 200 }, forbidden: { left: 300, top: 300, right: 400, bottom: 400 }, afterInput: 'preparePanel', inputKind: 'click', batchRemaining: 10, clicks: 10, grid: { rectangle: { left: 0, top: 0, right: 1000, bottom: 700 }, buttons: { right: { left: 900, top: 650, right: 920, bottom: 670 } } }, window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } }, panel: { value: { left: 500, top: 400, right: 550, bottom: 420 }, forbidden: { left: 300, top: 300, right: 400, bottom: 400 }, rectangle: { left: 100, top: 100, right: 600, bottom: 500 } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: { rgb: 'proof' } }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.responseInput.park).toBeUndefined();
    const overlapping = { ...state, panel: { ...state.panel, value: { left: 210, top: 210, right: 250, bottom: 240 } } };
    const guarded = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: overlapping, workflowResult: { rgb: 'proof' } }, 100000).map(item => [item.name, item.value])) as any;
    expect(guarded.state.responseInput.park).toEqual({ x: 500, y: 8 });
    const confirmation = { ...state, batchRemaining: 1 };
    const parked = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: confirmation, workflowResult: { rgb: 'proof' } }, 100000).map(item => [item.name, item.value])) as any;
    expect(parked.state.responseInput.park).toEqual({ x: 500, y: 8 });
});

it('stops after repeated scrolls do not move the thumb or reveal new rows', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const thumb = { left: 1269, top: 364, right: 1284, bottom: 606 };
    const state = { phase: 'read', sub: {}, page: 1, seen: ['Aim', 'Evade'], seenPages: [1, 1], previous: ['Aim', 'Evade'], previousThumb: thumb, scroll: { thumb, atBottom: false }, noProgressScrolls: 1 };
    const source = `function readMachine(){return {done:true,result:[{name:'Aim'},{name:'Evade'}]};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, { wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Scrolling did not advance');
});

it('remaps the viewport when a different known skill is selected', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const body = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[{name:"Aim",normalized:"aim"},{name:"Pyrokinesis",normalized:"pyrokinesis"}]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'detailQuick', row: { name: 'Aim' }, selectionAttempts: 1, seen: [], seenPages: [], page: 1, visibleNames: ['Aim', 'Pyrokinesis'], grid: {} };
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + body;
    let reads = 0;
    const operations = { ocr: async () => { reads++; return { lines: [{ text: 'Pyrokinesis' }] }; }, wait: async () => { throw new Error('remapping'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('remapping');
    expect(reads).toBe(1);
});

it('uses the remapped position only when the intended skill is still next', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const body = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'read', sub: {}, seen: ['Evade'], seenPages: [3], page: 3, previous: ['Evade', 'Aim'], selectionRecoveryName: 'Aim', selectionProbeDone: true, rows: { rows: [{ nameRegion: { left: 10, top: 60, right: 160, bottom: 100 } }, { nameRegion: { left: 10, top: 100, right: 160, bottom: 140 } }] }, window: { bounds: { left: 0, top: 0, right: 300, bottom: 300 } }, grid: { rectangle: { left: 0, top: 0, right: 290, bottom: 290 }, nameHeader: { left: 10, top: 20 }, buttons: { right: { left: 250, top: 250, right: 270, bottom: 270 } } } };
    const source = `function readMachine(){return {done:true,result:[{name:'Evade',position:{x:80,y:80}},{name:'Aim',position:{x:80,y:120}}]};}\n` + body;
    let region: any;
    const operations = { wait: async () => null, step: async () => null, ocr: async () => ({ lines: [{ text: 'Aim' }] }), sample: async (args: any) => { region = args.region; throw new Error('remapped position'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('remapped position');
    expect(region).toEqual({ left: 78, top: 118, right: 83, bottom: 123 });
    const missing = `function readMachine(){return {done:true,result:[{name:'Evade',position:{x:80,y:80}},{name:'Other',position:{x:80,y:120}}]};}\n` + body;
    await expect(runSkillLayoutWorkflow(missing, operations, new AbortController().signal, executeLayoutJavaScript, { ...state, previous: null })).rejects.toThrow('Could not safely remap selected skill Aim');
});

it('scrolls forward after selection recovery returns to a verified earlier viewport', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:[{name:'First Aid'},{name:'Avoidance'},{name:'Scourging'}]};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'read', sub: {}, page: 4, started: true, sortVerified: true, seen: ['First Aid', 'Avoidance', 'Scourging'], seenPages: [4, 4, 4], previous: ['Scourging', 'Computer', 'Reclaiming'], selectionRecoveryName: 'Computer', window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } }, grid: { rectangle: { left: 0, top: 0, right: 1100, bottom: 700 } }, scroll: { point: { x: 530, y: 340 }, thumb: { left: 1, top: 2, right: 3, bottom: 4 }, atBottom: false } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('step');
    expect(result.state.afterInput).toBe('scrolled');
    expect(result.state.scrollDelta).toBe(-120);
    expect(result.state.previous).toEqual(['First Aid', 'Avoidance', 'Scourging']);
    expect(result.state.selectionRecoveryName).toBe('Computer');
});

it('does not scroll forward past an unrecorded row during selection recovery', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:[{name:'First Aid'},{name:'Avoidance'},{name:'Scourging'}]};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'read', sub: {}, page: 4, started: true, sortVerified: true, seen: ['First Aid', 'Scourging'], seenPages: [4, 4], previous: ['Scourging', 'Computer'], selectionRecoveryName: 'Computer', window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } }, grid: { rectangle: { left: 0, top: 0, right: 1100, bottom: 700 } }, scroll: { point: { x: 530, y: 340 }, thumb: { left: 1, top: 2, right: 3, bottom: 4 }, atBottom: false } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.afterInput).toBe('scrolledBack');
    expect(result.state.scrollDelta).toBe(120);
});

it('retries an unchanged forward scroll while remapping a selected skill', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:[{name:'Serendipity'},{name:'Engineering'}]};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const thumb = { left: 1, top: 2, right: 3, bottom: 4 };
    const state = { phase: 'read', sub: {}, page: 2, started: true, sortVerified: true, seen: ['Serendipity', 'Engineering'], seenPages: [2, 2], previous: ['Serendipity', 'Engineering'], previousThumb: thumb, selectionRecoveryName: 'Combat Reflexes', selectionRecoveryScrolls: 1, scrollStep: 40, window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } }, grid: { rectangle: { left: 0, top: 0, right: 1100, bottom: 700 } }, scroll: { point: { x: 530, y: 340 }, thumb, atBottom: false } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.afterInput).toBe('scrolled');
    expect(result.state.scrollDelta).toBe(-40);
    expect(result.state.selectionRecoveryScrolls).toBe(2);
});

it('rechecks the intended row on a fresh frame before clicking after a remap', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'nextRow', page: 1, sortVerified: true, seen: ['Athletics'], seenPages: [1], visible: [{ name: 'Ranged Damage Assessment', points: '8148', position: { x: 100, y: 200 } }], visibleNames: ['Athletics', 'Ranged Damage Assessment'], cursor: 0, selectionRecoveryName: 'Ranged Damage Assessment', selectionProbeDone: true, rows: { rows: [{ nameRegion: { left: 10, top: 180, right: 220, bottom: 220 } }] }, grid: { rectangle: { left: 0, top: 0, right: 1000, bottom: 700 } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('step');
    expect(result.state.phase).toBe('recoveryRowCapture');
    expect(result.args.freshFrame).toBe(true);
});

it('remaps again without clicking when the recovered row moved', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'recoveryRowName', row: { name: 'Ranged Damage Assessment' }, selectionRecoveryName: 'Ranged Damage Assessment', selectionRecoveryAttempts: 1, visibleNames: ['Athletics', 'Ranged Damage Assessment', 'Rifle'], grid: { rectangle: { left: 0, top: 0, right: 1000, bottom: 700 } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: { lines: [{ text: 'Rifle' }] } }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('wait');
    expect(result.state.phase).toBe('rows');
    expect(result.state.selectionRecoveryAttempts).toBe(2);
});

it('waits before the post-input capture and expands an unclear selection read', async () => {
    // ARRANGE
    const body = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const grid = { rectangle: { left: 0, top: 0, right: 1000, bottom: 700 }, buttons: { right: { left: 900, top: 650, right: 920, bottom: 670 } } };
    const common = { inputActivated: true, row: { name: 'Aim', points: '10' }, window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } }, grid, clicks: 0 };
    async function firstDelay(afterInput: string) {
        const source = `if(workflowState.phase==='test')return {action:'click',args:{},state:${JSON.stringify({ ...common, phase: 'inputDone', inputKind: 'click', afterInput })}};\n` + body;
        const waits: number[] = [];
        const run = runSkillLayoutWorkflow(source, { click: async () => ({ ok: true }), wait: async (n: unknown) => { waits.push(n as number); throw new Error('wait observed'); } }, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
        await expect(run).rejects.toThrow('wait observed');
        return waits;
    }
    const selected = { ...common, phase: 'detailQuick', selectionQuickRetried: false, detailQuick: { left: 20, top: 600, right: 600, bottom: 640 }, seen: [], seenPages: [], cursor: 0, page: 1 };
    const selectedSource = `function buttonMachine(){return {done:true,result:{available:false}};} if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(selected)}};\n` + body;
    const delays: number[] = []; let reads = 0, clicks = 0;
    const selectionRun = () => runSkillLayoutWorkflow(selectedSource, { ocr: async () => ({ lines: ++reads === 1 ? [] : [{ text: 'Aim' }] }), wait: async (n: unknown) => { delays.push(n as number); }, click: async () => { clicks++; return { ok: true }; }, record: async () => { throw new Error('recorded'); } }, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ACT
    const selectWait = await firstDelay('selected');
    const openWait = await firstDelay('preparePanel');
    await expect(selectionRun()).rejects.toThrow('recorded');
    // ASSERT
    expect(selectWait).toEqual([800]);
    expect(openWait).toEqual([2500]);
    expect(delays.filter(n => n > 0)).toEqual([]);
    expect(reads).toBe(2);
    expect(clicks).toBe(0);
});

it('stops without another click when the panel is not visible', async () => {
    // ARRANGE
    const body = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const source = `function panelMachine(){if(!s.openQuickWait)throw new Error('panel rechecked');throw new Error('Extraction panel rectangle is unclear');}\n` + body;
    const state = { phase: 'panel', sub: {}, pending: {}, openAttempts: 1, openQuickWait: true, clicks: 0, grid: { rectangle: { left: 0, top: 0, right: 1000, bottom: 700 }, buttons: { right: { left: 900, top: 650, right: 920, bottom: 670 } } }, window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } } };
    const waits: number[] = []; let clicks = 0;
    // ACT
    const run = runSkillLayoutWorkflow(source, { wait: async (n: unknown) => { waits.push(n as number); }, click: async () => { clicks++; return { ok: true }; } }, new AbortController().signal, executeLayoutJavaScript, state);
    // ASSERT
    await expect(run).rejects.toThrow('Extraction panel rectangle is unclear');
    expect(waits).toEqual([]);
    expect(clicks).toBe(0);
});

it('skips the first selection click only for an exact selected detail name', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function buttonMachine(){return {done:true,result:{available:false}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const initial = () => ({ phase: 'nextRow', page: 1, seen: [], seenPages: [], cursor: 0, visible: [{ name: 'Aim', points: '100', position: { x: 180, y: 210 } }], rows: { bottom: 539, rows: [{ nameRegion: { left: 80 } }] }, grid: { nameHeader: { left: 32, top: 163 }, rectangle: { left: 4, top: 3, right: 1070, bottom: 640 }, buttons: { left: { left: 991, top: 577, right: 1010, bottom: 596 }, right: { left: 1030, top: 577, right: 1049, bottom: 596 } } }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } } });
    const run = async (firstText: string) => {
        let clicks = 0, reads = 0;
        const operations = { wait: async () => null, step: async () => null, sample: async () => ({ rgb: 'AAAA' }), ocr: async () => ({ lines: [{ text: reads++ === 0 ? firstText : 'Aim' }] }), click: async () => { clicks++; return { ok: true }; }, record: async () => { throw new Error('recorded'); } };
        await expect(runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, initial())).rejects.toThrow('recorded');
        return clicks;
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const matched = await run('Aim');
    const substring = await run('Aiming');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(matched).toBe(0);
    expect(substring).toBe(2);
});

it('expands the selected skill search if the small detail crop is unreadable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function buttonMachine(){return {done:true,result:{available:false}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const regions: Array<{ left: number; right: number; top: number; bottom: number }> = [];
    const state = { phase: 'selected', page: 1, seen: [], seenPages: [], cursor: 0, row: { name: 'Aim', points: '10' }, rows: { rows: [{ nameRegion: { left: 80 } }], bottom: 539 }, grid: { buttons: { left: { left: 991 }, right: { top: 577, bottom: 596 } } }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } } };
    const operations = {
        ocr: async (input: unknown) => { const region = (input as { region: typeof regions[number] }).region; regions.push(region); return { lines: regions.length === 1 ? [] : [{ text: 'Aim' }] }; },
        wait: async () => null,
        record: async () => { throw new Error('recorded'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('recorded');
    expect(regions).toEqual([{ left: 80, top: 539, right: 650, bottom: 587 }, { left: 80, top: 539, right: 983, bottom: 616 }]);
});

it('reports panel detection again after opening the next skill', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function buttonMachine(){return {done:true,result:{available:true}};} function panelMachine(){return {done:false,state:{},action:'wait',args:0};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'nextRow', selectionProbeDone: true, page: 1, currentLabel: 'Locating extraction controls', seen: [], seenPages: [], cursor: 0, visible: [{ name: 'Aim', points: '10', position: { x: 100, y: 200 } }], rows: { rows: [{ nameRegion: { left: 30 } }], bottom: 539 }, grid: { rectangle: { left: 4, top: 3, right: 1070, bottom: 640 }, nameHeader: { left: 20, top: 100 }, buttons: { left: { left: 991 }, right: { left: 1030, top: 577, right: 1049, bottom: 596 } } }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } } };
    const steps: string[] = [];
    const operations = {
        rectangle: async () => ({ rectangle: { left: 700, top: 300, right: 1200, bottom: 700 } }), wait: async () => null, sample: async () => ({ rgb: 'AAAA' }), click: async () => ({ ok: true }), ocr: async () => ({ lines: [{ text: 'Aim' }] }), step: async (value: unknown) => { steps.push(value as string); if (value === 'Locating extraction controls') throw new Error('panel step'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('panel step');
    expect(steps.filter(step => typeof step === 'string')).toEqual(['Selecting Aim', 'Selecting Aim', 'Opening extraction panel', 'Locating extraction controls']);
});

it('reports a grid detection failure without searching for panel candidates', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function gridMachine(){throw new Error('Could not uniquely identify the grid rectangle');}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let componentSearches = 0;
    const ops = {components: async () => {componentSearches++; return {components: []};}};
    const state = {phase:'grid',sub:{},window:{bounds:{left:0,top:0,right:1512,bottom:846}}};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('Could not uniquely identify the grid rectangle');
    expect(componentSearches).toBe(0);
});



it('checks for a previously open panel before using a visible extraction grid', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid={mode:'extract',rectangle:{left:0,top:0,right:1000,bottom:700},buttons:{right:{left:950,top:650,right:970,bottom:670}}};
    const source=`function gridMachine(){return {done:true,result:${JSON.stringify(grid)}};}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const state={phase:'grid',sub:{},window:{bounds:{left:0,top:0,right:1500,bottom:900}},page:1};
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('rectangle');
    expect(result.state.phase).toBe('existingPanelProbe');
    expect(result.args).toMatchObject({anchor:grid.buttons.right,reference:grid.rectangle,rectangleMode:'observing'});
    expect(result.recover).toBe(true);
});

it('checks for an open panel after recognizing the Extract Skill title', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid={rectangle:{left:0,top:0,right:1000,bottom:700},buttons:{right:{left:950,top:650,right:970,bottom:670}}};
    const source=GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const state={phase:'mainTitle',grid,window:{bounds:{left:0,top:0,right:1500,bottom:900}},page:1};
    const lines=[{text:'EXTRACT SKILL',bounds:{left:30,top:5,right:130,bottom:20}}];
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{lines}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('rectangle');
    expect(result.state.phase).toBe('existingPanelProbe');
    expect(result.state.grid.mode).toBe('extract');
});

it('verifies an observed panel before closing it and safely continues when absent', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid={mode:'extract',rectangle:{left:0,top:0,right:1000,bottom:700},buttons:{right:{left:950,top:650,right:970,bottom:670}}};
    const panel={close:{left:1300,top:300,right:1310,bottom:310},forbidden:{left:1200,top:500,right:1400,bottom:600}};
    const source=`function panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const state={phase:'existingPanelProbe',grid,window:{bounds:{left:0,top:0,right:1500,bottom:900}},page:1};
    const run=(workflowState:any,workflowResult:any)=>Object.fromEntries(executeLayoutJavaScript(source,{workflowState,workflowResult},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const absent=run(state,{error:'no extraction panel borders found'});
    const observed=run(state,{rectangle:{left:1000,top:290,right:1320,bottom:600}});
    const confirmRead=run(observed.state,{lines:[{text:'Confirm'}]});
    const detected=run(confirmRead.state,{lines:[]});
    const verified=run(detected.state,{});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(absent).toMatchObject({action:'page',args:1});
    expect(observed.state.phase).toBe('existingCandidateFirst');
    expect(verified.state.afterInput).toBe('recoverClosed');
    expect(verified.state.target).toEqual({x:1305,y:305});
    expect(()=>run(state,{error:'ambiguous panel'})).toThrow('Could not safely check for an open extraction panel');
});

it('ignores a tooltip rectangle without extraction panel labels', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state={phase:'existingPanelProbe',grid:{rectangle:{left:0,top:0,right:1000,bottom:700},buttons:{right:{left:950,top:650,right:970,bottom:670}}},window:{bounds:{left:0,top:0,right:1500,bottom:900}},page:1};
    const source=GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const run=(workflowState:any,workflowResult:any)=>Object.fromEntries(executeLayoutJavaScript(source,{workflowState,workflowResult},100000).map(item=>[item.name,item.value])) as any;
    const rectangle={left:1050,top:200,right:1450,bottom:420};
    // ============================================================================
    // ACT
    // ============================================================================
    const first=run(state,{rectangle});
    const second=run(first.state,{lines:[{text:'Merry Mayhem Candy Cane'}]});
    const result=run(second.state,{lines:[]});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first).toMatchObject({action:'ocr',args:{region:rectangle}});
    expect(result).toMatchObject({action:'page',args:1});
});

it('checks an ambiguous border area with both OCR engines before continuing', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const region={left:666,top:794,right:1006,bottom:998};
    const state={phase:'existingPanelProbe',grid:{rectangle:{left:0,top:0,right:1260,bottom:810},buttons:{right:{left:1200,top:740,right:1220,bottom:760}}},window:{bounds:{left:0,top:0,right:1920,bottom:1080}},page:1};
    const source=GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const run=(workflowState:any,workflowResult:any)=>Object.fromEntries(executeLayoutJavaScript(source,{workflowState,workflowResult},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const first=run(state,{candidateRegion:region});
    const second=run(first.state,{lines:[]});
    const clear=run(second.state,{lines:[]});
    const partial=run(second.state,{lines:[{text:'Confirm'}]});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first).toMatchObject({action:'ocr',args:{region}});
    expect(second).toMatchObject({action:'ocr',args:{region,engine:'tesseract'}});
    expect(clear).toMatchObject({action:'page',args:1});
    expect(partial.state.phase).toBe('existingPanel');
    expect(()=>run(first.state,{error:'OCR failed'})).toThrow();
});

it('keeps the real grid anchor when retrying a preexisting panel close', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid={rectangle:{left:0,top:0,right:1000,bottom:700},buttons:{right:{left:950,top:650,right:970,bottom:670}}};
    const close={left:1300,top:300,right:1310,bottom:310};
    const panel={close,forbidden:{left:1200,top:500,right:1400,bottom:600}};
    const source=`function panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const state={phase:'recoverPanel',sub:{},recoveryCloseRetry:true,recoveryGrid:grid,recoveryReference:grid.rectangle,recoveryAnchor:close,window:{bounds:{left:0,top:0,right:1500,bottom:900}}};
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.grid).toEqual(grid);
    expect(result.state.afterInput).toBe('recoverClosed');
});





it('stops without retrying input when the panel did not open', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function panelMachine(){throw new Error('Confirm label is unclear');} function buttonMachine(){return {done:true,result:{available:true}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'panel', sub: {}, openAttempts: 1, window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } }, grid: { rectangle: { left: 4, top: 3, right: 1070, bottom: 640 }, nameHeader: { left: 20, top: 100 }, buttons: { right: { left: 1030, top: 577, right: 1049, bottom: 596 } } } };
    let retried: unknown;
    const operations = { wait: async () => null, step: async () => null, sample: async () => ({ rgb: 'AAAA' }), click: async (args: unknown) => { retried = args; throw new Error('retried'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Confirm label is unclear');
    expect(retried).toBeUndefined();
    await expect(runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, { ...state, phase: 'panel', openAttempts: 2 })).rejects.toThrow('Confirm label is unclear');
    expect(retried).toBeUndefined();
});

it('allows a delayed panel close to settle before reporting failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state={phase:'verifyClosed',closeAttempts:2,panel:{confirm:{left:10,top:50,right:60,bottom:60}},window:{bounds:{left:0,top:0,right:100,bottom:100}},grid:{buttons:{right:{left:70,top:70,right:80,bottom:80}}}};
    const source = `function buttonMachine(){throw new Error('panel closed');}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    let reads=0; const steps:any[]=[];
    const ops={ocr:async()=>({lines:++reads===1?[{text:'CONFIRM'}]:[]}),wait:async()=>null,step:async(args:any)=>{steps.push(args);return null;}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,state)).rejects.toThrow('panel closed');
    expect(reads).toBe(2);
    expect(steps).toContainEqual({label:'Checking panel close',freshFrame:true});
});

it('checks the confirm area before accepting that the panel is closed', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let region: unknown;
    const state = { phase: 'verifyClosed', closeAttempts: 2, panel: { confirm: { left: 1037, top: 627, right: 1098, bottom: 637 } }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } } };
    const operations = { ocr: async (input: unknown) => { region = (input as { region: unknown }).region; return { lines: [{ text: 'CONFIRM' }] }; }, wait: async () => null, step: async () => null };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Extraction panel did not close after retry');
    expect(region).toEqual({ left: 1025, top: 615, right: 1110, bottom: 649 });
});

it('fully detects the panel again when its saved anchor changes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `if(workflowState.phase==='test')return {action:'sample',args:{},state:{phase:'checkPanelAnchor',panelAnchor:'before',panel:{forbidden:{left:10,top:40,right:90,bottom:90},heading:{top:10},search:{}},grid:{rectangle:{left:0,top:0,right:95,bottom:95},buttons:{right:{left:80,top:50,right:90,bottom:60}}},window:{bounds:{left:0,top:0,right:100,bottom:100}},clicks:1}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const actions: string[] = [];
    const operations = {
        sample: async () => ({ rgb: 'after' }),
        wait: async () => { actions.push('full detection'); throw new Error('full detection'); },
        components: async () => { actions.push('reused panel'); return {}; },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('full detection');
    expect(actions).toEqual(['full detection']);
});

it('recovers an unreadable digit using the full displayed value', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `
function gridMachine(){return {done:true,result:{mode:'extract',window:{left:0,top:0,right:1512,bottom:846},rectangle:{left:4,top:3,right:1070,bottom:640},nameHeader:{left:32,top:163,right:82,bottom:171},pointsHeader:{left:985,top:163,right:1012,bottom:171},pageIndicator:{left:986,top:116,right:1015,bottom:126},buttons:{left:{left:991,top:577,right:1010,bottom:596},right:{left:1030,top:577,right:1049,bottom:596}}}};}
function rowMachine(){return {done:true,result:{top:182,bottom:539,rows:[{nameRegion:{left:80},position:{x:180,y:210}}]}};}
function scrollMachine(){return {done:true,result:{atTop:true,atBottom:true,point:{x:530,y:340}}};}
function readMachine(){return {done:true,result:[{name:'Aim',points:'100',position:{x:180,y:210}},{name:'Evade',points:'90',position:{x:180,y:264}}]};}
function buttonMachine(){return {done:true,result:{available:true}};}
function panelMachine(){return {done:true,result:{labelLines:[{text:'Select the amount of '+s.row.name+' skill you wish to extract',bounds:{left:760,top:400,right:1080,bottom:414}}],heading:{left:802,top:378,right:931,bottom:388},close:{left:1099,top:377,right:1108,bottom:388},confirm:{left:1037,top:627,right:1098,bottom:637},forbidden:{left:737,top:597,right:1127,bottom:665},increment:{x:907,y:540},value:{left:902,top:554,right:965,bottom:568},pairs:[{digit:{left:904,top:556,right:910,bottom:566}},{digit:{left:930,top:556,right:936,bottom:566}},{digit:{left:956,top:556,right:962,bottom:566}}]}};}
function pageMachine(){throw new Error('Unexpected page advance');}
`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let fallbacks = 0, recorded: SkillScanRow | undefined;
    let revision = 0;
    const operations = {
        rectangle: async () => ({ rectangle: { left: 700, top: 300, right: 1200, bottom: 700 } }),
        hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } } }), wait: async () => null, step: async () => null, page: async () => null, sample: async (args: any) => ({ rgb: args.region && args.region.top === 554 ? String(revision) : 'anchor' }),
        ocr: async (input: unknown) => { const a = input as { numeric?: boolean; region: { left: number; right: number; top: number } }; if (a.region.top < 130) return { text: '1/14' }; if (a.numeric) { if (a.region.right - a.region.left > 40) { fallbacks++; return { text: fallbacks % 4 === 1 ? '?' : '637' }; } throw new Error('Tesseract fallback could not read the value'); } return { lines: a.region.left === 0 ? [] : [{ text: 'Aim', bounds: { left: 1, top: 1, right: 2, bottom: 2 } }] }; },
        click: async () => { revision++; return { ok: true }; }, record: async (row: unknown) => { recorded = row as SkillScanRow; throw new Error('recorded'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('recorded');
    expect(recorded?.maximum).toBe('637');
    expect(fallbacks).toBeGreaterThan(0);
});

it('does not scroll if returning to page 1 does not change the page', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `
function gridMachine(){return {done:true,result:{mode:'extract',rectangle:{left:0,top:0,right:190,bottom:190},pageIndicator:{left:30,top:10,right:50,bottom:20},nameHeader:{left:20,top:30,right:70,bottom:40},pointsHeader:{left:100,top:30,right:140,bottom:40},buttons:{right:{left:145,top:150,right:160,bottom:165}}}};}
function rowMachine(){return {done:true,result:{rows:[],top:45,bottom:140}};}
function scrollMachine(){return {done:true,result:{atTop:false,point:{x:70,y:80}}};}
function pageMachine(){return {done:true,result:{point:{x:20,y:15}}};}
`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let scrolls = 0;
    const operations = { rectangle: async () => { throw new Error('no extraction panel borders found'); }, hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 200, bottom: 200 } } }), wait: async () => null, step: async () => null, page: async () => null, ocr: async () => ({ text: '2/14' }), sample: async () => ({rgb:'proof'}), click: async () => ({ok:true}), scroll: async () => { scrolls++; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Previous page did not open');
    expect(scrolls).toBe(0);
}, 20000);

it('returns to page 1 from page 3 and retries a click that only focuses the game', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `
function gridMachine(){return {done:true,result:{mode:'extract',rectangle:{left:0,top:0,right:190,bottom:190},pageIndicator:{left:30,top:10,right:50,bottom:20},nameHeader:{left:20,top:30,right:70,bottom:40},pointsHeader:{left:100,top:30,right:140,bottom:40},buttons:{right:{left:145,top:150,right:160,bottom:165}}}};}
function rowMachine(){return {done:true,result:{rows:[{nameRegion:{left:20,top:50,right:70,bottom:60}}],top:45,bottom:140}};}
function scrollMachine(){return {done:true,result:{atTop:true,point:{x:70,y:80}}};}
function pageMachine(s){if(s.direction!=='previous')throw new Error('Wrong direction');return {done:true,result:{point:{x:20,y:15}}};}
function readMachine(){throw new Error('Reached page 1 rows');}
`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let page = 3, clicks = 0;
    const operations = { rectangle: async () => { throw new Error('no extraction panel borders found'); }, hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 200, bottom: 200 } } }), wait: async () => null, step: async () => null, page: async () => null, ocr: async (args: any) => { if (args.region.top === 5) return { text: `${page}/14` }; throw new Error('Reached page 1 rows'); }, sample: async () => ({rgb:'proof'}), click: async () => { clicks++; if (clicks > 1) page--; return {ok:true}; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Reached page 1 rows');
    expect(page).toBe(1);
    expect(clicks).toBe(3);
}, 20000);

it('builds a scanner workflow from layout-owned reference data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const catalog = [{ name: 'Aim', normalized: 'aim' }];
    // ============================================================================
    // ACT
    // ============================================================================
    const source = createGenericSkillScanWorkflow(catalog, 'QUJD');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(source).toContain(JSON.stringify(catalog));
    expect(source).not.toContain('REFERENCE');
    expect(source).not.toContain("action: 'findGrid'");
});

it('advances the extraction viewport one scroll step before verifying overlap', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const state = {phase:'nextRow',page:1,seen:['Aim'],seenPages:[1],visible:[{name:'Aim',points:'100'}],visibleNames:['Aim'],cursor:1,grid:{rectangle:{left:0,top:0,right:1000,bottom:700}},scroll:{atBottom:false,point:{x:530,y:340},thumb:{left:1,top:2,right:3,bottom:4}},row:{name:'Aim'}};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.pendingScrolls).toBe(1);
    expect(result.state.scrollDelta).toBe(-120);
});

it('scrolls back to recover overlap before accepting a new viewport', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:[{name:'C',points:'1',position:{x:180,y:210}}]};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'read', sub: {}, page: 1, seen: ['A', 'B'], seenPages: [1, 1], previous: ['A', 'B'], rollback: 0, scroll: { point: { x: 530, y: 340 } }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } }, grid: { nameHeader: { left: 32, top: 163 } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value]));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('step');
    expect(result.state.scrollDelta).toBe(120);
    expect(result.state.afterInput).toBe('scrolledBack');
    expect(result.state.previous).toEqual(['A', 'B']);
});

it('accepts an already recorded prefix after scrolling back to an earlier viewport', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:[{name:'A',points:'100'},{name:'B',points:'90'}]};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const thumb = { left: 1, top: 2, right: 3, bottom: 4 };
    const state = { phase: 'read', sub: {}, page: 1, started: true, sortVerified: true, seen: ['A', 'B'], seenPages: [1, 1], previous: ['A', 'B', 'C'], previousThumb: thumb, rollback: 1, scroll: { point: { x: 530, y: 340 }, thumb, atBottom: false }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } }, grid: { nameHeader: { left: 32, top: 163 } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('wait');
    expect(result.state.phase).toBe('nextRow');
    expect(result.state.visibleNames).toEqual(['A', 'B']);
    expect(result.state.noProgressScrolls).toBe(0);
    expect(result.state.scrollStep).toBe(40);
});

it('resets the stall count and reduces the next downward step after recovering an overshoot', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:[{name:'Aim',points:'100'},{name:'Evade',points:'90'}]};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const thumb = { left: 1, top: 2, right: 3, bottom: 4 };
    const state = { phase: 'read', sub: {}, page: 1, started: true, sortVerified: true, seen: ['Aim', 'Evade'], seenPages: [1, 1], previous: ['Aim', 'Evade'], previousThumb: thumb, rollback: 1, noProgressScrolls: 1, scroll: { point: { x: 530, y: 340 }, thumb, atBottom: false }, window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } }, grid: { rectangle: { left: 0, top: 0, right: 1100, bottom: 700 } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('wait');
    expect(result.state.noProgressScrolls).toBe(0);
    expect(result.state.scrollStep).toBe(40);
});

it('uses the reduced step for the next scroll after recovering an overshoot', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'nextRow', page: 1, seen: ['Aim'], seenPages: [1], visible: [{ name: 'Aim', points: '100' }], visibleNames: ['Aim'], cursor: 1, scrollStep: 40, grid: { rectangle: { left: 0, top: 0, right: 1000, bottom: 700 } }, scroll: { atBottom: false, point: { x: 530, y: 340 }, thumb: { left: 1, top: 2, right: 3, bottom: 4 } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.scrollDelta).toBe(-40);
    expect(result.state.afterInput).toBe('scrolled');
});

it('samples a settling extraction value after a short interval', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'valueStableStart' };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: { rgb: 'value-pixels' } }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('wait');
    expect(result.args).toBe(100);
    expect(result.state.phase).toBe('valueStableRefresh');
});

it('attaches prior viewport names and retry count to overlap OCR', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const nameRegion = { left: 10, top: 50, right: 100, bottom: 70 };
    const state = { phase: 'verifyPage', page: 1, totalPages: 14, started: true, grid: { mode: 'extract' }, pageRegion: { left: 0, top: 0, right: 40, bottom: 23 }, scroll: { atTop: true }, rows: { rows: [{ nameRegion }] }, previous: ['Aim', 'Anatomy'], rollback: 2 };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: { text: '1/14' } }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('ocr');
    expect(result.args).toMatchObject({ diagnostic: 'scroll-overlap', region: nameRegion, previous: ['Aim', 'Anatomy'], rollback: 2 });
});

it('does not accept a recovered prefix containing an unrecorded row', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:[{name:'A',points:'100'},{name:'B',points:'90'}]};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const thumb = { left: 1, top: 2, right: 3, bottom: 4 };
    const state = { phase: 'read', sub: {}, page: 1, started: true, sortVerified: true, seen: ['A'], seenPages: [1], previous: ['A', 'B', 'C'], previousThumb: thumb, rollback: 1, scroll: { point: { x: 530, y: 340 }, thumb, atBottom: false }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } }, grid: { nameHeader: { left: 32, top: 163 } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('step');
    expect(result.state.afterInput).toBe('scrolledBack');
});

it('does not accept a recorded prefix when the scrollbar position differs', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:[{name:'A',points:'100'},{name:'B',points:'90'}]};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'read', sub: {}, page: 1, started: true, sortVerified: true, seen: ['A', 'B'], seenPages: [1, 1], previous: ['A', 'B', 'C'], previousThumb: { left: 1, top: 2, right: 3, bottom: 4 }, rollback: 1, scroll: { point: { x: 530, y: 340 }, thumb: { left: 1, top: 3, right: 3, bottom: 5 }, atBottom: false }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } }, grid: { nameHeader: { left: 32, top: 163 } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('step');
    expect(result.state.afterInput).toBe('scrolledBack');
});

it('bundles the generic layout workflow and keeps its skill catalog synchronized', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const names = readFileSync(new URL('../relay/skill_names.txt', import.meta.url), 'utf8').trim().split('\n');
    // ============================================================================
    // ACT
    // ============================================================================
    const workflow = skillScannerLayout().scannerWorkflow;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(BUNDLED_SKILL_NAMES).toEqual(names);
    expect(workflow).toBe(BUNDLED_SKILL_SCANNER_WORKFLOW);
    expect(workflow).toContain('function gridMachine');
    expect(workflow).not.toContain("action:'findGrid'");
    expect(skillScannerLayout().cssTemplate).not.toContain('background:');
    expect(skillScannerLayout().cssTemplate).not.toContain('color: white');
});

it('reads row spacing from the points column before using the wider fallback', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const grid = { window: bounds(0, 0, 1512, 846), nameHeader: bounds(30, 160, 83, 176), rankHeader: bounds(288, 162, 311, 171), pointsHeader: bounds(985, 160, 1027, 176), buttons: { right: bounds(1030, 577, 1049, 596) } };
    const lines = [211, 265, 319, 373, 427, 481].map(y => ({ text: '8,146.35', bounds: bounds(981, y - 6, 1031, y + 6) }));
    const requests: any[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_ROW_DETECTION_WORKFLOW, { ocr: async (args: any) => { requests.push(args); return { lines: requests.length === 1 ? [] : lines }; } }, new AbortController().signal, executeLayoutJavaScript, { grid }) as { rowHeight: number };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(requests[0].region.left).toBe(928);
    expect(requests[0].region.right).toBe(1046);
    expect(requests[1].region.left).toBe(30);
    expect(requests[1].engine).toBe('tesseract');
    expect(result.rowHeight).toBe(54);
});





it('checks the saved panel heading when opening it for a new row', async () => {
    // ARRANGE
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'preparePanel', clicks: 0, panel: { search: {} }, panelAnchor: 'saved', anchorRegion: { left: 10, top: 10, right: 50, bottom: 20 } };
    const operations = { sample: async () => { throw new Error('checked saved heading'); }, wait: async () => { throw new Error('full panel detection'); } };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ASSERT
    await expect(run).rejects.toThrow('checked saved heading');
});

it('verifies the selected skill after reusing panel geometry for a new row', async () => {
    // ARRANGE
    const prefix = `function panelMachine(){return {done:true,result:{heading:{left:100,top:100,right:200,bottom:115},close:{right:300},confirm:{top:300},search:{}}};}\n`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'panel', quickPanel: true, clicks: 0, sub: {}, row: { name: 'Aim' }, window: { bounds: { left: 0, top: 0, right: 400, bottom: 400 } } };
    const operations = { ocr: async (args: { numeric?: boolean }) => { throw new Error(args.numeric ? 'read value' : 'verified skill'); } };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ASSERT
    await expect(run).rejects.toThrow('verified skill');
});

it('stops when a dialog covers the points column', async () => {
    // ARRANGE
    const grid = { window: { left: 0, top: 0, right: 1920, bottom: 1017 }, nameHeader: { left: 40, top: 190, right: 100, bottom: 210 }, pointsHeader: { left: 1240, top: 190, right: 1315, bottom: 210 }, buttons: { right: { left: 1307, top: 693, right: 1333, bottom: 717 } } };
    const lines = [{ text: '9,402.82', bounds: { left: 1244, top: 243, right: 1312, bottom: 261 } }, { text: 'icon in the', bounds: { left: 1168, top: 472, right: 1256, bottom: 491 } }, { text: 'OK', bounds: { left: 1232, top: 551, right: 1257, bottom: 567 } }];
    let calls = 0;
    // ACT
    const run = runSkillLayoutWorkflow(SKILL_ROW_DETECTION_WORKFLOW, { ocr: async () => { calls++; return { lines }; } }, new AbortController().signal, executeLayoutJavaScript, { grid });
    // ASSERT
    await expect(run).rejects.toThrow('dialog covers the skill grid');
    expect(calls).toBe(1);
});

it('rechecks the enabled button before retrying a missing extraction panel once', async () => {
    // ARRANGE
    const prefix = `function panelMachine(){throw new Error('Extraction panel rectangle is unclear');} function buttonMachine(){return {done:true,result:{available:true}};}\n`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'panel', sub: { step: 'panelRectangle' }, clicks: 0, row: { name: 'Aim' }, detail: { left: 10, top: 600, right: 900, bottom: 700 }, window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } }, grid: { rectangle: { left: 0, top: 0, right: 1070, bottom: 640 }, buttons: { right: { left: 1030, top: 577, right: 1049, bottom: 596 } } } };
    let checked = 0;
    const operations = { wait: async () => { checked++; return {}; }, step: async (arg: any) => { if (arg === 'Opening extraction panel') throw new Error('retry ready'); }, ocr: async () => ({ lines: [{ text: 'Aim' }] }) };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ASSERT
    await expect(run).rejects.toThrow('retry ready');
    expect(checked).toBe(1);
});

it('rechecks the selected skill after an ambiguous panel search finds no labels', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `function panelMachine(){throw new Error('Confirm label is unclear');}\n`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'panel', sub: { step: 'labelsFallback', panelSearchAmbiguous: true, sawPanelHeading: false, sawConfirm: false }, clicks: 0, row: { name: 'Aim' }, detail: { left: 10, top: 600, right: 900, bottom: 700 }, window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } }, grid: { rectangle: { left: 0, top: 0, right: 1070, bottom: 700 }, buttons: { right: { left: 1030, top: 650, right: 1049, bottom: 670 } } } };
    const operations = { step: async () => ({}), ocr: async () => { throw new Error('selected skill rechecked'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('selected skill rechecked');
});

it('retries opening once after fresh safety, skill and button checks', async () => {
    // ARRANGE
    const source = `function buttonMachine(){return {done:true,result:{available:true}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'retryOpenCapture', panelOpenRetried: true, row: { name: 'Aim' }, detail: { left: 10, top: 600, right: 900, bottom: 700 }, window: { bounds: { left: 0, top: 0, right: 1200, bottom: 800 } }, grid: { rectangle: { left: 0, top: 0, right: 1070, bottom: 700 }, buttons: { right: { left: 1030, top: 650, right: 1049, bottom: 670 } } } };
    let reads = 0, clicks = 0;
    const operations = { ocr: async () => ({ lines: ++reads === 1 ? [] : [{ text: 'Aim' }] }), wait: async () => ({}), step: async () => ({}), sample: async () => ({ rgb: 'proof' }), click: async () => { clicks++; throw new Error('retry sent'); } };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ASSERT
    await expect(run).rejects.toThrow('retry sent');
    expect(reads).toBe(2);
    expect(clicks).toBe(1);
});

it('does not retry when a dialog is visible in the fresh capture', async () => {
    // ARRANGE
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'retryOpenCapture', grid: { rectangle: { left: 0, top: 0, right: 100, bottom: 100 } } };
    let clicks = 0;
    const operations = { ocr: async () => ({ lines: [{ text: 'OK' }] }), click: async () => { clicks++; } };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ASSERT
    await expect(run).rejects.toThrow('dialog or panel may be open');
    expect(clicks).toBe(0);
});

it('waits for a newly visible panel when the opening retry is blocked by the safety check', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = {phase:'inputDone', inputKind:'click', afterInput:'preparePanel', clicks:0, panelOpenRetried:true};
    const source = `if(workflowState.phase==='test')return {action:'click',args:{},recover:true,state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let clicks=0; const labels:any[]=[];
    const ops = {click:async()=>{clicks++;throw new Error('visible panel is outside the verified safety area');},step:async(v:any)=>{labels.push(v);throw new Error('waiting safely');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('waiting safely');
    expect(clicks).toBe(1);
    expect(labels[0]).toMatchObject({label:'Waiting for extraction panel',freshFrame:true});
});

it('does not retry a missing panel when the extraction button is unavailable', async () => {
    // ARRANGE
    const prefix = `function panelMachine(){throw new Error('Extraction panel rectangle is unclear');} function buttonMachine(){return {done:true,result:{available:false}};}\n`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'panel', sub: { step: 'panelRectangle' }, clicks: 0, row: { name: 'Aim' }, detail: { left: 10, top: 600, right: 900, bottom: 700 }, grid: { rectangle: { left: 0, top: 0, right: 1070, bottom: 700 }, buttons: { right: { left: 1030, top: 577, right: 1049, bottom: 596 } } } };
    let clicks = 0;
    const operations = { step: async () => ({}), ocr: async () => ({ lines: [{ text: 'Aim' }] }), wait: async () => ({}), click: async () => { clicks++; return {}; } };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ASSERT
    await expect(run).rejects.toThrow('button is unavailable');
    expect(clicks).toBe(0);
});

it('allows the extraction panel longer to load before the single capture', async () => {
    // ARRANGE
    const prefix = `if(workflowState.phase==='test')return {action:'sample',args:{},state:{phase:'inputDone',afterInput:'preparePanel',clicks:0}};\n`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let delay = 0;
    const operations = { sample: async () => ({ ok: true }), wait: async (ms: number) => { delay = ms; throw new Error('delay checked'); } };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ASSERT
    await expect(run).rejects.toThrow('delay checked');
    expect(delay).toBe(2500);
});

it('repeats the first row selection before reading the selected name', async () => {
    // ARRANGE
    const prefix = `if(workflowState.phase==='test')return {action:'sample',args:{},state:{phase:'inputDone',inputKind:'click',afterInput:'selected',target:{x:100,y:100},row:{name:'Aim'},grid:{rectangle:{left:0,top:0,right:200,bottom:200}}}};\n`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const actions: string[] = [];
    const operations = { sample: async () => ({ ok: true }), step: async () => { actions.push('second click'); throw new Error('second click'); }, wait: async () => { actions.push('read'); throw new Error('read'); } };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ASSERT
    await expect(run).rejects.toThrow('second click');
    expect(actions).toEqual(['second click']);
});

it('checks the maximum with one click after the initial batch', async () => {
    // ARRANGE
    const panel = { heading: { left: 800, top: 378, right: 931, bottom: 388 }, close: { left: 1099, top: 377, right: 1108, bottom: 388 }, confirm: { left: 1037, top: 627, right: 1098, bottom: 637 }, forbidden: { left: 737, top: 597, right: 1127, bottom: 665 }, increment: { x: 918, y: 540 }, search: { left: 880, top: 510, right: 980, bottom: 580 }, value: { left: 914, top: 554, right: 951, bottom: 568 }, pairs: [{ digit: { left: 917, top: 556, right: 922, bottom: 566 } }, { digit: { left: 942, top: 556, right: 948, bottom: 566 } }] };
    const initial = { phase: 'rememberPanelAnchor', panel, clicks: 0, inputActivated: true, row: { name: 'Aim' }, anchorRegion: { left: 800, top: 370, right: 1110, bottom: 395 }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } }, grid: { rectangle: { left: 4, top: 3, right: 1070, bottom: 640 }, nameHeader: { left: 20, top: 100 }, buttons: { right: { left: 1030, top: 577, right: 1049, bottom: 596 } } } };
    const prefix = `if(workflowState.phase==='test')return {action:'sample',args:{},state:${JSON.stringify(initial)}};\nfunction panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const targets: Array<{ x: number; count: number }> = []; let valueReads = 0;
    let revision = 0;
    const operations = { sample: async (args: any) => ({ rgb: args.region && args.region.top === 554 ? String(revision) : 'anchor' }), components: async () => ({}), wait: async () => null, click: async (args: any) => { revision++; targets.push({ x: args.point.x, count: args.clickCount || 1 }); return { ok: true }; }, ocr: async () => { valueReads++; return { text: '23' }; }, step: async (label: unknown) => { if (label === 'Closing extraction panel') throw new Error('maximum ready'); } };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ASSERT
    await expect(run).rejects.toThrow('maximum ready');
    expect(targets).toEqual([{ x: 918, count: 10 }, { x: 918, count: 1 }]);
    expect(valueReads).toBe(2);
});

it('rereads an unchanged later batch but rejects an unchanged first batch', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const run=(previousBatchValue:string|null)=>Object.fromEntries(executeLayoutJavaScript(source,{workflowState:{phase:'responseWait',responseKind:'increase',responseElapsed:4800,responseDelay:200,afterInput:'preparePanel',previousBatchValue},workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    expect(run('12').state.step).toBeUndefined();
    expect(run('12').state.phase).toBe('preparePanel');
    expect(()=>run(null)).toThrow();
});

it('rechecks an unchanged later batch after one second while allowing five seconds for the first', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const run=(previousBatchValue:string|null,elapsed:number)=>Object.fromEntries(executeLayoutJavaScript(source,{workflowState:{phase:'responseWait',responseKind:'increase',responseElapsed:elapsed,responseDelay:200,afterInput:'preparePanel',previousBatchValue},workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const later = run('12',800), first = run(null,800);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(later.state.phase).toBe('preparePanel');
    expect(first.state.phase).toBe('responseCapture');
    expect(()=>run(null,4800)).toThrow('Extraction value did not change after the first batch');
});

it('stops extraction after one unchanged batch', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const panel = {pairs:[{},{}],increment:{x:50,y:50},forbidden:{left:80,top:80,right:100,bottom:100},close:{left:70,top:10,right:80,bottom:20}};
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const run = (value:string, previous:string|null, stable:number) => Object.fromEntries(executeLayoutJavaScript(source,{workflowState:{phase:'value',digitText:value,valueVerified:true,panel,clicks:10,previousBatchValue:previous,stableBatchCount:stable,row:{name:'Aim'}},workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    const first = run('12',null,0), growing = run('22','12',0), finished = run('22','22',0);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect([first.state.afterInput,growing.state.afterInput]).toEqual(['preparePanel','preparePanel']);
    expect([first.state.batchRemaining,growing.state.batchRemaining]).toEqual([1,1]);
    expect(finished.state.afterInput).toBe('verifyClosed');
    expect(finished.state.maximum).toBe('22');
    expect(()=>run('12','22',0)).toThrow();
});

it('does not accept a stable extraction value with a leading zero', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const panel={pairs:[{},{}],increment:{x:50,y:50},forbidden:{left:80,top:80,right:100,bottom:100},close:{left:70,top:10,right:80,bottom:20},search:{left:10,top:10,right:70,bottom:70}};
    const state={phase:'value',digitText:'09',valueVerified:true,panel,clicks:10,previousBatchValue:'09',stableBatchCount:1,row:{name:'Aim'}};
    const source=GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(source,{workflowState:state,workflowResult:{}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.state.maximum).toBeUndefined();
    expect(result.state.phase).toBe('leadingZeroRefresh');
});

it('detects a faint leading zero from aligned neighboring arrow controls', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const box=(left:number,top:number,right:number,bottom:number)=>({left,top,right,bottom});
    const component=(bounds:any)=>({bounds,pixels:16});
    const state={step:'green',white:[component(box(100,200,108,204)),component(box(100,240,108,244)),component(box(120,200,128,204)),component(box(120,240,128,244))],heading:box(20,100,100,110),confirm:box(300,300,340,312),forbidden:box(250,280,350,350),search:box(80,180,160,260),panelRegion:box(0,0,400,400),close:box(350,100,360,110)};
    const green=[component(box(122,215,127,225))];
    // ============================================================================
    // ACT
    // ============================================================================
    const result=Object.fromEntries(executeLayoutJavaScript(SKILL_PANEL_DETECTION_WORKFLOW,{workflowState:state,workflowResult:{components:green}},100000).map(item=>[item.name,item.value])) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.result.pairs.length).toBe(2);
    expect(result.result.increment.x).toBe(104);
});

it('rejects a stable decrease in digit controls before recording a partial value', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const panel = {search:{left:880,top:510,right:980,bottom:580},value:{left:914,top:554,right:950,bottom:568},pairs:[{}]};
    const state = {phase:'panel',quickPanel:true,clicks:10,batchStarted:true,initialDigitCount:2,sub:{},panel};
    const source = `function panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const ops = {components:async()=>({}),step:async()=>null};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,state)).rejects.toThrow('Digit count decreased');
});

it('rechecks a changed digit count on a fresh capture before reading the value', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const panel = { search: { left: 880, top: 510, right: 980, bottom: 580 }, value: { left: 914, top: 554, right: 975, bottom: 568 }, pairs: [{}, {}, {}] };
    const state = { phase: 'panel', quickPanel: true, clicks: 10, batchStarted: true, initialDigitCount: 2, sub: {}, panel };
    const source = `function panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const steps: any[] = [];
    const operations = { components: async () => ({}), step: async (v: any) => { steps.push(v); if (v.label === 'Checking extraction value') throw new Error('ready to read'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('ready to read');
    expect(steps).toContainEqual({ label: 'Rechecking extraction controls', freshFrame: true, digitCounts: { initial: 2, final: 3 } });
    expect(steps).toContainEqual({ label: 'Checking extraction value', reuseFrame: true, digitCounts: { initial: 2, final: 3, rechecked: 3 } });
});

it('waits for two matching digit counts after a transient mismatch', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const panel = { search: {left:880,top:510,right:980,bottom:580}, pairs: [{}, {}] };
    const state = {phase:'panel', quickPanel:true, clicks:10, batchStarted:true, initialDigitCount:2, sub:{}, panel};
    const source = `function panelMachine(s){return {done:true,result:{search:{left:880,top:510,right:980,bottom:580},pairs:s.step==='white'?[{},{}]:[{}]}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const steps: any[] = [];
    const ops = {components:async()=>({}),step:async(v:any)=>{steps.push(v);if(v.label==='Checking extraction value')throw new Error('ready to read');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,state)).rejects.toThrow('ready to read');
    expect(steps.filter(v=>v.label==='Rechecking extraction controls')).toHaveLength(2);
});

it('checks individual digits when whole-value OCR cannot resolve a candidate', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = {phase:'valueTie', valueFirst:'10', valueSecond:'', clicks:10, window:{bounds:{left:0,top:0,right:500,bottom:500}}, panel:{pairs:[{digit:{left:100,top:100,right:108,bottom:112}},{digit:{left:120,top:100,right:128,bottom:112}}],close:{left:300,top:60,right:312,bottom:72},forbidden:{left:200,top:200,right:250,bottom:220}}};
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const calls: any[] = [];
    const ops = {ocr:async(args:any)=>{calls.push(args);return {text:['1/8','1','0'][calls.length-1]};},step:async()=>{throw new Error('value verified');},wait:async()=>null};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('value verified');
    expect(calls.slice(1)).toHaveLength(2);
    expect(calls.slice(1).every(v=>v.numeric && v.engine==='tesseract' && v.singleCharacter)).toBe(true);
});

it('resolves a conflicting whole-value retry with independently verified digits', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const digits=[100,120,140].map(left=>({digit:{left,top:100,right:left+8,bottom:112}}));
    const state={phase:'valueTie',valueFirst:'105',valueSecond:'',clicks:10,window:{bounds:{left:0,top:0,right:500,bottom:500}},panel:{value:{left:90,top:90,right:160,bottom:120},pairs:digits,close:{left:300,top:60,right:312,bottom:72},forbidden:{left:200,top:200,right:250,bottom:220}}};
    const source=`if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const calls:any[]=[];
    const ops={ocr:async(args:any)=>{calls.push(args);return {text:['1,65','1','0','5'][calls.length-1]};},wait:async()=>null,step:async()=>{throw new Error('verified');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('verified');
    expect(calls.slice(1)).toHaveLength(3);
    calls.length=0;
    const shortState={...state,valueSecond:'10'};
    const shortSource=`if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(shortState)}};\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    await expect(runSkillLayoutWorkflow(shortSource,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('verified');
    expect(calls.slice(1)).toHaveLength(3);
    const mismatch={...ops,ocr:async(args:any)=>({text:args.singleCharacter?'6':'1,65'}),sample:async()=>({rgb:'YWJj'}),step:async()=>{throw new Error('ambiguous close');}};
    await expect(runSkillLayoutWorkflow(source,mismatch,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('ambiguous close');
});

it('retries an unreadable verification digit and requires agreement with a whole-value read', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const digit = {left:120,top:100,right:128,bottom:112};
    const state = {phase:'verifyDigitNext',verifyDigitIndex:1,verifyDigits:'1',valueFirst:'14',valueSecond:'',valueThird:'',clicks:10,window:{bounds:{left:0,top:0,right:500,bottom:500}},panel:{value:{left:90,top:90,right:160,bottom:120},close:{left:300,top:60,right:312,bottom:72},forbidden:{left:200,top:200,right:250,bottom:220},pairs:[{digit},{digit}]},row:{name:'Test'}};
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const calls:any[]=[];
    const ops={ocr:async(args:any)=>{calls.push(args);if(calls.length===1)throw new Error('single digit could not be read');return {text:'4'};},wait:async()=>null,step:async()=>{throw new Error('verified');}};
    // ============================================================================
    // ACT
    // ============================================================================
    const run=runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('verified');
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({engine:'rapid-digit',numeric:true,scale:2});
    const disagreementOps={ocr:async(args:any)=>{if(args.engine==='tesseract')throw new Error('single digit could not be read');return {text:'5'};},wait:async()=>null,sample:async()=>({rgb:'YWJj'}),step:async()=>{throw new Error('ambiguous close');}};
    await expect(runSkillLayoutWorkflow(source,disagreementOps,new AbortController().signal,executeLayoutJavaScript,state)).rejects.toThrow('ambiguous close');
});

it('records inconsistent digit counts and stops before reading or clicking', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const panel = { search: { left: 880, top: 510, right: 980, bottom: 580 }, pairs: [{}, {}, {}] };
    const state = { phase: 'panel', quickPanel: true, clicks: 10, batchStarted: true, initialDigitCount: 2, sub: {}, panel };
    const source = `function panelMachine(s){return {done:true,result:{search:{left:880,top:510,right:980,bottom:580},pairs:s.step==='white'?(workflowState.digitCountRecheckAttempts%2===0?[{},{}]:[{},{},{}]):[{},{},{}]}};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const steps: any[] = []; let clicks = 0, reads = 0;
    const ops = { components: async () => ({}), step: async (v: any) => { steps.push(v); }, click: async () => { clicks++; }, ocr: async () => { reads++; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Digit count unclear: initial 2, final 3, rechecked 2');
    expect(steps).toContainEqual({ label: 'Extraction controls unclear', reuseFrame: true, digitCounts: { initial: 2, final: 3, rechecked: 2 } });
    expect(clicks).toBe(0);
    expect(reads).toBe(0);
});

it('continues a partially completed click batch without repeating completed clicks', async () => {
    // ARRANGE
    const panel = { heading: { left: 802, top: 378, right: 931, bottom: 388 }, close: { left: 1099, top: 377, right: 1108, bottom: 388 }, confirm: { left: 1037, top: 627, right: 1098, bottom: 637 }, forbidden: { left: 737, top: 597, right: 1127, bottom: 665 }, increment: { x: 918, y: 540 }, search: { left: 880, top: 510, right: 980, bottom: 580 }, value: { left: 914, top: 554, right: 951, bottom: 568 }, pairs: [{ digit: { left: 917, top: 556, right: 922, bottom: 566 } }, { digit: { left: 942, top: 556, right: 948, bottom: 566 } }] };
    const initial = { phase: 'rememberPanelAnchor', panel, clicks: 0, inputActivated: true, page: 1, pageRegion: { left: 986, top: 116, right: 1015, bottom: 126 }, row: { name: 'Aim' }, anchorRegion: { left: 800, top: 370, right: 1110, bottom: 395 }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } }, grid: { rectangle: { left: 4, top: 3, right: 1070, bottom: 640 }, nameHeader: { left: 20, top: 100 }, buttons: { right: { left: 1030, top: 577, right: 1049, bottom: 596 } } } };
    const prefix = `if(workflowState.phase==='test')return {action:'sample',args:{},state:${JSON.stringify(initial)}};\nfunction panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const counts: number[] = []; let pauses = 0;
    let revision = 0;
    const operations = { sample: async (args: any) => ({ rgb: args.region && args.region.top === 554 ? String(revision) : 'anchor' }), components: async () => ({}), wait: async () => null, waitForContinue: async () => { pauses++; return {}; }, click: async (args: any) => { revision++; counts.push(args.clickCount); return counts.length === 1 ? { ok: false, reason: 'pointer-moved', completed: 3 } : { ok: true }; }, ocr: async (args: any) => args.region.top < 200 ? { text: '1/14' } : args.numeric ? { text: '23' } : { lines: [{ text: 'Aim' }] }, step: async (label: unknown) => { if (label === 'Closing extraction panel') throw new Error('maximum ready'); } };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ASSERT
    await expect(run).rejects.toThrow('maximum ready');
    expect(counts).toEqual([10, 7, 1]);
    expect(pauses).toBe(1);
});

it('rechecks an obstructed recovery close before continuing', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const panel={close:{left:80,top:10,right:90,bottom:20},forbidden:{left:70,top:70,right:95,bottom:95},rectangle:{left:40,top:5,right:95,bottom:95}};
    const state={phase:'inputDone',afterInput:'recoverClosed',inputKind:'click',inputActivated:true,recoveryAnchor:panel.close,recoveryReference:{left:0,top:0,right:75,bottom:75},window:{bounds:{left:0,top:0,right:100,bottom:100}}};
    const source=`if(workflowState.phase==='test')return {action:'click',args:{},state:${JSON.stringify(state)}};\nfunction panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n`+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    let clicks=0,paused=0;let retried:any;
    const ops={click:async(args:any)=>{if(++clicks===1)return {ok:false,reason:'obstructed',completed:0};retried=args;throw new Error('retried safely');},waitForContinue:async()=>{paused++;},step:async()=>null,wait:async()=>null,sample:async()=>({rgb:'AAAA'})};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('retried safely');
    expect(paused).toBe(1);
    expect(retried.resumePointer).toBe(true);
    expect(retried.forbidden).toEqual(panel.forbidden);
});

it('continues an obstructed click batch without repeating completed clicks', async () => {
    // ARRANGE
    const panel = { heading: { left: 802, top: 378, right: 931, bottom: 388 }, close: { left: 1099, top: 377, right: 1108, bottom: 388 }, confirm: { left: 1037, top: 627, right: 1098, bottom: 637 }, forbidden: { left: 737, top: 597, right: 1127, bottom: 665 }, increment: { x: 918, y: 540 }, search: { left: 880, top: 510, right: 980, bottom: 580 }, value: { left: 914, top: 554, right: 951, bottom: 568 }, pairs: [{ digit: { left: 917, top: 556, right: 922, bottom: 566 } }, { digit: { left: 942, top: 556, right: 948, bottom: 566 } }] };
    const initial = { phase: 'rememberPanelAnchor', panel, clicks: 0, inputActivated: true, page: 1, pageRegion: { left: 986, top: 116, right: 1015, bottom: 126 }, row: { name: 'Aim' }, anchorRegion: { left: 800, top: 370, right: 1110, bottom: 395 }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } }, grid: { rectangle: { left: 4, top: 3, right: 1070, bottom: 640 }, nameHeader: { left: 20, top: 100 }, buttons: { right: { left: 1030, top: 577, right: 1049, bottom: 596 } } } };
    const prefix = `if(workflowState.phase==='test')return {action:'sample',args:{},state:${JSON.stringify(initial)}};\nfunction panelMachine(){return {done:true,result:${JSON.stringify(panel)}};}\n`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const counts: number[] = []; let pauses = 0;
    let revision = 0;
    const operations = { sample: async (args: any) => ({ rgb: args.region && args.region.top === 554 ? String(revision) : 'anchor' }), components: async () => ({}), wait: async () => null, waitForContinue: async () => { pauses++; return {}; }, click: async (args: any) => { revision++; counts.push(args.clickCount); return counts.length === 1 ? { ok: false, reason: 'obstructed', completed: 3 } : { ok: true }; }, ocr: async (args: any) => args.region.top < 200 ? { text: '1/14' } : args.numeric ? { text: '23' } : { lines: [{ text: 'Aim' }] }, step: async (label: unknown) => { if (label === 'Closing extraction panel') throw new Error('maximum ready'); } };
    // ACT
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ASSERT
    await expect(run).rejects.toThrow('maximum ready');
    expect(counts).toEqual([10, 7, 1]);
    expect(pauses).toBe(1);
});

it('verifies a reported one before waiting for a value change', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const panel={pairs:[{digit:{left:10,top:10,right:15,bottom:20}},{digit:{left:25,top:10,right:30,bottom:20}}],value:{left:8,top:8,right:32,bottom:22},increment:{x:15,y:5},forbidden:{left:60,top:60,right:90,bottom:90}};
    const state={phase:'value',digitText:'01',panel,clicks:10,window:{bounds:{left:0,top:0,right:100,bottom:100}},row:{name:'Aim'}};
    const source = `if(workflowState.phase==='test')return {action:'wait',args:0,state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const engines:string[]=[];
    const ops={wait:async()=>null,ocr:async(args:any)=>{engines.push(args.engine);return {text:'12'};},step:async(label:any)=>{if(label==='Increasing extraction value')throw new Error('verified 12');}};
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(source,ops,new AbortController().signal,executeLayoutJavaScript,{phase:'test'})).rejects.toThrow('verified 12');
    expect(engines).toEqual(['tesseract','rapid']);
});

it('waits for the extraction value to leave one before recording it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'fastValue', previousBatchValue:'6', stableBatchCount:1, panel: { pairs: [{}], value: { left: 10, top: 10, right: 30, bottom: 20 }, close: { left: 40, top: 10, right: 50, bottom: 20 }, forbidden: { left: 0, top: 0, right: 1, bottom: 1 } }, window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } }, clicks: 10, currentLabel: 'Increasing extraction value' };
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const reads = ['1', '1', '6']; let index = 0, samples = 0; const waits: number[] = [];
    const ops = { ocr: async () => ({ text: reads[Math.min(index++, reads.length - 1)] }), wait: async (ms: unknown) => { waits.push(ms as number); }, step: async (arg: any) => { if (arg === 'Closing extraction panel') throw new Error('ready'); }, sample: async () => ({ rgb: ++samples === 1 ? 'initial' : 'changed' }) };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('ready');
    expect(index).toBeGreaterThanOrEqual(2);
    expect(waits).toContain(200);
});

it('waits for the extraction digits to stop changing before recording', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'valueStableStart', previousBatchValue:'22', stableBatchCount:1, panel: { pairs: [{}, {}], value: { left: 10, top: 10, right: 30, bottom: 20 }, close: { left: 40, top: 10, right: 50, bottom: 20 }, forbidden: { left: 0, top: 0, right: 1, bottom: 1 } }, window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } }, clicks: 10 };
    const source = `if(workflowState.phase==='test')return {action:'sample',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const pixels = ['a', 'b', 'b']; let samples = 0; let reads = 0;
    const ops = { ocr: async () => ({ text: ++reads === 1 ? '22' : '26' }), wait: async () => null, sample: async () => ({ rgb: pixels[Math.min(samples++, 2)] }), step: async (arg: any) => { if (arg === 'Closing extraction panel') throw new Error('ready'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('ready');
    expect(samples).toBe(3);
    expect(reads).toBe(1);
});

it('polls the selected row visually with a fresh frame until the detail changes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'proof', target: { x: 10, y: 10 }, forbidden: { left: 0, top: 0, right: 1, bottom: 1 }, afterInput: 'selected', inputKind: 'click', inputActivated: true, row: { name: 'Aim' }, rows: { bottom: 70, rows: [{ nameRegion: { left: 10 } }] }, window: { bounds: { left: 0, top: 0, right: 200, bottom: 200 } }, grid: { rectangle: { left: 0, top: 0, right: 180, bottom: 180 }, buttons: { left: { left: 150 }, right: { left: 160, top: 150, right: 170, bottom: 160 } } } };
    const source = `if(workflowState.phase==='test')return {action:'sample',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const samples = ['proof', 'before', 'before', 'after']; let sample = 0; const waits: number[] = [], steps: any[] = [];
    const ops = { sample: async () => ({ rgb: samples[Math.min(sample++, samples.length - 1)] }), click: async () => ({ ok: true }), wait: async (ms: any) => { waits.push(ms); }, step: async (arg: any) => { steps.push(arg); }, ocr: async () => { throw new Error('selected OCR'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('selected OCR');
    expect(waits.filter(ms => ms > 0)).toEqual([200, 200]);
    expect(steps.filter(step => step && step.freshFrame)).toHaveLength(2);
});

it('polls visually for the extraction panel instead of waiting a fixed duration', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'inputDone', inputKind: 'click', inputActivated: true, afterInput: 'preparePanel', responseKind: 'open', clicks: 0, grid: { rectangle: { left: 0, top: 0, right: 180, bottom: 180 }, buttons: { right: { left: 160, top: 150, right: 170, bottom: 160 } } }, window: { bounds: { left: 0, top: 0, right: 200, bottom: 200 } } };
    const source = `if(workflowState.phase==='test')return {action:'click',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let checks = 0; const waits: number[] = [];
    const ops = { click: async () => ({ ok: true }), wait: async (ms: any) => { waits.push(ms); if (checks === 2 && ms === 0) throw new Error('panel detection'); }, step: async () => null, rectangle: async () => { if (++checks === 1) return {}; if (checks === 2) return { rectangle: { left: 40, top: 50, right: 180, bottom: 190 } }; throw new Error('panel detection'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('panel detection');
    expect(waits.filter(ms => ms > 0)).toEqual([200, 200]);
});

it('learns faster and slower response delays independently by action', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const body = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let timings: any = {};
    function success(kind: string, elapsed: number) {
        const state = { phase: 'responseCompare', responseBaseline: 'before', responseKind: kind, responseElapsed: elapsed, responseAttempts: elapsed === 200 ? 1 : 3, responseTimings: timings, afterInput: 'selected' };
        const result = Object.fromEntries(executeLayoutJavaScript(body, { workflowState: state, workflowResult: { rgb: 'after' } }, 100000).map(item => [item.name, item.value]));
        timings = (result.state as any).responseTimings;
    }
    // ============================================================================
    // ACT
    // ============================================================================
    success('selected', 200); success('selected', 200); success('selected', 200); success('page', 600);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(timings.selected.delay).toBe(150);
    expect(timings.page.delay).toBe(600);
});

it('stops without recording if the extraction value remains at one', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'fastValue', panel: { pairs: [{}], value: { left: 10, top: 10, right: 30, bottom: 20 } }, window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } }, clicks: 10 };
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let recorded = false; const ops = { ocr: async () => ({ text: '1' }), wait: async () => null, sample: async () => ({ rgb: 'one' }), step: async () => null, record: async () => { recorded = true; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Extraction value did not change from 1');
    expect(recorded).toBe(false);
});

it('selects a small response region for each input type', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const body = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const rect = (left: number) => ({ left, top: 10, right: left + 10, bottom: 20 });
    const base = { phase: 'proof', target: { x: 8, y: 8 }, forbidden: rect(1), inputKind: 'click', inputActivated: true, window: { bounds: { left: 0, top: 0, right: 200, bottom: 200 } }, grid: { rectangle: { left: 0, top: 0, right: 180, bottom: 180 }, buttons: { left: { left: 140 }, right: rect(150) } }, panel: { rectangle: rect(50), forbidden: rect(1), heading: rect(40), confirm: rect(60), value: rect(70) }, pageRegion: rect(80), scroll: { track: rect(90) } };
    const cases = [
        { afterInput: 'pageAdvanced', expected: rect(80), kind: 'page' },
        { afterInput: 'verifyClosed', expected: rect(60), kind: 'close' },
        { afterInput: 'preparePanel', batchRemaining: 10, clicks: 10, expected: rect(70), kind: 'increase' },
        { afterInput: 'scrolled', inputKind: 'scroll', expected: rect(90), kind: 'scroll' },
    ];
    // ============================================================================
    // ACT
    // ============================================================================
    const results = cases.map(item => Object.fromEntries(executeLayoutJavaScript(body, { workflowState: { ...base, ...item }, workflowResult: { rgb: 'proof' } }, 100000).map(value => [value.name, value.value])));
    // ============================================================================
    // ASSERT
    // ============================================================================
    for (let i = 0; i < cases.length; i++) { expect(results[i].action).toBe('sample'); expect((results[i].args as any).region).toEqual(cases[i].expected); expect((results[i].state as any).responseKind).toBe(cases[i].kind); }
});

it('rechecks and retries closing an already-open extraction panel once', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const panel = { rectangle: { left: 1004, top: 463, right: 1469, bottom: 806 }, heading: { left: 1079, top: 480, right: 1210, bottom: 492 }, close: { left: 1437, top: 480, right: 1448, bottom: 496 }, confirm: { left: 1361, top: 763, right: 1436, bottom: 778 }, forbidden: { left: 1330, top: 735, right: 1450, bottom: 800 } };
    const state = { phase: 'recoverClosedText', panel, recoveryAnchor: panel.close, recoveryReference: { left: 0, top: 0, right: 1452, bottom: 1017 }, window: { bounds: { left: 0, top: 0, right: 1920, bottom: 1017 } }, grid: { rectangle: { left: 0, top: 0, right: 1452, bottom: 1017 }, buttons: { right: panel.close } }, recoveryCloseAttempts: 1 };
    const source = `function panelMachine(){return {done:true,result:${JSON.stringify(panel)}};} function gridMachine(){throw new Error('grid resumed');} if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let ocr = 0; const clicks: any[] = [], steps: any[] = [];
    const ops = { ocr: async () => ({ lines: ++ocr === 1 ? [{ text: 'CONFIRM' }] : [] }), wait: async () => null, step: async (value: any) => { steps.push(value); }, sample: async () => ({ rgb: clicks.length ? 'after' : 'before' }), click: async (args: any) => { clicks.push(args); return { ok: true }; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('grid resumed');
    expect(steps).toContainEqual({ label: 'Rechecking extraction panel', freshFrame: true });
    expect(clicks).toHaveLength(1);
    expect(clicks[0].point).toEqual({ x: 1442, y: 488 });
    expect(clicks[0].forbidden).toEqual(panel.forbidden);
});

it('stops recovery when the panel remains open after its close retry', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:{phase:'recoverClosedText',recoveryCloseAttempts:2}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let clicks = 0;
    const ops = { ocr: async () => ({ lines: [{ text: 'CONFIRM' }] }), click: async () => { clicks++; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Extraction panel did not close after retry');
    expect(clicks).toBe(0);
});

it('stops recovery if the close control cannot be safely rechecked', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function panelMachine(){throw new Error('Confirm label is unclear');}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let clicks = 0;
    const ops = { click: async () => { clicks++; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { phase: 'recoverPanel', sub: {}, recoveryCloseRetry: true });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Could not safely recheck the extraction panel');
    expect(clicks).toBe(0);
});

it('retries unclear digit controls on a fresh capture without clicking', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function panelMachine(sub){if(!sub.retryDone)throw new Error('Digit controls are unclear');throw new Error('controls ready');}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'panel', sub: { step: 'green', search: { left: 10, top: 10, right: 100, bottom: 100 } } };
    const actions: any[] = [];
    const ops = { wait: async (value: any) => { actions.push(['wait', value]); }, step: async (value: any) => { actions.push(['step', value]); }, components: async () => { actions.push(['components']); return { components: [] }; }, click: async () => { actions.push(['click']); } };
    const instrumented = source.replace("if(s.phase==='digitRetryCapture'){", "if(s.phase==='digitRetryCapture'){s.sub.retryDone=true;");
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(instrumented, ops, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('controls ready');
    expect(actions).toContainEqual(['wait', 200]);
    expect(actions).toContainEqual(['step', { label: 'Waiting for digit controls', freshFrame: true }]);
    expect(actions).not.toContainEqual(['click']);
});

it('stops when digit controls stay unclear without clicking', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function panelMachine(sub){if(sub.step==='white')return {action:'components',args:{region:sub.search},state:{...sub,step:'green'}};throw new Error('Digit controls are unclear');}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'panel', sub: { step: 'green', search: { left: 10, top: 10, right: 100, bottom: 100 } } };
    let clicks = 0, captures = 0;
    const ops = { wait: async () => null, step: async () => null, components: async () => { captures++; return { components: [] }; }, click: async () => { clicks++; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Digit controls remained unclear after retry');
    expect(captures).toBeGreaterThan(0);
    expect(clicks).toBe(0);
});

it('reads bounded panel labels when the border search is ambiguous', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { step: 'panelRectangle', window: { left: 0, top: 0, right: 1920, bottom: 1017 }, button: { left: 1243, top: 658, right: 1267, bottom: 680 } };
    const source = `if(workflowState.step==='test')return {action:'rectangle',args:{},state:${JSON.stringify(state)},recover:true};\n` + SKILL_PANEL_DETECTION_WORKFLOW;
    let region: any;
    const ops = { rectangle: async () => { throw new Error('could not uniquely identify extraction panel borders'); }, ocr: async (args: any) => { region = args.region; throw new Error('bounded OCR'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { step: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('bounded OCR');
    expect(region.left).toBeLessThanOrEqual(1002);
    expect(region.top).toBeLessThanOrEqual(462);
    expect(region.top).toBeLessThanOrEqual(250);
    expect(region.right).toBeGreaterThanOrEqual(1473);
    expect(region.right).toBeGreaterThanOrEqual(1745);
    expect(region.bottom).toBeGreaterThanOrEqual(806);
    expect(region.right - region.left).toBeLessThan(1920);
});

it('uses bounded panel labels when a background rectangle is far from the button', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { step: 'panelRectangle', window: { left: 0, top: 0, right: 1920, bottom: 1080 }, button: { left: 1276, top: 704, right: 1300, bottom: 726 } };
    const source = `if(workflowState.step==='test')return {action:'rectangle',args:{},state:${JSON.stringify(state)}};\n` + SKILL_PANEL_DETECTION_WORKFLOW;
    let region: any;
    const ops = { rectangle: async () => ({ rectangle: { left: 1636, top: 134, right: 1920, bottom: 326 } }), ocr: async (args: any) => { region = args.region; throw new Error('read labels'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { step: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('read labels');
    expect(region.left).toBeLessThan(state.button.left);
    expect(region.bottom).toBeGreaterThan(state.button.bottom);
    expect(region.right).toBeGreaterThanOrEqual(1745);
});

it('searches beyond a nearby false rectangle when neither panel label is present', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { step: 'labelsFallback', panelRegion: { left: 789, top: 201, right: 1324, bottom: 661 }, window: { left: 0, top: 0, right: 1920, bottom: 1080 }, button: { left: 1276, top: 704, right: 1300, bottom: 726 } };
    const source = `if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + SKILL_PANEL_DETECTION_WORKFLOW;
    const regions: any[] = [];
    const ops = { ocr: async (args: any) => { regions.push(args.region); if (regions.length === 1) return { lines: [] }; throw new Error('wider search'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { step: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('wider search');
    expect(regions[1].right).toBeGreaterThanOrEqual(1745);
    expect(regions[1].bottom).toBeGreaterThan(state.button.bottom);
});

it('does not recheck the covered button after ambiguous panel borders', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'responsePanel', responseKind: 'open', afterInput: 'preparePanel', window: { bounds: { left: 0, top: 0, right: 1920, bottom: 1017 } }, grid: { rectangle: { left: 0, top: 0, right: 1292, bottom: 730 }, buttons: { right: { left: 1243, top: 658, right: 1267, bottom: 680 } } } };
    const source = `function panelMachine(){throw new Error('panel fallback reached');} if(workflowState.phase==='test')return {action:'rectangle',args:{},state:${JSON.stringify(state)},recover:true};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let samples = 0, rectangles = 0;
    const ops = { rectangle: async () => { rectangles++; throw new Error('could not uniquely identify extraction panel borders'); }, wait: async () => null, sample: async () => { samples++; return {}; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('panel fallback reached');
    expect(samples).toBe(0);
    expect(rectangles).toBe(1);
});

it('checks bounded panel labels after the opening response times out without a border', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'responseWait', responseKind: 'open', responseElapsed: 5000, responseDelay: 200, panelOpenRetried: true, window: { bounds: { left: 0, top: 0, right: 1920, bottom: 1080 } }, grid: { rectangle: { left: 0, top: 0, right: 1327, bottom: 830 }, buttons: { right: { left: 1278, top: 756, right: 1300, bottom: 778 } } } };
    const source = `function panelMachine(sub){if(sub.step==='panelRectangle')throw new Error('bounded panel fallback');} ` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, { wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('bounded panel fallback');
});

it('finds panel controls from bounded labels after ambiguous borders', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { step: 'panelRectangle', window: { left: 0, top: 0, right: 1920, bottom: 1017 }, button: { left: 1243, top: 658, right: 1267, bottom: 680 } };
    const source = `if(workflowState.step==='test')return {action:'rectangle',args:{},state:${JSON.stringify(state)},recover:true};\n` + SKILL_PANEL_DETECTION_WORKFLOW;
    const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const lines = [{ text: 'EXTRACT SKILL', bounds: rect(1080, 481, 1236, 493) }, { text: 'x', bounds: rect(1436, 481, 1447, 495) }, { text: 'CONFIRM', bounds: rect(1362, 765, 1436, 777) }];
    const white = [rect(1218, 663, 1226, 671), rect(1248, 663, 1256, 671), rect(1218, 715, 1226, 723), rect(1248, 715, 1256, 723), rect(1219, 686, 1225, 698)].map(bounds => ({ bounds, pixels: 20 }));
    const green = [{ bounds: rect(1249, 686, 1255, 698), pixels: 20 }];
    let edge = 0;
    const ops = { rectangle: async () => { throw new Error('could not uniquely identify extraction panel borders'); }, ocr: async () => ({ lines }), edges: async () => ({ edges: [{ position: [1003, 1470, 806][edge++] }] }), components: async (args: any) => ({ components: args.colorFilter.minGreen === 109 ? green : white }) };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { step: 'test' }) as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.increment).toEqual({ x: 1222, y: 667 });
    expect(result.pairs).toHaveLength(2);
    expect(result.forbidden.left).toBeLessThanOrEqual(1005);
    expect(result.forbidden.right).toBeGreaterThanOrEqual(1468);
    expect(result.forbidden.top).toBeLessThan(765);
});

it('uses a bounded label crop around an ambiguous recovery close control', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { step: 'panelRectangle', recovery: true, window: { left: 0, top: 0, right: 1920, bottom: 1017 }, button: { left: 1430, top: 477, right: 1454, bottom: 500 } };
    const source = `if(workflowState.step==='test')return {action:'rectangle',args:{},state:${JSON.stringify(state)},recover:true};\n` + SKILL_PANEL_DETECTION_WORKFLOW;
    let region: any;
    const ops = { rectangle: async () => { throw new Error('could not uniquely identify extraction panel borders'); }, ocr: async (args: any) => { region = args.region; throw new Error('recovery OCR'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, ops, new AbortController().signal, executeLayoutJavaScript, { step: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('recovery OCR');
    expect(region.left).toBeLessThanOrEqual(1020);
    expect(region.top).toBeLessThanOrEqual(481);
    expect(region.right).toBeGreaterThanOrEqual(1447);
    expect(region.bottom).toBeGreaterThanOrEqual(777);
    expect(region.right - region.left).toBeLessThan(1920);
});















it('uses a double-size RapidOCR reading and Tesseract to resolve a 1 or 7 disagreement', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'value', digitText: '17', panel: { pairs: [{}, {}], value: { left: 10, top: 10, right: 30, bottom: 20 }, close: {left:40,top:10,right:50,bottom:20}, forbidden: {left:0,top:0,right:1,bottom:1} }, window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } }, clicks: 10 };
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const calls: any[] = [];
    const operations = { ocr: async (args: any) => { calls.push(args); return { text: args.engine === 'rapid' ? '11' : '17' }; }, wait: async () => null, step: async () => { throw new Error('verified'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('verified');
    expect(calls.map(c => [c.engine, c.scale])).toEqual([['rapid', 2], ['tesseract', 2]]);
});

it('uses the same padded capture for the initial extraction read and both verification reads', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'valueStableCapture', valueStableImage: 'stable', panel: { pairs: [{}, {}], value: { left: 2, top: 10, right: 30, bottom: 98 }, close: { left: 40, top: 10, right: 50, bottom: 20 }, forbidden: { left: 0, top: 0, right: 1, bottom: 1 } }, window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } }, clicks: 10 };
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const calls: any[] = [];
    const operations = { sample: async () => ({ rgb: 'stable' }), ocr: async (args: any) => { calls.push(args); return { text: calls.length === 2 ? '' : '12' }; }, wait: async () => null, step: async () => { throw new Error('verified'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('verified');
    expect(calls.map(call => call.region)).toEqual(Array(3).fill({ left: 0, top: 6, right: 34, bottom: 100 }));
    expect(calls.slice(1).map(call => [call.engine, call.scale])).toEqual([['rapid', 2], ['tesseract', 2]]);
});

it('verifies points containing 1 or 7 and rejects unresolved OCR disagreement', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bounds = { left: 250, top: 0, right: 320, bottom: 45 };
    const state = { step: 'points', index: 0, rows: [{ pointsRegion: bounds, position: { x: 100, y: 25 } }], name: 'Aim', result: [] };
    const calls: any[] = [];
    const primitives = { ocr: async (input: any) => { calls.push(input); return { text: input.engine === 'rapid' ? '77.12' : '71.17' }; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const source = `if(workflowState.step==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + SKILL_READ_VIEW_WORKFLOW;
    let first = true;
    const result = runSkillLayoutWorkflow(source, { ocr: async (input: any) => { if (first) { first = false; return { text: '17.12' }; } return primitives.ocr(input); } }, new AbortController().signal, executeLayoutJavaScript, { step: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('Skill points OCR disagreed: 17.12 / 77.12 / 71.17');
    expect(calls.map(c => [c.engine, c.scale])).toEqual([['rapid', 2], ['tesseract', 2]]);
});

it('captures an ambiguous extraction value instead of stopping the scan', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'verifyDigitNext', verifyDigitIndex: 3, verifyDigits: '741', valueFirst: '441', valueSecond: '', valueThird: '4141', row: { name: 'Melee Damage Assessment', points: '3409' }, panel: { close:{left:60,top:10,right:70,bottom:20}, forbidden:{left:80,top:80,right:90,bottom:90}, pairs: [{}, {}, {}], value: { left: 10, top: 10, right: 40, bottom: 20 } }, window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } } };
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let request: any, capturedState: any;
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, { sample: async args => { request = args; return {rgb:'YWJj'}; }, step: async () => { throw new Error('captured'); } }, new AbortController().signal, executeLayoutJavaScript, state, () => {}, value => { capturedState = value; });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('captured');
    expect(request).toMatchObject({ region: { left: 6, top: 6, right: 44, bottom: 24 }, stride: 1 });
    expect(capturedState.ambiguity).toMatchObject({ candidates: ['441', '', '4141', '741', ''], rgb: 'YWJj', width: 38, height: 18 });
});

it('records an ambiguous skill without contributing to the stop streak', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const ambiguity = { candidates: ['441', '4141', '741'], rgb: 'YWJj', width: 1, height: 1 };
    const state = { phase: 'testRecord', sortVerified: true, nearCount: 2, row: { name: 'Melee Damage Assessment', points: '3,409.24' }, page: 5, seen: [], seenPages: [], cursor: 0, ambiguity };
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"').replace("if(!s.phase){", "if(s.phase==='testRecord')return record('');if(!s.phase){");
    let recorded: any, nextState: any;
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, { record: async value => { recorded = value; throw new Error('recorded'); } }, new AbortController().signal, executeLayoutJavaScript, state, () => {}, value => { nextState = value; });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('recorded');
    expect(recorded).toMatchObject({ name: state.row.name, maximum: '', ambiguity });
    expect(nextState).toMatchObject({ phase: 'nextRow', nearCount: 0, cursor: 1 });
});

it('skips Tesseract when the double-size reading agrees and rejects three different values', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'value', digitText: '17', panel: { pairs: [{}, {}], value: { left: 10, top: 10, right: 30, bottom: 20 }, close: { left: 40, top: 10, right: 50, bottom: 20 }, forbidden: { left: 0, top: 0, right: 1, bottom: 1 } }, window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } }, clicks: 10 };
    const source = GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const calls: string[] = [];
    const run = (rapid: string, tie: string) => runSkillLayoutWorkflow(source, { ocr: async (args: any) => { calls.push(args.engine); return { text: args.engine === 'rapid' ? rapid : tie }; }, wait: async () => null, step: async () => { throw new Error('closing'); }, sample:async()=>({rgb:'YWJj'}) }, new AbortController().signal, executeLayoutJavaScript, state);
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(run('17', '')).rejects.toThrow('closing');
    expect(calls).toEqual(['rapid']);
    calls.length = 0;
    await expect(run('11', '71')).rejects.toThrow('closing');
    expect(calls).toEqual(['rapid', 'tesseract']);
});

it('accepts an extraction value with an OCR separator only when its digits agree', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { phase: 'valueTie', valueFirst: '14', valueSecond: '', panel: { pairs: [{}, {}], value:{left:10,top:10,right:30,bottom:20}, close:{left:40,top:10,right:50,bottom:20}, forbidden:{left:80,top:80,right:90,bottom:90} }, window:{bounds:{left:0,top:0,right:100,bottom:100}}, row:{name:'Test'}, clicks: 10 };
    const source = `if(workflowState.phase==='test')return {action:'ocr',args:{},state:${JSON.stringify(state)}};\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const run = (text: string) => runSkillLayoutWorkflow(source, { ocr: async () => ({ text }), wait: async () => { throw new Error('verified'); }, sample:async()=>({rgb:'YWJj'}), step:async()=>{throw new Error('ambiguous close');} }, new AbortController().signal, executeLayoutJavaScript, { phase: 'test' });
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(run('1,4')).rejects.toThrow('verified');
    await expect(run('1,7')).rejects.toThrow('ambiguous close');
    await expect(run('1,,4')).rejects.toThrow('ambiguous close');
});
