import {DAY, day, iso, fmt, monday, monthStart, nextMonth} from './dates.js?v=044';
import {labels} from './state.js?v=044';
export const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function timeline(plan, data, mode, offset) {
    let start, end, ticks=[], width;
    if(mode==='week') {
        start=monday(day(data.today))+offset*7*DAY; end=start+7*DAY; width=112;
        for(let d=start;d<end;d+=DAY) ticks.push({start:d,end:d+DAY,label:fmt(iso(d),{weekday:'short',day:'numeric',month:'short'})});
    } else {
        start=monthStart(day(plan.date_start)); end=nextMonth(day(plan.date_end));
        width=mode==='weeks'?74:112;
        if(mode==='weeks') {start=monday(start); end=monday(end- DAY)+7*DAY; for(let d=start;d<end;d+=7*DAY) ticks.push({start:d,end:d+7*DAY,label:fmt(iso(d),{day:'numeric',month:'short'})});}
        else {for(let d=start;d<end;d=nextMonth(d)) ticks.push({start:d,end:nextMonth(d),label:fmt(iso(d),{month:'short',year:'2-digit'})});}
    }
    const px = time => {
        if(time<=start) return 0;
        if(time>=end) return ticks.length*width;
        let lo=0, hi=ticks.length-1;
        while(lo<hi){const mid=Math.floor((lo+hi)/2);if(ticks[mid].end<=time)lo=mid+1;else hi=mid;}
        const t=ticks[lo];return (lo+(time-t.start)/(t.end-t.start))*width;
    };
    return {start,end,ticks,width,total:ticks.length*width,px};
}
export function agendaStrip(tl, agenda, todayMarker='') {
    if (!agenda) return '';
    const groups=[], spans=[], points=[];
    for (const e of agenda.events || []) {
        const first=day(e.date_start), last=day(e.date_end)+DAY;
        if(!Number.isFinite(first)||!Number.isFinite(last)||last<=tl.start||first>=tl.end) continue;
        const start=Math.max(first,tl.start), stop=Math.min(last,tl.end);
        const x=tl.px(start+(Math.min(DAY,stop-start)/2));
        points.push({x,e});
        if(last-first>DAY) spans.push(`<i class="agenda-span" style="left:${tl.px(start)}px;width:${Math.max(1,tl.px(stop)-tl.px(start))}px" aria-hidden="true"></i>`);
    }
    points.sort((a,b)=>a.x-b.x);
    for(const {x,e} of points){
        const last=groups[groups.length-1];
        if(last&&x-last.x<16)last.events.push(e);else groups.push({x,events:[e]});
    }
    const markers=groups.map(({x,events})=>{
        const detail=events.map(e=>`${e.title} · ${e.when}`).join('\n');
        const preview=events.slice(0,12).map(e=>`${e.title} · ${e.when}`).join('\n')+(events.length>12?'\nCliquez pour consulter la suite.':'');
        return `<button type="button" class="agenda-dot ${events.length>1?'cluster':''}" style="left:${x}px" data-act="agenda-details" data-detail="${esc(detail)}" title="${esc(preview)}" aria-label="${esc(events.length===1?detail:events.length+' événements ; afficher les détails')}">${events.length>1?events.length:''}</button>`;
    }).join('');
    const label=agenda.loading?'Chargement…':agenda.error?'Agenda indisponible':agenda.truncated?'Agenda Odoo · partiel':!markers?'Agenda Odoo · aucun événement':'Agenda Odoo';
    return `<div class="g-row agenda-row"><div class="g-left agenda-label" title="${esc(agenda.error||'Événements des agendas associés, en lecture seule')}"><span class="agenda-key"></span>${esc(label)}</div><div class="g-track">${spans.join('')}${markers}${todayMarker}</div></div>`;
}
// Patch 026 : densité restante, avec fenêtres déduites des sous-tâches.
const heatModes = ['heat','horizontal'];
const heatColor = value => ['teal','blue','violet','amber','rose','slate'].includes(value) ? value : 'teal';
function heatRange(task) {
    if (!task?.date_start) return null;
    const start=day(task.date_start), end=day(task.date_end||task.date_start)+DAY;
    return Number.isFinite(start)&&Number.isFinite(end)&&end>start ? {start,end} : null;
}
const heatNamed = t => !!String(t?.name??'').trim();
const heatClip = (range, start, end) => range ? {start:Math.max(range.start,start),end:Math.min(range.end,end)} : null;
const heatOverlap = (a,b) => a.start<b.end&&a.end>b.start;
const heatFormatter = new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2});
const heatNumber = n => heatFormatter.format(n);
// An inferred core has three progressively lighter shoulders, up to 14 days each side.
function heatParts(core, inferred) {
    if(!inferred)return [{...core,weight:1}];
    const spread=Math.min(14,Math.max(3,Math.ceil((core.end-core.start)/DAY*.2)))*DAY;
    const parts=[{...core,weight:1}];
    for(let i=0;i<3;i++){
        const inner=spread*i/3,outer=spread*(i+1)/3,weight=[.65,.35,.15][i];
        parts.push({start:core.start-outer,end:core.start-inner,weight},{start:core.end+inner,end:core.end+outer,weight});
    }
    return parts;
}
export function axisHeatModel(plan, axes, tasks, allowed=null, status=null) {
    const bounds=heatRange(plan), models=new Map();let peak=0;
    if(!bounds)return {models,peak,bounds};
    const byId=new Map(tasks.filter(heatNamed).map(t=>[t.id,t]));
    const children=new Map(), byAxis=new Map(axes.map(a=>[a.id,[]]));
    const closed=t=>t.done===true||status?.get(t.id)==='done';
    for(const t of byId.values()){
        if(byAxis.has(t.axis_id))byAxis.get(t.axis_id).push(t);
        if(t.parent_id&&!closed(t)){
            const p=byId.get(t.parent_id), range=heatRange(t);
            if(p&&p.axis_id===t.axis_id&&range){if(!children.has(p.id))children.set(p.id,[]);children.get(p.id).push(range);}
        }
    }
    const inferred=new Map();
    for(const [id,ranges] of children){
        const parent=byId.get(id);
        if(!heatRange(parent))inferred.set(id,ranges.reduce((a,b)=>({start:Math.min(a.start,b.start),end:Math.max(a.end,b.end)})));
    }
    for(const a of axes){
        const items=[], events=new Map([[bounds.start,0],[bounds.end,0]]);
        const pending=[];
        for(const t of byAxis.get(a.id)){
            if(closed(t)||(allowed&&!allowed.has(t.id)))continue;
            const child=!!t.parent_id, parent=child?byId.get(t.parent_id):null;
            if(child&&(!parent||parent.axis_id!==a.id))continue;
            const own=heatRange(t), inherited=child&&!own?heatRange(parent):null;
            const estimated=!own&&!inherited?inferred.get(child?parent.id:t.id):null;
            const source=own?'planned':inherited?'inherited':estimated?'inferred':'global';
            // Never fabricate a dated bar for an undated activity. Only the heat is inferred.
            const parts=source==='global'?[]:heatParts(own||inherited||estimated,!!estimated).map(p=>({...p,...heatClip(p,bounds.start,bounds.end)})).filter(p=>p.end>p.start);
            if(source!=='global'&&!parts.length)continue;
            const interval=source==='global'?bounds:parts.reduce((x,p)=>({start:Math.min(x.start,p.start),end:Math.max(x.end,p.end)}),{start:Infinity,end:-Infinity});
            const item={t,child,source,interval,own,parent,parts};items.push(item);
            if(source==='global')pending.push(item);
        }
        // No date anywhere: low, saturating baseline (at most 0.6 unit per axis).
        const diffuse=pending.length?Math.min(.6,.15*pending.length)/pending.length:0;
        for(const i of items){
            if(i.source==='global')i.parts=[{...bounds,weight:diffuse}];
            for(const p of i.parts){events.set(p.start,(events.get(p.start)||0)+p.weight);events.set(p.end,(events.get(p.end)||0)-p.weight);}
        }
        const edges=[...events.keys()].sort((a,b)=>a-b), segments=[];let count=0;
        for(let i=0;i<edges.length-1;i++){
            count+=events.get(edges[i]);const value=Math.max(0,Math.round(count*1e8)/1e8);
            const start=edges[i],end=edges[i+1];
            if(end>start){segments.push({start,end,count:value});peak=Math.max(peak,value);}
        }
        models.set(a.id,{items,segments});
    }
    // Shared scale with a floor: even an entirely undated plan cannot show a full-height ribbon.
    return {models,peak,bounds,scale:Math.max(2,peak)};
}
function heatCurve(segments, tl, peak) {
    if(!peak)return '';
    const visible=segments.map(s=>({...s,...heatClip(s,tl.start,tl.end)})).filter(s=>s.end>s.start);
    const runs=[];let run=[];
    // Smooth only contiguous non-zero runs; no invented load in empty periods.
    for(const s of visible){if(s.count>0)run.push(s);else if(run.length){runs.push(run);run=[];}}
    if(run.length)runs.push(run);
    const paths=[];
    for(const rs of runs){
        const points=[];
        for(let i=0;i<rs.length;i++){
            const s=rs[i],l=tl.px(s.start),r=tl.px(s.end),h=26*s.count/peak;
            const prev=i?26*rs[i-1].count/peak:0,next=i+1<rs.length?26*rs[i+1].count/peak:0;
            // Keep a steady plateau for long intervals, with short rounded shoulders.
            const d=Math.min(14,(r-l)*.42);
            points.push([l,i?(prev+h)/2:s.start===tl.start?h:0],[l+d,h],[r-d,h],[r,i+1<rs.length?(next+h)/2:s.end===tl.end?h:0]);
        }
        const f=n=>Number(n.toFixed(3));
        function line(ps, sign){let p=ps[0], out='';for(const q of ps.slice(1)){const mid=f((p[0]+q[0])/2);out+=` C${mid},${f(32+sign*p[1])} ${mid},${f(32+sign*q[1])} ${f(q[0])},${f(32+sign*q[1])}`;p=q;}return out;}
        const first=points[0],last=points[points.length-1];
        paths.push(`M${f(first[0])},${f(32-first[1])}${line(points,-1)} L${f(last[0])},${f(32+last[1])}${line([...points].reverse(),1)} Z`);
    }
    return paths.join(' ');
}
function heatStats(model, interval) {
    const result={activities:0,children:0,global:0,inherited:0,inferred:0,peak:0};
    for(const item of model.items){
        if(!heatOverlap(item.interval,interval))continue;
        result[item.child?'children':'activities']++;
        if(item.source==='global'||item.source==='inherited'||item.source==='inferred')result[item.source]++;
    }
    for(const segment of model.segments){
        if(segment.start>=interval.end)break;
        if(heatOverlap(segment,interval))result.peak=Math.max(result.peak,segment.count);
    }
    return result;
}
function heatMarkerLayout(items,tl,mode) {
    if(mode==='heat')return {markers:[],lanes:0};
    const candidates=[];
    for(const i of items){
        if(i.source!=='planned'||i.child||!heatOverlap(i.interval,tl))continue;
        const l=tl.px(Math.max(i.interval.start,tl.start)),r=tl.px(Math.min(i.interval.end,tl.end));
        const width=Math.min(tl.total,Math.max(3,r-l)),left=Math.min(l,tl.total-width);
        candidates.push({...i,left,width});
    }
    const end=[];
    candidates.sort((a,b)=>a.left-b.left||a.t.id-b.t.id);
    for(const m of candidates){let lane=end.findIndex(x=>x+2<=m.left);if(lane<0)lane=end.length;end[lane]=m.left+m.width;m.lane=lane;}
    return {markers:candidates,lanes:end.length};
}
function heatLayer(row,tl,ix,summary){
    const model=summary.models.get(row.a.id)||{segments:[],items:[]};
    const mode=heatModes.includes(summary.mode)?summary.mode:'horizontal';
    const color=heatColor(row.a.color),gid=`axis-heat-${Number(row.a.id)}`;
    const {markers,lanes}=heatMarkerLayout(model.items,tl,mode);
    const step=12, height=Math.max(66,lanes*step+12);
    const path=heatCurve(model.segments,tl,summary.scale||Math.max(2,summary.peak));
    const tip=label=>`data-heat-tip="${esc(label)}" data-heat-color="${color}" aria-label="${esc(label)}"`;
    const bins=tl.ticks.map(t=>{const s=heatStats(model,t),label=`${row.a.name}\n${t.label} · Densité restante\n${s.activities} activité(s) · ${s.children} sous-tâche(s)\nIndice maximal : ${heatNumber(s.peak)} / ${heatNumber(summary.scale||Math.max(2,summary.peak))}\nSans dates : ${s.inferred} déduite(s), ${s.inherited} héritée(s), ${s.global} diffuse(s)`;return `<rect x="${tl.px(t.start)}" width="${tl.px(t.end)-tl.px(t.start)}" y="0" height="64" fill="transparent" tabindex="0" role="img" ${tip(label)}></rect>`;}).join('');
    const svg=`<svg class="heat-wave color-${color}" viewBox="0 0 ${tl.total} 64" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox"><stop offset="0" stop-color="currentColor" stop-opacity=".10"/><stop offset=".5" stop-color="currentColor" stop-opacity=".48"/><stop offset="1" stop-color="currentColor" stop-opacity=".10"/></linearGradient></defs>${path?`<path d="${path}" fill="url(#${gid})"/>`:''}${bins}</svg>`;
    const markerHtml=markers.map(m=>{
        const kids=(ix.children.get(m.t.id)||[]).filter(t=>heatNamed(t)&&!t.done&&ix.status.get(t.id)!=='done').length;
        const label=`${m.t.name}\nActivité · ${row.a.name}\n${fmt(m.t.date_start)} — ${m.t.date_end?fmt(m.t.date_end):'Fin à préciser'}\n${labels[ix.status.get(m.t.id)]||''} · ${kids} sous-tâche(s) restante(s)`;
        const top=(height-lanes*step)/2+m.lane*step+3;
        return `<button type="button" class="heat-marker heat-horizontal color-${color}" style="left:${m.left}px;width:${m.width}px;top:${top}px" data-act="edit-task" data-id="${Number(m.t.id)}" ${tip(label)}></button>`;
    }).join('');
    return {height,html:svg+markerHtml};
}
export function heatLegend(mode,peak){
    return `<div class="heat-legend"><span class="heat-legend-wave" aria-hidden="true"></span><span>Densité restante · échelle commune (0–${heatNumber(Math.max(2,peak))})</span>${mode==='horizontal'?'<span class="heat-key horizontal" aria-hidden="true"></span><span>Activités : durée réelle</span>':''}<span class="heat-legend-note">Dates déduites des sous-tâches · fond léger sans dates · hors clôtures</span></div>`;
}

