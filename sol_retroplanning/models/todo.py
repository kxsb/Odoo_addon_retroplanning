from odoo import api, fields, models
from odoo.exceptions import ValidationError


class RetroplanningTodo(models.Model):
    _name = 'sol.retroplanning.todo'
    _description = 'Liste quotidienne personnelle'
    _order = 'date desc, id'

    user_id = fields.Many2one('res.users', required=True, default=lambda self: self.env.user, ondelete='cascade', index=True)
    plan_id = fields.Many2one('sol.retroplanning.plan', required=True, ondelete='cascade', index=True)
    date = fields.Date(required=True, index=True)
    task_ids = fields.Many2many('sol.retroplanning.activity', 'sol_retro_todo_task_rel', 'todo_id', 'task_id')
    done_ids = fields.Many2many('sol.retroplanning.activity', 'sol_retro_todo_done_rel', 'todo_id', 'task_id')
    _sql_constraints = [('day_unique', 'unique(user_id, plan_id, date)', 'Une seule liste par personne, planning et jour.')]

    @api.constrains('task_ids', 'done_ids', 'plan_id')
    def _check_tasks(self):
        for rec in self:
            if any(t.plan_id != rec.plan_id for t in rec.task_ids) or rec.done_ids - rec.task_ids:
                raise ValidationError('Les activités doivent appartenir à cette liste et à ce rétroplanning.')

    def _lock_day(self):
        if not self:
            return
        self.check_access('write')
        self.env.cr.execute('SELECT id FROM sol_retroplanning_todo WHERE id IN %s ORDER BY id FOR UPDATE', (tuple(self.ids),))
        self.invalidate_recordset(['task_ids', 'done_ids', 'date', 'user_id', 'plan_id'])

    def write(self, vals):
        self._lock_day()
        for rec in self:
            if ('date' in vals and fields.Date.to_date(vals['date']) != rec.date
                    or 'user_id' in vals and vals['user_id'] != rec.user_id.id
                    or 'plan_id' in vals and vals['plan_id'] != rec.plan_id.id):
                raise ValidationError('La personne, le planning et la date d’une To-do sont immuables.')
        result = super().write(vals)
        if 'task_ids' in vals:
            for rec in self:
                slots = self.env['sol.retroplanning.todo.slot'].search([('todo_id', '=', rec.id)])
                if slots.mapped('task_id') - rec.task_ids:
                    raise ValidationError('Retirez les créneaux avant de retirer leurs activités.')
        return result
