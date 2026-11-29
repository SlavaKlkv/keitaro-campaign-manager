"""Добавление колонки actor в operation_logs и таблицы campaign_templates.

Revision ID: 0003_add_templates_and_actor
Revises: 0002_add_stream_offer_snapshots
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0003_add_templates_and_actor"
down_revision: str | Sequence[str] | None = "0002_add_stream_offer_snapshots"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("operation_logs", sa.Column("actor", sa.String(length=128), nullable=True))
    op.create_index("ix_operation_logs_actor", "operation_logs", ["actor"])

    op.create_table(
        "campaign_templates",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("kind", sa.String(length=24), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_campaign_templates_name", "campaign_templates", ["name"])
    op.create_index("ix_campaign_templates_kind", "campaign_templates", ["kind"])
    op.create_index("ix_campaign_templates_created_at", "campaign_templates", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_campaign_templates_created_at", table_name="campaign_templates")
    op.drop_index("ix_campaign_templates_kind", table_name="campaign_templates")
    op.drop_index("ix_campaign_templates_name", table_name="campaign_templates")
    op.drop_table("campaign_templates")

    op.drop_index("ix_operation_logs_actor", table_name="operation_logs")
    op.drop_column("operation_logs", "actor")
