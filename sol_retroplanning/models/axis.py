from odoo import fields, models

COLORS = [('teal', 'Sarcelle'), ('blue', 'Bleu'), ('violet', 'Violet'), ('amber', 'Ambre'), ('rose', 'Rose'), ('slate', 'Ardoise')]


class RetroplanningAxis(models.Model):
    _name = 'sol.retroplanning.axis'
    _description = 'Axe stratégique'
    _order = 'sequence, id'

    name = fields.Char(required=True)
    plan_id = fields.Many2one('sol.retroplanning.plan', required=True, ondelete='cascade', index=True)
    sequence = fields.Integer(default=10)
    color = fields.Selection(COLORS, required=True, default='teal')
    activity_ids = fields.One2many('sol.retroplanning.activity', 'axis_id')
