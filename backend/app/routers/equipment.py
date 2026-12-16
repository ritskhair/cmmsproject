from datetime import date, datetime
import io
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_account, require_roles
from app.models.component import Component
from app.models.equipment import Equipment
from app.models.equipment_failure import EquipmentFailureCatalog
from app.models.readiness import ReadinessGroup, ReadinessGroupMember
from app.models.section import Section as SectionModel
from app.schemas.equipment import (
    ComponentCreate,
    ComponentResponse,
    ComponentUpdate,
    EquipmentCreate,
    EquipmentImportSummary,
    EquipmentResponse,
    EquipmentStatus,
    EquipmentUpdate,
    SectionResponse,
    EquipmentFailureCatalogResponse,
    FailureCatalogImportSummary,
    FailureCatalogReviewUpdate,
)

router = APIRouter(prefix="/equipment", tags=["equipment"])

MANAGEMENT_ROLES = ("teknisi", "team_leader", "manager", "general_manager", "super_admin")
HIERARCHY_READ_ROLES = (*MANAGEMENT_ROLES, "operator")


@router.get("/sections", response_model=list[SectionResponse])
def list_sections(
    db: Session = Depends(get_db),
    _=Depends(require_roles(*HIERARCHY_READ_ROLES)),
):
    return db.query(SectionModel).filter(SectionModel.active.is_(True)).order_by(SectionModel.code).all()


@router.get("/sections/{section_id}/machines", response_model=list[EquipmentResponse])
def list_section_machines(
    section_id: UUID,
    db: Session = Depends(get_db),
    _=Depends(require_roles(*HIERARCHY_READ_ROLES)),
):
    return db.query(Equipment).filter(Equipment.section_id == section_id).order_by(Equipment.asset_id).all()


@router.get("/machines/{machine_id}/components", response_model=list[ComponentResponse])
def list_machine_components(
    machine_id: UUID,
    db: Session = Depends(get_db),
    _=Depends(require_roles(*HIERARCHY_READ_ROLES)),
):
    if not db.query(Equipment).filter(Equipment.id == machine_id).first():
        raise HTTPException(status_code=404, detail="Machine not found")
    return db.query(Component).filter(Component.machine_id == machine_id).order_by(Component.created_at.desc()).all()


@router.get("/machines/{machine_id}/failure-catalog", response_model=list[EquipmentFailureCatalogResponse])
def list_machine_failure_catalog(
    machine_id: UUID,
    db: Session = Depends(get_db),
    _=Depends(require_roles(*HIERARCHY_READ_ROLES)),
):
    if not db.query(Equipment).filter(Equipment.id == machine_id).first():
        raise HTTPException(status_code=404, detail="Machine not found")
    return (
        db.query(EquipmentFailureCatalog)
        .filter(
            EquipmentFailureCatalog.equipment_id == machine_id,
            EquipmentFailureCatalog.active.is_(True),
            EquipmentFailureCatalog.review_status == "approved",
        )
        .order_by(EquipmentFailureCatalog.failure_description)
        .all()
    )


@router.post("/failure-catalog/import", response_model=FailureCatalogImportSummary)
def import_failure_catalog(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _=Depends(require_roles(*MANAGEMENT_ROLES)),
):
    if not file.filename or not file.filename.lower().endswith(".xlsx"):
        raise HTTPException(status_code=422, detail="File import harus berformat .xlsx")
    try:
        workbook = openpyxl.load_workbook(io.BytesIO(file.file.read()), read_only=True, data_only=True)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"File Excel tidak dapat dibaca: {exc}") from exc

    worksheet = next(
        (
            sheet
            for sheet in workbook.worksheets
            if sheet.title.strip().casefold() == "failure catalog"
        ),
        workbook.active,
    )
    rows = worksheet.iter_rows(values_only=True)
    headers = [
        str(value or "").strip().lower().replace("*", "").strip()
        for value in next(rows, ())
    ]
    asset_index = headers.index("asset id") if "asset id" in headers else -1
    failure_index = headers.index("failure catalog") if "failure catalog" in headers else -1
    if asset_index < 0 or failure_index < 0:
        raise HTTPException(
            status_code=422,
            detail="Sheet 'Failure Catalog' wajib memiliki header: Asset ID dan Failure Catalog",
        )

    errors: list[str] = []
    created = 0
    for row_number, row in enumerate(rows, start=2):
        asset_id = str(row[asset_index] or "").strip()
        failure_description = str(row[failure_index] or "").strip()
        if not asset_id or not failure_description:
            errors.append(f"Baris {row_number}: Asset ID dan Failure Catalog wajib diisi")
            continue
        equipment = db.query(Equipment).filter(Equipment.asset_id == asset_id).first()
        if not equipment:
            errors.append(f"Baris {row_number}: Asset ID '{asset_id}' tidak ditemukan")
            continue
        duplicate = db.query(EquipmentFailureCatalog).filter(
            EquipmentFailureCatalog.equipment_id == equipment.id,
            EquipmentFailureCatalog.failure_description == failure_description,
        ).first()
        if duplicate:
            continue
        db.add(EquipmentFailureCatalog(
            equipment_id=equipment.id,
            failure_description=failure_description,
            active=True,
            review_status="approved",
            source="import",
        ))
        created += 1

    db.commit()
    return FailureCatalogImportSummary(success=not errors, total_created=created, errors=errors)


