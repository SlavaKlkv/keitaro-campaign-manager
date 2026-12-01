"""Изоляция журнала и шаблонов по профилю трекера."""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0005_isolate_profile_data"
down_revision: str | Sequence[str] | None = "0004_add_profile_id_to_snapshots"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Старые записи относятся к default: происхождение другого профиля неизвестно."""
    for table in ("operation_logs", "campaign_templates"):
        op.add_column(table, sa.Column("profile_id", sa.String(64), nullable=False, server_default="default"))
        op.create_index(f"ix_{table}_profile_id", table, ["profile_id"])


def downgrade() -> None:
    """Удаляет привязку локальных записей к профилю."""
    for table in ("campaign_templates", "operation_logs"):
        op.drop_index(f"ix_{table}_profile_id", table_name=table)
        op.drop_column(table, "profile_id")
