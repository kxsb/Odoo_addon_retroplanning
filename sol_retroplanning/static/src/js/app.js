import {clock, readClock, validBounds, overlaps, proposed} from './todo_cards.js?v=045';
import {load, mutate, loadAgenda, loadDay} from './api.js?v=049';
import {calendarLanes, calendarConflicts} from './daily_calendar.js?v=049';
import {labels, priority, index, visibleRows, outlineAtDepth} from './state.js?v=044';
import {day, iso, fmt, DAY} from './dates.js?v=044';
import {esc, timeline, gantt, axisHeatModel, heatLegend} from './gantt.js?v=027-polish';
const root=document.querySelector('#app'), dialog=document.querySelector('#editor'), csrf=root.dataset.csrf;
const toast=document.querySelector('#toast');
const embedded=new URLSearchParams(location.search).get('embedded')==='1';
let details=true, retroScale='months', sidebarFolded=false;
function sidebarKey(){return 'solPlanningSidebar:'+data.user_id;}
function toggleSidebar(){
    sidebarFolded=!sidebarFolded;
    try{localStorage.setItem(sidebarKey(),sidebarFolded?'1':'0');}catch{}
    const shell=root.querySelector('.shell'), toggle=root.querySelector('.sidebar-notch');
    shell?.classList.toggle('sidebar-folded',sidebarFolded);
    if(toggle){toggle.setAttribute('aria-expanded',String(!sidebarFolded));toggle.title=sidebarFolded?'Déplier le panneau':'Replier le panneau';toggle.setAttribute('aria-label',toggle.title);}
}
function mainTab(){return view==='todo'?'todo':details?'action':'retro';}
function primaryTabs(){return [['action','Plan d’action','list'],['retro','Rétro-planning','gantt'],['todo','To-do','check']].map(([key,title,ico])=>`<button type="button" class="primary-tab ${mainTab()===key?'active':''}" data-act="main-tab" data-id="${key}" aria-pressed="${mainTab()===key}">${icon(ico)}<span>${title}</span></button>`).join('');}
function selectMainTab(id){
    if(!['action','retro','todo'].includes(id))return;
    if(mainTab()===id)return;
    daily=null;
    if(mainTab()==='retro')retroScale=view==='week'?'days':zoom;
    details=id==='action';view=id==='todo'?'todo':id==='retro'&&retroScale==='days'?'week':'gantt';
    if(id==='retro'&&retroScale!=='days')zoom=retroScale;
    locked=true;agenda=null;agendaRequest++;render();void fetchAgenda();
}

