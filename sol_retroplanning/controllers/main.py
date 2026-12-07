import json
from datetime import date

from odoo import fields, http
from odoo.exceptions import UserError, ValidationError, AccessError
from odoo.http import request
from .agenda import calendar_payload
from .daily import daily_payload
from odoo.http import content_disposition
from lxml.etree import XMLSyntaxError
from .xlsx_io import MAX_FILE as MAX_XLSX_FILE
from .xlsx_dynamic import parse_any, export_dynamic
from ..resource_utils import clean_resources, decode_resources

COLORS = ('teal', 'blue', 'violet', 'amber', 'rose', 'slate')


def clean_text(value, label, limit=500):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        raise ValidationError(f'{label} : texte obligatoire (maximum {limit} caractères).')
    return value.strip()


def as_date(value):
    if not value:
        return False
    try:
        if not isinstance(value, str) or len(value) != 10:
            raise ValueError()
        return date.fromisoformat(value)
    except ValueError:
        raise ValidationError('Date invalide.')


def next_sequence(records):
    return max(records.mapped('sequence'), default=0) + 10


def reordered_ids(current, expected, source, target, side):
    """Return a permutation of the exact sibling set, never change hierarchy."""
    if (not isinstance(expected, list) or any(type(i) is not int or i <= 0 for i in expected)
            or type(source) is not int or type(target) is not int
            or side not in ('before', 'after') or expected != current
            or source not in current or target not in current or source == target):
        raise ValidationError('Déplacement invalide ou liste modifiée ailleurs. Actualisez le plan d’action.')
    result = [i for i in current if i != source]
    result.insert(result.index(target) + (side == 'after'), source)
    return result


