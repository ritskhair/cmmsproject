import unittest
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4
from unittest.mock import patch

from fastapi import HTTPException, UploadFile
from openpyxl import load_workbook
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.models.account import Account
from app.models.component import Component
from app.models.equipment import Equipment
from app.models.equipment_failure import EquipmentFailureCatalog
from app.models.ewo_request import EwoRequest
from app.models.section import Section as SectionModel
from app.models.silo import SiloSensorMapping
from app.routers.accounts import create_account, delete_account, update_account
from app.routers.equipment import (
    create_component,
    delete_component,
    delete_equipment,
    create_equipment,
    generate_equipment_template_bytes,
    import_failure_catalog,
    normalize_section_value,
    operator_equipment_options,
    update_component,
    update_equipment,
)
from app.routers.ewo_requests import (
    approve_ewo_request,
    create_ewo_request,
    delete_ewo_request,
    update_ewo_request,
)
from app.routers.silo_monitoring import create_mapping, delete_sensor_dependency, update_mapping
from app.schemas.account import AccountCreate, AccountResponse, AccountUpdate
from app.schemas.equipment import ComponentCreate, ComponentUpdate, EquipmentCreate, EquipmentUpdate
from app.schemas.ewo_request import EwoRequestCreate, EwoRequestUpdate
from app.schemas.silo import SiloMappingCreate, SiloMappingUpdate


class _FakeQuery:
    def __init__(self, db, model):
        self.db = db
        self.model = model

    def filter(self, *_conditions):
        return self

    def first(self):
        return self.db.objects.get(self.model)

    def all(self):
        result = self.db.objects.get(self.model, [])
        if result is None:
            return []
        return result if isinstance(result, list) else [result]

    def order_by(self, *_columns):
        return self

    def count(self):
        return self.db.super_admin_count


class _FakeDb:
    def __init__(self, objects=None, fail_commit=False):
        self.objects = objects or {}
        self.fail_commit = fail_commit
        self.added = []
        self.deleted = []
        self.rolled_back = False
        self.super_admin_count = 2

    def query(self, model):
        return _FakeQuery(self, model)

    def add(self, item):
        if hasattr(item, "id") and item.id is None:
            item.id = uuid4()
        self.added.append(item)
        self.objects.setdefault(type(item), item)

    def add_all(self, items):
        self.added.extend(items)

    def delete(self, item):
        self.deleted.append(item)

    def commit(self):
        if self.fail_commit:
            raise IntegrityError("delete", {}, Exception("foreign key"))

    def refresh(self, _item):
        return None

    def rollback(self):
        self.rolled_back = True


