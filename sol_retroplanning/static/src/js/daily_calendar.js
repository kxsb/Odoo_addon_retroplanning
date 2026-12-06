// Allocate overlapping appointments to columns within each connected group.
export function calendarLanes(events) {
    const ordered = [...events].sort((a,b)=>a.start-b.start||a.end-b.end||a.id-b.id);
    const output=[];let group=[], ends=[], groupEnd=-1;
    function flush(){for(const item of group)output.push({...item,columns:ends.length});group=[];ends=[];groupEnd=-1;}
    for(const event of ordered){
        if(event.start>=groupEnd)flush();
        let col=ends.findIndex(end=>end<=event.start);
        if(col<0)col=ends.length;
        ends[col]=event.end;groupEnd=Math.max(groupEnd,event.end);
        group.push({...event,column:col});
    }
    flush();return output;
}
export function calendarConflicts(events,slots){
    return slots.filter(s=>!s.published&&events.some(e=>e.busy&&e.start<s.end&&s.start<e.end));
}
