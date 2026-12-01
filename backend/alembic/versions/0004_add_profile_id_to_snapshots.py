"""Добавление колонки profile_id в stream_offer_snapshots для изоляции по профилям.

Revision ID: 0004_add_profile_id_to_snapshots
Revises: 0003_add_templates_and_actor
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0004_add_profile_id_to_snapshots"
down_revision: str | Sequence[str] | None = "0003_add_templates_and_actor"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Добавляет profile_id и обновляет уникальное ограничение снимков потоков."""
    op.add_column(
        "stream_offer_snapshots",
        sa.Column("profile_id", sa.String(length=64), nullable=False, server_default="default"),
    )
    op.create_index("ix_stream_offer_snapshots_profile_id", "stream_offer_snapshots", ["profile_id"])
    op.drop_constraint("uq_stream_offer_snapshots_stream_offer", "stream_offer_snapshots", type_="unique")
    op.create_unique_constraint(
        "uq_stream_offer_snapshots_profile_stream_offer",
        "stream_offer_snapshots",
        ["profile_id", "stream_id", "offer_id"],
    )


def downgrade() -> None:
    """Возвращает прежнее уникальное ограничение и удаляет profile_id."""
    op.drop_constraint(
        "uq_stream_offer_snapshots_profile_stream_offer",
        "stream_offer_snapshots",
        type_="unique",
    )
    op.create_unique_constraint(
        "uq_stream_offer_snapshots_stream_offer",
        "stream_offer_snapshots",
        ["stream_id", "offer_id"],
    )
    op.drop_index("ix_stream_offer_snapshots_profile_id", table_name="stream_offer_snapshots")
    op.drop_column("stream_offer_snapshots", "profile_id")