class CmmsCrudAndApprovalTests(unittest.TestCase):
    def test_equipment_import_template_has_headers_and_no_example_rows(self):
        workbook = load_workbook(BytesIO(generate_equipment_template_bytes()))

        self.assertEqual(workbook["Equipment"].max_row, 1)
        self.assertEqual(workbook["Components"].max_row, 1)
        self.assertEqual(workbook["Failure Catalog"].max_row, 1)
        self.assertEqual(
            [cell.value for cell in workbook["Failure Catalog"][1]],
            ["Asset ID *", "Failure Catalog *"],
        )
        self.assertIn("Import Failure Catalog", workbook["Panduan & Ketentuan"]["A2"].value)
        self.assertIn("PERINGATAN", workbook["Panduan & Ketentuan"]["A3"].value)
        self.assertIn("Hapus semua baris contoh", workbook["Panduan & Ketentuan"]["A3"].value)

    def test_failure_catalog_import_reads_its_sheet_from_equipment_template(self):
        workbook = load_workbook(BytesIO(generate_equipment_template_bytes()))
        workbook["Failure Catalog"].append(["EQ-001", "Bearing overheating"])
        output = BytesIO()
        workbook.save(output)
        output.seek(0)

        equipment = SimpleNamespace(id=uuid4(), asset_id="EQ-001")
        db = _FakeDb({Equipment: equipment, EquipmentFailureCatalog: None})
        result = import_failure_catalog(
            UploadFile(filename="template_import_equipment.xlsx", file=output),
            db,
            None,
        )

        self.assertEqual(result.total_created, 1)
        self.assertEqual(db.added[0].failure_description, "Bearing overheating")

    def test_new_section_values_and_import_names_are_supported(self):
        self.assertEqual(normalize_section_value("Heavy Equipment"), "6")
        self.assertEqual(normalize_section_value("Supporting"), "7")
        self.assertEqual(normalize_section_value("Section 7"), "7")
        self.assertIsNone(normalize_section_value("Section 8"))

        equipment = EquipmentCreate(
            asset_id="EQ-007",
            name="Support Conveyor",
            type="Conveyor",
            section="7",
        )
        self.assertEqual(equipment.section.value, "7")
        operator_machine = SimpleNamespace(id=uuid4())
        operator_options = operator_equipment_options("7", _FakeDb({Equipment: [operator_machine]}), None)
        self.assertEqual(operator_options, [operator_machine])

        request = EwoRequestCreate(
            section="6",
            requestor_name="Operator",
            department="Others",
            equipment_id=uuid4(),
            shift="SHIFT 1",
            team_leader_name="Lead",
            failure_type="total",
            failure_description="Inspect machine",
        )
        self.assertEqual(request.section.value, "6")

    def test_department_choices_are_validated_without_rejecting_legacy_responses(self):
        payload = AccountCreate(username="new-user", password="secret", department="MFTC", role="teknisi")
        self.assertEqual(payload.department, "MFTC")
        with self.assertRaises(ValidationError):
            AccountUpdate(department="Engineering")
        with self.assertRaises(ValidationError):
            EwoRequestCreate(
                section="1",
                requestor_name="Operator",
                department="Engineering",
                equipment_id=uuid4(),
                shift="SHIFT 1",
                team_leader_name="Lead",
                failure_type="total",
                failure_description="Inspect machine",
            )

        legacy_response = AccountResponse(
            id=uuid4(),
            username="old-user",
            department="Engineering",
            position=None,
            role="teknisi",
            created_at="2026-01-01T00:00:00",
        )
        self.assertEqual(legacy_response.department, "Engineering")

    def test_account_create_update_and_delete_handlers(self):
        account_id = uuid4()
        account = Account(id=account_id, username="old-user", password="hashed", role="teknisi")
        db = _FakeDb({Account: account})

        with patch("app.routers.accounts.hash_password", return_value="hashed-password"):
            created = create_account(
                AccountCreate(username="new-user", password="secret", department="PPIC", role="teknisi"),
                db,
                None,
            )
        self.assertEqual(created.username, "new-user")
        self.assertEqual(created.department, "PPIC")
        self.assertEqual(created.password, "hashed-password")

        updated = update_account(
            account_id,
            AccountUpdate(username="updated-user", department="MFTC"),
            db,
            None,
        )
        self.assertEqual(updated.username, "updated-user")
        self.assertEqual(updated.department, "MFTC")

        delete_account(account_id, db, SimpleNamespace(id=uuid4(), role="super_admin"))
        self.assertEqual(db.deleted, [account])

    def test_component_create_update_and_delete_handlers(self):
        machine = SimpleNamespace(id=uuid4())
        component = Component(id=uuid4(), machine_id=machine.id, name="Old", type="Motor")
        db = _FakeDb({Equipment: machine, Component: component})

        created = create_component(
            machine.id,
            ComponentCreate(name="New", type="Sensor"),
            db,
            None,
        )
        self.assertEqual(created.name, "New")
        self.assertEqual(created.machine_id, machine.id)

        updated = update_component(
            component.id,
            ComponentUpdate(name="Updated"),
            db,
            None,
        )
        self.assertEqual(updated.name, "Updated")

        delete_component(component.id, db, None)
        self.assertEqual(db.deleted, [component])

    def test_equipment_create_update_and_delete_handlers(self):
        section = SimpleNamespace(id=uuid4())
        equipment = Equipment(
            id=uuid4(),
            asset_id="EQ-001",
            name="Machine",
            type="Production",
            section="1",
            status="Operational",
        )
        db = _FakeDb({SectionModel: section, Equipment: equipment})

        created = create_equipment(
            EquipmentCreate(asset_id="EQ-007", name="New Machine", type="Support", section="7"),
            db,
            None,
        )
        self.assertEqual(created.section_id, section.id)

        updated = update_equipment(
            equipment.id,
            EquipmentUpdate(status="Warning"),
            db,
            None,
        )
        self.assertEqual(updated.status, "Warning")

        delete_db = _FakeDb({Equipment: equipment})
        delete_equipment(equipment.id, delete_db, None)
        self.assertEqual(delete_db.deleted, [equipment])

    def test_equipment_delete_reports_linked_records_and_rolls_back(self):
        equipment = SimpleNamespace(id=uuid4())
        db = _FakeDb({Equipment: equipment}, fail_commit=True)

        with self.assertRaises(HTTPException) as error:
            delete_equipment(equipment.id, db, None)

        self.assertEqual(error.exception.status_code, 409)
        self.assertIn("tidak dapat dihapus", error.exception.detail)
        self.assertTrue(db.rolled_back)

    def test_silo_mapping_create_and_delete_handlers(self):
        equipment = SimpleNamespace(id=uuid4())
        payload = SiloMappingCreate(
            device_id="device-1",
            tag="silo-1",
            equipment_ids=[equipment.id],
        )
        db = _FakeDb({Equipment: [equipment]})

        created = create_mapping(payload, db, None)

        self.assertEqual(created.equipment_id, equipment.id)
        self.assertEqual(len(db.added), 1)

        mapping = SimpleNamespace(id=uuid4(), device_id="device-1", tag="silo-1")
        update_db = _FakeDb({SiloSensorMapping: mapping})
        updated = update_mapping(
            mapping.id,
            SiloMappingUpdate(display_name="Production silo"),
            update_db,
            None,
        )
        self.assertEqual(updated.display_name, "Production silo")

        delete_db = _FakeDb({SiloSensorMapping: [mapping]})
        delete_sensor_dependency("device-1", "silo-1", delete_db, None)
        self.assertEqual(delete_db.deleted, [mapping])

    def test_approval_changes_only_ewo_status(self):
        ewo = SimpleNamespace(
            id=uuid4(),
            status="pending",
            failure_description="Requestor failure",
            component_id=uuid4(),
            component_other_description="Existing component detail",
            approved_at=None,
        )
        db = _FakeDb({EwoRequest: ewo})

        approved = approve_ewo_request(ewo.id, db, None)

        self.assertEqual(approved.status, "in_progress")
        self.assertEqual(approved.failure_description, "Requestor failure")
        self.assertIsNotNone(approved.component_id)
        self.assertEqual(approved.component_other_description, "Existing component detail")
        self.assertIsNotNone(approved.approved_at)

    def test_ewo_create_update_and_delete_handlers(self):
        equipment = SimpleNamespace(id=uuid4(), section="6")
        component = SimpleNamespace(id=uuid4(), machine_id=equipment.id)
        failure = SimpleNamespace(
            id=uuid4(),
            equipment_id=equipment.id,
            active=True,
            review_status="approved",
            failure_description="Inspect drive",
        )
        db = _FakeDb({
            Equipment: equipment,
            Component: component,
            EquipmentFailureCatalog: failure,
        })
        payload = EwoRequestCreate(
            section="6",
            requestor_name="Operator",
            department="Production & QC",
            equipment_id=equipment.id,
            component_id=component.id,
            failure_catalog_id=failure.id,
            shift="SHIFT 1",
            team_leader_name="Lead",
            failure_type="partial",
        )

        with patch("app.routers.ewo_requests.next_ewo_number", return_value="EWO-2026-0001"):
            created = create_ewo_request(payload, db, None)
        self.assertEqual(created.failure_description, "Inspect drive")

        updated = update_ewo_request(
            created.id,
            EwoRequestUpdate(team_leader_name="Updated Lead"),
            db,
            None,
        )
        self.assertEqual(updated.team_leader_name, "Updated Lead")

        created.status = "completed"
        delete_ewo_request(created.id, db, None)
        self.assertEqual(db.deleted, [created])


if __name__ == "__main__":
    unittest.main()