@router.get("/failure-catalog/candidates", response_model=list[EquipmentFailureCatalogResponse])
def list_failure_catalog_candidates(
    db: Session = Depends(get_db),
    _=Depends(require_roles(*MANAGEMENT_ROLES)),
):
    return (
        db.query(EquipmentFailureCatalog)
        .filter(EquipmentFailureCatalog.review_status == "pending")
        .order_by(EquipmentFailureCatalog.created_at.desc())
        .all()
    )


@router.patch("/failure-catalog/{failure_id}", response_model=EquipmentFailureCatalogResponse)
def review_failure_catalog(
    failure_id: UUID,
    payload: FailureCatalogReviewUpdate,
    db: Session = Depends(get_db),
    _=Depends(require_roles(*MANAGEMENT_ROLES)),
):
    failure = db.query(EquipmentFailureCatalog).filter(EquipmentFailureCatalog.id == failure_id).first()
    if not failure:
        raise HTTPException(status_code=404, detail="Failure catalog tidak ditemukan")
    failure.review_status = payload.review_status
    failure.active = payload.active if payload.review_status == "approved" else False
    db.commit()
    db.refresh(failure)
    return failure


@router.post("/machines/{machine_id}/components", response_model=ComponentResponse, status_code=201)
def create_component(
    machine_id: UUID,
    payload: ComponentCreate,
    db: Session = Depends(get_db),
    _=Depends(require_roles(*MANAGEMENT_ROLES)),
):
    if not db.query(Equipment).filter(Equipment.id == machine_id).first():
        raise HTTPException(status_code=404, detail="Machine not found")
    component = Component(machine_id=machine_id, **payload.model_dump())
    db.add(component)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Failed to create component")
    db.refresh(component)
    return component


@router.patch("/components/{component_id}", response_model=ComponentResponse)
def update_component(
    component_id: UUID,
    payload: ComponentUpdate,
    db: Session = Depends(get_db),
    _=Depends(require_roles(*MANAGEMENT_ROLES)),
):
    component = db.query(Component).filter(Component.id == component_id).first()
    if not component:
        raise HTTPException(status_code=404, detail="Component not found")
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(component, key, value)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Failed to update component")
    db.refresh(component)
    return component


@router.delete("/components/{component_id}", status_code=204)
def delete_component(
    component_id: UUID,
    db: Session = Depends(get_db),
    _=Depends(require_roles("super_admin")),
):
    component = db.query(Component).filter(Component.id == component_id).first()
    if not component:
        raise HTTPException(status_code=404, detail="Component not found")
    db.delete(component)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Component is referenced by a work order")


@router.get("", response_model=list[EquipmentResponse])
def list_equipment(
    status: EquipmentStatus | None = Query(default=None),
    section: str | None = Query(default=None),
    db: Session = Depends(get_db),
    _=Depends(require_roles("teknisi", "team_leader", "manager", "general_manager", "super_admin")),
):
    query = db.query(Equipment)
    if status:
        query = query.filter(Equipment.status == status)
    if section:
        query = query.filter(Equipment.section == section)
    return query.order_by(Equipment.asset_id).all()


