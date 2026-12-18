from __future__ import annotations

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from sqlalchemy.pool import NullPool

from app.core.config import get_settings

settings = get_settings()

# PostgreSQL advisory lock shared by every uvicorn worker during create_all.
_INIT_DB_LOCK_KEY = 737373

if settings.resolved_database_url.startswith("sqlite"):
    engine = create_engine(
        settings.resolved_database_url,
        connect_args={"check_same_thread": False},
        poolclass=NullPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_connection, _connection_record):  # noqa: ANN001
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()
else:
    engine = create_engine(settings.resolved_database_url, pool_pre_ping=True, future=True)

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
    expire_on_commit=False,
    future=True,
)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# Additive columns that ``create_all`` cannot add to an existing ``users``
# table. Each entry maps column name to SQL type. SQLite accepts plain
# TIMESTAMP / BOOLEAN and stores ISO strings / 0-1, which SQLAlchemy maps back.
_USER_PROFILE_COLUMNS: dict[str, dict[str, str]] = {
    "sqlite": {
        "grade": "VARCHAR(32)",
        "region": "VARCHAR(64)",
        "target_score": "INTEGER",
        "studied_psychology": "BOOLEAN",
        "study_mode": "VARCHAR(32)",
        "exam_time": "VARCHAR(16)",
        "teacher_note": "TEXT",
        "profile_completed_at": "TIMESTAMP",
    },
    "postgresql": {
        "grade": "VARCHAR(32)",
        "region": "VARCHAR(64)",
        "target_score": "INTEGER",
        "studied_psychology": "BOOLEAN",
        "study_mode": "VARCHAR(32)",
        "exam_time": "VARCHAR(16)",
        "teacher_note": "TEXT",
        "profile_completed_at": "TIMESTAMP WITH TIME ZONE",
    },
}


def _ensure_user_profile_columns(bind) -> None:  # noqa: ANN001
    from sqlalchemy import inspect

    if "users" not in inspect(bind).get_table_names():
        return
    existing = {column["name"] for column in inspect(bind).get_columns("users")}
    dialect = "postgresql" if bind.dialect.name == "postgresql" else "sqlite"
    for name, ddl in _USER_PROFILE_COLUMNS[dialect].items():
        if name in existing:
            continue
        bind.execute(text(f"ALTER TABLE users ADD COLUMN {name} {ddl}"))


def _ensure_session_columns(bind) -> None:  # noqa: ANN001
    from sqlalchemy import inspect

    if "sessions" not in inspect(bind).get_table_names():
        return
    existing = {column["name"] for column in inspect(bind).get_columns("sessions")}
    if "device_type" not in existing:
        bind.execute(text("ALTER TABLE sessions ADD COLUMN device_type VARCHAR(16)"))


def _ensure_user_daily_stat_columns(bind) -> None:  # noqa: ANN001
    from sqlalchemy import inspect

    if "user_daily_stats" not in inspect(bind).get_table_names():
        return
    existing = {
        column["name"] for column in inspect(bind).get_columns("user_daily_stats")
    }
    for name in ("flashcard_reviews", "flashcard_known"):
        if name not in existing:
            bind.execute(
                text(
                    f"ALTER TABLE user_daily_stats ADD COLUMN {name} "
                    "INTEGER NOT NULL DEFAULT 0"
                )
            )


def _ensure_study_plan_columns(bind) -> None:  # noqa: ANN001
    from sqlalchemy import inspect

    tables = set(inspect(bind).get_table_names())
    if "classroom_homeworks" in tables:
        existing = {
            column["name"] for column in inspect(bind).get_columns("classroom_homeworks")
        }
        if "note_visible" not in existing:
            bind.execute(
                text(
                    "ALTER TABLE classroom_homeworks ADD COLUMN note_visible "
                    "BOOLEAN NOT NULL DEFAULT TRUE"
                )
            )
    if "study_plan_assignments" in tables:
        existing = {
            column["name"]
            for column in inspect(bind).get_columns("study_plan_assignments")
        }
        additions = {
            "class_id": "VARCHAR(36)",
            "class_plan_assignment_id": "VARCHAR(36)",
            "visible": "BOOLEAN NOT NULL DEFAULT TRUE",
            "source": "VARCHAR(16) NOT NULL DEFAULT 'direct'",
        }
        for name, ddl in additions.items():
            if name not in existing:
                bind.execute(
                    text(
                        f"ALTER TABLE study_plan_assignments ADD COLUMN {name} {ddl}"
                    )
                )
        bind.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_class_plan_user "
                "ON study_plan_assignments (class_plan_assignment_id, user_id)"
            )
        )


def _ensure_entitlement_columns(bind) -> None:  # noqa: ANN001
    from sqlalchemy import inspect

    tables = set(inspect(bind).get_table_names())
    default = "FALSE" if bind.dialect.name == "postgresql" else "0"
    for table in ("user_entitlements", "user_scope_entitlements"):
        if table not in tables:
            continue
        existing = {column["name"] for column in inspect(bind).get_columns(table)}
        if "permanent" not in existing:
            bind.execute(
                text(
                    f"ALTER TABLE {table} ADD COLUMN permanent "
                    f"BOOLEAN NOT NULL DEFAULT {default}"
                )
            )


def init_db() -> None:
    # Import models so metadata is populated before create_all.
    from app.users import models  # noqa: F401

    if not settings.auto_create_tables:
        return

    if engine.dialect.name == "postgresql":
        # ``uvicorn --workers 2`` runs this in both workers. Serialize table
        # creation, otherwise one worker fails with a duplicate pg_type error.
        with engine.begin() as conn:
            conn.execute(
                text("SELECT pg_advisory_lock(:key)"), {"key": _INIT_DB_LOCK_KEY}
            )
            try:
                Base.metadata.create_all(bind=conn)
                _ensure_user_profile_columns(conn)
                _ensure_session_columns(conn)
                _ensure_user_daily_stat_columns(conn)
                _ensure_study_plan_columns(conn)
                _ensure_entitlement_columns(conn)
            finally:
                conn.execute(
                    text("SELECT pg_advisory_unlock(:key)"),
                    {"key": _INIT_DB_LOCK_KEY},
                )
        return

    settings.app_db_path.parent.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(bind=engine)
    with engine.begin() as conn:
        _ensure_user_profile_columns(conn)
        _ensure_session_columns(conn)
        _ensure_user_daily_stat_columns(conn)
        _ensure_study_plan_columns(conn)
        _ensure_entitlement_columns(conn)
