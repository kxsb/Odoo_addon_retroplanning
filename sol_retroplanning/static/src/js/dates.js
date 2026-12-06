export const DAY = 86400000;
export const day = value => Date.parse(value + 'T00:00:00Z');
export const iso = time => new Date(time).toISOString().slice(0,10);
export const fmt = (value, options={day:'numeric', month:'short', year:'numeric'}) => value ? new Intl.DateTimeFormat('fr-FR',{...options,timeZone:'UTC'}).format(new Date(day(value))) : '—';
export const monday = time => time - ((new Date(time).getUTCDay()+6)%7)*DAY;
export function monthStart(time) { const d = new Date(time); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
export function nextMonth(time) { const d = new Date(time); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+1, 1); }
