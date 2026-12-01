import { SkillScannerChannel } from './skillScannerChannel';
import { readClientSettings } from './clientSettings';
import type { MiningObservationInterval, MiningReading } from './miningReader';

export const MAP_LAYOUT_ID = 'entropiaflow.client.miner-map';
export const MAP_LAYOUT = {
    name: 'Map', resizeMode: 'reflow' as const,
    htmlTemplate: `<div class="miner-map" data-map><div class="miner-map-toolbar"><button data-map-zoom-in aria-label="Zoom in">+</button><button data-map-zoom-out aria-label="Zoom out">−</button><button data-map-fit>Fit</button><button data-map-center aria-label="Follow current location" title="Follow current location" aria-pressed="false" disabled>⌖</button><button data-map-clear-history aria-label="Reset session" title="Reset session" hidden><svg class="reset-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M31 17l4 9 10-4-4 10 9 4-10 3 2 10-9-6-7 8-1-11-11-1 8-7-5-9 10 3z"/><circle cx="32" cy="34" r="3"/><path fill="currentColor" stroke="none" d="M14 6l5 1 1 4-4 2-4-3zM45 5l5 2-1 5-5 1-2-4zM55 25l5 1 1 4-4 3-4-3zM7 49l4-2 3 3-2 5-5-1zM45 56l3-2 3 2-1 3-4 1z"/></svg></button><select data-map-claim-filter aria-label="Filter claim markers" hidden><option value="all">All</option><option value="current">Current</option></select><span class="miner-map-radius" data-map-radius-control hidden><span data-map-radius-view>Radius <span data-map-radius-value>50</span> m <button class="miner-map-radius-edit" data-map-radius-edit aria-label="Edit probe radius">✎</button></span><span data-map-radius-editor hidden><label>Radius <input data-map-radius type="number" min="1" step="any" value="50" aria-label="Probe radius in meters"> m</label> <button data-map-radius-save aria-label="Confirm probe radius">✓</button></span></span></div><div class="miner-map-status" data-map-status>Loading map…</div><div class="miner-map-viewport" data-map-viewport><div class="miner-map-plane" data-map-plane></div><div class="miner-map-circles" data-map-circles></div><div class="miner-map-marker" data-map-marker aria-label="Approximate player position" hidden>+</div></div></div>`,
    cssTemplate: `.miner-map{position:relative;width:100%;height:100%;overflow:hidden;background:#142b3d;color:white;font:14px sans-serif}.miner-map-toolbar{position:absolute;top:30px;left:8px;z-index:3;display:flex;gap:4px}.miner-map button{cursor:pointer}.miner-map button[data-map-clear-history]{border:0;background:transparent;color:white;padding:0}.miner-map .reset-icon{display:block;width:25px;height:25px}.miner-map button[data-map-center][aria-pressed="true"]{background:#8de65c;color:#142b3d}.miner-map-status{position:absolute;z-index:2;top:70px;left:8px;right:8px;pointer-events:none}.miner-map-viewport{position:absolute;inset:0;overflow:hidden;touch-action:none;cursor:grab}.miner-map-plane{position:absolute;transform-origin:0 0}.miner-map-plane img{position:absolute;display:block}.miner-map-marker{position:absolute;z-index:2;transform:translate(-50%,-50%);color:white;font:bold 24px/1 sans-serif;text-shadow:0 0 3px black,0 0 3px black;pointer-events:none}`,
};
MAP_LAYOUT.cssTemplate += `.miner-map-circles{position:absolute;inset:0;pointer-events:none}.miner-map-circle{position:absolute;box-sizing:border-box;border:2px solid #57aaff;border-radius:50%;transform:translate(-50%,-50%)}.miner-map-circle.history{border-color:#ffcf61}.miner-map-toolbar input{width:4em}`;
MAP_LAYOUT.cssTemplate += `.miner-map-circle.history.found{border-color:#8de65c;background:rgba(141,230,92,.18)}.miner-map-circle.history.empty{border-color:#ff5e5e}`;
MAP_LAYOUT.cssTemplate += `.miner-map-radius-edit{opacity:0}.miner-map-radius:hover .miner-map-radius-edit,.miner-map-radius:focus-within .miner-map-radius-edit{opacity:1}`;
MAP_LAYOUT.cssTemplate += `.miner-map-claim-dot{position:absolute;width:8px;height:8px;border-radius:50%;background:#ffe27b;border:1px solid #222;transform:translate(-50%,-50%);box-sizing:border-box}`;
type Tile = { name: string; level: number; x: number; y: number };
type Channel = Pick<SkillScannerChannel, 'open'|'request'|'close'>;
export function parseMapTiles(names: string[]): Tile[] {
    return names.flatMap(name => { const m = /^x(1|2|4|8|16|64|128)\/(\d{2})_(\d{2})\.jpg$/.exec(name); if (!m) return []; const level=Number(m[1]), x=Number(m[2]), y=Number(m[3]); return x>0 && y>0 && x<=level && y<=level ? [{name,level,x,y}] : []; });
}
const mapAliases: Record<string, string> = { calypso: '02_calypso', arkadia: 'planetarkadiasurface', 'arkadia underground': 'planetarkadiaunderground', 'arkadia moon': 'planetarkadiamoon', cyrene: '01_cyrene', rocktropia: 'rocktropia', 'next island': 'next_island', toulan: 'beladcom', monria: '05_monria', 'ancient greece': 'ancient_greece', aris: '06_aris', space: 'space', 'dsec 9': 'dsec_9', hell: 'hell', 'secret island': 'secret_island', 'crystal palace': '03_crystal_palace', foma: '01_asteroid' };
export function resolveMiningMap(location: string, catalog: string[]): string | undefined {
 const key = location.trim().toLowerCase().replace(/[.,]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' '); const alias = mapAliases[key];
 const matches = catalog.filter(path => { const leaf = path.replace(/\/$/, '').split('/').pop() ?? ''; return alias ? leaf.toLowerCase() === alias : leaf.toLowerCase().replace(/^\d+_/, '').replace(/[_-]+/g, ' ') === key; });
 return matches.length === 1 ? matches[0] : undefined;
}
/** Compare locations using the same known map names as the map view. */
export function sameMiningMap(first: string, second: string): boolean {
    const normalize = (value: string) => value.trim().toLowerCase().replace(/[.,]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    const a = normalize(first), b = normalize(second);
    if (!a || !b) return false;
    if (a === b) return true;
    const catalog = Object.values(mapAliases);
    const canonical = (value: string) => catalog.find(id => normalize(id) === normalize(value)) ?? resolveMiningMap(value, catalog);
    const left = canonical(first), right = canonical(second);
    return !!left && left === right;
}
export function miningMapError(error: unknown, directory: string, location: string): string {
    const message = error instanceof Error ? error.message : 'Could not read game files';
    if (message.includes('Game data folder not found or unreadable')) return `Game data folder unavailable${directory ? `: ${directory}` : ''}. Check the game data folder in client settings.`;
    if (message.includes('Game archives not found')) return `Game archives unavailable${directory ? ` in ${directory}` : ''}. Check the game data folder in client settings.`;
    return `Map unavailable${location ? ` for ${location}` : ''}: ${message}`;
}
type SavedMapView = { scale:number; x:number; y:number };
type ProbeCircle = { id?:string; lon:number; lat:number; radius:number; interval?:MiningObservationInterval; found?:boolean; empty?:boolean };
type PendingProbe = ProbeCircle & { location:string };
const miningLocationKey = (location:string) => location.trim().toLowerCase().replace(/[.,]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
export const miningResetKey = 'mining-map-reset';
const miningStateKey = 'mining-map-state';
let miningStateWrites: Promise<void> = Promise.resolve();
const mapViewKey = async (id:string) => { const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id)); return 'mining-map-view-' + Array.from(new Uint8Array(digest).slice(0, 16), byte=>byte.toString(16).padStart(2,'0')).join(''); };
const mapViewWrites = new Map<string, Promise<void>>();
export class MiningMapView {
    private followLocation=false; private views = new Map<string, SavedMapView>(); private radius=50; private radiusChanges: {at:number; value:number}[]=[{at:-Infinity,value:50}]; private probeActive=false; private probeMarked=false; private history: (ProbeCircle & {mapId:string})[]=[]; private pendingProbes: PendingProbe[]=[];
    private root?: HTMLElement; private channel?: Channel; private controller?: AbortController; private tiles: Tile[]=[]; private images = new Map<string, string>(); private pending = new Set<string>(); private scale=1; private left=0; private top=0; private observer?: ResizeObserver; private generation=0; private loadedPath=''; private mapId=''; private location=''; private reading?: MiningReading; private automatic=false; private mapState:'loading'|'ready'|'unavailable'='unavailable'; private settingsTimer?: ReturnType<typeof setInterval>; private settingsGeneration=0;
    private claims: import('./miningResources').ArchivedMiningClaim[]=[]; private claimSession=''; private claimFilter='all'; private claimsLoading=false; private claimsTimer?: ReturnType<typeof setInterval>;
    private activeCircle?: ProbeCircle; private resetToken = ''; private resetTimer?: ReturnType<typeof setInterval>;
    private clearHistory() { this.historyCleared=true; this.history=[]; this.pendingProbes=[]; this.activeCircle=undefined; this.probeMarked=true; this.saveState(); this.paintMarker(); }
    private async checkReset() {
        if (typeof Neutralino === 'undefined') return;
        const token = await Neutralino.storage.getData(miningResetKey).catch(() => '');
        if (token !== this.resetToken) { this.resetToken=token; this.clearHistory(); }
    }
    private catalog?: string[]; private stateReady?: Promise<void>; private followEdited=false; private radiusEdited=false; private historyCleared=false;
    private async restoreState() {
        if (typeof Neutralino === 'undefined') return;
        try {
            await miningStateWrites;
            const state=JSON.parse(await Neutralino.storage.getData(miningStateKey));
            const token=await Neutralino.storage.getData(miningResetKey).catch(() => '');
            this.resetToken=token;
            if ((state.resetToken ?? '') !== token) this.historyCleared=true;
            if (!this.followEdited && typeof state.follow === 'boolean') this.followLocation=state.follow;
            if (!this.radiusEdited && Number.isFinite(state.radius) && state.radius>=1) { this.radius=state.radius; this.radiusChanges=Array.isArray(state.radiusChanges) ? state.radiusChanges.filter((change:any)=>Number.isFinite(change.at) && Number.isFinite(change.value) && change.value>=1) : []; this.radiusChanges.unshift({at:-Infinity,value:Number.isFinite(state.radiusBaseline) && state.radiusBaseline>=1 ? state.radiusBaseline : this.radius}); }
            if (!this.historyCleared && Array.isArray(state.history)) {
                const valid=state.history.filter((c:any)=>c && typeof c.mapId==='string' && c.mapId && Number.isFinite(c.lon) && Number.isFinite(c.lat) && Number.isFinite(c.radius) && c.radius>=1 && (c.found===true || c.empty===true));
                this.history=[...valid,...this.history];
            }
            const follow=this.root?.querySelector<HTMLButtonElement>('[data-map-center]'); if(follow)follow.setAttribute('aria-pressed',String(this.followLocation));
            const value=this.root?.querySelector<HTMLElement>('[data-map-radius-value]'); if(value)value.textContent=String(this.radius);
            const input=this.root?.querySelector<HTMLInputElement>('[data-map-radius]'); if(input && !this.radiusEdited)input.value=String(this.radius);
            this.paintMarker();
        } catch { /* Missing or invalid saved state uses defaults. */ }
    }
    private saveState() {
        const ready=this.stateReady ?? Promise.resolve();
        miningStateWrites=miningStateWrites.catch(()=>{}).then(async()=>{
            await ready;
            if(typeof Neutralino !== 'undefined') await Neutralino.storage.setData(miningStateKey,JSON.stringify({follow:this.followLocation,radius:this.radius,radiusBaseline:this.radiusChanges[0]?.value ?? this.radius,radiusChanges:this.radiusChanges.filter(change=>Number.isFinite(change.at)),history:this.history.filter(c=>c.found || c.empty), ...(this.resetToken ? {resetToken:this.resetToken} : {})}));
        }).catch(()=>{});
    }
    private resolvePending() {
        if (!this.catalog || !this.mapId || this.mapState!=='ready') return;
        const matched=this.pendingProbes.filter(p=>resolveMiningMap(p.location,this.catalog!)===this.mapId);
        for(const probe of matched) this.history.push(Object.assign(probe,{mapId:this.mapId}));
        this.pendingProbes=this.pendingProbes.filter(p=>!matched.includes(p));
        if(matched.some(p=>p.found || p.empty))this.saveState();
    }
    constructor(private readonly createChannel: () => Channel = () => new SkillScannerChannel(), private readonly readDirectory: () => Promise<string> = async () => (await readClientSettings()).gameDataDirectory ?? '', private readonly resetSession: () => void = () => {}) {}
    mount(root: HTMLElement) {
        if (this.root === root) return;
        const reading=this.reading; const session=this.root ? {history:this.history, pending:this.pendingProbes, radiusChanges:this.radiusChanges, probeActive:this.probeActive, probeMarked:this.probeMarked, activeCircle:this.activeCircle} : undefined;
        this.dispose(); this.reading=reading; if(session){this.history=session.history;this.pendingProbes=session.pending;this.radiusChanges=session.radiusChanges;this.probeActive=session.probeActive;this.probeMarked=session.probeMarked;this.activeCircle=session.activeCircle} this.root=root; this.automatic=!!root.closest('[data-mining]'); this.mapState=this.automatic ? 'loading' : 'unavailable'; const viewport=root.querySelector<HTMLElement>('[data-map-viewport]')!;
        const filter=root.querySelector<HTMLSelectElement>('[data-map-claim-filter]')!; filter.hidden=!this.automatic; filter.onchange=()=>{this.claimFilter=filter.value;this.paintMarker()};
        if(this.automatic) { void this.refreshClaims(); this.claimsTimer=setInterval(()=>void this.refreshClaims(), 2000); }
        const radiusControl=root.querySelector<HTMLElement>('[data-map-radius-control]')!; radiusControl.hidden=!this.automatic;
        const clear=root.querySelector<HTMLButtonElement>('[data-map-clear-history]')!; clear.hidden=!this.automatic; clear.onclick=()=>{this.clearHistory();this.resetSession()};
        if(!this.stateReady) this.stateReady=this.restoreState();
        void this.stateReady.then(() => this.checkReset());
        this.resetTimer=setInterval(() => void this.checkReset(), 200);
        const radiusInput=root.querySelector<HTMLInputElement>('[data-map-radius]')!; radiusInput.value=String(this.radius);
        const radiusView=root.querySelector<HTMLElement>('[data-map-radius-view]')!, radiusEditor=root.querySelector<HTMLElement>('[data-map-radius-editor]')!;
        const radiusValue=root.querySelector<HTMLElement>('[data-map-radius-value]')!, edit=root.querySelector<HTMLButtonElement>('[data-map-radius-edit]')!;
        radiusValue.textContent=String(this.radius); radiusView.hidden=false; radiusEditor.hidden=true;
        edit.onclick=()=>{radiusInput.value=String(this.radius);radiusView.hidden=true;radiusEditor.hidden=false;radiusInput.focus();radiusInput.select()};
        const saveRadius=()=>{const value=Number(radiusInput.value);if(!radiusInput.value || !Number.isFinite(value) || value<1){radiusInput.setCustomValidity('Enter a radius of at least 1 meter');radiusInput.reportValidity();return}radiusInput.setCustomValidity('');this.radius=value;this.radiusEdited=true;this.radiusChanges.push({at:Date.now(),value});this.saveState();radiusValue.textContent=String(value);radiusEditor.hidden=true;radiusView.hidden=false;this.paintMarker();edit.focus()};
        radiusInput.oninput=()=>radiusInput.setCustomValidity('');
        radiusInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();saveRadius()}};
        root.querySelector<HTMLButtonElement>('[data-map-radius-save]')!.onclick=saveRadius;
        root.querySelector<HTMLButtonElement>('[data-map-fit]')!.onclick=()=>this.fit();
        const follow=root.querySelector<HTMLButtonElement>('[data-map-center]')!; follow.setAttribute('aria-pressed',String(this.followLocation)); follow.onclick=()=>{this.followLocation=!this.followLocation; this.followEdited=true; this.saveState(); follow.setAttribute('aria-pressed',String(this.followLocation)); this.paintMarker()};
        const zoomAtPointer = (factor: number, e: MouseEvent) => {
            const rect = viewport.getBoundingClientRect();
            const x = (e.clientX - rect.left) * (rect.width ? viewport.clientWidth / rect.width : 1);
            const y = (e.clientY - rect.top) * (rect.height ? viewport.clientHeight / rect.height : 1);
            this.zoom(factor, x, y);
        };
        root.querySelector<HTMLButtonElement>('[data-map-zoom-in]')!.onclick=e=>e.detail ? zoomAtPointer(2,e) : this.zoom(2);
        root.querySelector<HTMLButtonElement>('[data-map-zoom-out]')!.onclick=e=>e.detail ? zoomAtPointer(.5,e) : this.zoom(.5);
        viewport.onwheel=e=>{e.preventDefault();if(e.deltaY)zoomAtPointer(e.deltaY<0?1.5:1/1.5,e)};
        let drag: {x:number;y:number;left:number;top:number}|undefined;
        viewport.onpointerdown=e=>{if(this.followLocation)return;drag={x:e.clientX,y:e.clientY,left:this.left,top:this.top};viewport.setPointerCapture(e.pointerId)};
        viewport.onpointermove=e=>{if(drag){this.left=drag.left+e.clientX-drag.x;this.top=drag.top+e.clientY-drag.y;this.paint();this.saveView()}};
        viewport.onpointerup=()=>{drag=undefined}; viewport.onpointercancel=()=>{drag=undefined};
        if (typeof ResizeObserver !== 'undefined') {this.observer=new ResizeObserver(()=>this.paint());this.observer.observe(viewport)}
        void this.refreshDirectory();
        this.settingsTimer=setInterval(() => void this.refreshDirectory(), 2000);
    }
    setReading(reading?: MiningReading) { this.reading=reading; this.setLocation(reading?.location); if(this.followLocation && this.tiles.length) this.paint(); else this.paintMarker(); }
    setProbeActive(active: boolean, detected = active && !this.probeActive, interval?: MiningObservationInterval, found = false, empty = false) {
        if(found && this.activeCircle)this.activeCircle.found=true;
        if(empty && this.activeCircle && !this.activeCircle.found)this.activeCircle.empty=true;
        if(this.activeCircle && (detected || !active) && !this.activeCircle.found && !this.activeCircle.empty)this.activeCircle.empty=true;
        if(detected && active && this.reading && this.automatic) {
            const lon=/^LON\s+(\d+)$/i.exec(this.reading.longitude), lat=/^LAT\s+(\d+)$/i.exec(this.reading.latitude);
            const at = interval ? Date.parse(interval.end) : NaN;
            const radius = Number.isFinite(at) ? [...this.radiusChanges].reverse().find(change => change.at <= at)?.value ?? this.radius : this.radius;
            if(lon && lat && this.reading.location.trim()) {
                const circle={id: interval?.end ? `${interval.end}|${this.reading.finderIdentity || ''}` : undefined,lon:Number(lon[1]),lat:Number(lat[1]),radius,interval};
                if(this.mapState==='ready' && this.mapId && this.tiles.length) { const item={mapId:this.mapId,...circle}; this.history.push(item); this.activeCircle=item; this.probeMarked=true; }
                else if(this.mapState==='loading') { const item={location:miningLocationKey(this.reading.location),...circle}; this.pendingProbes.push(item); this.activeCircle=item; this.probeMarked=true; }
            }
        }
        if(this.activeCircle && (this.activeCircle.found || this.activeCircle.empty))this.saveState();
        this.probeActive=active; if(!active){this.probeMarked=false;this.activeCircle=undefined} this.paintMarker();
    }
    setLocation(location?: string) { const next=location?.trim() ?? ''; if(this.location===next)return; this.location=next; if(this.root && this.automatic) { if (!next && (this.tiles.length || this.mapState==='loading')) { this.root.querySelector<HTMLElement>('[data-map-status]')!.textContent='Detecting location…'; } else if(next && this.mapState==='loading' && !this.catalog) { /* Resolve the newest location when the catalog arrives. */ } else if(next && this.catalog && this.mapId && resolveMiningMap(next,this.catalog)===this.mapId && (this.mapState==='loading' || this.mapState==='ready')) { this.root.querySelector<HTMLElement>('[data-map-status]')!.textContent=this.mapState==='ready'?'':'Loading map…'; this.resolvePending(); this.paintMarker(); } else void this.load(); } }
    private async refreshDirectory() { const version=++this.settingsGeneration; const directory=await this.readDirectory().catch(() => ''); if(version!==this.settingsGeneration || !this.root)return; if(directory!==this.loadedPath || !this.controller) { if(directory!==this.loadedPath)this.catalog=undefined; this.loadedPath=directory; void this.load(); } }
    dispose(){if(this.claimsTimer)clearInterval(this.claimsTimer);this.claimsTimer=undefined;if(this.resetTimer)clearInterval(this.resetTimer);this.resetTimer=undefined;this.settingsGeneration++; if(this.settingsTimer)clearInterval(this.settingsTimer);this.settingsTimer=undefined;this.generation++;this.controller?.abort();this.channel?.close();this.observer?.disconnect();this.controller=undefined;this.channel=undefined;this.observer=undefined;this.root=undefined;this.reading=undefined;this.history=this.history.filter(circle=>circle.found || circle.empty);this.pendingProbes=[];this.probeActive=false;this.probeMarked=false;this.activeCircle=undefined;this.mapState='unavailable';this.tiles=[];this.images.clear();this.pending.clear()}
    private async refreshClaims() {
        if (this.claimsLoading || typeof Neutralino === 'undefined') return;
        this.claimsLoading=true; const root=this.root;
        try {
            const resources=await import('./miningResources');
            const claims=await resources.loadMiningClaimArchive();
            const session=await resources.miningResourceGeneration();
            if(this.root!==root || !root)return;
            this.claims=claims; this.claimSession=session;
            let changed=false;
            for(const circle of [...this.history,...this.pendingProbes]) {
                if(circle.id && claims.some(claim=>claim.session===session && claim.claimId && claim.dropId===circle.id) && !circle.found) { circle.found=true; circle.empty=false; changed=true; }
            }
            if(changed)this.saveState();
            this.paintMarker();
        } catch { /* Retry on the next refresh. */ } finally { this.claimsLoading=false; }
    }
    private async load(){
        const root=this.root; if(!root)return; const gen=++this.generation; this.controller?.abort(); this.channel?.close(); this.images.clear();this.pending.clear();this.tiles=[];this.mapState='loading';
        const status=root.querySelector<HTMLElement>('[data-map-status]')!; root.querySelector<HTMLElement>('[data-map-plane]')!.replaceChildren(); this.mapId=''; this.paintMarker(); if (this.automatic && !this.location) { this.mapState='unavailable';status.textContent='Waiting for radar location…'; return; } status.textContent='Loading map…';
        const controller=new AbortController();this.controller=controller; const channel=this.createChannel();this.channel=channel;
        try { await channel.open(controller.signal); if (this.automatic) { const catalog=await channel.request('map-catalog',{mapDirectory:this.loadedPath}); if(gen!==this.generation)return; if(!Array.isArray(catalog))throw new Error('Invalid map catalog'); this.catalog=catalog; const map=resolveMiningMap(this.location,catalog); if(!map)throw new Error(`No unambiguous map for ${this.location}`); this.mapId=map; } const names=await channel.request('map-list',{mapDirectory:this.loadedPath,mapId:this.mapId}); if(!Array.isArray(names))throw new Error('Invalid map index'); const tiles=parseMapTiles(names); if(!tiles.length)throw new Error('No map tiles found'); if(gen!==this.generation)return; this.tiles=tiles;this.mapState='ready';status.textContent='';this.resolvePending();await this.restoreView(gen); if(gen!==this.generation)return; }
        catch(e){if(gen!==this.generation)return;this.mapState='unavailable';const key=miningLocationKey(this.location);if(this.pendingProbes.some(probe=>probe.location===key))this.probeMarked=false;this.pendingProbes=this.pendingProbes.filter(probe=>probe.location!==key);status.textContent=miningMapError(e,this.loadedPath,this.location);}
    }
    private fit(){const v=this.root?.querySelector<HTMLElement>('[data-map-viewport]');if(!v)return;const level=Math.max(...this.tiles.map(t=>t.level));const tiles=this.tiles.filter(t=>t.level===level);if(!tiles.length)return;const minX=(Math.min(...tiles.map(t=>t.x))-1)/level,maxX=Math.max(...tiles.map(t=>t.x))/level,minY=1-Math.max(...tiles.map(t=>t.y))/level,maxY=1-(Math.min(...tiles.map(t=>t.y))-1)/level;this.scale=Math.max(1,Math.min(v.clientWidth/(maxX-minX),v.clientHeight/(maxY-minY))*.95);this.left=(v.clientWidth-this.scale*(maxX+minX))/2;this.top=(v.clientHeight-this.scale*(maxY+minY))/2;this.paint();this.saveView()}
    private zoom(factor:number,x?:number,y?:number){const v=this.root?.querySelector<HTMLElement>('[data-map-viewport]');if(!v)return; x??=v.clientWidth/2;y??=v.clientHeight/2;const next=Math.max(Math.min(v.clientWidth,v.clientHeight)/2,Math.min(524288,this.scale*factor));this.left=x-(x-this.left)*next/this.scale;this.top=y-(y-this.top)*next/this.scale;this.scale=next;this.paint();this.saveView()}
    private paint(){
        const root=this.root, v=root?.querySelector<HTMLElement>('[data-map-viewport]'), plane=root?.querySelector<HTMLElement>('[data-map-plane]');if(!root||!v||!plane||!this.tiles.length)return;
        plane.style.transform=`translate(${this.left}px,${this.top}px)`;plane.style.width=`${this.scale}px`;plane.style.height=`${this.scale}px`;
        const levels=[...new Set(this.tiles.map(tile=>tile.level))].sort((a,b)=>a-b);const level=levels.find(n=>this.scale/n<=1024)??levels[levels.length-1];
        const selected=this.tiles.filter(t=>t.level===level && this.left+this.scale*t.x/level>0 && this.left+this.scale*(t.x-1)/level<v.clientWidth && this.top+this.scale*(1-(t.y-1)/level)>0 && this.top+this.scale*(1-t.y/level)<v.clientHeight);
        this.paintMarker(); plane.replaceChildren();for(const t of selected){const img=document.createElement('img');img.draggable=false;img.style.left=`${100*(t.x-1)/level}%`;img.style.top=`${100*(1-t.y/level)}%`;img.style.width=`${100/level}%`;img.style.height=`${100/level}%`;const src=this.images.get(t.name);if(src)img.src=src;else this.fetch(t.name);plane.append(img)}
    }
    private paintMarker() {
        const marker=this.root?.querySelector<HTMLElement>('[data-map-marker]'); if(!marker)return; const center=this.root?.querySelector<HTMLButtonElement>('[data-map-center]'); if(center)center.disabled=!this.followLocation;
        this.paintCircles();
        const lon=/^LON\s+(\d+)$/i.exec(this.reading?.longitude ?? ''), lat=/^LAT\s+(\d+)$/i.exec(this.reading?.latitude ?? '');
        if(!this.mapId || !lon || !lat || !this.tiles.length) { marker.hidden=true; return; }
        const x=Number(lon[1])/262144, y=Number(lat[1])/262144;
        const level=Math.max(...this.tiles.map(t=>t.level)), tiles=this.tiles.filter(t=>t.level===level);
        const inside=tiles.some(t=>x >= (t.x-1)/level && x <= t.x/level && y >= (t.y-1)/level && y <= t.y/level);
        if(!Number.isFinite(x) || !Number.isFinite(y) || !inside) { marker.hidden=true; return; }
        if(this.followLocation) { const v=this.root?.querySelector<HTMLElement>('[data-map-viewport]'); if(v) { const left=v.clientWidth/2-this.scale*x, top=v.clientHeight/2-this.scale*(1-y); if(left!==this.left || top!==this.top) { this.left=left; this.top=top; const plane=this.root?.querySelector<HTMLElement>('[data-map-plane]'); if(plane)plane.style.transform=`translate(${left}px,${top}px)`; this.saveView(); this.paintCircles(); } } }
        marker.style.left=`${this.left+this.scale*x}px`; marker.style.top=`${this.top+this.scale*(1-y)}px`; marker.hidden=false; if(center)center.disabled=false;
    }
    private saveView() {
        const v=this.root?.querySelector<HTMLElement>('[data-map-viewport]'); if(!v || !this.mapId || !this.tiles.length || !this.scale)return;
        const id=this.mapId, view={scale:this.scale,x:(v.clientWidth/2-this.left)/this.scale,y:(v.clientHeight/2-this.top)/this.scale}; this.views.set(id,view);
        const previous=mapViewWrites.get(id) ?? Promise.resolve();
        const next=previous.catch(()=>{}).then(async()=>{ if(typeof Neutralino !== 'undefined') await Neutralino.storage.setData(await mapViewKey(id),JSON.stringify(view)); }).catch(()=>{});
        mapViewWrites.set(id,next);
    }
    private async restoreView(gen:number) {
        const id=this.mapId, v=this.root?.querySelector<HTMLElement>('[data-map-viewport]'); if(!v)return;
        let view=this.views.get(id);
        if(!view && id && typeof Neutralino !== 'undefined') try { await mapViewWrites.get(id); const value=JSON.parse(await Neutralino.storage.getData(await mapViewKey(id))); if(Number.isFinite(value.scale) && value.scale>0 && Number.isFinite(value.x) && Number.isFinite(value.y)) view=value; } catch { /* No saved view. */ }
        if(gen!==this.generation)return;
        if(view) { this.scale=view.scale; this.left=v.clientWidth/2-view.x*view.scale; this.top=v.clientHeight/2-view.y*view.scale; this.paint(); } else this.fit();
    }
    private paintCircles() {
        const layer=this.root?.querySelector<HTMLElement>('[data-map-circles]'); if(!layer)return;
        layer.replaceChildren(); if(!this.automatic || !this.mapId || !this.tiles.length)return;
        const claims=this.claims.filter(claim=>this.catalog && resolveMiningMap(claim.location,this.catalog)===this.mapId);
        const filter=this.root?.querySelector<HTMLSelectElement>('[data-map-claim-filter]');
        if(filter) {
            const types=[...new Set(claims.map(claim=>claim.type.trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
            filter.replaceChildren();
            for(const [value,label] of [['all','All'],['current','Current'],...types.map(type=>[`type:${type}`,type])]) { const option=document.createElement('option'); option.value=value; option.textContent=label; filter.append(option); }
            if(!Array.from(filter.options).some(option=>option.value===this.claimFilter))this.claimFilter='all';
            filter.value=this.claimFilter;
        }
        const circles=this.history.filter(circle=>circle.mapId===this.mapId).map(circle=>({...circle,history:true}));
        const lon=/^LON\s+(\d+)$/i.exec(this.reading?.longitude ?? ''), lat=/^LAT\s+(\d+)$/i.exec(this.reading?.latitude ?? '');
        if(!this.probeActive && lon && lat)circles.push({mapId:this.mapId,lon:Number(lon[1]),lat:Number(lat[1]),radius:this.radius,history:false});
        const level=Math.max(...this.tiles.map(tile=>tile.level)), tiles=this.tiles.filter(tile=>tile.level===level);
        for(const circle of circles) {
            const x=circle.lon/262144, y=circle.lat/262144;
            if(!tiles.some(tile=>x >= (tile.x-1)/level && x <= tile.x/level && y >= (tile.y-1)/level && y <= tile.y/level))continue;
            const element=document.createElement('div'); element.className=`miner-map-circle${circle.history?' history':''}${circle.found?' found':''}${circle.empty?' empty':''}`;
            element.style.left=`${this.left+this.scale*x}px`; element.style.top=`${this.top+this.scale*(1-y)}px`;
            element.style.width=element.style.height=`${2*this.scale*circle.radius/262144}px`; layer.append(element);
        }
        for(const claim of claims) {
            if(this.claimFilter==='current' && claim.session!==this.claimSession)continue;
            if(this.claimFilter.startsWith('type:') && claim.type!==this.claimFilter.slice(5))continue;
            const excavatedLon=/^LON\s+(\d+)$/i.exec(claim.excavationLongitude ?? ''), excavatedLat=/^LAT\s+(\d+)$/i.exec(claim.excavationLatitude ?? '');
            const lon=excavatedLon && excavatedLat ? excavatedLon : /^LON\s+(\d+)$/i.exec(claim.longitude), lat=excavatedLon && excavatedLat ? excavatedLat : /^LAT\s+(\d+)$/i.exec(claim.latitude);
            if(!lon || !lat)continue;
            const x=Number(lon[1])/262144, y=Number(lat[1])/262144;
            if(!tiles.some(tile=>x >= (tile.x-1)/level && x <= tile.x/level && y >= (tile.y-1)/level && y <= tile.y/level))continue;
            const dot=document.createElement('div'); dot.className='miner-map-claim-dot'; dot.title=claim.type || 'Unknown resource';
            dot.style.left=`${this.left+this.scale*x}px`; dot.style.top=`${this.top+this.scale*(1-y)}px`; layer.append(dot);
        }
    }
    private fetch(name:string){if(this.pending.has(name)||!this.channel)return;this.pending.add(name);const gen=this.generation;void this.channel.request('map-tile',{mapDirectory:this.loadedPath,mapId:this.mapId,mapTile:name}).then(data=>{if(gen!==this.generation)return;if(typeof data==='string'){this.images.set(name,`data:image/jpeg;base64,${data}`);this.pending.delete(name);this.paint()}}).catch(()=>{if(gen!==this.generation)return;this.pending.delete(name);if(this.root)this.root.querySelector<HTMLElement>('[data-map-status]')!.textContent='Some map tiles could not be read. The map will reload when the radar location changes.'})}
}