@router.post("", response_model=EquipmentResponse, status_code=201)
def create_equipment(payload: EquipmentCreate, db: Session = Depends(get_db), _=Depends(require_roles("teknisi", "team_leader", "manager", "general_manager", "super_admin"))):
    values = payload.model_dump()
    section = db.query(SectionModel).filter(SectionModel.code == payload.section.value).first()
    if not section:
        raise HTTPException(status_code=404, detail="Section not found")
    equipment = Equipment(**values, section_id=section.id)
    db.add(equipment)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Asset ID already exists")
    db.refresh(equipment)
    return equipment


def normalize_section_value(val: Any) -> str | None:
    if val is None or not str(val).strip():
        return "1"
    s = str(val).strip().lower()
    named_sections = {"heavy equipment": "6", "supporting": "7"}
    if s in named_sections:
        return named_sections[s]
    if s.startswith("section "):
        s = s[len("section "):].strip()
    if s in {"1", "2", "3", "4", "5", "6", "7"}:
        return s
    return None


def parse_date_value(val: Any) -> datetime | None:
    if val is None or val == "":
        return None
    if isinstance(val, datetime):
        return val
    if isinstance(val, date):
        return datetime(val.year, val.month, val.day)
    try:
        val_str = str(val).strip()
        if not val_str:
            return None
        if len(val_str) == 10:
            return datetime.strptime(val_str, "%Y-%m-%d")
        return datetime.fromisoformat(val_str)
    except Exception:
        return None


