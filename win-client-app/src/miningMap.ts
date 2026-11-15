import { SkillScannerChannel } from './skillScannerChannel';

export const MAP_LAYOUT_ID = 'entropiaflow.client.miner-map';
export const MAP_LAYOUT = {
    name: 'Map', resizeMode: 'reflow' as const,
    htmlTemplate: `<div class="miner-map" data-map><div class="miner-map-toolbar"><button data-map-zoom-in aria-label="Zoom in">+</button><button data-map-zoom-out aria-label="Zoom out">−</button><button data-map-fit>Fit</button><button data-map-source>Game files</button></div><div class="miner-map-source" data-map-settings hidden><label>Game data folder <input data-map-path placeholder="Automatic detection"></label><button data-map-browse>Browse…</button><button data-map-retry>Load map</button></div><div class="miner-map-status" data-map-status>Loading map…</div><div class="miner-map-viewport" data-map-viewport><div class="miner-map-plane" data-map-plane></div></div></div>`,
    cssTemplate: `.miner-map{position:relative;width:100%;height:100%;overflow:hidden;background:#142b3d;color:white;font:14px sans-serif}.miner-map-toolbar{position:absolute;top:30px;left:8px;z-index:3;display:flex;gap:4px}.miner-map button{cursor:pointer}.miner-map-source{position:absolute;z-index:4;top:64px;left:8px;background:#222;padding:8px}.miner-map-source input{max-width:220px}.miner-map-status{position:absolute;z-index:2;top:70px;left:8px;right:8px;pointer-events:none}.miner-map-viewport{position:absolute;inset:0;overflow:hidden;touch-action:none;cursor:grab}.miner-map-plane{position:absolute;transform-origin:0 0}.miner-map-plane img{position:absolute;display:block}`,
};
type Tile = { name: string; level: number; x: number; y: number };
type Channel = Pick<SkillScannerChannel, 'open'|'request'|'close'>;
export function parseMapTiles(names: string[]): Tile[] {
    return names.flatMap(name => { const m = /^x(1|2|4|8|16|64|128)\/(\d{2})_(\d{2})\.jpg$/.exec(name); if (!m) return []; const level=Number(m[1]), x=Number(m[2]), y=Number(m[3]); return x>0 && y>0 && x<=level && y<=level ? [{name,level,x,y}] : []; });
}
const mapAliases: Record<string, string> = { calypso: '02_calypso', arkadia: 'planetarkadiasurface', 'arkadia underground': 'planetarkadiaunderground', 'arkadia moon': 'planetarkadiamoon', cyrene: '01_cyrene', rocktropia: 'rocktropia', 'next island': 'next_island', toulan: 'beladcom', monria: '05_monria', 'ancient greece': 'ancient_greece', aris: '06_aris', space: 'space', 'dsec 9': 'dsec_9', hell: 'hell', 'secret island': 'secret_island', 'crystal palace': '03_crystal_palace', foma: '01_asteroid' };
export function resolveMiningMap(location: string, catalog: string[]): string | undefined {
 const key = location.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' '); const alias = mapAliases[key];
 const matches = catalog.filter(path => { const leaf = path.replace(/\/$/, '').split('/').pop() ?? ''; return alias ? leaf.toLowerCase() === alias : leaf.toLowerCase().replace(/^\d+_/, '').replace(/[_-]+/g, ' ') === key; });
 return matches.length === 1 ? matches[0] : undefined;
}
export class MiningMapView {
    private root?: HTMLElement; private channel?: Channel; private controller?: AbortController; private tiles: Tile[]=[]; private images = new Map<string, string>(); private pending = new Set<string>(); private scale=1; private left=0; private top=0; private observer?: ResizeObserver; private generation=0; private loadedPath=''; private mapId=''; private location=''; private automatic=false;
    constructor(private readonly createChannel: () => Channel = () => new SkillScannerChannel()) {}
    mount(root: HTMLElement) {
        if (this.root === root) return;
        this.dispose(); this.root=root; this.automatic=!!root.closest('[data-mining]'); const viewport=root.querySelector<HTMLElement>('[data-map-viewport]')!;
        root.querySelector<HTMLButtonElement>('[data-map-source]')!.onclick=()=>{ const settings=root.querySelector<HTMLElement>('[data-map-settings]')!; settings.hidden=!settings.hidden; };
        root.querySelector<HTMLButtonElement>('[data-map-retry]')!.onclick=()=>void this.load();
        root.querySelector<HTMLButtonElement>('[data-map-browse]')!.onclick=()=>{ void Neutralino.os.showFolderDialog('Select Entropia Universe game data folder').then(path=>{ if(path && this.root===root) root.querySelector<HTMLInputElement>('[data-map-path]')!.value=path; }).catch(()=>{}); };
        root.querySelector<HTMLButtonElement>('[data-map-fit]')!.onclick=()=>this.fit();
        root.querySelector<HTMLButtonElement>('[data-map-zoom-in]')!.onclick=()=>this.zoom(2);
        root.querySelector<HTMLButtonElement>('[data-map-zoom-out]')!.onclick=()=>this.zoom(.5);
        viewport.onwheel=e=>{e.preventDefault();this.zoom(e.deltaY<0?1.5:1/1.5,e.offsetX,e.offsetY)};
        let drag: {x:number;y:number;left:number;top:number}|undefined;
        viewport.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,left:this.left,top:this.top};viewport.setPointerCapture(e.pointerId)};
        viewport.onpointermove=e=>{if(drag){this.left=drag.left+e.clientX-drag.x;this.top=drag.top+e.clientY-drag.y;this.paint()}};
        viewport.onpointerup=()=>{drag=undefined}; viewport.onpointercancel=()=>{drag=undefined};
        if (typeof ResizeObserver !== 'undefined') {this.observer=new ResizeObserver(()=>this.paint());this.observer.observe(viewport)}
        void this.load();
    }
    setLocation(location?: string) { const next=location?.trim() ?? ''; if(this.location===next)return; this.location=next; if(this.root && this.automatic)void this.load(); }
    dispose(){this.generation++;this.controller?.abort();this.channel?.close();this.observer?.disconnect();this.controller=undefined;this.channel=undefined;this.observer=undefined;this.root=undefined;this.tiles=[];this.images.clear();this.pending.clear()}
    private async load(){
        const root=this.root; if(!root)return; const gen=++this.generation; this.controller?.abort(); this.channel?.close(); this.images.clear();this.pending.clear();this.tiles=[];
        const status=root.querySelector<HTMLElement>('[data-map-status]')!; root.querySelector<HTMLElement>('[data-map-plane]')!.replaceChildren(); this.mapId=''; if (this.automatic && !this.location) { status.textContent='Waiting for radar location…'; return; } status.textContent='Loading map…';
        const controller=new AbortController();this.controller=controller; this.loadedPath=this.path(); const channel=this.createChannel();this.channel=channel;
        try { await channel.open(controller.signal); if (this.automatic) { const catalog=await channel.request('map-catalog',{mapDirectory:this.loadedPath}); if(gen!==this.generation)return; if(!Array.isArray(catalog))throw new Error('Invalid map catalog'); const map=resolveMiningMap(this.location,catalog); if(!map)throw new Error(`No unambiguous map for ${this.location}`); this.mapId=map; } const names=await channel.request('map-list',{mapDirectory:this.loadedPath,mapId:this.mapId}); if(!Array.isArray(names))throw new Error('Invalid map index'); const tiles=parseMapTiles(names); if(!tiles.length)throw new Error('No map tiles found'); if(gen!==this.generation)return; this.tiles=tiles;status.textContent='';root.querySelector<HTMLElement>('[data-map-settings]')!.hidden=true;this.fit(); }
        catch(e){if(gen!==this.generation)return;status.textContent=`Map unavailable: ${e instanceof Error?e.message:'Could not read game files'}`;root.querySelector<HTMLElement>('[data-map-settings]')!.hidden=false;}
    }
    private path(){return this.root?.querySelector<HTMLInputElement>('[data-map-path]')?.value.trim()??''}
    private fit(){const v=this.root?.querySelector<HTMLElement>('[data-map-viewport]');if(!v)return;const level=Math.max(...this.tiles.map(t=>t.level));const tiles=this.tiles.filter(t=>t.level===level);if(!tiles.length)return;const minX=(Math.min(...tiles.map(t=>t.x))-1)/level,maxX=Math.max(...tiles.map(t=>t.x))/level,minY=1-Math.max(...tiles.map(t=>t.y))/level,maxY=1-(Math.min(...tiles.map(t=>t.y))-1)/level;this.scale=Math.max(1,Math.min(v.clientWidth/(maxX-minX),v.clientHeight/(maxY-minY))*.95);this.left=(v.clientWidth-this.scale*(maxX+minX))/2;this.top=(v.clientHeight-this.scale*(maxY+minY))/2;this.paint()}
    private zoom(factor:number,x?:number,y?:number){const v=this.root?.querySelector<HTMLElement>('[data-map-viewport]');if(!v)return; x??=v.clientWidth/2;y??=v.clientHeight/2;const next=Math.max(Math.min(v.clientWidth,v.clientHeight)/2,Math.min(131072,this.scale*factor));this.left=x-(x-this.left)*next/this.scale;this.top=y-(y-this.top)*next/this.scale;this.scale=next;this.paint()}
    private paint(){
        const root=this.root, v=root?.querySelector<HTMLElement>('[data-map-viewport]'), plane=root?.querySelector<HTMLElement>('[data-map-plane]');if(!root||!v||!plane||!this.tiles.length)return;
        plane.style.transform=`translate(${this.left}px,${this.top}px)`;plane.style.width=`${this.scale}px`;plane.style.height=`${this.scale}px`;
        const levels=[1,2,4,8,16,64,128];const level=levels.find(n=>this.scale/n<=1024)??128;
        const selected=this.tiles.filter(t=>t.level===level && this.left+this.scale*t.x/level>0 && this.left+this.scale*(t.x-1)/level<v.clientWidth && this.top+this.scale*(1-(t.y-1)/level)>0 && this.top+this.scale*(1-t.y/level)<v.clientHeight);
        plane.replaceChildren();for(const t of selected){const img=document.createElement('img');img.draggable=false;img.style.left=`${100*(t.x-1)/level}%`;img.style.top=`${100*(1-t.y/level)}%`;img.style.width=`${100/level}%`;img.style.height=`${100/level}%`;const src=this.images.get(t.name);if(src)img.src=src;else this.fetch(t.name);plane.append(img)}
    }
    private fetch(name:string){if(this.pending.has(name)||!this.channel)return;this.pending.add(name);const gen=this.generation;void this.channel.request('map-tile',{mapDirectory:this.loadedPath,mapId:this.mapId,mapTile:name}).then(data=>{if(gen!==this.generation)return;if(typeof data==='string'){this.images.set(name,`data:image/jpeg;base64,${data}`);this.pending.delete(name);this.paint()}}).catch(()=>{if(gen!==this.generation)return;this.pending.delete(name);if(this.root)this.root.querySelector<HTMLElement>('[data-map-status]')!.textContent='Some map tiles could not be read. Use Game files to retry.'})}
}
