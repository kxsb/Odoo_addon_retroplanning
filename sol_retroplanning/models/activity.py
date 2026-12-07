from odoo import api, fields, models
from odoo.exceptions import ValidationError
from ..resource_utils import clean_resources


class RetroplanningActivity(models.Model):
    _name = 'sol.retroplanning.activity'
    _description = 'Activité ou sous-tâche'
    _order = 'sequence, id'

    name = fields.Char(required=True)
    resources = fields.Json(string="Ressources", default=lambda self: [], copy=True)
    axis_id = fields.Many2one('sol.retroplanning.axis', required=True, ondelete='cascade', index=True)
    plan_id = fields.Many2one(related='axis_id.plan_id', store=True, index=True)
    parent_id = fields.Many2one('sol.retroplanning.activity', ondelete='cascade', index=True)
    child_ids = fields.One2many('sol.retroplanning.activity', 'parent_id')
    sequence = fields.Integer(default=10)
    date_start = fields.Date()
    date_end = fields.Date()
    priority = fields.Selection([('low', 'Bas'), ('medium', 'Moyen'), ('high', 'Haut')])
    done = fields.Boolean(default=False, string='Clôture manuelle')
    comment = fields.Text()

    @api.constrains('date_start', 'date_end')
    def _check_dates(self):
        for rec in self:
            if rec.date_end and (not rec.date_start or rec.date_end < rec.date_start):
                raise ValidationError('Une fin nécessite un début antérieur ou égal.')

    @api.constrains('parent_id', 'axis_id')
    def _check_hierarchy(self):
        for rec in self:
            if rec.parent_id and (rec.parent_id == rec or rec.parent_id.parent_id or rec.parent_id.axis_id != rec.axis_id or rec.child_ids):
                raise ValidationError('Une sous-tâche doit appartenir à une activité du même axe (un seul niveau).')
            if any(child.axis_id != rec.axis_id for child in rec.child_ids):
                raise ValidationError('Les sous-tâches doivent rester dans le même axe.')

    @api.constrains('resources')
    def _check_resources(self):
        for rec in self:
            try:
                clean_resources(rec.resources)
            except ValueError as exc:
                raise ValidationError(str(exc)) from exc
