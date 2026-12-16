import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

from fastapi import HTTPException
from pydantic import ValidationError

from app.models.equipment import Equipment
from app.models.readiness import ReadinessGroup, ReadinessGroupMember
from app.routers.equipment import update_equipment
from app.routers.silo_monitoring import (
    _validate_readiness_members,
    create_readiness_group,
    update_readiness_group,
)
from app.schemas.equipment import EquipmentUpdate
from app.schemas.readiness import ReadinessGroupCreate, ReadinessGroupResponse, ReadinessGroupUpdate


class _Query:
    def __init__(self, items):
        self.items = items

    def filter(self, *_conditions):
        return self

    def all(self):
        return self.items

    def first(self):
        return self.items[0] if self.items else None

    def order_by(self, *_columns):
        return self


class _Db:
    def __init__(self, equipment, memberships=None, groups=None):
        self.items = {
            Equipment: equipment,
            ReadinessGroupMember: memberships or [],
            ReadinessGroup: groups or [],
        }
        self.added = []

    def query(self, model):
        return _Query(self.items.get(model, []))

    def add(self, item):
        item.id = item.id or uuid4()
        self.added.append(item)

    def commit(self):
        return None

    def refresh(self, _item):
        return None

    def rollback(self):
        return None


class ReadinessGroupTests(unittest.TestCase):
    def test_create_group_persists_equipment_members_and_r(self):
        members = [
            SimpleNamespace(id=uuid4(), type="Pump"),
            SimpleNamespace(id=uuid4(), type="Pump"),
        ]
        db = _Db(members)
        payload = ReadinessGroupCreate(
            name="Pump standby",
            required_units=1,
            equipment_ids=[member.id for member in members],
        )

        created = create_readiness_group(payload, db, None)

        self.assertEqual(created.name, "Pump standby")
        self.assertEqual(created.equipment_type, "Pump")
        self.assertEqual(created.required_units, 1)
        self.assertEqual(len(created.members), 2)

    def test_create_group_rejects_r_above_member_count(self):
        members = [
            SimpleNamespace(id=uuid4(), type="Pump"),
            SimpleNamespace(id=uuid4(), type="Pump"),
        ]
        payload = ReadinessGroupCreate(
            name="Pump standby",
            required_units=3,
            equipment_ids=[member.id for member in members],
        )
        db = _Db(members)

        with self.assertRaises(HTTPException) as error:
            create_readiness_group(payload, db, None)

        self.assertEqual(error.exception.status_code, 422)
        self.assertFalse(db.added)

    def test_group_rejects_mixed_equipment_types(self):
        members = [
            SimpleNamespace(id=uuid4(), type="Pump"),
            SimpleNamespace(id=uuid4(), type="Motor"),
        ]

        with self.assertRaises(HTTPException) as error:
            _validate_readiness_members(_Db(members), [member.id for member in members])

        self.assertEqual(error.exception.status_code, 422)
        self.assertIn("tipe equipment yang sama", error.exception.detail)

    def test_equipment_already_in_another_group_must_be_removed_first(self):
        equipment_id = uuid4()
        equipment = SimpleNamespace(id=equipment_id, type="Pump")
        assignment = SimpleNamespace(equipment_id=equipment_id, group_id=uuid4())

        with self.assertRaises(HTTPException) as error:
            _validate_readiness_members(_Db([equipment], [assignment]), [equipment_id])

        self.assertEqual(error.exception.status_code, 409)
        self.assertIn("Hapus equipment dari grup sebelumnya", error.exception.detail)

    def test_equipment_type_cannot_change_while_it_is_in_a_group(self):
        equipment = SimpleNamespace(id=uuid4(), type="Pump")
        membership = SimpleNamespace(equipment_id=equipment.id, group_id=uuid4())
        group = SimpleNamespace(id=membership.group_id, equipment_type="Pump")

        with self.assertRaises(HTTPException) as error:
            update_equipment(
                equipment.id,
                EquipmentUpdate(type="Motor"),
                _Db([equipment], [membership], [group]),
                None,
            )

        self.assertEqual(error.exception.status_code, 409)
        self.assertIn("Keluarkan equipment dari Readiness Group", error.exception.detail)

    def test_group_requires_multiple_members_and_positive_r(self):
        with self.assertRaises(ValidationError):
            ReadinessGroupCreate(name="Pump", required_units=1, equipment_ids=[uuid4()])
        with self.assertRaises(ValidationError):
            ReadinessGroupCreate(name="Pump", required_units=0, equipment_ids=[uuid4(), uuid4()])
        with self.assertRaises(ValidationError):
            ReadinessGroupCreate(name="   ", required_units=1, equipment_ids=[uuid4(), uuid4()])

    def test_group_response_includes_equipment_details_and_status(self):
        equipment = Equipment(
            id=uuid4(),
            asset_id="PUMP-01",
            name="Process Pump 1",
            type="Pump",
            section="1",
            status="Warning",
        )
        member = ReadinessGroupMember(id=uuid4(), equipment_id=equipment.id, equipment=equipment)
        now = datetime.now(timezone.utc)
        group = ReadinessGroup(
            id=uuid4(),
            name="Pumps",
            equipment_type="Pump",
            required_units=1,
            created_at=now,
            updated_at=now,
            members=[member],
        )

        response = ReadinessGroupResponse.model_validate(group)

        self.assertEqual(response.members[0].asset_id, "PUMP-01")
        self.assertEqual(response.members[0].status, "Warning")

    def test_editing_group_keeps_existing_membership_and_adds_new_member(self):
        group_id = uuid4()
        first_id, second_id, third_id = uuid4(), uuid4(), uuid4()
        first_equipment = SimpleNamespace(id=first_id, type="Pump")
        second_equipment = SimpleNamespace(id=second_id, type="Pump")
        third_equipment = SimpleNamespace(id=third_id, type="Pump")
        first_link = SimpleNamespace(equipment_id=first_id, group_id=group_id)
        second_link = SimpleNamespace(equipment_id=second_id, group_id=group_id)
        group = SimpleNamespace(
            id=group_id,
            name="Pumps",
            required_units=1,
            equipment_type="Pump",
            members=[first_link, second_link],
        )
        db = _Db(
            [first_equipment, second_equipment, third_equipment],
            [first_link, second_link],
            [group],
        )

        updated = update_readiness_group(
            group_id,
            ReadinessGroupUpdate(equipment_ids=[first_id, second_id, third_id]),
            db,
            None,
        )

        self.assertIn(first_link, updated.members)
        self.assertIn(second_link, updated.members)
        self.assertEqual(len(updated.members), 3)

    def test_equipment_membership_is_unique_in_database_model(self):
        constraints = [
            constraint
            for constraint in ReadinessGroupMember.__table__.constraints
            if getattr(constraint, "name", None) == "uq_readiness_group_member_equipment"
        ]
        self.assertEqual(len(constraints), 1)
        self.assertEqual([column.name for column in constraints[0].columns], ["equipment_id"])


if __name__ == "__main__":
    unittest.main()