let agenda=null, agendaEnabled=true, agendaRequest=0, agendaRenderPending=false;
let filterCollapsed=new Set(), todoDate='', locked=true, drag=null, suppressClick=false;
let data, ix, selected, view='gantt', zoom='months', offset=0, search='', filter='all', collapsed=new Set(), busy=false, toastTimer;
const colors={teal:'Sarcelle',blue:'Bleu',violet:'Violet',amber:'Ambre',rose:'Rose',slate:'Ardoise'};
const icons={list:'<path d="M4 6h16M4 12h16M4 18h16"/>',gantt:'<path d="M4 4v16M4 7h9M8 12h12M6 17h8"/>',week:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 14h2M14 14h2"/>',plus:'<path d="M12 5v14M5 12h14"/>',chevron:'<path d="m9 6 6 6-6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',edit:'<path d="m4 20 4-1 12-12-3-3L5 16l-1 4Z"/>',search:'<circle cx="10" cy="10" r="6"/><path d="m14 14 5 5"/>',home:'<path d="M3 10 12 3l9 7v11H3Z"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',check:'<path d="m5 12 5 5L19 7"/>',arrow:'<path d="M19 12H5m7-7-7 7 7 7"/>'};
function icon(name){return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]||''}</svg>`;}
function btn(action,text,{id='',cls='',ico='',title=''}={}) {return `<button type="button" class="${cls}" data-act="${action}" ${id!==''?`data-id="${id}"`:''} ${title?`title="${esc(title)}" aria-label="${esc(title)}"`:''}>${ico?icon(ico):''}${esc(text)}</button>`;}
function announce(text,error=false){clearTimeout(toastTimer);toast.textContent=text;toast.className=error?'error visible':'visible';toastTimer=setTimeout(()=>toast.className='',5000);}
function current(){return data.plans.find(p=>p.id===selected);}
async function refresh(id, reset=false){daily=null;const first=!data;data=await load(id);if(first){try{const savedView=sessionStorage.getItem('solPlanningView:'+data.user_id);if(['gantt','week','todo'].includes(savedView)){view=savedView;details=false;}else if(savedView==='list')details=true;const z=sessionStorage.getItem('solPlanningZoom:'+data.user_id);if(['months','weeks'].includes(z))zoom=z;retroScale=view==='week'?'days':zoom;const rs=sessionStorage.getItem('solPlanningRetroScale:'+data.user_id);if(['months','weeks','days'].includes(rs))retroScale=rs;try{sidebarFolded=localStorage.getItem(sidebarKey())==='1';}catch{}const saved=Number(sessionStorage.getItem('solPlanningPlan:'+data.user_id));if(saved&&saved!==data.plan_id&&data.plans.some(p=>p.id===saved))data=await load(saved);}catch{}}const changed=first||selected!==data.plan_id||reset;selected=data.plan_id;ix=index(data);if(changed){collapsed=restoreOutline();filterCollapsed=new Set();}if(!todoDate)todoDate=data.today;if(reset){search='';filter='all';filterCollapsed=new Set();offset=0;locked=true;}agenda=null;render();void fetchAgenda();try{sessionStorage.setItem('solPlanningPlan:'+data.user_id,String(selected||''));}catch{} }
async function fetchAgenda(){
    const id=selected, ticket=++agendaRequest;
    agenda=null;
    if(!['gantt','week'].includes(view)||details||!current()?.calendar_user_ids?.length||!agendaEnabled)return;
    agenda={loading:true,events:[]};renderContent();
    try{const response=await loadAgenda(id);if(ticket!==agendaRequest||id!==selected||!['gantt','week'].includes(view))return;agenda=response;if(drag)agendaRenderPending=true;else renderContent();}
    catch(err){if(ticket!==agendaRequest||id!==selected||!['gantt','week'].includes(view))return;agenda={error:err.message,events:[]};if(drag)agendaRenderPending=true;else renderContent();}
}
function agendaTools(p){
    if(!['gantt','week'].includes(view))return '';
    if(!p.calendar_user_ids?.length)return `<button type="button" class="secondary agenda-config" data-act="edit-plan">Associer des agendas</button>`;
    return `<label class="lock-switch agenda-switch"><input id="agenda-enabled" type="checkbox" ${agendaEnabled?'checked':''}/> Agenda Odoo</label>${agendaEnabled?btn('agenda-refresh','↻',{cls:'secondary agenda-refresh',title:'Actualiser les agendas'}):''}`;
}
function outlineKey(){return `solPlanningOutline:${data.user_id}:${selected}`;}
function restoreOutline(){try{const saved=JSON.parse(sessionStorage.getItem(outlineKey()));if(Array.isArray(saved))return new Set(saved.filter(x=>typeof x==='string'));}catch{}return outlineAtDepth(data,ix,2);}
function isFiltering(){return !!search.trim()||filter!=='all';}
function activeOutline(){return isFiltering()?filterCollapsed:collapsed;}
function saveOutline(){if(!isFiltering())try{sessionStorage.setItem(outlineKey(),JSON.stringify([...collapsed]));}catch{}}
function setOutlineDepth(depth){const next=outlineAtDepth(data,ix,depth);if(isFiltering())filterCollapsed=next;else collapsed=next;saveOutline();renderContent();}
// The selected level reflects the deepest visible row, even with partial expansion.
function outlineDepth(){
    const open=activeOutline(), expanded=data.axes.filter(a=>!open.has('a'+a.id));
    if(!expanded.length)return 1;
    return expanded.some(a=>(ix.roots.get(a.id)||[]).some(t=>(ix.children.get(t.id)||[]).length&&!open.has('t'+t.id)))?3:2;
}
function toggleOutline(key){
    const set=activeOutline();
    if(key.startsWith('a')&&set.has(key)&&outlineDepth()===1){
        // Enter Activities with just the selected axis expanded, never a hybrid mode.
        for(const k of outlineAtDepth(data,ix,1))set.add(k);
    }
    set.has(key)?set.delete(key):set.add(key);
    saveOutline();renderContent();
}
function filterChanged(wasFiltering){if(!wasFiltering&&isFiltering())filterCollapsed=new Set();renderContent();}
function badge(t){const s=ix.status.get(t.id);return `<span class="status ${s}"><i></i>${labels[s]}</span>`;}
function leftCell(r,compact=false){
    if(r.kind==='axis'){return `<div class="row-name axis-name"><button class="icon-btn toggle" data-act="toggle" data-id="a${r.a.id}" aria-label="${activeOutline().has('a'+r.a.id)?'Déplier':'Replier'}" aria-expanded="${!activeOutline().has('a'+r.a.id)}">${activeOutline().has('a'+r.a.id)?'+':'−'}</button><span class="axis-dot color-${r.a.color}"></span><strong title="${esc(r.a.name)}">${esc(r.a.name)}</strong><span class="count">${r.count}</span>${btn('edit-axis','',{id:r.a.id,cls:'icon-btn row-action',ico:'edit',title:'Modifier l’axe'})}${btn('new-task','',{id:r.a.id,cls:'icon-btn row-action',ico:'plus',title:'Ajouter une activité'})}</div>`;}
    if(r.kind==='week-empty')return '<div class="row-name week-empty-note">Aucune activité planifiée cette semaine</div>';
    if(r.kind==='empty')return `<div class="row-name empty-row">${btn('new-task','Ajouter une activité',{id:r.a.id,cls:'text-btn',ico:'plus'})}</div>`;
    const t=r.t;return `<div class="row-name ${r.kind==='child'?'indent': 'task-indent'}">${r.count?`<button class="icon-btn toggle" data-act="toggle" data-id="t${t.id}" aria-expanded="${!activeOutline().has('t'+t.id)}" aria-label="${activeOutline().has('t'+t.id)?'Déplier les sous-tâches':'Replier les sous-tâches'}">${activeOutline().has('t'+t.id)?'+':'−'}</button>`:'<span class="toggle-space"></span>'}<button class="task-title" data-act="edit-task" data-id="${t.id}" title="${esc(t.name)}">${esc(t.name)}</button>${r.kind==='task'?`<span class="count">${r.count}</span>${btn('new-child','',{id:t.id,cls:'icon-btn row-action',ico:'plus',title:'Ajouter une sous-tâche'})}`:''}${compact?'':btn('edit-task','',{id:t.id,cls:'icon-btn row-action',ico:'edit',title:'Modifier'})}</div>`;
}
function list(rows){return `<div class="list-scroll"><table class="tasks"><thead><tr><th>${outlineHeader()}</th><th>Début prévu</th><th>Fin prévue</th><th>Priorité</th><th>Statut</th><th>Commentaire</th></tr></thead><tbody>${rows.map(r=>r.kind==='axis'||r.kind==='empty'?`<tr class="${r.kind}"><td colspan="6">${leftCell(r)}</td></tr>`:`<tr class="${r.kind}"><td>${leftCell(r)}</td><td>${esc(fmt(r.t.date_start,{day:'2-digit',month:'2-digit',year:'numeric'}))}</td><td>${esc(fmt(r.t.date_end,{day:'2-digit',month:'2-digit',year:'numeric'}))}</td><td><span class="priority ${r.t.priority}">${esc(priority[r.t.priority])}</span></td><td>${badge(r.t)}</td><td class="comment" title="${esc(r.t.comment)}">${esc(r.t.comment||'—')}</td></tr>`).join('')}</tbody></table></div>`;}
function outlineHeader(){
    const depth=outlineDepth();
    return `<div class="outline-header"><div class="inline-levels" role="group" aria-label="Niveau de dépliement">${[[1,'Axes'],[2,'Activités'],[3,'Sous-tâches']].map(([n,l])=>`<button type="button" data-act="outline-depth" data-id="${n}" aria-pressed="${depth===n}" aria-label="Niveau ${n} : ${l}" title="Déplier jusqu’au niveau ${n} : ${l}">${l}</button>`).join('')}</div>${isFiltering()?'<span class="outline-search" title="Le repli initial sera restauré à la fin de la recherche">Filtré</span>':''}</div>`;
}
function modeLink(){return embedded?`<a class="secondary mode-link" href="/sol/retroplanning" target="_top">Vue panneau latéral</a>`:`<a class="secondary mode-link" href="/odoo/action-${Number(data.action_id)}" target="_top">Revenir à la vue Odoo</a>`;}
let daily=null, dailyTicket=0;
function dailyKey(){return `${selected}:${todoDate}`;}
function dayData(){return daily?.key===dailyKey()&&!daily.loading&&!daily.error?daily:null;}
function todoEntry(){return dayData()?.todo||null;}
async function fetchDay(){
    const key=dailyKey(), ticket=++dailyTicket;
    daily={key,loading:true};
    try{
        const result=await loadDay(selected,todoDate);
        if(ticket!==dailyTicket||view!=='todo'||key!==dailyKey()||daily?.key!==key)return;
        daily={...result,key};
    }catch(err){
        if(ticket!==dailyTicket||view!=='todo'||key!==dailyKey()||daily?.key!==key)return;
        daily={key,error:err.message};
    }
    renderContent();
}
function eventCard(e,linked,done){
    const detail=`${e.title} · ${e.allday?'Toute la journée':clock(e.start)+' – '+clock(e.end)} · ${e.busy?'Occupé':'Libre'}${linked?' · To-do inscrite':''}`;
    const style=e.allday?'':`top:${e.start/1440*100}%;height:${(e.end-e.start)/1440*100}%;left:${e.column/e.columns*100}%;width:${100/e.columns}%`;
    return `<article class="daily-event ${e.allday?'all-day':'timed'} ${linked?'linked':''} ${e.busy?'busy-event':'free-event'}" style="${style}" title="${esc(detail)}">${linked?`<input type="checkbox" data-todo-check="${linked.task_id}" ${done.has(linked.task_id)?'checked':''} aria-label="Terminé dans la To-do"/>`:''}<button type="button" class="daily-event-body" data-act="agenda-details" data-detail="${esc(detail)}"><span class="daily-event-time">${e.allday?'Journée entière':clock(e.start)+'–'+clock(e.end)}</span><strong>${esc(e.title)}</strong><small>${linked?'To-do inscrite':'Agenda Odoo'}${e.busy?'':' · Libre'}</small></button></article>`;
}
function syncLabel(slot){return slot?.sync_state==='synced'?'Synchronisée':slot?.sync_state==='other'?'Ancien agenda':slot?.published?'Lien à vérifier':'Bac à sable';}
function todoCard(t, slot, done, conflict=false){
    const axis=data.axes.find(a=>a.id===t.axis_id), color=axis?.color||'teal', published=!!slot?.published;
    const state=slot?.sync_state==='synced'?'synced':published?'sync-attention':'sandbox';
    const label=syncLabel(slot), title=(slot?`${clock(slot.start)}–${clock(slot.end)} · ${t.name}`:t.name)+' · '+label+(conflict?' · Chevauche un rendez-vous occupé':'');
    return `<article class="todo-card color-${esc(color)} ${slot?'scheduled':'unscheduled'} ${state} ${done?'checked':''} ${conflict?'calendar-conflict':''}" data-todo-card="${t.id}" ${slot?`style="top:${slot.start/1440*100}%;height:${(slot.end-slot.start)/1440*100}%"`:''} title="${esc(title)}">${slot?'<span class="todo-resize start" data-resize="start" aria-hidden="true"></span><span class="todo-resize end" data-resize="end" aria-hidden="true"></span>':''}<input class="todo-done" type="checkbox" data-todo-check="${t.id}" ${done?'checked':''} aria-label="Terminé dans la To-do"/><button type="button" class="todo-card-body" data-act="edit-slot" data-id="${t.id}" data-todo-grab aria-label="${esc(title)}">${slot?`<span class="todo-card-time">${clock(slot.start)}–${clock(slot.end)}</span>`:'<span class="todo-grip" aria-hidden="true">⠿</span>'}<span class="todo-card-title">${esc(t.name)}</span></button><span class="todo-sync-label" title="${esc(label)}"><span aria-hidden="true">${state==='synced'?'↔':state==='sync-attention'?'!':'○'}</span><span class="todo-sync-word">${label}</span></span>${slot?'':btn('todo-remove','',{id:t.id,cls:'icon-btn todo-remove',ico:'close',title:'Retirer de la To-do'})}</article>`;
}
const dailyPositions=new Map();
function rememberDailyScroll(){const sc=root.querySelector('.daily-scroll[data-day-key]');if(sc){dailyPositions.delete(sc.dataset.dayKey);dailyPositions.set(sc.dataset.dayKey,sc.scrollTop);if(dailyPositions.size>90)dailyPositions.delete(dailyPositions.keys().next().value);}}
function todoList(){
    if(!dayData())return daily?.error?`<div class="empty-state"><h2>Journée indisponible</h2><p>${esc(daily.error)}</p>${btn('refresh-day','Réessayer',{cls:'secondary'})}</div>`:'<div class="empty-state" role="status">Chargement de la journée…</div>';
    const entry=todoEntry(), ids=new Set(entry?.task_ids||[]), done=new Set(entry?.done_ids||[]), slots=new Map((entry?.slots||[]).map(x=>[x.task_id,x]));
    const tasks=data.tasks.filter(t=>ids.has(t.id)), events=dayData().events||[];
    const linked=new Map([...slots.values()].filter(s=>s.published).map(s=>[s.event_id,s]));
    const unscheduled=tasks.filter(t=>!slots.has(t.id)), scheduled=tasks.filter(t=>slots.has(t.id));
    const shown=events.filter(e=>linked.get(e.id)?.sync_state!=='synced');
    const allDay=shown.filter(e=>e.allday), timed=calendarLanes(shown.filter(e=>!e.allday));
    const conflicts=calendarConflicts(events,[...slots.values()]);
    const conflictIds=new Set(conflicts.map(s=>s.task_id));
    const hours=Array.from({length:24},(_,i)=>`<span style="top:${i/24*100}%">${String(i).padStart(2,'0')}:00</span>`).join('');
    return `<div class="todo-board"><aside class="todo-tray" aria-label="Tâches à planifier"><div class="todo-tray-heading"><strong>À planifier</strong><span>${unscheduled.length}</span></div><p>Glissez les cartes dans la colonne To-do.</p><div class="todo-tray-cards">${unscheduled.map(t=>todoCard(t,null,done.has(t.id))).join('')||'<p class="todo-empty-tray">'+(tasks.length?'Toutes les tâches sont planifiées.':'Créez une To-do pour choisir vos activités.')+'</p>'}</div><p class="todo-help">Cliquez sur une carte pour saisir ses horaires. Étirez ses bords pour ajuster sa durée.</p></aside><section class="todo-day"><div class="todo-day-heading"><strong>${esc(fmt(todoDate,{weekday:'long',day:'numeric',month:'long'}))}</strong><span>${esc(data.timezone||'UTC')} · pas de 15 min</span></div>${dayData().calendar_notice?`<p class="daily-warning">${esc(dayData().calendar_notice)}</p>`:''}${dayData().calendar_error?'<p class="daily-warning">Agenda indisponible : vérifiez vos droits Calendar.</p>':''}${dayData().truncated?'<p class="daily-warning">Agenda partiel : limite de lecture atteinte.</p>':''}${conflicts.length?`<p class="daily-warning">${conflicts.length} carte(s) chevauchent un rendez-vous occupé.</p>`:''}${allDay.length?`<div class="daily-all-day" aria-label="Événements de la journée entière">${allDay.map(e=>eventCard(e,linked.get(e.id),done)).join('')}</div>`:''}<div class="daily-lane-head"><span></span><strong>To-do</strong><strong>${icon('week')} ${dayData().calendar_target?esc(dayData().calendar_target.name):'Agenda non sélectionné'}</strong></div><div class="daily-scroll" data-day-key="${selected}:${esc(todoDate)}"><div class="todo-day-grid"><div class="todo-hour-labels" aria-hidden="true">${hours}</div><div class="todo-day-track" aria-label="Grille horaire To-do">${scheduled.map(t=>todoCard(t,slots.get(t.id),done.has(t.id),conflictIds.has(t.id))).join('')}</div><div class="daily-agenda-track" aria-label="Rendez-vous de l’agenda associé">${timed.map(e=>eventCard(e,linked.get(e.id),done)).join('')}</div></div></div></section></div><p class="daily-note"><span class="todo-key sandbox-key">○ Bac à sable</span> <span class="todo-key synced-key">↔ Synchronisée (affichée une seule fois dans la To-do)</span> <span class="todo-key attention-key">! Lien à vérifier</span> <span class="todo-key agenda-key">Agenda Odoo · lecture seule</span> · 15 min à 8 h par carte.</p>`;
}
function checkSlot(id,start,end){
    if(!validBounds(start,end))throw new Error('Choisissez une durée de 15 minutes à 8 heures, dans la même journée.');
    if(overlaps(todoEntry()?.slots||[],id,start,end))throw new Error('Ce créneau chevauche une autre tâche de cette To-do.');
}
async function saveTodoSlot(id,start,end,oldSlot){
    if(start!==null||end!==null)checkSlot(id,start,end);
    let detach_keep=false,delete_event=false;
    if(oldSlot?.published){
        if(oldSlot.sync_state!=='synced'){
            if(!confirm('Ce rendez-vous appartient à un autre agenda ou son lien est à vérifier. Détacher la carte et conserver le rendez-vous existant ? Une prochaine synchronisation créera un nouveau rendez-vous.'))return false;
            detach_keep=true;
        }else if(start===null){
            if(!confirm('Remettre cette carte à planifier et supprimer son rendez-vous Calendar associé ?'))return false;
            delete_event=true;
        }
    }
    await mutate({action:'todo_schedule',plan_id:selected,date:todoDate,id,start,end,old_start:oldSlot?.start??null,old_end:oldSlot?.end??null,event_id:oldSlot?.event_id??null,calendar_user_id:dayData()?.calendar_target?.id??null,detach_keep,delete_event},csrf);
    await refresh(selected);
    announce(start===null?'Carte remise à planifier.':oldSlot?.published&&!detach_keep?'Créneau et rendez-vous actualisés.':'Créneau enregistré dans le bac à sable.');return true;
}
function openSlotEditor(id){
    const task=data.tasks.find(t=>t.id===id), slot=todoEntry()?.slots?.find(s=>s.task_id===id);
    if(!task)return;
    dialog.innerHTML=`<form id="slot-form"><div class="dialog-head"><div><div class="eyebrow">TO-DO · HORAIRES</div><h2 id="editor-title">${esc(task.name)}</h2></div>${btn('close','',{ico:'close',cls:'icon-btn',title:'Fermer'})}</div><div class="dialog-body"><div class="date-pair"><label>Début (HH:MM)<input name="start" value="${slot?clock(slot.start):'09:00'}" required maxlength="5"/></label><label>Fin (HH:MM)<input name="end" value="${slot?clock(slot.end):'10:00'}" required maxlength="5"/></label></div><p class="hint">Durée de 15 minutes à 8 heures. Fin à minuit : 24:00.</p>${slot?.published?`<div class="daily-warning">${esc(syncLabel(slot))} · ${slot.sync_state==='synced'?'Les changements d’horaires actualisent aussi Calendar.':'Le rendez-vous existant est conservé si vous détachez la carte.'}</div><div class="sync-actions">${btn('detach-slot','Détacher (garder le RDV)',{id,cls:'secondary'})}${['synced','other'].includes(slot.sync_state)?btn('delete-linked-event','Détacher et supprimer le RDV',{id,cls:'secondary'}):''}${slot.sync_state==='other'&&dayData()?.calendar_target?btn('transfer-slot','Transférer vers '+dayData().calendar_target.name,{id,cls:'secondary'}):''}</div>`:''}<p id="form-error" role="alert"></p></div><div class="dialog-footer">${slot?btn('unschedule-slot','À replanifier',{id,cls:'secondary'}):''}${btn('close','Annuler',{cls:'secondary'})}<button class="primary" type="submit">Enregistrer</button></div></form>`;
    dialog.querySelector('form').addEventListener('submit',async e=>{
        e.preventDefault();if(busy)return;
        const f=new FormData(e.target),start=readClock(f.get('start')),end=readClock(f.get('end'));
        const submit=e.target.querySelector('[type=submit]');
        try{checkSlot(id,start,end);busy=true;submit.disabled=true;if(await saveTodoSlot(id,start,end,slot))dialog.close();}
        catch(err){const box=dialog.querySelector('#form-error');if(box)box.textContent=err.message;else announce(err.message,true);}
        finally{busy=false;submit.disabled=false;}
    });
    if(!dialog.open)dialog.showModal();dialog.querySelector('input[name=start]').focus();
}
function openTodoPicker(){
    const plan=current();if(!plan||!dayData())return;
    const planId=plan.id, date=todoDate||data.today, existing=new Set(todoEntry()?.task_ids||[]);
    const taskLine=(t,child=false)=>`<label class="todo-choice ${child?'child':''} ${existing.has(t.id)?'already':''}" data-choice-search="${esc(t.name)}"><input type="checkbox" name="todo-task" value="${Number(t.id)}" ${existing.has(t.id)?'checked disabled':''}/><span>${esc(t.name)}</span>${existing.has(t.id)?'<small>Déjà dans la To-do</small>':t.done?'<small>Clôturée</small>':''}</label>`;
    const groups=data.axes.map(a=>{const tasks=data.tasks.filter(t=>t.axis_id===a.id);const roots=tasks.filter(t=>!t.parent_id||!tasks.some(x=>x.id===t.parent_id));const seen=new Set();const lines=[];function add(t,child=false){if(seen.has(t.id))return;seen.add(t.id);lines.push(taskLine(t,child));tasks.filter(x=>x.parent_id===t.id).forEach(x=>add(x,true));}roots.forEach(t=>add(t));tasks.forEach(t=>add(t,!!t.parent_id));return lines.length?`<section class="todo-choice-group" data-choice-axis="${esc(a.name)}"><h3><span class="axis-dot color-${esc(a.color||'teal')}"></span>${esc(a.name)}</h3>${lines.join('')}</section>`:'';}).join('');
    dialog.innerHTML=`<form id="todo-picker"><div class="dialog-head"><div><div class="eyebrow">TO-DO · ${esc(fmt(date))}</div><h2 id="editor-title">Créer une nouvelle To-do</h2></div>${btn('close','',{ico:'close',cls:'icon-btn',title:'Fermer'})}</div><div class="dialog-body"><p class="todo-choice-intro">Sélectionnez ce que vous voulez faire aujourd’hui.</p><p class="hint">${esc(plan.name)} · ${esc(fmt(date,{weekday:'long',day:'numeric',month:'long'}))}${existing.size?' · Les tâches déjà planifiées sont conservées.':''}</p><label>Rechercher une activité<input id="todo-choice-search" type="search" placeholder="Activité ou axe…" autocomplete="off"/></label><div class="todo-choice-list">${groups||'<p class="hint">Aucune activité dans ce rétroplanning. Ajoutez-en depuis le Plan d’action.</p>'}</div><p id="form-error" role="alert"></p></div><div class="dialog-footer todo-choice-footer"><span id="todo-choice-count" aria-live="polite">0 sélectionnée</span>${btn('close','Annuler',{cls:'secondary'})}<button class="primary" type="submit" disabled>${existing.size?'Ajouter à la To-do':'Créer la To-do'}</button></div></form>`;
    const form=dialog.querySelector('#todo-picker'), submit=form.querySelector('[type=submit]');
    const ids=()=>Array.from(form.querySelectorAll('input[name="todo-task"]:checked:not(:disabled)')).map(x=>Number(x.value));
    const update=()=>{const n=ids().length;form.querySelector('#todo-choice-count').textContent=`${n} sélectionnée(s)`;submit.disabled=busy||!n;};
    form.addEventListener('change',update);
    form.querySelector('#todo-choice-search').addEventListener('input',e=>{const norm=x=>x.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr');const q=norm(e.target.value.trim());for(const group of form.querySelectorAll('.todo-choice-group')){let any=false;for(const row of group.querySelectorAll('.todo-choice')){row.hidden=!!q&&!norm(row.dataset.choiceSearch+' '+group.dataset.choiceAxis).includes(q);if(!row.hidden)any=true;}group.hidden=!any;}});
    form.addEventListener('submit',async e=>{e.preventDefault();if(busy)return;const chosen=ids();if(!chosen.length)return;try{busy=true;submit.disabled=true;if(selected!==planId||todoDate!==date)throw new Error('La journée ou le rétroplanning a changé.');await mutate({action:'todo_add',plan_id:planId,date,ids:chosen},csrf);dialog.close();await refresh(planId);announce('To-do enregistrée.');}catch(err){const box=form.querySelector('#form-error');if(dialog.open&&box)box.textContent=err.message;else announce(err.message,true);}finally{busy=false;update();}});
    if(!dialog.open)dialog.showModal();form.querySelector('#todo-choice-search').focus();
}
const heatOptions=[['heat','Chaleur seule','<path d="M2 12C5 12 5 5 9 5s5 7 9 7"/><path d="M2 12C5 12 5 17 9 17s5-5 9-5"/>'],['horizontal','Horizontales','<path d="M3 5h10M6 10h13M3 15h8"/>']];
let heatFallback=new Map();
function axisHeatActive(){return !details&&view!=='todo'&&data.axes.length>0&&data.axes.every(a=>activeOutline().has('a'+a.id));}
function heatKey(){return `solPlanningHeat:${data.user_id}:${selected}`;}
function axisHeatMode(){let v=heatFallback.get(heatKey());if(!v)try{v=localStorage.getItem(heatKey());}catch{}return heatOptions.some(([k])=>k===v)?v:'horizontal';}
function setAxisHeatMode(mode){if(!heatOptions.some(([k])=>k===mode))return;heatFallback.set(heatKey(),mode);try{localStorage.setItem(heatKey(),mode);}catch{}renderContent();}
function axisHeatControls(){if(!axisHeatActive())return '';const mode=axisHeatMode();return `<div class="heat-switch" role="group" aria-label="Rendu synthétique des axes">${heatOptions.map(([k,l,svg])=>`<button type="button" data-act="axis-heat-mode" data-id="${k}" aria-pressed="${mode===k}" title="${l}"><svg viewBox="0 0 22 22" aria-hidden="true">${svg}</svg>${l}</button>`).join('')}</div>`;}
function controls(p){
    let context='';
    if(view==='todo'){
        const pending=(todoEntry()?.slots||[]).filter(s=>!s.published).length;
        context=`<button type="button" class="primary todo-create" data-act="create-todo" ${dayData()?'':'disabled'}>${icon('plus')}Créer une nouvelle To-do</button><div class="context-group">${btn('todo-prev','‹',{cls:'secondary',title:'Jour précédent'})}<input id="todo-date" type="date" value="${esc(todoDate)}" aria-label="Date de la To-do"/>${btn('todo-next','›',{cls:'secondary',title:'Jour suivant'})}${btn('todo-today','Aujourd’hui',{cls:'secondary'})}</div><button type="button" class="secondary" data-act="publish-todo" ${pending&&dayData()?.calendar_target?'':'disabled'}>Synchroniser avec l’agenda${pending?' ('+pending+')':''}</button>${btn('refresh-day','↻',{cls:'secondary agenda-refresh',title:'Actualiser la journée et l’agenda'})}${btn('todo-options','⋯',{cls:'secondary',title:'Options de la To-do'})}`;
    }else if(!details){
        const active=view==='week'?'days':zoom, tl=view==='week'?timeline(p,data,'week',offset):null;
        context=`<div class="scale-tabs" role="group" aria-label="Échelle du rétro-planning">${[['months','Mois'],['weeks','Semaines'],['days','Jours']].map(([k,l])=>`<button type="button" data-act="scale" data-id="${k}" aria-pressed="${active===k}">${l}</button>`).join('')}</div>${view==='week'?`<div class="context-group">${btn('prev-week','‹',{cls:'secondary',title:'Semaine précédente'})}<strong class="period-label">${esc(fmt(iso(tl.start)))} — ${esc(fmt(iso(tl.end-DAY)))}</strong>${btn('next-week','›',{cls:'secondary',title:'Semaine suivante'})}${btn('today','Aujourd’hui',{cls:'secondary'})}</div>`:''}${view==='gantt'&&!axisHeatActive()?`<label class="lock-switch"><input id="gantt-unlock" type="checkbox" role="switch" ${locked?'':'checked'}/> ${locked?'Verrouillé':'Déverrouillé'}</label>`:''}${agendaTools(p)}${axisHeatControls()}`;
    }
    return context;
}
function render(){hideHeatTip();rememberDailyScroll();const p=current();try{sessionStorage.setItem('solPlanningView:'+data.user_id,view==='todo'?'todo':details?'list':view);sessionStorage.setItem('solPlanningRetroScale:'+data.user_id,retroScale);sessionStorage.setItem('solPlanningZoom:'+data.user_id,zoom);}catch{}
root.innerHTML=`<div class="shell ${embedded?'embedded':''} ${sidebarFolded?'sidebar-folded':''}"><aside class="sidebar"><button type="button" class="sidebar-notch" data-act="sidebar-toggle" aria-expanded="${!sidebarFolded}" title="${sidebarFolded?'Déplier le panneau':'Replier le panneau'}" aria-label="${sidebarFolded?'Déplier le panneau':'Replier le panneau'}">${icon('chevron')}</button><a href="/sol/retroplanning" class="brand"><div class="brand-icon">${icon('gantt')}</div><div><strong>SOL Planning</strong><small>ESPACE DE PILOTAGE</small></div></a><div class="sidebar-heading">RÉTROPLANNINGS ${btn('new-plan','',{cls:'icon-btn',ico:'plus',title:'Créer un rétroplanning'})}</div><nav class="plan-nav">${data.plans.map(q=>`<button class="plan-link ${q.id===selected?'selected':''}" data-act="select-plan" data-id="${q.id}" title="${esc(q.name)}" aria-label="${esc(q.name)}"><i></i><span>${esc(q.name)}</span></button>`).join('')||'<p class="sidebar-muted">Aucun espace créé.</p>'}${btn('new-plan','Nouveau rétroplanning',{cls:'add-plan',ico:'plus'})}</nav><div class="sidebar-bottom"><span class="avatar">${esc(data.user.slice(0,2).toUpperCase())}</span><div><strong>${esc(data.user)}</strong><a href="/web" target="_top">Retour à Odoo</a></div></div></aside><main class="main"><section class="compact-header">${p?`<div class="compact-identity"><h1 title="${esc(p.name)}">${esc(p.name)}</h1><span title="${esc(p.description||'')}">${esc(fmt(p.date_start))} — ${esc(fmt(p.date_end))}</span></div><nav class="tabs compact-tabs primary-tabs" aria-label="Navigation principale">${primaryTabs()}</nav><div class="heading-actions">${btn('edit-plan','Paramètres',{id:p.id,cls:'secondary',ico:'edit'})}${details?btn('new-axis','Nouvel axe',{cls:'primary',ico:'plus'}):''}${modeLink()}</div>`:`<h1>Votre espace de travail</h1>${btn('new-plan','Créer un rétroplanning',{cls:'primary',ico:'plus'})}${modeLink()}`}${p?`<div class="compact-controls"><div id="context-tools"></div><div class="tools" ${view==='todo'?'hidden':''}><label class="search">${icon('search')}<input id="search" type="search" placeholder="Rechercher…" value="${esc(search)}" aria-label="Rechercher une activité"/></label><select id="filter" aria-label="Filtrer par statut"><option value="all">Tous les statuts</option>${Object.entries(labels).map(([v,l])=>`<option value="${v}" ${v===filter?'selected':''}>${l}</option>`).join('')}</select></div></div>`:''}</section>${p?'<section class="workspace"><div id="content"></div></section>':`<section class="welcome"><p>Créez un rétroplanning ou importez un fichier XLSX depuis le formulaire de création.</p></section>`}</main></div>`;renderContent();}
function renderContent(){hideHeatTip();const p=current(), el=document.querySelector('#content');if(!p||!el)return;
    if(view==='todo'){
        const context=document.querySelector('#context-tools');if(context)context.innerHTML=controls(p);
        rememberDailyScroll();el.innerHTML=todoList();const sc=el.querySelector('.daily-scroll');if(sc)sc.scrollTop=dailyPositions.get(sc.dataset.dayKey)??8*80;
        if(daily?.key!==dailyKey())void fetchDay();return;
    }
    const previous=el.querySelector('.gantt-scroll,.list-scroll');const left=previous?.scrollLeft||0,top=previous?.scrollTop||0;const focused=el.contains(document.activeElement)?document.activeElement:null;const focusId=focused?.dataset.id,focusAct=focused?.dataset.act;const rows=visibleRows(data,ix,activeOutline(),search,filter);let content;
    const context=document.querySelector('#context-tools');if(context)context.innerHTML=controls(p);
    if(!data.axes.length&&details)content=`<div class="empty-state">${icon('gantt')}<h2>Construisez votre plan de travail</h2><p>Créez un axe, puis ajoutez vos activités et sous-tâches.</p>${btn('new-axis','Créer un premier axe',{cls:'primary',ico:'plus'})}</div>`;
    else if(!rows.length&&details)content='<div class="empty-state"><h2>Aucun résultat</h2><p>Modifiez votre recherche ou vos filtres.</p></div>';
    else if(details)content=list(rows);
    else {const tl=timeline(p,data,view==='week'?'week':zoom,offset);let r=rows;let extras='';if(view==='week'){
        const relevant=t=>t.date_start&&day(t.date_start)<tl.end&&day(t.date_end||t.date_start)+DAY>tl.start;
        const activeIds=new Set(data.tasks.filter(relevant).map(t=>t.id));data.tasks.filter(t=>activeIds.has(t.id)&&t.parent_id).forEach(t=>activeIds.add(t.parent_id));
        // Keep axes accessible in Jours, even when their selected week is empty.
        const relevantRows=rows.filter(row=>row.t&&activeIds.has(row.t.id));
        const weekAxes=new Set(relevantRows.map(row=>row.a.id));
        r=rows.filter(row=>row.kind==='axis'||(row.t&&activeIds.has(row.t.id))).flatMap(row=>row.kind==='axis'&&!activeOutline().has('a'+row.a.id)&&!weekAxes.has(row.a.id)?[row,{kind:'week-empty',a:row.a}]:[row]);
        const late=data.tasks.filter(t=>ix.status.get(t.id)==='late'&&day(t.date_end)<tl.start&&(!search.trim()||`${t.name} ${t.comment}`.toLocaleLowerCase('fr').includes(search.trim().toLocaleLowerCase('fr')))&&(filter==='all'||filter==='late'));
        extras=late.length?`<div class="overdue"><strong>Retards antérieurs à cette semaine (${late.length})</strong><div>${late.map(t=>btn('edit-task',t.name,{id:t.id,cls:'overdue-item'})).join('')}</div></div>`:'';
    }
    let summary=null;
    if(axisHeatActive()){
        // Weekly detail mode filters out unscheduled axes; summary must retain them.
        r=rows.filter(row=>row.kind==='axis');
        const allowed=isFiltering()?new Set(visibleRows(data,ix,new Set(),search,filter).filter(row=>row.t).map(row=>row.t.id)):null;
        summary={...axisHeatModel(p,data.axes,data.tasks,allowed,ix.status),mode:axisHeatMode()};
    }
    content=`${extras}${gantt(r,ix,tl,data.today,leftCell,view==='gantt'&&!locked,outlineHeader(),agendaEnabled&&p.calendar_user_ids?.length?(agenda||{loading:true,events:[]}):null,summary)}${summary?heatLegend(summary.mode,summary.peak):''}`;
    }el.innerHTML=content;const next=el.querySelector('.gantt-scroll,.list-scroll');if(next){next.scrollLeft=left;next.scrollTop=top;}if(focusId&&focusAct){[...el.querySelectorAll('[data-act]')].find(b=>b.dataset.id===focusId&&b.dataset.act===focusAct)?.focus({preventScroll:true});}}
function field(label,name,type,value='',required=false){return `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${required?'required':''} ${name==='name'?'maxlength="500"':''}/></label>`;}
function textarea(label,name,value){return `<label>${label}<textarea name="${name}" rows="4" maxlength="20000">${esc(value)}</textarea></label>`;}
async function xlsxPost(action, form){
    form.set('csrf_token',csrf);
    const res=await fetch(`/sol/retroplanning/api/xlsx/${action}`,{method:'POST',credentials:'same-origin',body:form});
    if(!(res.headers.get('content-type')||'').includes('application/json'))throw new Error('Réponse Odoo inattendue. Vérifiez votre session ou la taille du fichier.');
    const result=await res.json();if(!res.ok||result.error)throw new Error(result.error||`Erreur HTTP ${res.status}`);return result;
}
async function downloadXlsx(id){
    const res=await fetch(`/sol/retroplanning/api/xlsx/export?plan_id=${encodeURIComponent(id)}`,{credentials:'same-origin',cache:'no-store'});
    if(!res.ok||(res.headers.get('content-type')||'').indexOf('spreadsheetml.sheet')<0){
        if((res.headers.get('content-type')||'').includes('application/json')){const obj=await res.json();throw new Error(obj.error||`Erreur HTTP ${res.status}`);}
        throw new Error('Export indisponible. Vérifiez votre session.');
    }
    const p=data.plans.find(p=>p.id===id), url=URL.createObjectURL(await res.blob()), a=document.createElement('a');
    a.href=url;a.download=(p?.name||'Retroplanning').replace(/[\\/:*?"<>|]/g,'_')+'.xlsx';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function openEditor(kind,item={},context={}){const type=kind==='plan'?'rétroplanning':kind==='axis'?'axe':context.parent_id||item.parent_id?'sous-tâche':'activité';let fields=field('Intitulé','name','text',item.name||'',true);if(kind==='plan'){const year=data.today.slice(0,4);fields+=`<div class="date-pair">${field('Début','date_start','date',item.date_start||`${year}-01-01`,true)}${field('Fin','date_end','date',item.date_end||`${year}-12-31`,true)}</div>${textarea('Description','description',item.description||'')}<fieldset class="agenda-users"><legend>Agendas associés</legend><p class="hint">Sélectionnez les utilisateurs internes dont vous souhaitez afficher les rendez-vous dans le Gantt.</p><div class="agenda-user-list">${(data.calendar_users||[]).map(u=>`<label class="checkbox"><input name="calendar_user_ids" type="checkbox" value="${Number(u.id)}" ${(item.calendar_user_ids||[]).includes(u.id)?'checked':''}/>${esc(u.name)}</label>`).join('')||'<p>Aucun utilisateur disponible.</p>'}</div><p class="hint">Lecture seule · les droits Calendar restent applicables.</p></fieldset>`;}else if(kind==='axis'){fields+=`<label>Couleur<select name="color">${Object.entries(colors).map(([c,l])=>`<option value="${c}" ${c===item.color?'selected':''}>${l}</option>`).join('')}</select></label>`;}else{fields+=`<div class="date-pair">${field('Début prévu','date_start','date',item.date_start||'')}${field('Fin prévue','date_end','date',item.date_end||'')}</div><label>Priorité<select name="priority">${[['','—'],['low','Bas'],['medium','Moyen'],['high','Haut']].map(([c,l])=>`<option value="${c}" ${c===(item.priority||'')?'selected':''}>${l}</option>`).join('')}</select></label>${textarea('Commentaire','comment',item.comment||'')}<label class="checkbox"><input name="done" type="checkbox" ${item.done?'checked':''}/>Clôturer manuellement</label><p class="hint">Une activité est également clôturée si toutes ses sous-tâches sont terminées.</p>`;}
    if(kind==='plan'&&!item.id)fields=`<fieldset class="xlsx-import"><legend>Importer un fichier XLSX (facultatif)</legend><input name="xlsx" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/><p class="hint">Modèle SOL Planning · le classeur crée un nouveau rétroplanning.</p><p id="xlsx-preview" role="status" aria-live="polite"></p></fieldset>`+fields;
    if(kind==='plan'&&item.id)fields+=`<fieldset class="xlsx-import"><legend>Fichier Excel</legend><p class="hint">Exporter le rétroplanning dans le modèle complet, avec les vues hebdomadaire et quotidienne.</p>${btn('export-xlsx','Exporter en XLSX',{id:item.id,cls:'secondary'})}<p class="hint">Le fichier reprend les données enregistrées. Les To-do et rendez-vous personnels restent dans Odoo.</p></fieldset>`;
    if(kind==='plan'&&item.id)fields+=`<fieldset class="plan-delete-zone"><legend>Suppression</legend><p class="hint">Supprimer définitivement ce rétroplanning, ses activités et ses To-do. Les rendez-vous Calendar sont conservés.</p>${btn('delete-plan','Supprimer le rétroplanning',{id:item.id,cls:'secondary plan-delete-btn'})}</fieldset>`;
    dialog.innerHTML=`<form id="editor-form"><div class="dialog-head"><div><div class="eyebrow">SOL PLANNING</div><h2 id="editor-title">${item.id?'Modifier':'Créer'} : ${type}</h2></div>${btn('close','',{ico:'close',cls:'icon-btn',title:'Fermer'})}</div><div class="dialog-body">${fields}<p id="form-error" role="alert"></p></div><div class="dialog-footer">${btn('close','Annuler',{cls:'secondary'})}<button class="primary" type="submit">${item.id?'Enregistrer':'Créer'}</button></div></form>`;
    const editorForm=dialog.querySelector('#editor-form');
    const xlsxInput=editorForm.querySelector('input[name=xlsx]');
    let xlsxReady=false, previewSerial=0;
    if(xlsxInput){
        xlsxInput.addEventListener('change',async()=>{
            const serial=++previewSerial,file=xlsxInput.files[0], out=editorForm.querySelector('#xlsx-preview'), submit=editorForm.querySelector('[type=submit]');
            xlsxReady=false;out.textContent='';out.classList.remove('xlsx-error');submit.disabled=!!file;
            if(!file){submit.textContent='Créer';return;}
            submit.textContent='Importer et créer';out.textContent='Lecture du classeur…';
            try{
                if(file.size>8*1024*1024)throw new Error('Le fichier dépasse 8 Mo.');
                const f=new FormData();f.append('xlsx',file);const p=await xlsxPost('preview',f);
                if(serial!==previewSerial||!editorForm.isConnected||!dialog.open)return;
                for(const k of ['name','date_start','date_end','description'])if(p[k]!==undefined&&(p[k]||k==='description'))editorForm.elements[k].value=p[k];
                out.textContent=`${p.axis_count} axe(s) · ${p.activity_count} activité(s) · ${p.child_count} sous-tâche(s).`+(p.warnings?.length?' '+p.warnings.join(' '):'');
                xlsxReady=true;submit.disabled=false;
            }catch(err){if(serial!==previewSerial||!editorForm.isConnected)return;out.classList.add('xlsx-error');out.textContent=err.message;submit.disabled=true;}
        });
    }
    editorForm.addEventListener('submit',async e=>{e.preventDefault();if(busy)return;const f=new FormData(e.target);const importing=!!xlsxInput?.files.length;if(importing&&!xlsxReady)return;const payload={action:`save_${kind}`,...Object.fromEntries(f),...context};delete payload.xlsx;if(item.id)payload.id=item.id;if(kind==='task')payload.done=f.has('done');if(kind==='plan')payload.calendar_user_ids=f.getAll('calendar_user_ids').map(Number);try{busy=true;dialog.querySelector('[type=submit]').disabled=true;const res=importing?await xlsxPost('import',f):await mutate(payload,csrf);dialog.close();await refresh(res.plan_id,kind==='plan'&&!item.id);announce(importing?`${res.activity_count} activité(s) et ${res.child_count} sous-tâche(s) importée(s).`:'Enregistré.');}catch(err){const box=dialog.querySelector('#form-error');if(dialog.open&&box)box.textContent=err.message;else announce(err.message,true);}finally{busy=false;const submit=dialog.querySelector('[type=submit]');if(submit)submit.disabled=false;}});
    if(!dialog.open)dialog.showModal();dialog.querySelector('input[name=name]').focus();}
async function handle(e){if(todoDrag||suppressClick){e.preventDefault();return;}const b=e.target.closest('[data-act]');if(!b||busy)return;const act=b.dataset.act,id=b.dataset.id,n=Number(id);try{
    switch(act){case 'select-plan':busy=true;await refresh(n,true);break;case 'new-plan':openEditor('plan');break;case 'edit-plan':openEditor('plan',current());break;case 'delete-plan':{
        const plan=current();
        if(!dialog.open||!plan||plan.id!==n)throw new Error('Rétroplanning introuvable.');
        if(!confirm(`Voulez-vous supprimer ce rétroplanning ?\n\n${plan.name}\n\nCette action est définitive : axes, activités, sous-tâches et To-do seront supprimés. Les rendez-vous Odoo Calendar seront conservés.`))break;
        busy=true;b.disabled=true;
        try{await mutate({action:'delete_plan',id:n,confirmed:true},csrf);}
        catch(err){const box=dialog.querySelector('#form-error');if(box)box.textContent=err.message;else announce(err.message,true);break;}
        dialog.close();
        try{await refresh(undefined,true);announce('Rétroplanning supprimé.');}
        catch(err){announce('Rétroplanning supprimé. Actualisez la page pour recharger la liste.',true);}
        break;
    }case 'export-xlsx':busy=true;b.disabled=true;try{await downloadXlsx(n);announce('Export XLSX préparé.');}catch(err){const box=dialog.querySelector('#form-error');if(box)box.textContent=err.message;else throw err;}break;case 'new-axis':openEditor('axis',{}, {plan_id:selected});break;case 'edit-axis':openEditor('axis',data.axes.find(a=>a.id===n));break;case 'new-task':openEditor('task',{}, {axis_id:n});break;case 'new-child':{const t=data.tasks.find(t=>t.id===n);openEditor('task',{}, {axis_id:t.axis_id,parent_id:n});break;}case 'edit-task':openEditor('task',data.tasks.find(t=>t.id===n));break;case 'close':dialog.close();break;case 'toggle':toggleOutline(id);break;case 'outline-depth':setOutlineDepth(n);break;case 'axis-heat-mode':setAxisHeatMode(id);break;case 'main-tab':selectMainTab(id);break;case 'sidebar-toggle':toggleSidebar();break;case 'scale':if(!['months','weeks','days'].includes(id))break;retroScale=id;view=id==='days'?'week':'gantt';if(id!=='days')zoom=id;details=false;locked=true;agenda=null;render();void fetchAgenda();break;case 'agenda-refresh':void fetchAgenda();break;case 'agenda-details':dialog.innerHTML=`<div class="dialog-head"><h2 id="editor-title">Agenda Odoo</h2>${btn('close','',{ico:'close',cls:'icon-btn',title:'Fermer'})}</div><div class="dialog-body agenda-detail">${esc(b.dataset.detail)}</div><div class="dialog-footer">${btn('close','Fermer',{cls:'secondary'})}</div>`;if(!dialog.open)dialog.showModal();break;case 'create-todo':openTodoPicker();break;case 'edit-slot':openSlotEditor(n);break;case 'unschedule-slot':{const slot=todoEntry()?.slots?.find(s=>s.task_id===n);if(!slot)break;busy=true;if(await saveTodoSlot(n,null,null,slot))dialog.close();break;}
    case 'detach-slot':case 'delete-linked-event':case 'transfer-slot':{
        const slot=todoEntry()?.slots?.find(s=>s.task_id===n),target=dayData()?.calendar_target;
        if(!slot?.published)break;
        const transfer=act==='transfer-slot',del=act==='delete-linked-event';
        if(!confirm(transfer?`Transférer le rendez-vous existant vers ${target?.name||'l’agenda associé'} ?`:del?'Détacher la carte et supprimer définitivement son rendez-vous lié ?':'Détacher la carte et conserver le rendez-vous existant ? Une nouvelle synchronisation créera un autre rendez-vous.'))break;
        busy=true;await mutate({action:transfer?'todo_transfer':'todo_detach',plan_id:selected,date:todoDate,id:n,event_id:slot.event_id,calendar_user_id:target?.id??null,delete_event:del,confirmed:true},csrf);dialog.close();await refresh(selected);announce(transfer?'Rendez-vous transféré.':'Carte détachée.');break;}
    case 'todo-options':{
        dialog.innerHTML=`<div class="dialog-head"><h2 id="editor-title">Options de la To-do</h2>${btn('close','',{ico:'close',cls:'icon-btn',title:'Fermer'})}</div><div class="dialog-body sync-actions"><p>Choisissez si les rendez-vous existants doivent être conservés. Une nouvelle synchronisation peut créer des doublons après un détachement sans suppression.</p>${btn('todo_detach_day','Désynchroniser la journée (garder les RDV)',{cls:'secondary'})}${btn('todo_delete_day_events','Désynchroniser et supprimer les RDV liés',{cls:'secondary'})}${btn('todo_reset','Réinitialiser les créneaux (garder les RDV)',{cls:'secondary'})}${btn('todo_clear','Vider la To-do (garder les RDV)',{cls:'secondary'})}</div>`;if(!dialog.open)dialog.showModal();break;}
    case 'todo_detach_day':case 'todo_delete_day_events':case 'todo_reset':case 'todo_clear':{
        const entry=todoEntry();if(!entry)break;
        if(!confirm(act==='todo_delete_day_events'?'Supprimer définitivement les rendez-vous Calendar liés à cette To-do ? Les cartes et horaires locaux seront conservés.':'Confirmer cette action pour la journée sélectionnée ? Les rendez-vous Calendar existants seront conservés.'))break;
        const snapshot=(entry.slots||[]).map(s=>[s.task_id,s.start,s.end,s.event_id??null]).sort((a,b)=>a[0]-b[0]);
        busy=true;await mutate({action:act,plan_id:selected,date:todoDate,confirmed:true,snapshot,task_ids:[...entry.task_ids].sort((a,b)=>a-b)},csrf);dialog.close();await refresh(selected);announce('To-do actualisée.');break;}
    case 'publish-todo':{const pending=(todoEntry()?.slots||[]).filter(s=>!s.published).length;const target=dayData()?.calendar_target;if(!pending||!target)break;const conflicts=calendarConflicts(dayData()?.events||[],todoEntry()?.slots||[]).length;const warning=(dayData()?.calendar_error?' Attention : l’agenda est indisponible.':'')+(conflicts?` Attention : ${conflicts} créneau(x) chevauchent des rendez-vous occupés.`:'')+(dayData()?.truncated?' Attention : l’agenda affiché est partiel.':'');if(!confirm(`Créer ${pending} rendez-vous dans l’agenda Odoo de ${target.name} ? Les tâches sans horaires ne seront pas inscrites.${warning}`))break;busy=true;const res=await mutate({action:'todo_publish',plan_id:selected,date:todoDate,calendar_user_id:target.id},csrf);await refresh(selected);announce(`${res.created||0} rendez-vous créé(s).`);break;}case 'refresh-day':daily=null;renderContent();break;case 'todo-prev':daily=null;todoDate=iso(day(todoDate)-DAY);renderContent();break;case 'todo-next':daily=null;todoDate=iso(day(todoDate)+DAY);renderContent();break;case 'todo-today':daily=null;todoDate=data.today;renderContent();break;case 'todo-remove':busy=true;await mutate({action:'todo_remove',plan_id:selected,date:todoDate,id:n},csrf);await refresh(selected);break;case 'zoom':zoom=id;renderContent();break;case 'prev-week':offset--;renderContent();break;case 'next-week':offset++;renderContent();break;case 'today':offset=0;renderContent();break;}
}catch(err){announce(err.message,true);}finally{busy=false;if(b.isConnected)b.disabled=false;}}
// One fixed tooltip outside the scroll container, safe text only.
let heatTip=null, heatTipTarget=null;
function hideHeatTip(){if(heatTip){heatTip.hidden=true;}heatTipTarget=null;}
function showHeatTip(target,event=null){
    const label=target?.getAttribute('data-heat-tip');if(!label)return;
    if(!heatTip){heatTip=document.createElement('div');heatTip.id='sol-heat-tooltip';heatTip.setAttribute('role','tooltip');heatTip.hidden=true;document.body.appendChild(heatTip);}
    heatTipTarget=target;
    const color=target.getAttribute('data-heat-color');
    heatTip.className='heat-tooltip color-'+(['teal','blue','violet','amber','rose','slate'].includes(color)?color:'teal');
    const lines=label.split('\n');
    heatTip.replaceChildren(...lines.map((line,i)=>{const el=document.createElement(i===0?'strong':'div');el.className=i===0?'heat-tip-title':i===1?'heat-tip-subtitle':'heat-tip-line';el.textContent=line;return el;}));
    heatTip.hidden=false;
    const r=target.getBoundingClientRect(),box=heatTip.getBoundingClientRect(),pad=10;
    let x=event?event.clientX+13:r.left+r.width/2-box.width/2;
    let y=event?event.clientY+16:r.bottom+9;
    if(y+box.height>window.innerHeight-pad)y=(event?event.clientY:r.top)-box.height-10;
    heatTip.style.left=Math.max(pad,Math.min(x,window.innerWidth-box.width-pad))+'px';
    heatTip.style.top=Math.max(pad,Math.min(y,window.innerHeight-box.height-pad))+'px';
}
root.addEventListener('pointerover',e=>{const el=e.target.closest?.('[data-heat-tip]');if(el&&el!==heatTipTarget&&e.pointerType!=='touch')showHeatTip(el,e);});
root.addEventListener('pointerout',e=>{if(heatTipTarget&&heatTipTarget.contains(e.target)&&!heatTipTarget.contains(e.relatedTarget))hideHeatTip();});
root.addEventListener('focusin',e=>{const el=e.target.closest?.('[data-heat-tip]');if(el)showHeatTip(el);});
root.addEventListener('focusout',e=>{if(heatTipTarget&&heatTipTarget.contains(e.target))hideHeatTip();});
root.addEventListener('click',hideHeatTip);
window.addEventListener('scroll',hideHeatTip,true);window.addEventListener('resize',hideHeatTip);
window.addEventListener('blur',hideHeatTip);window.addEventListener('keydown',e=>{if(e.key==='Escape')hideHeatTip();});

root.addEventListener('click',handle);dialog.addEventListener('click',handle);
root.addEventListener('click',e=>{const side=e.target.closest('.sidebar');if(!side||busy||todoDrag||drag||e.target.closest('button,a,input,select,textarea,label,[role=button]'))return;toggleSidebar();});
root.addEventListener('input',e=>{if(e.target.id==='search'){const was=isFiltering();search=e.target.value;filterChanged(was);}});
root.addEventListener('change',async e=>{const t=e.target;if(busy){if(t.type==='checkbox')t.checked=!t.checked;return;}if(t.id==='filter'){const was=isFiltering();filter=t.value;filterChanged(was);}else if(t.id==='todo-date'){if(t.value){daily=null;todoDate=t.value;if(view==='todo')renderContent();}}else if(t.id==='agenda-enabled'){agendaEnabled=t.checked;agenda=null;renderContent();void fetchAgenda();}else if(t.id==='gantt-unlock'){locked=!t.checked;const old=document.querySelector('.gantt-scroll')?.scrollLeft||0;renderContent();const sc=document.querySelector('.gantt-scroll');if(sc)sc.scrollLeft=old;}else if(t.dataset.todoCheck){if(busy){t.checked=!t.checked;return;}try{busy=true;await mutate({action:'todo_check',plan_id:selected,date:todoDate,id:Number(t.dataset.todoCheck),checked:t.checked},csrf);await refresh(selected);}catch(err){t.checked=!t.checked;announce(err.message,true);}finally{busy=false;}}});
function timeAt(tl,x){const i=Math.max(0,Math.min(tl.ticks.length-1,Math.floor(x/tl.width)));const t=tl.ticks[i];return t.start+(x/tl.width-i)*(t.end-t.start);}
root.addEventListener('pointerdown',e=>{const bar=e.target.closest('.g-bar[data-drag]');if(!bar||locked||view!=='gantt'||busy||e.button!==0)return;const t=data.tasks.find(t=>t.id===Number(bar.dataset.id));if(!t?.date_start)return;const tl=timeline(current(),data,zoom,offset), start=day(t.date_start);if(start<tl.start||day(t.date_end||t.date_start)>=tl.end){announce('La barre dépasse la fenêtre : modifiez ses dates depuis la fiche.',true);return;}drag={bar,t,tl,start,x:e.clientX,scroll:bar.closest('.gantt-scroll'),pointer:e.pointerId,delta:0,moved:false};drag.scrollStart=drag.scroll.scrollLeft;bar.setPointerCapture(e.pointerId);});
root.addEventListener('pointermove',e=>{if(!drag||drag.pointer!==e.pointerId)return;const d=drag,dx=e.clientX-d.x+d.scroll.scrollLeft-d.scrollStart;if(!d.moved&&Math.abs(dx)<4)return;d.moved=true;const x=d.tl.px(d.start);d.delta=Math.round((timeAt(d.tl,x+dx)-timeAt(d.tl,x))/DAY);if(d.start+d.delta*DAY<d.tl.start)d.delta=Math.ceil((d.tl.start-d.start)/DAY);const last=day(d.t.date_end||d.t.date_start);if(last+d.delta*DAY>=d.tl.end)d.delta=Math.floor((d.tl.end-DAY-last)/DAY);d.bar.style.transform=`translateX(${d.tl.px(d.start+d.delta*DAY)-x}px)`;d.bar.classList.add('dragging');d.bar.title=fmt(iso(d.start+d.delta*DAY));});
function cancelDrag(){if(!drag)return;drag.bar.style.transform='';drag.bar.classList.remove('dragging');drag=null;if(agendaRenderPending){agendaRenderPending=false;renderContent();}}
root.addEventListener('pointercancel',cancelDrag);
root.addEventListener('pointerup',async e=>{if(!drag||drag.pointer!==e.pointerId)return;const d=drag;cancelDrag();if(!d.moved)return;suppressClick=true;setTimeout(()=>suppressClick=false,250);if(!d.delta||locked||busy)return;try{busy=true;const left=d.scroll.scrollLeft,top=d.scroll.scrollTop;await mutate({action:'move_task',id:d.t.id,old_start:d.t.date_start,old_end:d.t.date_end,date_start:iso(d.start+d.delta*DAY),date_end:d.t.date_end?iso(day(d.t.date_end)+d.delta*DAY):''},csrf);await refresh(selected);const sc=document.querySelector('.gantt-scroll');if(sc){sc.scrollLeft=left;sc.scrollTop=top;}announce('Dates mises à jour.');}catch(err){announce(err.message,true);}finally{busy=false;}});
// Pointer interactions shared by mouse, pen and touch. Only persist on valid drop.
let todoDrag=null;
function todoMinute(track,y){const r=track.getBoundingClientRect();return (y-r.top)/r.height*1440;}
function updateTodoDrag(d,x,y){
    d.x=x;d.y=y;
    const rect=d.track.getBoundingClientRect(),scrollRect=d.sc.getBoundingClientRect();
    d.inside=x>=rect.left&&x<=rect.right&&y>=scrollRect.top&&y<=scrollRect.bottom;
    const minute=todoMinute(d.track,y);
    const bounds=proposed(d.kind,d.slot,minute,d.grab);
    d.bounds=bounds;d.valid=(d.inside||d.kind==='start'||d.kind==='end')&&validBounds(bounds.start,bounds.end)&&!overlaps(d.slots,d.id,bounds.start,bounds.end);
    d.preview.hidden=!(d.inside||d.kind==='start'||d.kind==='end');
    d.preview.style.top=`${bounds.start/1440*100}%`;d.preview.style.height=`${(bounds.end-bounds.start)/1440*100}%`;
    d.preview.classList.toggle('invalid',!d.valid);
    const conflict=calendarConflicts((dayData()?.events||[]).filter(e=>e.id!==d.slot?.event_id),[{...bounds,published:false}]).length>0;
    d.preview.classList.toggle('calendar-warning',conflict&&d.valid);
    d.preview.textContent=`${clock(bounds.start)}–${clock(bounds.end)} · ${d.task.name}${conflict?' · Agenda occupé':''}`;
    d.ghost.hidden=!d.preview.hidden;d.ghost.style.left=`${x+12}px`;d.ghost.style.top=`${y+12}px`;
}
function scrollTodoDrag(){
    const d=todoDrag;if(!d?.moved)return;
    const r=d.sc.getBoundingClientRect(),tr=d.track.getBoundingClientRect();
    if(d.x>=tr.left&&d.x<=tr.right&&d.y>=r.top-15&&d.y<=r.bottom+15){
        const delta=d.y<r.top+32?-8:d.y>r.bottom-32?8:0;
        if(delta){const previous=d.sc.scrollTop;d.sc.scrollTop+=delta;if(previous!==d.sc.scrollTop)updateTodoDrag(d,d.x,d.y);}
    }
    d.frame=requestAnimationFrame(scrollTodoDrag);
}
function endTodoDrag(){
    const d=todoDrag;if(!d)return null;todoDrag=null;
    if(d.frame)cancelAnimationFrame(d.frame);
    d.preview?.remove();d.ghost?.remove();d.card.classList.remove('todo-drag-source');
    if(d.capture.hasPointerCapture?.(d.pointer))d.capture.releasePointerCapture(d.pointer);
    return d;
}
root.addEventListener('pointerdown',e=>{
    const target=e.target.closest('[data-todo-grab],[data-resize]');
    if(!target||view!=='todo'||busy||todoDrag||e.button!==0||e.isPrimary===false)return;
    const card=target.closest('[data-todo-card]'),id=Number(card?.dataset.todoCard),entry=todoEntry(),task=data.tasks.find(t=>t.id===id),slot=entry?.slots?.find(s=>s.task_id===id);
    const track=root.querySelector('.todo-day-track'),sc=root.querySelector('.daily-scroll');
    if(!task||!entry?.task_ids.includes(id)||!track||!sc)return;
    const kind=target.dataset.resize||(slot?'move':'new');
    const grab=kind==='move'?Math.max(0,Math.min(slot.end-slot.start,todoMinute(track,e.clientY)-slot.start)):kind==='new'?0:0;
    todoDrag={id,task,slot,slots:entry.slots||[],kind,grab,track,sc,card,capture:target,pointer:e.pointerId,x:e.clientX,y:e.clientY,originX:e.clientX,originY:e.clientY,moved:false,plan:selected,date:todoDate};
    target.setPointerCapture(e.pointerId);
});
root.addEventListener('pointermove',e=>{
    const d=todoDrag;if(!d||d.pointer!==e.pointerId)return;
    if(!d.moved&&Math.hypot(e.clientX-d.originX,e.clientY-d.originY)<4)return;
    if(!d.moved){
        d.moved=true;d.card.classList.add('todo-drag-source');
        d.preview=document.createElement('div');d.preview.className='todo-drop-preview';d.track.append(d.preview);
        d.ghost=document.createElement('div');d.ghost.className='todo-floating-card';d.ghost.textContent=d.task.name;document.body.append(d.ghost);
        d.frame=requestAnimationFrame(scrollTodoDrag);
    }
    e.preventDefault();updateTodoDrag(d,e.clientX,e.clientY);
});
root.addEventListener('pointercancel',e=>{if(todoDrag?.pointer===e.pointerId)endTodoDrag();});
root.addEventListener('lostpointercapture',e=>{if(todoDrag?.pointer===e.pointerId)endTodoDrag();});
root.addEventListener('pointerup',async e=>{
    const d=todoDrag;if(!d||d.pointer!==e.pointerId)return;
    if(d.moved)updateTodoDrag(d,e.clientX,e.clientY);
    endTodoDrag();if(!d.moved)return;
    suppressClick=true;setTimeout(()=>suppressClick=false,250);
    if(busy||view!=='todo'||d.plan!==selected||d.date!==todoDate)return;
    const tray=root.querySelector('.todo-tray')?.getBoundingClientRect();
    if(d.kind==='move'&&tray&&e.clientX>=tray.left&&e.clientX<=tray.right&&e.clientY>=tray.top&&e.clientY<=tray.bottom){
        try{busy=true;await saveTodoSlot(d.id,null,null,d.slot);}catch(err){announce(err.message,true);}finally{busy=false;}return;
    }
    if(!d.valid){if(d.inside||d.kind==='start'||d.kind==='end')announce('Créneau indisponible ou durée invalide.',true);return;}
    const {start,end}=d.bounds;if(d.slot?.start===start&&d.slot?.end===end)return;
    try{busy=true;await saveTodoSlot(d.id,start,end,d.slot);}
    catch(err){announce(err.message,true);}
    finally{busy=false;}
});

refresh().catch(err=>{root.innerHTML=`<div class="fatal"><h1>Impossible de charger SOL Planning</h1><p>${esc(err.message)}</p><a href="/web" target="_top">Retour à Odoo</a></div>`;});
