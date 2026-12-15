from datetime import datetime
from enum import Enum
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from app.schemas.common import Department


EwoStatus = Literal["pending", "in_progress", "completed"]
FailureType = Literal["total", "partial"]
FailureCategory = Literal["electrical", "mechanical"]


class Section(str, Enum):
    section_1 = "1"
    section_2 = "2"
    section_3 = "3"
    section_4 = "4"
    section_5 = "5"
    section_6 = "6"
    section_7 = "7"


class EwoRequestCreate(BaseModel):
    section: Section
    requestor_name: str
    department: Department
    equipment_id: UUID
    component_id: UUID | None = None
    component_other_description: str | None = None
    failure_catalog_id: UUID | None = None
    shift: str
    team_leader_name: str
    failure_type: FailureType
    failure_category: FailureCategory | None = None
    failure_description: str | None = None


class EwoRequestUpdate(BaseModel):
    section: Section | None = None
    requestor_name: str | None = None
    department: Department | None = None
    equipment_id: UUID | None = None
    component_id: UUID | None = None
    failure_catalog_id: UUID | None = None
    component_other_description: str | None = None
    shift: str | None = None
    team_leader_name: str | None = None
    failure_type: FailureType | None = None
    failure_category: FailureCategory | None = None
    failure_description: str | None = None


class EwoRequestResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    ewo_number: str
    section: Section
    requestor_name: str
    department: str
    equipment_id: UUID
    component_id: UUID | None
    component_other_description: str | None
    failure_catalog_id: UUID | None
    shift: str
    team_leader_name: str
    failure_type: FailureType
    failure_category: FailureCategory | None
    failure_description: str | None
    special_note: str | None
    status: EwoStatus
    created_at: datetime
    approved_at: datetime | None
