from odoo import api, fields, models
from odoo.exceptions import ValidationError


class RetroplanningPlan(models.Model):
    _name = 'sol.retroplanning.plan'
    _description = 'Rétroplanning'
    _order = 'date_start desc, name, id'

    name = fields.Char(required=True, index=True)
    description = fields.Text()
    active = fields.Boolean(default=True)
    date_start = fields.Date(required=True)
    date_end = fields.Date(required=True)
    owner_id = fields.Many2one('res.users', string='Responsable', default=lambda self: self.env.user, required=True, index=True)
    axis_ids = fields.One2many('sol.retroplanning.axis', 'plan_id')
    calendar_user_ids = fields.Many2many(
        'res.users', 'sol_retroplanning_plan_calendar_user_rel',
        'plan_id', 'user_id', string='Agendas associés',
        domain=[('share', '=', False), ('active', '=', True)],
    )
    reference_key = fields.Char(copy=False, index=True)

    def _todo_calendar_target(self):
        """One explicit, active internal destination; never pick arbitrarily."""
        self.ensure_one()
        self.check_access('read')
        users = self.calendar_user_ids
        if len(users) == 1 and users.active and not users.share:
            return users
        return self.env['res.users']

    @api.constrains('calendar_user_ids')
    def _check_calendar_users(self):
        for rec in self:
            if any(u.share or not u.active for u in rec.calendar_user_ids):
                raise ValidationError('Sélectionnez uniquement des utilisateurs internes actifs.')

    _sql_constraints = [('reference_key_unique', 'unique(reference_key)', 'Cette référence a déjà été importée.')]

    @api.constrains('date_start', 'date_end')
    def _check_dates(self):
        for rec in self:
            if rec.date_end < rec.date_start:
                raise ValidationError('La fin doit être postérieure ou égale au début.')
            if (rec.date_end - rec.date_start).days > 3660:
                raise ValidationError('Un rétroplanning ne peut pas dépasser dix ans.')
