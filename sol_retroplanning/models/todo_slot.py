from datetime import datetime, time, timedelta
import pytz
from odoo import api, fields, models
from odoo.exceptions import AccessError, ValidationError


class RetroplanningTodoSlot(models.Model):
    _name = 'sol.retroplanning.todo.slot'
    _description = 'Créneau horaire de To-do'
    _order = 'start_min, id'

    todo_id = fields.Many2one('sol.retroplanning.todo', required=True, ondelete='cascade', index=True)
    user_id = fields.Many2one(related='todo_id.user_id', store=True, index=True)
    task_id = fields.Many2one('sol.retroplanning.activity', required=True, ondelete='cascade', index=True)
    start_min = fields.Integer(required=True)
    end_min = fields.Integer(required=True)
    event_id = fields.Many2one('calendar.event', ondelete='set null', copy=False, readonly=True)
    _sql_constraints = [('one_slot', 'unique(todo_id, task_id)', 'Un seul créneau par activité et par journée.'),
                        ('valid_minutes', 'CHECK(start_min >= 0 AND end_min <= 1440 AND end_min > start_min)', 'Horaires invalides.')]

    @api.constrains('todo_id', 'task_id', 'start_min', 'end_min')
    def _check_slot(self):
        for slot in self:
            if slot.task_id not in slot.todo_id.task_ids or slot.task_id.plan_id != slot.todo_id.plan_id:
                raise ValidationError('Activité absente de cette To-do.')
            if not 0 <= slot.start_min < slot.end_min <= 1440:
                raise ValidationError('Horaires invalides.')
            if not 15 <= slot.end_min - slot.start_min <= 480:
                raise ValidationError('Durée autorisée : de 15 minutes à 8 heures.')

    @api.model_create_multi
    def create(self, vals_list):
        self.check_access('create')
        vals_list = [dict(vals) for vals in vals_list]
        if any(vals.get('event_id') for vals in vals_list):
            raise ValidationError('Seule l’inscription dans Calendar peut associer un rendez-vous.')
        for vals in vals_list:
            vals['event_id'] = False
            if not vals.get('todo_id'):
                raise ValidationError('Une To-do est obligatoire.')
        todos = self.env['sol.retroplanning.todo'].browse(sorted({v['todo_id'] for v in vals_list}))
        todos._lock_day()
        records = super().create(vals_list)
        records._check_slot()
        records._check_overlap()
        for todo in todos:
            todo.write({'date': todo.date})
        return records

    def write(self, vals):
        self.check_access('write')
        if {'event_id', 'todo_id', 'task_id'} & vals.keys():
            raise ValidationError('Association du créneau non modifiable.')
        todos = self.mapped('todo_id')
        todos._lock_day()
        self.invalidate_recordset(['event_id', 'start_min', 'end_min'])
        if {'start_min', 'end_min'} & vals.keys() and any(self.mapped('event_id')):
            raise ValidationError('Créneau inscrit : modifiez le rendez-vous dans Calendar.')
        result = super().write(vals)
        self._check_slot()
        self._check_overlap()
        for todo in todos:
            todo.write({'date': todo.date})
        return result

    def unlink(self):
        self.check_access('unlink')
        todos = self.mapped('todo_id')
        todos._lock_day()
        self.invalidate_recordset(['event_id'])
        if any(self.mapped('event_id')):
            raise ValidationError('Supprimez d’abord le rendez-vous dans Calendar.')
        result = super().unlink()
        for todo in todos:
            todo.write({'date': todo.date})
        return result

    def _check_overlap(self):
        for slot in self:
            if self.search_count([('todo_id', '=', slot.todo_id.id), ('id', '!=', slot.id),
                                  ('start_min', '<', slot.end_min), ('end_min', '>', slot.start_min)], limit=1):
                raise ValidationError('Ce créneau chevauche une autre tâche de cette To-do.')

    def _utc_bounds(self):
        self.ensure_one()
        zone = pytz.timezone(self.env.user.tz or 'UTC')
        base = datetime.combine(self.todo_id.date, time.min)
        try:
            return tuple(zone.localize(base + timedelta(minutes=m), is_dst=None).astimezone(pytz.UTC).replace(tzinfo=None)
                         for m in (self.start_min, self.end_min))
        except (pytz.AmbiguousTimeError, pytz.NonExistentTimeError):
            raise ValidationError('Horaire ambigu lors du changement d’heure. Choisissez un autre créneau.')

    def _publish(self, expected_user_id=None):
        # Only the To-do owner, with ordinary Calendar rights, can publish.
        # The organizer is the explicit planning assignee, not the caller.
        self.ensure_one()
        if self.todo_id.user_id != self.env.user or self.task_id not in self.todo_id.task_ids:
            raise ValidationError('Créneau inaccessible.')
        self.check_access('write')
        self.todo_id._lock_day()
        self.env.cr.execute('SELECT id FROM sol_retroplanning_todo_slot WHERE id = %s FOR UPDATE', (self.id,))
        self.invalidate_recordset(['event_id', 'start_min', 'end_min'])
        if self.event_id:
            return False
        self._check_slot()
        self._check_overlap()
        target = self.todo_id.plan_id._todo_calendar_target()
        if not target:
            raise ValidationError('Associez exactement un utilisateur interne actif au rétroplanning avant publication.')
        if expected_user_id is not None and target.id != expected_user_id:
            raise ValidationError('L’agenda associé a changé. Actualisez la journée avant publication.')
        start, stop = self._utc_bounds()
        event = self.env['calendar.event'].with_context(no_mail_to_attendees=True, mail_create_nosubscribe=True).create({
            'name': self.task_id.name,
            'start': start, 'stop': stop, 'allday': False,
            'user_id': target.id,
            'partner_ids': [(6, 0, [target.partner_id.id])],
            'recurrency': False,
            'show_as': 'busy',
        })
        super(RetroplanningTodoSlot, self).write({'event_id': event.id})
        self.todo_id.write({'date': self.todo_id.date})
        return True

    def _owned_lock(self):
        self.ensure_one()
        self.check_access('write')
        if self.todo_id.user_id != self.env.user:
            raise AccessError('Cette To-do est personnelle.')
        self.todo_id._lock_day()
        self.invalidate_recordset(['event_id', 'start_min', 'end_min'])

    def _sync_state(self, target):
        self.ensure_one()
        if not self.event_id:
            return 'local'
        try:
            event = self.event_id
            event.check_access('read')
            if event.allday or event.recurrency or event.partner_ids != event.user_id.partner_id:
                return 'external'
            if (event.start, event.stop) != self._utc_bounds():
                return 'external'
            if not target or event.user_id != target:
                return 'other'
            return 'synced'
        except (AccessError, ValidationError):
            return 'external'

    def _checked_event(self):
        # Never change an arbitrary event or an appointment edited elsewhere.
        self.ensure_one()
        event = self.event_id
        if not event:
            raise ValidationError('Ce créneau n’est plus synchronisé. Actualisez la journée.')
        event.check_access('write')
        self.env.cr.execute('SELECT id FROM calendar_event WHERE id = %s FOR UPDATE', (event.id,))
        event.invalidate_recordset()
        if not event.exists() or self._sync_state(self.todo_id.plan_id._todo_calendar_target()) not in ('synced', 'other'):
            raise ValidationError('Le rendez-vous a changé ou n’est pas accessible. Détachez la carte en conservant le rendez-vous.')
        return event

    def _detach(self, delete_event=False):
        self._owned_lock()
        if not self.event_id:
            return
        if delete_event:
            event = self._checked_event()
            event.check_access('unlink')
            event.with_context(no_mail_to_attendees=True).unlink()
        super(RetroplanningTodoSlot, self).write({'event_id': False})
        self.todo_id.write({'date': self.todo_id.date})

    def _move_synced(self, start, end, expected_user_id):
        self._owned_lock()
        target = self.todo_id.plan_id._todo_calendar_target()
        if not target or target.id != expected_user_id or self._sync_state(target) != 'synced':
            raise ValidationError('L’agenda ou le rendez-vous a changé. Actualisez ou détachez la carte.')
        event = self._checked_event()
        if self._sync_state(target) != 'synced':
            raise ValidationError('Le rendez-vous a changé. Actualisez la journée.')
        super(RetroplanningTodoSlot, self).write({'start_min': start, 'end_min': end})
        self._check_slot()
        self._check_overlap()
        a, b = self._utc_bounds()
        event.with_context(no_mail_to_attendees=True).write({'start': a, 'stop': b})
        self.todo_id.write({'date': self.todo_id.date})

    def _transfer(self, expected_user_id):
        self._owned_lock()
        target = self.todo_id.plan_id._todo_calendar_target()
        if not target or target.id != expected_user_id or self._sync_state(target) != 'other':
            raise ValidationError('Le transfert n’est plus disponible. Actualisez la journée.')
        event = self._checked_event()
        if self._sync_state(target) != 'other':
            raise ValidationError('Le rendez-vous a changé. Actualisez la journée.')
        event.with_context(no_mail_to_attendees=True, mail_create_nosubscribe=True).write({
            'user_id': target.id, 'partner_ids': [(6, 0, [target.partner_id.id])],
        })
        self.todo_id.write({'date': self.todo_id.date})
