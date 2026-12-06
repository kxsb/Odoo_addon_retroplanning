"""Read-only overlay; never elevate calendar access or duplicate events."""
from datetime import datetime, time, timedelta
from odoo import fields
from odoo.osv import expression

LIMIT = 1500


def calendar_payload(env, plan):
    users = plan.calendar_user_ids.filtered(lambda u: u.active and not u.share)
    if not users:
        return {'events': [], 'truncated': False}
    # Broad UTC bounds cover local days and all-day event date conventions.
    start = datetime.combine(plan.date_start, time.min) - timedelta(days=1)
    stop = datetime.combine(plan.date_end + timedelta(days=2), time.min)
    domain = expression.AND([
        [('start', '<', fields.Datetime.to_string(stop)),
         ('stop', '>=', fields.Datetime.to_string(start))],
        ['|', ('user_id', 'in', users.ids), ('partner_ids', 'in', users.partner_id.ids)],
    ])
    # Native access rules and native calendar read masking remain in force.
    # Additional fail-closed policy: only explicit public/internal events or
    # the current user's own/invited events expose their titles.
    event_model = env['calendar.event']
    columns = [
        'name', 'start', 'stop', 'allday', 'start_date', 'stop_date',
        'privacy', 'user_id', 'partner_ids', 'recurrence_id',
    ]
    singles = event_model.search_read(
        expression.AND([domain, [('recurrence_id', '=', False)]]),
        columns, limit=LIMIT + 1, order='start, id')
    recurring_limit = 5000
    recurring = event_model.search_read(
        expression.AND([domain, [('recurrence_id', '!=', False)]]),
        columns, limit=recurring_limit + 1, order='start, id')
    truncated = len(singles) > LIMIT or len(recurring) > recurring_limit
    rows = [(r, False) for r in singles[:LIMIT]] + [
        (r, True) for r in recurring[:recurring_limit]]
    result = []
    series = {}
    selected_users = {u.id: (u.partner_id.id, u.name) for u in users}
    viewer = env.user
    today = fields.Date.context_today(viewer)
    for row, is_recurring in rows:
        owner = row.get('user_id') or [False]
        invited = viewer.partner_id.id in (row.get('partner_ids') or [])
        own = owner[0] == viewer.id or invited
        privacy = row.get('privacy')
        if not own and privacy == 'private':
            continue
        visible = own or privacy == 'public' or (privacy == 'confidential' and viewer.has_group('base.group_user'))
        if not row.get('start') or not row.get('stop'):
            continue
        if row.get('allday') and row.get('start_date') and row.get('stop_date'):
            first = fields.Date.to_date(row['start_date'])
            last = fields.Date.to_date(row['stop_date'])
            when = first.strftime('%d/%m/%Y') + (' — ' + last.strftime('%d/%m/%Y') if first != last else '') + ' · Toute la journée'
        else:
            a = fields.Datetime.context_timestamp(viewer, fields.Datetime.to_datetime(row['start']))
            b = fields.Datetime.context_timestamp(viewer, fields.Datetime.to_datetime(row['stop']))
            first, last = a.date(), b.date()
            if b > a and b.time() == time.min:
                last -= timedelta(days=1)
            last = max(first, last)
            when = a.strftime('%d/%m/%Y %H:%M') + ' — ' + b.strftime('%d/%m/%Y %H:%M')
        if first > plan.date_end or last < plan.date_start:
            continue
        # Do not expose identifiers, participants, descriptions or locations.
        title = str(row.get('name') or 'Rendez-vous')[:200] if visible else 'Créneau occupé'
        linked = [name for uid, (pid, name) in selected_users.items()
                  if uid == owner[0] or pid in (row.get('partner_ids') or [])] if visible else []
        if linked:
            when += ' · ' + ', '.join(linked)
        item = {'date_start': str(first), 'date_end': str(last),
                'title': title, 'when': when}
        if not is_recurring:
            result.append(item)
            continue
        recurrence = row.get('recurrence_id')
        key = recurrence[0] if isinstance(recurrence, (list, tuple)) and recurrence else recurrence
        if not isinstance(key, int) or not key:
            truncated = True
            continue
        rank = (0, first.toordinal()) if first >= today else (1, -first.toordinal())
        if key not in series or rank < series[key][0]:
            item['when'] += ' · Série récurrente (une seule date affichée)'
            series[key] = (rank, item)
    result.extend(item for rank, item in series.values())
    result.sort(key=lambda item: item['date_start'])
    return {'events': result[:LIMIT], 'truncated': truncated or len(result) > LIMIT}
