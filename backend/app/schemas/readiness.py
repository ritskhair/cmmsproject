from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ReadinessGroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    required_units: int = Field(ge=1)
    equipment_ids: list[UUID] = Field(min_length=2)

    @field_validator("name")
    @classmethod
    def name_must_not_be_blank(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Nama grup wajib diisi")
        return normalized


class ReadinessGroupUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=150)
    required_units: int | None = Field(default=None, ge=1)
    equipment_ids: list[UUID] | None = Field(default=None, min_length=2)

    @field_validator("name")
    @classmethod
    def name_must_not_be_blank(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        if not normalized:
            raise ValueError("Nama grup wajib diisi")
        return normalized


class ReadinessMemberResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    equipment_id: UUID
    asset_id: str
    name: str
    type: str
    status: str


class ReadinessGroupResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    equipment_type: str
    required_units: int
    created_at: datetime
    updated_at: datetime
    members: list[ReadinessMemberResponse]
