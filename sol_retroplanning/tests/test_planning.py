from odoo.exceptions import ValidationError
from odoo.tests import TransactionCase


class TestPlanning(TransactionCase):
    def test_hierarchy_and_dates(self):
        plan = self.env['sol.retroplanning.plan'].create({'name': 'Test', 'date_start': '2027-01-01', 'date_end': '2027-12-31'})
        axis = self.env['sol.retroplanning.axis'].create({'name': 'Test', 'plan_id': plan.id})
        model = self.env['sol.retroplanning.activity']
        task = model.create({'name': 'A', 'axis_id': axis.id})
        sub = model.create({'name': 'B', 'axis_id': axis.id, 'parent_id': task.id})
        self.assertEqual(sub.plan_id, plan)
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            model.create({'name': 'C', 'axis_id': axis.id, 'parent_id': sub.id})
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            task.write({'date_end': '2027-01-01'})
