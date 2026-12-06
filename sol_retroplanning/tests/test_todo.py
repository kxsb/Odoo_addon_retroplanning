from datetime import date
import pytz
from odoo.exceptions import AccessError, ValidationError
from odoo.tests import TransactionCase
from odoo.tests.common import new_test_user
from ..controllers.daily import daily_payload, project_event


class TestTodo(TransactionCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        groups = 'base.group_user,sol_retroplanning.group_retroplanning_manager'
        cls.alice = new_test_user(cls.env, login='sol_todo_test_alice', groups=groups, tz='Europe/Paris')
        cls.bob = new_test_user(cls.env, login='sol_todo_test_bob', groups=groups, tz='Europe/Paris')
        cls.plan = cls.env['sol.retroplanning.plan'].create({'name': 'Test agenda', 'date_start': '2027-01-01', 'date_end': '2027-12-31',
            'calendar_user_ids': [(6, 0, [cls.alice.id])]})
        axis = cls.env['sol.retroplanning.axis'].create({'name': 'Test', 'plan_id': cls.plan.id})
        cls.tasks = cls.env['sol.retroplanning.activity'].create([{'name': name, 'axis_id': axis.id} for name in ('A', 'B', 'C')])
        cls.todo = cls.env['sol.retroplanning.todo'].with_user(cls.alice).create({
            'plan_id': cls.plan.id, 'date': '2027-01-15', 'task_ids': [(6, 0, cls.tasks.ids)],
        })
        cls.slots = cls.env['sol.retroplanning.todo.slot'].with_user(cls.alice)

    def _create_slot(self, index, start, end, **extra):
        return self.slots.create(dict(todo_id=self.todo.id, task_id=self.tasks[index].id,
                                      start_min=start, end_min=end, **extra))

    def test_bounds_and_overlap(self):
        first = self._create_slot(0, 540, 600)
        for start, end in [(600, 614), (600, 1081), (570, 630)]:
            with self.assertRaises(ValidationError), self.env.cr.savepoint():
                self._create_slot(1, start, end)
        second = self._create_slot(1, 600, 615)
        self._create_slot(2, 960, 1440)
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            second.write({'start_min': 585, 'end_min': 615})
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            self.todo.write({'task_ids': [(3, first.task_id.id)]})
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            self.todo.write({'date': '2027-01-16'})

    def test_publish_lock_and_dedup(self):
        slot = self._create_slot(0, 540, 600)
        self.assertTrue(slot._publish())
        event = slot.event_id
        self.assertTrue(event)
        self.assertEqual(event.user_id, self.alice)
        self.assertEqual(event.partner_ids, self.alice.partner_id)
        self.assertFalse(slot._publish())
        self.assertEqual(slot.event_id, event)
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            slot.write({'start_min': 555})
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            slot.write({'event_id': False})
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            self._create_slot(1, 600, 615, event_id=event.id)
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            slot.unlink()
        # January in Paris: 09:00 local = 08:00 UTC.
        self.assertEqual(event.start.hour, 8)
        payload = daily_payload(self.todo.env, self.plan.with_user(self.alice), date(2027, 1, 15))
        self.assertEqual(payload['todo']['slots'][0]['event_id'], event.id)
        self.assertEqual([e['id'] for e in payload['events']].count(event.id), 1)
        self.assertEqual(next(e for e in payload['events'] if e['id'] == event.id)['start'], 540)
        # Deleting the plan removes its list, not the independent Calendar event.
        self.plan.unlink()
        self.assertTrue(event.exists())

    def test_publish_assigned_user(self):
        self.plan.write({'calendar_user_ids': [(6, 0, [self.bob.id])]})
        slot = self._create_slot(0, 540, 600)
        payload = daily_payload(self.todo.env, self.plan.with_user(self.alice), date(2027, 1, 15))
        self.assertEqual(payload['calendar_target']['id'], self.bob.id)
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            slot._publish(expected_user_id=self.alice.id)
        self.assertFalse(slot.event_id)
        self.assertTrue(slot._publish(expected_user_id=self.bob.id))
        # Test inspection only, never elevate the production publication.
        event = slot.event_id.sudo()
        self.assertEqual(event.user_id.id, self.bob.id)
        self.assertEqual(event.partner_ids.ids, [self.bob.partner_id.id])
        self.assertEqual(event.start.hour, 8)
        self.assertEqual(slot.todo_id.user_id.id, self.alice.id)
        self.assertFalse(slot._publish(expected_user_id=self.bob.id))

    def test_missing_or_ambiguous_calendar(self):
        slot = self._create_slot(0, 540, 600)
        for ids in ([], [self.alice.id, self.bob.id]):
            self.plan.write({'calendar_user_ids': [(6, 0, ids)]})
            payload = daily_payload(self.todo.env, self.plan.with_user(self.alice), date(2027, 1, 15))
            self.assertIsNone(payload['calendar_target'])
            self.assertEqual(payload['events'], [])
            with self.assertRaises(ValidationError), self.env.cr.savepoint():
                slot._publish()
            self.assertFalse(slot.event_id)

    def test_personal_record_rules(self):
        slot = self._create_slot(0, 540, 600)
        other = self.slots.with_user(self.bob)
        self.assertFalse(other.search([('id', '=', slot.id)]))
        with self.assertRaises(AccessError), self.env.cr.savepoint():
            slot.with_user(self.bob).write({'start_min': 525})
        payload = daily_payload(self.todo.with_user(self.bob).env, self.plan.with_user(self.bob), date(2027, 1, 15))
        self.assertIsNone(payload['todo'])

    def test_projection(self):
        zone = pytz.timezone('Europe/Paris')
        row = dict(id=1, name='Test', start='2027-01-14 22:00:00', stop='2027-01-15 01:00:00', show_as='busy')
        self.assertEqual(project_event(row, date(2027, 1, 15), zone)['end'], 120)
        self.assertEqual(project_event(row, date(2027, 1, 15), zone)['start'], 0)
        row['stop'] = '2027-01-14 23:00:00'
        self.assertIsNone(project_event(row, date(2027, 1, 15), zone))
        allday = dict(id=2, name='Test', allday=True, start_date='2027-01-15', stop_date='2027-01-16', show_as='free')
        self.assertEqual(project_event(allday, date(2027, 1, 16), zone)['end'], 1440)
        self.assertFalse(project_event(allday, date(2027, 1, 16), zone)['busy'])

    def test_move_linked_event_and_detach(self):
        slot = self._create_slot(0, 540, 600)
        slot._publish(expected_user_id=self.alice.id)
        event = slot.event_id
        self.assertEqual(slot._sync_state(self.alice), 'synced')
        slot._move_synced(600, 660, self.alice.id)
        self.assertEqual((slot.start_min, slot.end_min), (600, 660))
        self.assertEqual((event.start.hour, event.stop.hour), (9, 10))
        self.assertEqual(slot.event_id, event)
        slot._detach(delete_event=False)
        self.assertFalse(slot.event_id)
        self.assertTrue(event.exists())
        slot.write({'start_min': 615, 'end_min': 675})

    def test_detach_and_delete_event(self):
        slot = self._create_slot(0, 540, 600)
        slot._publish(expected_user_id=self.alice.id)
        event = slot.event_id
        slot._detach(delete_event=True)
        self.assertFalse(event.exists())
        self.assertFalse(slot.event_id)
        slot.unlink()

    def test_legacy_calendar_transfer(self):
        slot = self._create_slot(0, 540, 600)
        slot._publish(expected_user_id=self.alice.id)
        event = slot.event_id
        self.plan.write({'calendar_user_ids': [(6, 0, [self.bob.id])]})
        self.assertEqual(slot._sync_state(self.bob), 'other')
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            slot._move_synced(600, 660, self.bob.id)
        slot._transfer(self.bob.id)
        self.assertEqual(slot.event_id, event)
        self.assertEqual(event.sudo().user_id, self.bob)
        self.assertEqual(event.sudo().partner_ids, self.bob.partner_id)

    def test_external_change_does_not_get_overwritten(self):
        from datetime import timedelta
        slot = self._create_slot(0, 540, 600)
        slot._publish(expected_user_id=self.alice.id)
        event = slot.event_id
        event.write({'start': event.start + timedelta(minutes=15), 'stop': event.stop + timedelta(minutes=15)})
        self.assertEqual(slot._sync_state(self.alice), 'external')
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            slot._detach(delete_event=True)
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            slot._move_synced(600, 660, self.alice.id)
        slot._detach(delete_event=False)
        self.assertTrue(event.exists())