def generate_equipment_template_bytes() -> bytes:
    wb = openpyxl.Workbook()

    header_fill = PatternFill(start_color="1E3A8A", end_color="1E3A8A", fill_type="solid")
    header_font = Font(name="Segoe UI", size=11, bold=True, color="FFFFFF")
    guide_header_fill = PatternFill(start_color="0F766E", end_color="0F766E", fill_type="solid")
    warning_fill = PatternFill(start_color="FEE2E2", end_color="FEE2E2", fill_type="solid")
    thin_border = Border(
        left=Side(style="thin", color="CBD5E1"),
        right=Side(style="thin", color="CBD5E1"),
        top=Side(style="thin", color="CBD5E1"),
        bottom=Side(style="thin", color="CBD5E1"),
    )
    regular_font = Font(name="Segoe UI", size=10)
    bold_font = Font(name="Segoe UI", size=10, bold=True)
    italic_font = Font(name="Segoe UI", size=9, italic=True, color="64748B")
    warning_font = Font(name="Segoe UI", size=10, bold=True, color="991B1B")
    center_align = Alignment(horizontal="center", vertical="center")
    left_align = Alignment(horizontal="left", vertical="center")

    # Sheet Guide
    ws_guide = wb.active
    ws_guide.title = "Panduan & Ketentuan"
    ws_guide.views.sheetView[0].showGridLines = True
    ws_guide["A1"] = "PANDUAN IMPORT EQUIPMENT, KOMPONEN & FAILURE CATALOG"
    ws_guide["A1"].font = Font(name="Segoe UI", size=14, bold=True, color="1E3A8A")
    ws_guide["A2"] = (
        "(Sheet Equipment & Components diupload melalui Import Excel; "
        "sheet Failure Catalog diupload melalui Import Failure Catalog)"
    )
    ws_guide["A2"].font = italic_font
    ws_guide.merge_cells("A3:C3")
    ws_guide["A3"] = (
        "PERINGATAN: Hapus semua baris contoh atau data uji sebelum import. "
        "Setiap baris data akan diproses sebagai data asli."
    )
    ws_guide["A3"].fill = warning_fill
    ws_guide["A3"].font = warning_font
    ws_guide["A3"].alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws_guide["A3"].border = thin_border
    ws_guide.row_dimensions[3].height = 32

    instructions = [
        ("No", "Aturan / Fitur", "Penjelasan Lengkap"),
        ("1", "Nama Sheet & Header", "JANGAN mengubah nama sheet 'Equipment', 'Components', dan 'Failure Catalog', serta JANGAN mengubah teks baris header (Baris 1)."),
        ("2", "Sheet 'Equipment'", "Wajib diisi: 'Asset ID', 'Nama Mesin', 'Tipe Mesin', 'Section' (Section 1 s/d 5, Heavy Equipment (6), atau Supporting (7)).\nStatus bersifat opsional (jika kosong otomatis 'Operational')."),
        ("3", "Sheet 'Components'", "Kolom 'Asset ID Mesin' wajib diisi sama persis dengan Asset ID di sheet Equipment agar komponen langsung terhubung ke mesinnya."),
        ("4", "Tipe / Merek Komponen", "Bebas diisi merek atau tipe komponen (misal: Siemens, Mitsubishi, Omron, SMC, FESTO, dsb)."),
        ("5", "Kolom Last PM", "Opsional. Jika dikosongkan tidak apa-apa, nanti akan otomatis terupdate saat ada riwayat EWO/PM baru."),
        ("6", "Priority", "Nilai valid: High, Medium, Low. Sel kosong = tidak mengubah nilai priority yang sudah ada."),
        ("7", "Metode Upload di Web", "Bisa Drag & Drop file langsung ke browser atau klik tombol Browse/Pilih File."),
        ("8", "Baris Contoh", "Template tidak menyediakan data contoh. Jika Anda menambahkan contoh atau data uji, hapus baris tersebut sebelum import."),
        ("9", "Sheet 'Failure Catalog'", "Isi 'Asset ID' dan 'Failure Catalog'. Upload file template ini melalui tombol 'Import Failure Catalog' pada halaman Equipment. Baris katalog akan tersedia untuk EWO pada mesin terkait."),
    ]

    for row_idx, row_data in enumerate(instructions, start=5):
        for col_idx, val in enumerate(row_data, start=1):
            cell = ws_guide.cell(row=row_idx, column=col_idx, value=val)
            cell.border = thin_border
            if row_idx == 5:
                cell.fill = guide_header_fill
                cell.font = header_font
                cell.alignment = center_align
            else:
                cell.font = bold_font if col_idx in (1, 2) else regular_font
                cell.alignment = center_align if col_idx == 1 else left_align

    ws_guide.column_dimensions["A"].width = 8
    ws_guide.column_dimensions["B"].width = 25
    ws_guide.column_dimensions["C"].width = 88

    # Sheet Equipment
    ws_eq = wb.create_sheet(title="Equipment")
    ws_eq.views.sheetView[0].showGridLines = True
    eq_headers = ["Asset ID *", "Nama Mesin *", "Tipe Mesin *", "Section *", "Priority (High/Medium/Low)", "Status (Opsional)", "Last PM (Opsional)"]
    for col_idx, header in enumerate(eq_headers, start=1):
        cell = ws_eq.cell(row=1, column=col_idx, value=header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center_align
        cell.border = thin_border

    for col in ws_eq.columns:
        max_len = max(len(str(cell.value or "")) for cell in col)
        col_letter = get_column_letter(col[0].column)
        ws_eq.column_dimensions[col_letter].width = max(max_len + 4, 18)

    # Sheet Components
    ws_comp = wb.create_sheet(title="Components")
    ws_comp.views.sheetView[0].showGridLines = True
    comp_headers = ["Asset ID Mesin *", "Nama Komponen *", "Tipe / Merek Komponen", "Status Komponen (Opsional)"]
    for col_idx, header in enumerate(comp_headers, start=1):
        cell = ws_comp.cell(row=1, column=col_idx, value=header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center_align
        cell.border = thin_border

    for col in ws_comp.columns:
        max_len = max(len(str(cell.value or "")) for col_cell in col for cell in [col_cell])
        col_letter = get_column_letter(col[0].column)
        ws_comp.column_dimensions[col_letter].width = max(max_len + 4, 24)

    # Sheet Failure Catalog
    ws_failure = wb.create_sheet(title="Failure Catalog")
    ws_failure.views.sheetView[0].showGridLines = True
    failure_headers = ["Asset ID *", "Failure Catalog *"]
    for col_idx, header in enumerate(failure_headers, start=1):
        cell = ws_failure.cell(row=1, column=col_idx, value=header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center_align
        cell.border = thin_border

    ws_failure.column_dimensions["A"].width = 24
    ws_failure.column_dimensions["B"].width = 64

    output = io.BytesIO()
    wb.save(output)
    return output.getvalue()


@router.get("/import-template")
def get_import_template(
    _=Depends(require_roles(*MANAGEMENT_ROLES)),
):
    excel_bytes = generate_equipment_template_bytes()
    return Response(
        content=excel_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=template_import_equipment.xlsx"},
    )


@router.post("/import-excel", response_model=EquipmentImportSummary)
async def import_equipment_excel(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _=Depends(require_roles("super_admin")),
):
    filename = file.filename or ""
    if not (filename.endswith(".xlsx") or filename.endswith(".xlsm")):
        raise HTTPException(status_code=400, detail="File harus berformat Excel (.xlsx)")

    try:
        contents = await file.read()
        wb = openpyxl.load_workbook(io.BytesIO(contents), data_only=True)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Gagal membaca file Excel: {str(e)}")

    # Find sheets
    sheet_names_lower = {name.strip().lower(): name for name in wb.sheetnames}
    
    eq_sheet_name = None
    for name_lower, actual_name in sheet_names_lower.items():
        if "equipment" in name_lower or "mesin" in name_lower:
            eq_sheet_name = actual_name
            break
            
    comp_sheet_name = None
    for name_lower, actual_name in sheet_names_lower.items():
        if "component" in name_lower or "komponen" in name_lower:
            comp_sheet_name = actual_name
            break

    # Fallback to sheet indices if not found by name
    if not eq_sheet_name:
        for actual_name in wb.sheetnames:
            if "panduan" not in actual_name.lower() and "ketentuan" not in actual_name.lower():
                eq_sheet_name = actual_name
                break

    if not eq_sheet_name:
        raise HTTPException(status_code=400, detail="Sheet data 'Equipment' tidak ditemukan di dalam file Excel.")

    sections = db.query(SectionModel).all()
    section_map_by_code = {s.code: s for s in sections}
    section_map_by_name = {s.name.lower(): s for s in sections}

    total_equipment_created = 0
    total_equipment_updated = 0
    total_components_added = 0
    errors: list[str] = []

    # Map asset_id (clean lowercase) -> Equipment instance
    equipment_by_asset_id: dict[str, Equipment] = {}

    # 1. Process Equipment Sheet
    ws_eq = wb[eq_sheet_name]
    eq_header_map: dict[str, int] = {}
    
    # Read headers from row 1
    for col_idx in range(1, ws_eq.max_column + 1):
        cell_val = ws_eq.cell(row=1, column=col_idx).value
        if cell_val:
            cleaned = str(cell_val).strip().lower().replace("*", "").strip()
            eq_header_map[cleaned] = col_idx

    # Find column indices
    def find_eq_col(*candidates: str) -> int | None:
        for c in candidates:
            for header, idx in eq_header_map.items():
                if c in header:
                    return idx
        return None

    asset_col = find_eq_col("asset id", "asset_id", "kode")
    name_col = find_eq_col("nama mesin", "machine name", "name", "nama")
    type_col = find_eq_col("tipe mesin", "machine type", "type", "tipe")
    section_col = find_eq_col("section", "area", "seksi")
    status_col = find_eq_col("status")
    last_pm_col = find_eq_col("last pm", "last_pm", "pm terakhir")
    priority_col = next(
        (
            idx
            for header, idx in eq_header_map.items()
            if header == "priority"
            or header == "prioritas"
            or header.startswith("priority ")
            or header.startswith("prioritas ")
        ),
        None,
    )

    if not asset_col or not name_col:
        raise HTTPException(
            status_code=400,
            detail="Header kolom wajib ('Asset ID' dan 'Nama Mesin') tidak ditemukan pada sheet Equipment.",
        )

    for row_idx in range(2, ws_eq.max_row + 1):
        asset_id_val = ws_eq.cell(row=row_idx, column=asset_col).value if asset_col else None
        if not asset_id_val or not str(asset_id_val).strip():
            continue

        asset_id = str(asset_id_val).strip()
        name_val = ws_eq.cell(row=row_idx, column=name_col).value if name_col else None
        name = str(name_val).strip() if name_val else f"Machine {asset_id}"

        type_val = ws_eq.cell(row=row_idx, column=type_col).value if type_col else None
        type_str = str(type_val).strip() if type_val else "General"

        section_raw = ws_eq.cell(row=row_idx, column=section_col).value if section_col else "1"
        section_code = normalize_section_value(section_raw)
        if section_code is None:
            errors.append(f"Baris {row_idx}: Section tidak valid '{section_raw}'.")
            continue

        # Match section_id
        matching_section = section_map_by_code.get(section_code)
        if not matching_section:
            matching_section = section_map_by_name.get(f"section {section_code}")
        if not matching_section:
            errors.append(f"Baris {row_idx}: Section {section_code} tidak tersedia.")
            continue

        status_val = ws_eq.cell(row=row_idx, column=status_col).value if status_col else None
        status_str = str(status_val).strip() if status_val else "Operational"
        if status_str not in ("Operational", "Warning", "Critical", "Under Maintenance", "Breakdown"):
            status_str = "Operational"

        last_pm_val = ws_eq.cell(row=row_idx, column=last_pm_col).value if last_pm_col else None
        last_pm_dt = parse_date_value(last_pm_val)
        priority_val = ws_eq.cell(row=row_idx, column=priority_col).value if priority_col else None
        priority_raw = str(priority_val).strip() if priority_val is not None else ""
        priority = None
        if priority_raw:
            priority_by_name = {"high": "High", "medium": "Medium", "low": "Low"}
            priority = priority_by_name.get(priority_raw.casefold())
            if priority is None:
                errors.append(f"Baris {row_idx}: Nilai priority tidak valid '{priority_raw}'")

        # Check if equipment exists
        existing_eq = db.query(Equipment).filter(Equipment.asset_id == asset_id).first()
        if existing_eq:
            existing_eq.name = name
            existing_eq.type = type_str
            existing_eq.section = section_code
            if matching_section:
                existing_eq.section_id = matching_section.id
            if status_str:
                existing_eq.status = status_str
            if last_pm_dt is not None:
                existing_eq.last_pm = last_pm_dt
            if priority is not None:
                existing_eq.priority = priority
            equipment_by_asset_id[asset_id.lower()] = existing_eq
            total_equipment_updated += 1
        else:
            new_eq = Equipment(
                asset_id=asset_id,
                name=name,
                type=type_str,
                section=section_code,
                section_id=matching_section.id if matching_section else None,
                priority=priority,
                status=status_str,
                last_pm=last_pm_dt,
            )
            db.add(new_eq)
            db.flush()  # to generate id
            equipment_by_asset_id[asset_id.lower()] = new_eq
            total_equipment_created += 1

    # 2. Process Components Sheet (if present)
    if comp_sheet_name:
        ws_comp = wb[comp_sheet_name]
        comp_header_map: dict[str, int] = {}
        for col_idx in range(1, ws_comp.max_column + 1):
            cell_val = ws_comp.cell(row=1, column=col_idx).value
            if cell_val:
                cleaned = str(cell_val).strip().lower().replace("*", "").strip()
                comp_header_map[cleaned] = col_idx

        def find_comp_col(*candidates: str) -> int | None:
            for c in candidates:
                for header, idx in comp_header_map.items():
                    if c in header:
                        return idx
            return None

        comp_asset_col = find_comp_col("asset id", "asset_id", "mesin", "machine")
        comp_name_col = find_comp_col("nama komponen", "component name", "komponen", "name")
        comp_type_col = find_comp_col("tipe", "merek", "brand", "type")
        comp_status_col = find_comp_col("status")

        if comp_asset_col and comp_name_col:
            for row_idx in range(2, ws_comp.max_row + 1):
                c_asset_val = ws_comp.cell(row=row_idx, column=comp_asset_col).value
                c_name_val = ws_comp.cell(row=row_idx, column=comp_name_col).value
                if not c_asset_val or not c_name_val:
                    continue

                c_asset_str = str(c_asset_val).strip()
                c_name_str = str(c_name_val).strip()
                c_type_val = ws_comp.cell(row=row_idx, column=comp_type_col).value if comp_type_col else None
                c_type_str = str(c_type_val).strip() if c_type_val else "General"
                c_status_val = ws_comp.cell(row=row_idx, column=comp_status_col).value if comp_status_col else None
                c_status_str = str(c_status_val).strip() if c_status_val else "Operational"
                if c_status_str not in ("Operational", "Warning", "Critical", "Under Maintenance", "Breakdown"):
                    c_status_str = "Operational"

                target_eq = equipment_by_asset_id.get(c_asset_str.lower())
                if not target_eq:
                    target_eq = db.query(Equipment).filter(Equipment.asset_id == c_asset_str).first()
                    if target_eq:
                        equipment_by_asset_id[c_asset_str.lower()] = target_eq

                if not target_eq:
                    errors.append(f"Komponen baris {row_idx} ('{c_name_str}'): Asset ID Mesin '{c_asset_str}' tidak ditemukan.")
                    continue

                # Check if component name already exists for this machine
                existing_comp = (
                    db.query(Component)
                    .filter(Component.machine_id == target_eq.id, Component.name.ilike(c_name_str))
                    .first()
                )
                if existing_comp:
                    existing_comp.type = c_type_str
                    if c_status_str:
                        existing_comp.status = c_status_str
                else:
                    new_comp = Component(
                        name=c_name_str,
                        type=c_type_str,
                        status=c_status_str,
                        machine_id=target_eq.id,
                    )
                    db.add(new_comp)
                    total_components_added += 1

    try:
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Gagal menyimpan data import ke database: {str(e)}")

    return EquipmentImportSummary(
        success=not errors,
        total_equipment_created=total_equipment_created,
        total_equipment_updated=total_equipment_updated,
        total_components_added=total_components_added,
        errors=errors,
    )


@router.get("/operator/equipment", response_model=list[EquipmentResponse])
def operator_equipment_options(
    section: str = Query(..., pattern="^[1-7]$"),
    db: Session = Depends(get_db),
    _=Depends(require_roles(*HIERARCHY_READ_ROLES)),
):
    return db.query(Equipment).filter(Equipment.section == section).order_by(Equipment.asset_id).all()



@router.get("/{equipment_id}", response_model=EquipmentResponse)
def get_equipment(equipment_id: UUID, db: Session = Depends(get_db), _=Depends(require_roles("teknisi", "team_leader", "manager", "general_manager", "super_admin"))):
    equipment = db.query(Equipment).filter(Equipment.id == equipment_id).first()
    if not equipment:
        raise HTTPException(status_code=404, detail="Equipment not found")
    return equipment


@router.patch("/{equipment_id}", response_model=EquipmentResponse)
def update_equipment(equipment_id: UUID, payload: EquipmentUpdate, db: Session = Depends(get_db), _=Depends(require_roles("teknisi", "team_leader", "manager", "general_manager", "super_admin"))):
    equipment = db.query(Equipment).filter(Equipment.id == equipment_id).first()
    if not equipment:
        raise HTTPException(status_code=404, detail="Equipment not found")
    updates = payload.model_dump(exclude_unset=True)
    if "type" in updates and updates["type"] != equipment.type:
        membership = db.query(ReadinessGroupMember).filter(
            ReadinessGroupMember.equipment_id == equipment.id,
        ).first()
        if membership:
            group = db.query(ReadinessGroup).filter(ReadinessGroup.id == membership.group_id).first()
            if group and updates["type"] != group.equipment_type:
                raise HTTPException(
                    status_code=409,
                    detail="Keluarkan equipment dari Readiness Group sebelum mengubah tipe equipment.",
                )
    for key, value in updates.items():
        if key == "section":
            section = db.query(SectionModel).filter(SectionModel.code == value.value).first()
            if not section:
                raise HTTPException(status_code=404, detail="Section not found")
            equipment.section_id = section.id
        setattr(equipment, key, value)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Asset ID already exists")
    db.refresh(equipment)
    return equipment


@router.delete("/{equipment_id}", status_code=204)
def delete_equipment(
    equipment_id: UUID,
    db: Session = Depends(get_db),
    _=Depends(require_roles("super_admin")),
):
    equipment = db.query(Equipment).filter(Equipment.id == equipment_id).first()
    if not equipment:
        raise HTTPException(status_code=404, detail="Equipment not found")
    db.delete(equipment)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Equipment masih digunakan oleh EWO, Failure Catalog, Silo Dependency, atau Readiness Group dan tidak dapat dihapus.")
