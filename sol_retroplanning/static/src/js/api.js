const base = '/sol/retroplanning/api';
async function parse(response) {
    if (!(response.headers.get('content-type') || '').includes('application/json')) {
        throw new Error('Réponse Odoo inattendue. Vérifiez la session ou la mise à jour du module.');
    }
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || `Erreur HTTP ${response.status}`);
    return data;
}
export function load(planId) {
    return fetch(`${base}/state${planId ? '?plan_id=' + encodeURIComponent(planId) : ''}`, {credentials:'same-origin', cache:'no-store'}).then(parse);
}
export function loadAgenda(planId) {
    return fetch(`${base}/agenda?plan_id=${encodeURIComponent(planId)}`, {credentials:'same-origin', cache:'no-store'}).then(parse);
}
export function mutate(data, csrf) {
    return fetch(`${base}/mutate`, {method:'POST', credentials:'same-origin', body:new URLSearchParams({csrf_token:csrf, payload:JSON.stringify(data)})}).then(parse);
}

export function loadDay(planId, date) {
    return fetch(`${base}/day?plan_id=${encodeURIComponent(planId)}&date=${encodeURIComponent(date)}`, {credentials:'same-origin', cache:'no-store'}).then(parse);
}
