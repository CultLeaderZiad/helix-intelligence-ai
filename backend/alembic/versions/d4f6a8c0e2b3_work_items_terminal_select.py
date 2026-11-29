"""Let the lease reaper finish a work item as dead or canceled.

The reaper (maintenance context, worker role) moves an expired lease to queued, dead or canceled. Postgres also
checks the NEW row against the table's SELECT policies, and the maintenance SELECT policies only admit queued,
leased and running rows, so every move to dead or canceled failed with "new row violates row-level security
policy". Production log: "Work lease requeue failed ... work_items" on each start; one cancelled search stayed
'running' for days.

Additive: one SELECT policy, for the worker role in the maintenance context, on finished (dead or canceled) rows.
Verified on a throwaway Neon branch: the same UPDATE as helix_api_login fails before it and passes after it.

Revision ID: d4f6a8c0e2b3
Revises: c3e5a7b9d1f2
"""

from alembic import op

revision = "d4f6a8c0e2b3"
down_revision = "c3e5a7b9d1f2"
branch_labels = None
depends_on = None

_POLICY = "work_items_maintenance_terminal_select"


def upgrade() -> None:
    op.execute(
        f"CREATE POLICY {_POLICY} ON work_items FOR SELECT USING ("
        "((CURRENT_USER = 'helix_worker') OR pg_has_role(CURRENT_USER, 'helix_worker', 'MEMBER')) "
        "AND current_setting('helix.maintenance', true) = '1' "
        "AND status IN ('dead', 'canceled'))"
    )


def downgrade() -> None:
    op.execute(f"DROP POLICY IF EXISTS {_POLICY} ON work_items")