class SolRetroplanningController(http.Controller):
    def _allowed(self):
        user = request.env.user
        return user.has_group('base.group_system') or user.has_group('sol_retroplanning.group_retroplanning_manager')

    def _json(self, data, status=200):
        return request.make_json_response(data, status=status, headers=[('Cache-Control', 'no-store')])

    def _record(self, model, ident):
        if type(ident) is not int or ident <= 0:
            raise ValidationError('Identifiant invalide.')
        rec = request.env[model].search([('id', '=', ident)], limit=1)
        if not rec:
            raise ValidationError('Enregistrement introuvable.')
        return rec

    @http.route('/sol/retroplanning', type='http', auth='user', methods=['GET'])
    def retroplanning(self, **kw):
        if not self._allowed():
            return request.not_found()
        response = request.render('sol_retroplanning.app_template', {'csrf_token': request.csrf_token()})
        response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Frame-Options'] = 'SAMEORIGIN'
        return response

    @http.route('/sol/retroplanning/api/state', type='http', auth='user', methods=['GET'])
    def state(self, plan_id=None, **kw):
        if not self._allowed():
            return self._json({'error': 'Accès interdit.'}, 403)
        env = request.env
        plans = env['sol.retroplanning.plan'].search([])
        result = {'plans': [{'id': p.id, 'name': p.name, 'date_start': str(p.date_start), 'date_end': str(p.date_end), 'description': p.description or '', 'calendar_user_ids': p.calendar_user_ids.ids} for p in plans], 'today': str(fields.Date.context_today(env.user)), 'user': env.user.name, 'axes': [], 'tasks': [], 'plan_id': False, 'todos': [], 'action_id': env.ref('sol_retroplanning.action_retroplanning_client').id, 'user_id': env.uid}
        result['calendar_users'] = env['res.users'].search_read([('share', '=', False), ('active', '=', True)], ['name'], order='name, id')
        if plan_id is None:
            selected = plans[:1]
        else:
            try:
                selected = plans.filtered(lambda p: p.id == int(plan_id))[:1]
            except (TypeError, ValueError):
                return self._json({'error': 'Rétroplanning invalide.'}, 400)
        if selected:
            result['plan_id'] = selected.id
            axes = env['sol.retroplanning.axis'].search([('plan_id', '=', selected.id)])
            tasks = env['sol.retroplanning.activity'].search([('axis_id', 'in', axes.ids)])
            result['axes'] = [{'id': a.id, 'name': a.name, 'color': a.color, 'sequence': a.sequence, 'resources': a.resources or []} for a in axes]
            result['tasks'] = [{'id': t.id, 'axis_id': t.axis_id.id, 'parent_id': t.parent_id.id or None, 'name': t.name, 'sequence': t.sequence, 'date_start': str(t.date_start) if t.date_start else '', 'date_end': str(t.date_end) if t.date_end else '', 'priority': t.priority or '', 'done': t.done, 'comment': t.comment or '', 'resources': t.resources or []} for t in tasks]
            result['timezone'] = env.user.tz or 'UTC'
        return self._json(result)

    @http.route('/sol/retroplanning/api/agenda', type='http', auth='user', methods=['GET'])
    def agenda(self, plan_id=None, **kw):
        if not self._allowed():
            return self._json({'error': 'Accès interdit.'}, 403)
        try:
            plan = self._record('sol.retroplanning.plan', int(plan_id or 0))
            return self._json(calendar_payload(request.env, plan))
        except AccessError:
            return self._json({'error': 'Accès à cet agenda interdit.'}, 403)
        except (UserError, ValueError, TypeError) as exc:
            return self._json({'error': str(exc)}, 400)

    @http.route('/sol/retroplanning/api/day', type='http', auth='user', methods=['GET'])
    def personal_day(self, plan_id=None, date=None, **kw):
        if not self._allowed():
            return self._json({'error': 'Accès interdit.'}, 403)
        try:
            plan = self._record('sol.retroplanning.plan', int(plan_id or 0))
            when = as_date(date)
            if not when or not 1900 <= when.year <= 2200:
                raise ValidationError('Date invalide.')
            return self._json(daily_payload(request.env, plan, when))
        except AccessError:
            return self._json({'error': 'Accès à cette journée interdit.'}, 403)
        except (UserError, ValueError, TypeError) as exc:
            return self._json({'error': str(exc)}, 400)

    def _xlsx_read(self):
        uploaded = request.httprequest.files.get('xlsx')
        if uploaded is None or not uploaded.filename or not uploaded.filename.lower().endswith('.xlsx'):
            raise ValidationError('Sélectionnez un fichier .xlsx.')
        return parse_any(uploaded.read(MAX_XLSX_FILE + 1))

    @http.route('/sol/retroplanning/api/xlsx/preview', type='http', auth='user', methods=['POST'], csrf=True)
    def xlsx_preview(self, **kw):
        if not self._allowed():
            return self._json({'error': 'Accès interdit.'}, 403)
        try:
            parsed = self._xlsx_read()
            return self._json({k: v for k, v in parsed.items() if k != 'axes'} | {'axis_count': len(parsed['axes'])})
        except AccessError:
            return self._json({'error': 'Accès interdit.'}, 403)
        except (UserError, ValueError, TypeError, XMLSyntaxError) as exc:
            return self._json({'error': str(exc)}, 400)

    @http.route('/sol/retroplanning/api/xlsx/import', type='http', auth='user', methods=['POST'], csrf=True)
    def xlsx_import(self, **kw):
        if not self._allowed():
            return self._json({'error': 'Accès interdit.'}, 403)
        try:
            # Always re-parse the uploaded file. The preview does not authorize creation.
            parsed = self._xlsx_read()
            form = request.httprequest.form
            name = clean_text(form.get('name'), 'Intitulé', 200)
            start, end = as_date(form.get('date_start')), as_date(form.get('date_end'))
            desc = form.get('description', '')
            if not start or not end or end < start or (end - start).days > 3660:
                raise ValidationError('Période du rétroplanning invalide.')
            if len(desc) > 20000:
                raise ValidationError('Description trop longue.')
            ids = [int(x) for x in form.getlist('calendar_user_ids')]
            if len(ids) > 200 or any(i <= 0 for i in ids):
                raise ValidationError('Sélection des agendas invalide.')
            env = request.env
            users = env['res.users'].search([('id', 'in', ids), ('share', '=', False), ('active', '=', True)])
            if set(ids) != set(users.ids):
                raise ValidationError('Utilisateur indisponible.')
            with env.cr.savepoint():
                plan = env['sol.retroplanning.plan'].create({'name': name, 'date_start': start, 'date_end': end, 'description': desc, 'calendar_user_ids': [(6, 0, users.ids)]})
                Task = env['sol.retroplanning.activity']
                def vals(t, axis, parent, seq):
                    return {k:t[k] for k in ('name','date_start','date_end','priority','done','comment')} | {'axis_id':axis.id,'parent_id':parent,'sequence':seq, 'resources':clean_resources(t.get('resources'))}
                for i, a in enumerate(parsed['axes'], 1):
                    axis = env['sol.retroplanning.axis'].create({'name': a['name'], 'plan_id': plan.id, 'color': a['color'], 'sequence': i*10, 'resources':clean_resources(a.get('resources'))})
                    for j, t in enumerate(a['activities'], 1):
                        parent = Task.create(vals(t, axis, False, j*10))
                        children = [vals(c, axis, parent.id, k*10) for k,c in enumerate(t['children'], 1)]
                        if children:
                            Task.create(children)
            return self._json({'ok': True, 'plan_id': plan.id, 'axis_count': len(parsed['axes']), 'activity_count': parsed['activity_count'], 'child_count': parsed['child_count']})
        except AccessError:
            return self._json({'error': 'Accès interdit.'}, 403)
        except (UserError, ValueError, TypeError, XMLSyntaxError) as exc:
            return self._json({'error': str(exc)}, 400)

    @http.route('/sol/retroplanning/api/xlsx/export', type='http', auth='user', methods=['GET'])
    def xlsx_export(self, plan_id=None, mode='complete', **kw):
        if not self._allowed():
            return self._json({'error': 'Accès interdit.'}, 403)
        try:
            env = request.env
            plan = self._record('sol.retroplanning.plan', int(plan_id or 0))
            axes = env['sol.retroplanning.axis'].search([('plan_id', '=', plan.id)], order='sequence,id')
            tasks = env['sol.retroplanning.activity'].search([('axis_id', 'in', axes.ids)], order='sequence,id')
            def task_data(t):
                return {'name':t.name, 'date_start':str(t.date_start) if t.date_start else '', 'date_end':str(t.date_end) if t.date_end else '', 'priority':t.priority or '', 'done':t.done, 'comment':t.comment or '', 'resources':t.resources or []}
            roots, children = {}, {}
            for t in tasks:
                if t.parent_id:
                    children.setdefault(t.parent_id.id, []).append(t)
                else:
                    roots.setdefault(t.axis_id.id, []).append(t)
            rows, seen = [], set()
            for axis in axes:
                a = {'name':axis.name,'color':axis.color,'activities':[], 'resources':axis.resources or []}
                for t in roots.get(axis.id, []):
                    kids = children.get(t.id, [])
                    if any(c.axis_id.id != axis.id for c in kids):
                        raise ValidationError('Hiérarchie incohérente : export annulé sans troncature.')
                    a['activities'].append(task_data(t) | {'children':[task_data(c) for c in kids]})
                    seen.add(t.id)
                    seen.update(c.id for c in kids)
                rows.append(a)
            if seen != set(tasks.ids):
                raise ValidationError('Hiérarchie incohérente : export annulé sans troncature.')
            data = {'name': plan.name, 'date_start': str(plan.date_start), 'date_end': str(plan.date_end), 'description': plan.description or '', 'axes': rows}
            content = export_dynamic(data, mode)
            filename = plan.name + (' - Plan d’action.xlsx' if mode == 'simple' else ' - Rétroplanning.xlsx')
            return request.make_response(content, headers=[('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),('Content-Disposition',content_disposition(filename)),('Cache-Control','no-store'),('X-Content-Type-Options','nosniff')])
        except AccessError:
            return self._json({'error': 'Accès interdit.'}, 403)
        except (UserError, ValueError, TypeError, XMLSyntaxError) as exc:
            return self._json({'error': str(exc)}, 400)

    @http.route('/sol/retroplanning/api/mutate', type='http', auth='user', methods=['POST'], csrf=True)
    def mutate(self, payload='', **kw):
        if not self._allowed():
            return self._json({'error': 'Accès interdit.'}, 403)
        try:
            if len(payload) > 150000:
                raise ValidationError('Requête trop volumineuse.')
            data = json.loads(payload)
            if not isinstance(data, dict):
                raise ValidationError('Requête invalide.')
            action = data.get('action')
            if len(payload) > 40000 and action not in ('save_axis', 'save_task'):
                raise ValidationError('Requête trop volumineuse.')
            extra = {}
            with request.env.cr.savepoint():
                env = request.env
                if action == 'delete_plan':
                    if data.get('confirmed') is not True:
                        raise ValidationError('Confirmation de suppression obligatoire.')
                    plan = self._record('sol.retroplanning.plan', data.get('id'))
                    # Respect existing ACLs and record rules. Existing cascade FKs
                    # remove axes, activities, To-dos and slots, not calendar.event.
                    plan.unlink()
                    plan_id = False
                elif action == 'save_plan':
                    desc = data.get('description', '')
                    if not isinstance(desc, str) or len(desc) > 20000:
                        raise ValidationError('Description invalide.')
                    vals = {'name': clean_text(data.get('name'), 'Intitulé', 200), 'date_start': as_date(data.get('date_start')), 'date_end': as_date(data.get('date_end')), 'description': desc}
                    if not vals['date_start'] or not vals['date_end']:
                        raise ValidationError('Les deux dates du rétroplanning sont obligatoires.')
                    if 'calendar_user_ids' in data:
                        ids = data['calendar_user_ids']
                        if not isinstance(ids, list) or len(ids) > 200 or any(type(i) is not int or i <= 0 for i in ids):
                            raise ValidationError('Sélection des agendas invalide.')
                        users = env['res.users'].search([('id', 'in', ids), ('share', '=', False), ('active', '=', True)])
                        if set(users.ids) != set(ids):
                            raise ValidationError('Utilisateur indisponible.')
                        vals['calendar_user_ids'] = [(6, 0, users.ids)]
                    if data.get('id'):
                        plan = self._record('sol.retroplanning.plan', data['id'])
                        plan.write(vals)
                    else:
                        plan = env['sol.retroplanning.plan'].create(vals)
                    plan_id = plan.id
                elif action == 'save_axis':
                    color = data.get('color')
                    if color not in COLORS:
                        raise ValidationError('Couleur invalide.')
                    vals = {'name': clean_text(data.get('name'), 'Axe'), 'color': color}
                    if 'resources' in data:
                        vals['resources'] = decode_resources(data['resources'])
                    if data.get('id'):
                        axis = self._record('sol.retroplanning.axis', data['id'])
                        axis.write(vals)
                        plan = axis.plan_id
                    else:
                        plan = self._record('sol.retroplanning.plan', data.get('plan_id'))
                        vals.update(plan_id=plan.id, sequence=next_sequence(plan.axis_ids))
                        env['sol.retroplanning.axis'].create(vals)
                    plan_id = plan.id
                elif action in ('todo_schedule', 'todo_publish', 'todo_detach', 'todo_transfer', 'todo_reset', 'todo_clear', 'todo_detach_day', 'todo_delete_day_events'):
                    plan = self._record('sol.retroplanning.plan', data.get('plan_id'))
                    when = as_date(data.get('date'))
                    todo = env['sol.retroplanning.todo'].search([('plan_id', '=', plan.id), ('user_id', '=', env.uid), ('date', '=', when)], limit=1)
                    if not todo:
                        raise ValidationError('To-do introuvable.')
                    # Model owns locking; acquire it before the stale-value check.
                    todo._lock_day()
                    slot_model = env['sol.retroplanning.todo.slot']
                    slots = slot_model.search([('todo_id', '=', todo.id)])
                    existing = {s.task_id.id: s for s in slots}
                    if action in ('todo_reset', 'todo_clear', 'todo_detach_day', 'todo_delete_day_events'):
                        if data.get('confirmed') is not True:
                            raise ValidationError('Confirmation obligatoire.')
                        snapshot = [[s.task_id.id, s.start_min, s.end_min, s.event_id.id or None] for s in slots]
                        if (sorted(snapshot, key=lambda x: x[0]) != data.get('snapshot')
                                or sorted(todo.task_ids.ids) != data.get('task_ids')):
                            raise ValidationError('La journée a changé. Actualisez avant de réessayer.')
                        for slot in slots:
                            if slot.event_id:
                                slot._detach(delete_event=action == 'todo_delete_day_events')
                        if action in ('todo_reset', 'todo_clear'):
                            slots.unlink()
                        if action == 'todo_clear':
                            todo.write({'task_ids': [(5, 0, 0)], 'done_ids': [(5, 0, 0)]})
                    elif action in ('todo_detach', 'todo_transfer'):
                        slot = existing.get(data.get('id'))
                        if not slot or not slot.event_id or data.get('event_id') != slot.event_id.id or data.get('confirmed') is not True:
                            raise ValidationError('Lien ou confirmation invalide. Actualisez la journée.')
                        if action == 'todo_transfer':
                            slot._transfer(data.get('calendar_user_id'))
                        else:
                            slot._detach(delete_event=data.get('delete_event') is True)
                    elif action == 'todo_schedule':
                        task = self._record('sol.retroplanning.activity', data.get('id'))
                        if task not in todo.task_ids:
                            raise ValidationError('Activité absente de cette To-do.')
                        slot = existing.get(task.id)
                        start, end = data.get('start'), data.get('end')
                        if 'old_start' in data or 'old_end' in data:
                            actual = (slot.start_min, slot.end_min) if slot else (None, None)
                            if actual != (data.get('old_start'), data.get('old_end')):
                                raise ValidationError('Créneau modifié ailleurs. Rechargez la journée avant de réessayer.')
                        if (slot.event_id.id or None if slot else None) != data.get('event_id'):
                            raise ValidationError('Le lien Calendar a changé. Actualisez la journée.')
                        if slot and slot.event_id and data.get('detach_keep') is True:
                            slot._detach(delete_event=False)
                        if start is None and end is None:
                            if slot:
                                if slot.event_id:
                                    if data.get('delete_event') is not True:
                                        raise ValidationError('Confirmez la suppression du rendez-vous lié.')
                                    slot._detach(delete_event=True)
                                slot.unlink()
                        else:
                            if type(start) is not int or type(end) is not int or not 0 <= start < end <= 1440:
                                raise ValidationError('Le début doit précéder la fin, dans la même journée.')
                            vals = {'start_min': start, 'end_min': end}
                            if slot and slot.event_id:
                                slot._move_synced(start, end, data.get('calendar_user_id'))
                            elif slot:
                                slot.write(vals)
                            else:
                                slot_model.create(dict(vals, todo_id=todo.id, task_id=task.id))
                    else:
                        if not slots:
                            raise ValidationError('Planifiez au moins un créneau horaire.')
                        pending = slots.filtered(lambda s: not s.event_id and s.task_id in todo.task_ids)
                        if len(pending) > 96:
                            raise ValidationError('Trop de créneaux à inscrire.')
                        target = plan._todo_calendar_target()
                        if not target:
                            raise ValidationError('Associez exactement un utilisateur interne actif au rétroplanning avant publication.')
                        expected = data.get('calendar_user_id')
                        if type(expected) is not int or expected != target.id:
                            raise ValidationError('L’agenda associé a changé. Actualisez la journée avant publication.')
                        extra['created'] = sum(s._publish(expected_user_id=expected) for s in pending)
                    plan_id = plan.id
                elif action in ('todo_add', 'todo_check', 'todo_remove'):
                    plan = self._record('sol.retroplanning.plan', data.get('plan_id'))
                    when = as_date(data.get('date'))
                    if not when:
                        raise ValidationError('Date obligatoire.')
                    model = env['sol.retroplanning.todo']
                    todo = model.search([('plan_id', '=', plan.id), ('user_id', '=', env.uid), ('date', '=', when)], limit=1)
                    if todo:
                        todo._lock_day()
                    if action == 'todo_add':
                        ids = data.get('ids')
                        if not isinstance(ids, list) or not ids or len(ids) > 1000 or any(type(i) is not int or i <= 0 for i in ids):
                            raise ValidationError('Sélection invalide.')
                        tasks = env['sol.retroplanning.activity'].search([('id', 'in', ids), ('plan_id', '=', plan.id)])
                        if set(tasks.ids) != set(ids):
                            raise ValidationError('Activités invalides.')
                        vals = {'task_ids': [(4, i) for i in tasks.ids]}
                        if todo:
                            todo.write(vals)
                        else:
                            model.create(dict(vals, plan_id=plan.id, user_id=env.uid, date=when))
                    else:
                        task = self._record('sol.retroplanning.activity', data.get('id'))
                        if not todo or task not in todo.task_ids:
                            raise ValidationError('Activité absente de la liste.')
                        if action == 'todo_remove':
                            slot = env['sol.retroplanning.todo.slot'].search([('todo_id', '=', todo.id), ('task_id', '=', task.id)], limit=1)
                            if slot.event_id:
                                raise ValidationError('Ce rendez-vous est inscrit dans Calendar. Supprimez-le d’abord dans Calendar si vous souhaitez retirer cette tâche.')
                            slot.unlink()
                            todo.write({'done_ids': [(3, task.id)], 'task_ids': [(3, task.id)]})
                        else:
                            if type(data.get('checked')) is not bool:
                                raise ValidationError('Valeur invalide.')
                            todo.write({'done_ids': [(4 if data['checked'] else 3, task.id)]})
                    plan_id = plan.id
                elif action == 'reorder_outline':
                    plan = self._record('sol.retroplanning.plan', data.get('plan_id'))
                    kind = data.get('kind')
                    source, target = data.get('id'), data.get('target_id')
                    # Serialize reorder requests for the same plan. No SQL writes.
                    plan.check_access('read')
                    env.cr.execute('SELECT id FROM sol_retroplanning_plan WHERE id = %s FOR UPDATE', (plan.id,))
                    if kind == 'axis':
                        model = env['sol.retroplanning.axis']
                        domain = [('plan_id', '=', plan.id)]
                    elif kind in ('task', 'child'):
                        model = env['sol.retroplanning.activity']
                        task = self._record('sol.retroplanning.activity', source)
                        if task.plan_id != plan or bool(task.parent_id) != (kind == 'child'):
                            raise ValidationError('Activité hors du groupe autorisé.')
                        domain = [('axis_id', '=', task.axis_id.id), ('parent_id', '=', task.parent_id.id or False)]
                    else:
                        raise ValidationError('Type de déplacement invalide.')
                    siblings = model.search(domain, order='sequence,id')
                    siblings.check_access('write')
                    ordered = reordered_ids(siblings.ids, data.get('expected'), source, target, data.get('side'))
                    # Only sequence is changed; all IDs, parents, dates and links remain intact.
                    for pos, record_id in enumerate(ordered, 1):
                        rec = model.browse(record_id)
                        if rec.sequence != pos * 10:
                            rec.write({'sequence': pos * 10})
                    plan_id = plan.id
                elif action in ('move_task', 'resize_task'):
                    task = self._record('sol.retroplanning.activity', data.get('id'))
                    # Serialize calendar moves and reject stale edits.
                    env.cr.execute('SELECT id FROM sol_retroplanning_activity WHERE id = %s FOR UPDATE', (task.id,))
                    task.invalidate_recordset(['date_start', 'date_end'])
                    if task.date_start != as_date(data.get('old_start')) or task.date_end != as_date(data.get('old_end')):
                        raise ValidationError('Les dates ont changé. Actualisez le planning.')
                    start, end = as_date(data.get('date_start')), as_date(data.get('date_end'))
                    if action == 'resize_task':
                        edge = data.get('edge')
                        if task.plan_id.id != data.get('plan_id'):
                            raise ValidationError('Rétroplanning invalide.')
                        if not start or not end or not task.date_start or not task.date_end or end < start:
                            raise ValidationError('Durée invalide.')
                        if edge == 'start' and end == task.date_end:
                            task.write({'date_start': start})
                        elif edge == 'end' and start == task.date_start:
                            task.write({'date_end': end})
                        else:
                            raise ValidationError('Redimensionnement invalide.')
                    else:
                        if not start or not task.date_start or bool(end) != bool(task.date_end) or (end and end-start != task.date_end-task.date_start):
                            raise ValidationError('Déplacement invalide : la durée doit rester identique.')
                        task.write({'date_start': start, 'date_end': end})
                    plan_id = task.plan_id.id
                elif action == 'save_task':
                    priority = data.get('priority') or False
                    if priority not in (False, 'low', 'medium', 'high') or type(data.get('done')) is not bool:
                        raise ValidationError('Priorité ou clôture invalide.')
                    comment = data.get('comment', '')
                    if not isinstance(comment, str) or len(comment) > 20000:
                        raise ValidationError('Commentaire invalide.')
                    vals = {'name': clean_text(data.get('name'), 'Activité'), 'date_start': as_date(data.get('date_start')), 'date_end': as_date(data.get('date_end')), 'priority': priority, 'done': data['done'], 'comment': comment}
                    if 'resources' in data:
                        vals['resources'] = decode_resources(data['resources'])
                    if data.get('id'):
                        task = self._record('sol.retroplanning.activity', data['id'])
                        task.write(vals)
                        axis = task.axis_id
                    else:
                        axis = self._record('sol.retroplanning.axis', data.get('axis_id'))
                        parent = self._record('sol.retroplanning.activity', data['parent_id']) if data.get('parent_id') else env['sol.retroplanning.activity']
                        if parent and (parent.axis_id != axis or parent.parent_id):
                            raise ValidationError('Activité parente invalide.')
                        siblings = parent.child_ids if parent else axis.activity_ids.filtered(lambda t: not t.parent_id)
                        vals.update(axis_id=axis.id, parent_id=parent.id or False, sequence=next_sequence(siblings))
                        env['sol.retroplanning.activity'].create(vals)
                    plan_id = axis.plan_id.id
                else:
                    raise ValidationError('Action inconnue.')
            return self._json({'ok': True, 'plan_id': plan_id, **extra})
        except AccessError:
            return self._json({'error': 'Accès interdit.'}, 403)
        except (UserError, ValueError, TypeError) as exc:
            return self._json({'error': str(exc)}, 400)
