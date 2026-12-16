from datetime import datetime, timezone
import uuid

from sqlalchemy import CheckConstraint, Column, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from app.core.database import Base


class ReadinessGroup(Base):
    __tablename__ = "readiness_groups"
    __table_args__ = (
        CheckConstraint("required_units >= 1", name="ck_readiness_group_required_units_positive"),
    )

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(String(150), nullable=False)
    equipment_type = Column(String(100), nullable=False)
    required_units = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    members = relationship(
        "ReadinessGroupMember",
        back_populates="group",
        cascade="all, delete-orphan",
        order_by="ReadinessGroupMember.created_at",
    )


class ReadinessGroupMember(Base):
    __tablename__ = "readiness_group_members"
    __table_args__ = (
        UniqueConstraint("equipment_id", name="uq_readiness_group_member_equipment"),
    )

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    group_id = Column(UUID(as_uuid=True), ForeignKey("readiness_groups.id", ondelete="CASCADE"), nullable=False)
    equipment_id = Column(UUID(as_uuid=True), ForeignKey("equipment.id", ondelete="RESTRICT"), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))

    group = relationship("ReadinessGroup", back_populates="members")
    equipment = relationship("Equipment")

    @property
    def asset_id(self):
        return self.equipment.asset_id

    @property
    def name(self):
        return self.equipment.name

    @property
    def type(self):
        return self.equipment.type

    @property
    def status(self):
        return self.equipment.status
