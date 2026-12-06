export const labels = {unplanned:'À planifier', upcoming:'À venir', active:'En cours', late:'En retard', done:'Terminé'};
export const priority = {low:'Bas',medium:'Moyen',high:'Haut','':'—'};
export function index(data) {
    const children = new Map(), roots = new Map();
    for (const t of data.tasks) {
        const map = t.parent_id ? children : roots;
        const key = t.parent_id || t.axis_id;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(t);
    }
    const status = new Map();
    function get(t) {
        if (status.has(t.id)) return status.get(t.id);
        const kids = children.get(t.id) || [];
        let s = t.done || (kids.length && kids.every(k => get(k)==='done')) ? 'done' : !t.date_start ? 'unplanned' : t.date_start>data.today ? 'upcoming' : t.date_end && t.date_end<data.today ? 'late' : 'active';
        status.set(t.id,s); return s;
    }
    data.tasks.forEach(get);
    return {children,roots,status};
}
export function visibleRows(data, ix, collapsed, search, filter) {
    const term = search.trim().toLocaleLowerCase('fr');
    const matches = t => (!term || `${t.name} ${t.comment}`.toLocaleLowerCase('fr').includes(term)) && (filter==='all' || ix.status.get(t.id)===filter);
    const filtered = !!term || filter!=='all';
    const rows = [];
    for (const a of data.axes) {
        const roots = ix.roots.get(a.id) || [];
        const groups = roots.map(t=>({t, kids:ix.children.get(t.id)||[]})).filter(({t,kids})=>!filtered||matches(t)||kids.some(matches));
        if(filtered && !groups.length && !(term && a.name.toLocaleLowerCase('fr').includes(term) && filter==='all')) continue;
        rows.push({kind:'axis',a,count:roots.length});
        if(collapsed.has('a'+a.id)) continue;
        for (const {t,kids} of groups) {
            rows.push({kind:'task',a,t,count:kids.length});
            if(collapsed.has('t'+t.id)) continue;
            for (const k of kids) if(!filtered||matches(t)||matches(k)) rows.push({kind:'child',a,t:k,count:0});
        }
        if (!roots.length && !filtered) rows.push({kind:'empty',a});
    }
    return rows;
}

// Excel-style outline depth: retain parent rows, collapse descendants.
export function outlineAtDepth(data, ix, depth) {
    const keys=new Set();
    for(const a of data.axes){
        if(depth<=1)keys.add('a'+a.id);
        if(depth<=2)for(const t of ix.roots.get(a.id)||[])if((ix.children.get(t.id)||[]).length)keys.add('t'+t.id);
    }
    return keys;
}
