from odoo import api, fields, models
from odoo.exceptions import ValidationError
from ..resource_utils import clean_resources

COLORS = [('teal', 'Sarcelle'), ('blue', 'Bleu'), ('violet', 'Violet'), ('amber', 'Ambre'), ('rose', 'Rose'), ('slate', 'Ardoise')]


class RetroplanningAxis(models.Model):
    _name = 'sol.retroplanning.axis'
    _description = 'Axe stratégique'
    _order = 'sequence, id'

    name = fields.Char(required=True)
    resources = fields.Json(string="Ressources", default=lambda self: [], copy=True)
    plan_id = fields.Many2one('sol.retroplanning.plan', required=True, ondelete='cascade', index=True)
    sequence = fields.Integer(default=10)
    color = fields.Selection(COLORS, required=True, default='teal')
    activity_ids = fields.One2many('sol.retroplanning.activity', 'axis_id')

    @api.constrains('resources')
    def _check_resources(self):
        for rec in self:
            try:
                clean_resources(rec.resources)
            except ValueError as exc:
                raise ValidationError(str(exc)) from exc
