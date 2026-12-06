"""Day data for the explicitly assigned calendar; respect viewer access rules."""
from datetime import datetime, time, timedelta
import pytz
from odoo import fields
from odoo.exceptions import AccessError
from odoo.osv import expression

LIMIT = 500


def project_event(row, when, zone):
    if row.get('allday'):
        first = fields.Date.to_date(row.get('start_date'))
        last = fields.Date.to_date(row.get('stop_date'))
        if not first or not last or not first <= when <= last:
            return None
        start, end = 0, 1440
    else:
        a, b = (fields.Datetime.to_datetime(row.get(k)) for k in ('start', 'stop'))
        if not a or not b or b <= a:
            return None
        a, b = (pytz.UTC.localize(d).astimezone(zone) for d in (a, b))
        if a.date() > when or b.date() < when or (b.date() == when and b.time() == time.min):
            return None
        start = 0 if a.date() < when else a.hour * 60 + a.minute
        end = 1440 if b.date() > when else min(1440, b.hour * 60 + b.minute + bool(b.second or b.microsecond))
        # The wall-clock grid has 24 hours, including on DST transition days.
        end = min(1440, max(start + 1, end))
    return {'id': row['id'], 'title': str(row.get('name') or 'Rendez-vous')[:200],
            'start': start, 'end': end, 'allday': bool(row.get('allday')),
            'busy': row.get('show_as') != 'free'}


def personal_events(env, when, user):
    # The grid uses the viewer's time zone, like existing To-do slots.
    viewer = env.user
    zone = pytz.timezone(viewer.tz or 'UTC')
    # Broad UTC bounds include all-day conventions; exact filtering is local.
    start = datetime.combine(when - timedelta(days=1), time.min)
    stop = datetime.combine(when + timedelta(days=2), time.min)
    domain = expression.AND([
        [('start', '<', fields.Datetime.to_string(stop)), ('stop', '>=', fields.Datetime.to_string(start))],
        ['|', ('user_id', '=', user.id), ('partner_ids', 'in', [user.partner_id.id])],
    ])
    rows = env['calendar.event'].search_read(domain, ['name', 'start', 'stop', 'allday', 'start_date', 'stop_date', 'show_as',
                                               'privacy', 'user_id', 'partner_ids'],
                                              order='start, id', limit=LIMIT+1)
    events = []
    for row in rows[:LIMIT]:
        # Do not expose another user's private titles, including default privacy.
        owner = row.get('user_id') or [False]
        own = owner[0] == viewer.id or viewer.partner_id.id in (row.get('partner_ids') or [])
        privacy = row.get('privacy')
        visible = own or privacy == 'public' or (privacy == 'confidential' and viewer.has_group('base.group_user'))
        if not visible:
            row = dict(row, name='Créneau occupé' if row.get('show_as') != 'free' else 'Créneau libre')
        event = project_event(row, when, zone)
        if event is not None:
            events.append(event)
    return {'events': events, 'truncated': len(rows) > LIMIT}


def daily_payload(env, plan, when):
    todo = env['sol.retroplanning.todo'].search([('plan_id', '=', plan.id), ('user_id', '=', env.uid), ('date', '=', when)], limit=1)
    slots = env['sol.retroplanning.todo.slot'].search([('todo_id', '=', todo.id)]) if todo else env['sol.retroplanning.todo.slot']
    target = plan._todo_calendar_target()
    entry = {'date': str(when), 'task_ids': todo.task_ids.ids, 'done_ids': todo.done_ids.ids,
             'slots': [{'task_id': s.task_id.id, 'start': s.start_min, 'end': s.end_min,
                        'published': bool(s.event_id), 'event_id': s.event_id.id or None,
                        'sync_state': s._sync_state(target)} for s in slots]} if todo else None
    calendar = {'events': [], 'truncated': False}
    target_info = None
    notice = None
    if target:
        target_info = {'id': target.id, 'name': target.name}
        try:
            with env.cr.savepoint():
                calendar = personal_events(env, when, target)
        except AccessError:
            calendar = {'events': [], 'truncated': False, 'calendar_error': True}
    else:
        notice = 'Associez exactement un utilisateur interne actif dans les paramètres du rétroplanning pour afficher son agenda et y inscrire la To-do.'
    return {'todo': entry, 'calendar_target': target_info, 'calendar_notice': notice, **calendar}
