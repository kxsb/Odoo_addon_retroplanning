// Quarter-hour planner. All values are minutes from local midnight.
export const STEP = 15, MIN_DURATION = 15, MAX_DURATION = 480, DAY_MIN = 1440, DEFAULT_DURATION = 60;
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
export const snap = n => Math.round(n / STEP) * STEP;
export const clock = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
export function readClock(value) {
    if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value.trim())) return null;
    const [h,m] = value.trim().split(':').map(Number);
    return h <= 24 && m < 60 && (h < 24 || m === 0) ? h*60+m : null;
}
export function validBounds(start,end) {
    return Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= DAY_MIN && end-start >= MIN_DURATION && end-start <= MAX_DURATION;
}
export function overlaps(slots,id,start,end) {
    return slots.some(s => s.task_id !== id && s.start < end && start < s.end);
}
export function proposed(kind,original,minute,grab=0) {
    if (kind === 'new') {
        const start = clamp(snap(minute - grab),0,DAY_MIN-MIN_DURATION);
        return {start,end:Math.min(DAY_MIN,start+DEFAULT_DURATION)};
    }
    const {start,end}=original;
    if (kind === 'move') {
        const duration=end-start;
        const s=clamp(snap(minute-grab),0,DAY_MIN-duration);
        return {start:s,end:s+duration};
    }
    if (kind === 'start') return {start:clamp(snap(minute),Math.max(0,end-MAX_DURATION),end-MIN_DURATION),end};
    return {start,end:clamp(snap(minute),start+MIN_DURATION,Math.min(DAY_MIN,start+MAX_DURATION))};
}