export function gantt(rows, ix, tl, today, leftCell, unlocked=false, outlineHeader="Activités et sous-tâches", agenda=null, summary=null) {
    const now=day(today);const todayMarker=now>=tl.start&&now<tl.end?`<i class="today-line" style="left:${tl.px(now)}px" aria-hidden="true"></i>`:'';
    const grid=`--timeline-width:${tl.total}px;--tick-width:${tl.width}px`;
    return `<div class="gantt-scroll"><div class="gantt" style="${grid}"><div class="g-row g-head"><div class="g-left">${outlineHeader}</div><div class="g-track ticks">${tl.ticks.map(t=>`<div class="tick">${esc(t.label)}</div>`).join('')}${todayMarker}</div></div>${agendaStrip(tl,agenda,todayMarker)}${rows.map(r=>{
        if(summary&&r.kind==='axis'){
            const layer=heatLayer(r,tl,ix,summary);
            return `<div class="g-row axis heat-axis"><div class="g-left">${leftCell(r,true)}</div><div class="g-track" style="min-height:${layer.height}px">${layer.html}${todayMarker}</div></div>`;
        }
        let bar=''; if(r.t&&r.t.date_start){const s=day(r.t.date_start),e=day(r.t.date_end||r.t.date_start)+DAY, l=tl.px(s), right=tl.px(e);if(e>tl.start&&s<tl.end){const status=ix.status.get(r.t.id);
        const resizable=unlocked&&r.t.date_end&&s>=tl.start&&e<=tl.end;
        bar=`<button class="g-bar color-${r.a.color} ${status==='done'?'is-done':''} ${!r.t.date_end?'is-point':''}" style="left:${l}px;width:${Math.max(7,right-l)}px" data-act="edit-task" ${unlocked?'data-drag="1"':''} data-id="${r.t.id}" title="${esc(r.t.name)} · ${esc(fmt(r.t.date_start))} – ${esc(fmt(r.t.date_end))} · ${labels[status]}">${status==='done'?'✓ ':''}${esc(r.t.name)}${resizable?'<span class="g-resize-grip start" data-gantt-edge="start" aria-hidden="true"></span><span class="g-resize-grip end" data-gantt-edge="end" aria-hidden="true"></span>':''}</button>`;}}
        return `<div class="g-row ${r.kind}"><div class="g-left">${leftCell(r,true)}</div><div class="g-track">${bar}${todayMarker}</div></div>`;
    }).join('')}</div></div>`;
}
