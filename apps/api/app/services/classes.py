from __future__ import annotations

from collections import Counter
from datetime import date
from typing import Any, Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.time import shanghai_date, utcnow
from app.services import study_plans
from app.users.models import (
    ClassMembership,
    ClassPlanAssignment,
    ClassPlanDay,
    ClassPlanItem,
    ClassroomHomework,
    StudentClass,
    StudyPlan,
    StudyPlanAssignment,
    StudyPlanTask,
    User,
)


def _class_payload(row: StudentClass, student_count: int = 0, plan_count: int = 0) -> dict:
    return {
        "id": row.id,
        "subject_id": row.subject_id,
        "name": row.name,
        "note": row.note or "",
        "status": row.status,
        "student_count": student_count,
        "plan_count": plan_count,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


def _mask_email(value: Optional[str]) -> Optional[str]:
    if not value or "@" not in value:
        return None
    local, domain = value.split("@", 1)
    return f"{local[:1]}***@{domain}"


def _mask_phone(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    return f"{value[:3]}****{value[-4:]}" if len(value) >= 7 else "***"


def _student_payload(user: User) -> dict:
    return {
        "id": user.id,
        "nickname": user.nickname,
        "email_masked": _mask_email(user.email),
        "phone_masked": _mask_phone(user.phone),
    }


def list_classes(
    db: Session,
    *,
    subject_id: str,
    q: Optional[str] = None,
    status: str = "active",
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    clauses = [StudentClass.subject_id == subject_id]
    if status and status != "all":
        clauses.append(StudentClass.status == status)
    if q:
        clauses.append(StudentClass.name.ilike(f"%{q.strip()}%"))
    total = db.scalar(select(func.count()).select_from(StudentClass).where(*clauses)) or 0
    rows = list(
        db.scalars(
            select(StudentClass)
            .where(*clauses)
            .order_by(StudentClass.updated_at.desc())
            .offset(offset)
            .limit(limit)
        )
    )
    ids = [row.id for row in rows]
    member_counts: dict[str, int] = {}
    plan_counts: dict[str, int] = {}
    if ids:
        member_counts = {
            class_id: count
            for class_id, count in db.execute(
                select(ClassMembership.class_id, func.count())
                .where(
                    ClassMembership.class_id.in_(ids),
                    ClassMembership.status == "active",
                )
                .group_by(ClassMembership.class_id)
            ).all()
        }
        plan_counts = {
            class_id: count
            for class_id, count in db.execute(
                select(ClassPlanAssignment.class_id, func.count())
                .where(
                    ClassPlanAssignment.class_id.in_(ids),
                    ClassPlanAssignment.status == "active",
                )
                .group_by(ClassPlanAssignment.class_id)
            ).all()
        }
    return {
        "classes": [
            _class_payload(
                row,
                int(member_counts.get(row.id, 0)),
                int(plan_counts.get(row.id, 0)),
            )
            for row in rows
        ],
        "total": int(total),
        "limit": limit,
        "offset": offset,
    }


def create_class(
    db: Session,
    *,
    subject_id: str,
    name: str,
    note: Optional[str],
    created_by: Optional[str],
) -> dict[str, Any]:
    name = (name or "").strip()
    if not name or len(name) > 200:
        raise AppError(400, "CLASS_NAME_INVALID", "班级名称需在 1–200 字之间")
    row = StudentClass(
        subject_id=subject_id,
        name=name,
        note=note or "",
        status="active",
        created_by=created_by,
    )
    db.add(row)
    db.commit()
    return _class_payload(row)


def get_class(db: Session, class_id: str, subject_id: str) -> StudentClass:
    row = db.get(StudentClass, class_id)
    if row is None or row.subject_id != subject_id:
        raise AppError(404, "CLASS_NOT_FOUND", "班级不存在")
    return row


def update_class(
    db: Session,
    row: StudentClass,
    *,
    name: Optional[str] = None,
    note: Optional[str] = None,
    status: Optional[str] = None,
) -> dict[str, Any]:
    if name is not None:
        name = name.strip()
        if not name or len(name) > 200:
            raise AppError(400, "CLASS_NAME_INVALID", "班级名称需在 1–200 字之间")
        row.name = name
    if note is not None:
        row.note = note
    if status is not None:
        if status not in ("active", "archived"):
            raise AppError(400, "CLASS_STATUS_INVALID", "班级状态不合法")
        if status == "archived":
            active_plan = db.scalar(
                select(ClassPlanAssignment.id).where(
                    ClassPlanAssignment.class_id == row.id,
                    ClassPlanAssignment.status == "active",
                )
            )
            if active_plan:
                raise AppError(409, "CLASS_HAS_ACTIVE_PLAN", "请先取消班级的有效计划")
        row.status = status
    db.commit()
    member_count = db.scalar(
        select(func.count()).select_from(ClassMembership).where(
            ClassMembership.class_id == row.id,
            ClassMembership.status == "active",
        )
    ) or 0
    plan_count = db.scalar(
        select(func.count()).select_from(ClassPlanAssignment).where(
            ClassPlanAssignment.class_id == row.id,
            ClassPlanAssignment.status == "active",
        )
    ) or 0
    return _class_payload(row, int(member_count), int(plan_count))


def list_members(db: Session, class_id: str) -> list[dict[str, Any]]:
    rows = db.execute(
        select(ClassMembership, User)
        .join(User, User.id == ClassMembership.user_id)
        .where(
            ClassMembership.class_id == class_id,
            ClassMembership.status == "active",
        )
        .order_by(User.nickname, User.created_at)
    ).all()
    return [
        {
            **_student_payload(user),
            "joined_at": membership.joined_at,
        }
        for membership, user in rows
    ]


def add_members(
    db: Session,
    *,
    row: StudentClass,
    user_ids: list[str],
) -> dict[str, Any]:
    if row.status != "active":
        raise AppError(409, "CLASS_ARCHIVED", "班级已归档")
    unique_ids = list(dict.fromkeys(str(item) for item in user_ids if item))
    if not unique_ids:
        raise AppError(400, "CLASS_STUDENTS_EMPTY", "请选择学生")
    users = list(db.scalars(select(User).where(User.id.in_(unique_ids))))
    found = {user.id: user for user in users}
    added: list[str] = []
    skipped: list[dict[str, str]] = []
    for user_id in unique_ids:
        user = found.get(user_id)
        if user is None or user.merged_into_id or user.status != "active":
            skipped.append({"user_id": user_id, "reason": "unavailable"})
            continue
        membership = db.scalar(
            select(ClassMembership).where(
                ClassMembership.class_id == row.id,
                ClassMembership.user_id == user.id,
            )
        )
        if membership is None:
            membership = ClassMembership(
                class_id=row.id,
                user_id=user.id,
                status="active",
            )
            db.add(membership)
        else:
            membership.status = "active"
            membership.removed_at = None
        db.flush()
        _set_assignment_visibility(db, row.id, user.id, True)
        _enroll_user_in_active_class_plans(db, row, user)
        added.append(user.id)
    db.commit()
    return {"added": added, "skipped": skipped}


def remove_member(db: Session, *, row: StudentClass, user_id: str) -> dict[str, Any]:
    membership = db.scalar(
        select(ClassMembership).where(
            ClassMembership.class_id == row.id,
            ClassMembership.user_id == user_id,
        )
    )
    if membership is None:
        raise AppError(404, "CLASS_MEMBER_NOT_FOUND", "学生不在班级中")
    membership.status = "removed"
    membership.removed_at = utcnow()
    _set_assignment_visibility(db, row.id, user_id, False)
    db.commit()
    return {"ok": True}


def _set_assignment_visibility(
    db: Session, class_id: str, user_id: str, visible: bool
) -> None:
    rows = db.scalars(
        select(StudyPlanAssignment).where(
            StudyPlanAssignment.class_id == class_id,
            StudyPlanAssignment.user_id == user_id,
        )
    ).all()
    for assignment in rows:
        assignment.visible = visible


def _valid_dates(
    start_date: date, end_date: date, study_dates: list[date]
) -> list[date]:
    study_plans.validate_range(start_date, end_date)
    values = sorted({item for item in study_dates if item is not None})
    if not values:
        raise AppError(400, "CLASS_PLAN_DATES_EMPTY", "请选择学习日期")
    if len(values) > 366:
        raise AppError(400, "CLASS_PLAN_DATES_TOO_MANY", "学习日期过多")
    if values[0] < start_date or values[-1] > end_date:
        raise AppError(400, "CLASS_PLAN_DATE_RANGE", "学习日期必须在起止日期内")
    return values


def preview_class_plan_assignment(
    db: Session,
    *,
    plan: StudyPlan,
    start_date: date,
    end_date: date,
    study_dates: list[date],
) -> dict[str, Any]:
    if plan.status != "active":
        raise AppError(409, "PLAN_ARCHIVED", "计划已归档，不能分配")
    items = study_plans.plan_items_for_plan(db, plan.id)
    if not items:
        raise AppError(409, "PLAN_EMPTY", "学习计划还没有学习项")
    values = _valid_dates(start_date, end_date, study_dates)
    indexes = study_plans.distribute_item_indexes(len(items), len(values))
    by_day: dict[int, list[dict[str, Any]]] = {}
    for item, day_index in zip(items, indexes):
        by_day.setdefault(day_index, []).append(item)
    total_questions = sum(int(item.get("question_count") or 0) for item in items)
    return {
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "total_items": len(items),
        "total_questions": total_questions,
        "days": [
            {
                "date": value.isoformat(),
                "day_index": index,
                "item_count": len(by_day.get(index, [])),
                "items": [
                    {
                        "title": item.get("title") or item.get("homework_title") or "",
                        "homework_id": item.get("homework_id"),
                    }
                    for item in by_day.get(index, [])
                ],
            }
            for index, value in enumerate(values)
        ],
    }


def create_class_plan_assignment(
    db: Session,
    *,
    row: StudentClass,
    plan: StudyPlan,
    start_date: date,
    end_date: date,
    study_dates: list[date],
    assigned_by: Optional[str],
) -> dict[str, Any]:
    if row.status != "active":
        raise AppError(409, "CLASS_ARCHIVED", "班级已归档")
    if plan.subject_id != row.subject_id:
        raise AppError(400, "CLASS_PLAN_SUBJECT", "计划与班级科目不一致")
    preview = preview_class_plan_assignment(
        db,
        plan=plan,
        start_date=start_date,
        end_date=end_date,
        study_dates=study_dates,
    )
    items = study_plans.plan_items_for_plan(db, plan.id)
    if not items:
        raise AppError(409, "PLAN_EMPTY", "学习计划还没有学习项")
    for item in items:
        homework = db.get(ClassroomHomework, str(item["homework_id"]))
        if homework is None or homework.status != "active":
            raise AppError(409, "HOMEWORK_UNAVAILABLE", "计划中包含不可用的课堂作业")
        if not homework.question_count:
            raise AppError(409, "HOMEWORK_EMPTY", "计划中包含没有题目的课堂作业")
    total_questions = sum(int(item.get("question_count") or 0) for item in items)
    if total_questions > study_plans.MAX_ASSIGNMENT_QUESTIONS:
        raise AppError(400, "ASSIGNMENT_TOO_LARGE", "计划题目总数超过上限")
    values = _valid_dates(start_date, end_date, study_dates)

    existing = db.scalar(
        select(ClassPlanAssignment.id).where(
            ClassPlanAssignment.class_id == row.id,
            ClassPlanAssignment.plan_id == plan.id,
            ClassPlanAssignment.status == "active",
        )
    )
    if existing:
        raise AppError(409, "CLASS_PLAN_ALREADY_ASSIGNED", "该计划已分配给班级")

    class_plan = ClassPlanAssignment(
        class_id=row.id,
        plan_id=plan.id,
        subject_id=plan.subject_id,
        start_date=start_date,
        end_date=end_date,
        status="active",
        active_slot="1",
        assigned_by=assigned_by,
    )
    db.add(class_plan)
    db.flush()
    for index, value in enumerate(values):
        db.add(
            ClassPlanDay(
                class_plan_assignment_id=class_plan.id,
                study_date=value,
                position=index,
            )
        )
    for index, item in enumerate(items, start=1):
        db.add(
            ClassPlanItem(
                class_plan_assignment_id=class_plan.id,
                plan_item_id=str(item["id"]),
                homework_id=str(item["homework_id"]),
                position=index,
                title=str(item.get("title") or item.get("homework_title") or ""),
                question_count=int(item.get("question_count") or 0),
            )
        )
    db.flush()

    members = list(
        db.scalars(
            select(ClassMembership).where(
                ClassMembership.class_id == row.id,
                ClassMembership.status == "active",
            )
        )
    )
    assigned: list[str] = []
    for membership in members:
        user = db.get(User, membership.user_id)
        if user is None or user.merged_into_id or user.status != "active":
            continue
        _materialize_for_user(db, class_plan, plan, user)
        assigned.append(user.id)
    db.commit()
    return {
        "id": class_plan.id,
        "assigned_student_ids": assigned,
        "assigned_count": len(assigned),
        "preview": preview,
    }


def _materialize_for_user(
    db: Session,
    class_plan: ClassPlanAssignment,
    plan: StudyPlan,
    user: User,
) -> Optional[StudyPlanAssignment]:
    existing = db.scalar(
        select(StudyPlanAssignment).where(
            StudyPlanAssignment.class_plan_assignment_id == class_plan.id,
            StudyPlanAssignment.user_id == user.id,
        )
    )
    if existing is not None:
        existing.visible = True
        return existing

    days = list(
        db.scalars(
            select(ClassPlanDay)
            .where(ClassPlanDay.class_plan_assignment_id == class_plan.id)
            .order_by(ClassPlanDay.position)
        )
    )
    items = list(
        db.scalars(
            select(ClassPlanItem)
            .where(ClassPlanItem.class_plan_assignment_id == class_plan.id)
            .order_by(ClassPlanItem.position)
        )
    )
    if not days or not items:
        return None
    dates = [day.study_date for day in days]
    indexes = study_plans.distribute_item_indexes(len(items), len(dates))
    total_questions = 0
    tasks: list[StudyPlanTask] = []
    seen_per_day: Counter[int] = Counter()
    for item, day_index in zip(items, indexes):
        homework = db.get(ClassroomHomework, item.homework_id)
        if homework is None or homework.status != "active":
            continue
        day_position = seen_per_day[day_index]
        seen_per_day[day_index] += 1
        total_questions += int(item.question_count or homework.question_count or 0)
        tasks.append(
            StudyPlanTask(
                assignment_id="",  # filled after assignment flush
                user_id=user.id,
                plan_id=plan.id,
                plan_item_id=item.plan_item_id,
                homework_id=homework.id,
                day_index=day_index,
                study_date=dates[day_index],
                sort_order=day_position,
                plan_title=plan.title,
                plan_version=plan.version,
                plan_color=plan.color,
                item_title=item.title or homework.title,
                homework_version=homework.version,
                homework_title=homework.title,
                note=(homework.note or "") if homework.note_visible else "",
                unit_id=homework.unit_id,
                unit_title=homework.unit_title,
                topic_id=homework.topic_id,
                topic_title=homework.topic_title,
                question_count=int(homework.question_count or 0),
            )
        )
    if not tasks:
        return None
    assignment = StudyPlanAssignment(
        plan_id=plan.id,
        user_id=user.id,
        class_id=class_plan.class_id,
        class_plan_assignment_id=class_plan.id,
        visible=True,
        source="class",
        plan_title=plan.title,
        plan_version=plan.version,
        subject_id=plan.subject_id,
        start_date=class_plan.start_date,
        end_date=class_plan.end_date,
        status="active",
        active_slot=None,
        total_items=len(tasks),
        total_questions=total_questions,
        total_task_days=len({task.study_date for task in tasks}),
    )
    db.add(assignment)
    db.flush()
    for task in tasks:
        task.assignment_id = assignment.id
        db.add(task)
    db.flush()
    return assignment


def _enroll_user_in_active_class_plans(
    db: Session, row: StudentClass, user: User
) -> None:
    today = shanghai_date(utcnow())
    plans = list(
        db.scalars(
            select(ClassPlanAssignment).where(
                ClassPlanAssignment.class_id == row.id,
                ClassPlanAssignment.status == "active",
                ClassPlanAssignment.end_date >= today,
            )
        )
    )
    for class_plan in plans:
        plan = db.get(StudyPlan, class_plan.plan_id)
        if plan is None:
            continue
        _materialize_for_user(db, class_plan, plan, user)


def list_class_plan_assignments(
    db: Session, class_id: str
) -> list[dict[str, Any]]:
    rows = list(
        db.scalars(
            select(ClassPlanAssignment)
            .where(ClassPlanAssignment.class_id == class_id)
            .order_by(ClassPlanAssignment.created_at.desc())
        )
    )
    plan_ids = [row.plan_id for row in rows]
    plans = {
        plan.id: plan
        for plan in db.scalars(select(StudyPlan).where(StudyPlan.id.in_(plan_ids)))
    } if plan_ids else {}
    out = []
    for row in rows:
        assignments = list(
            db.scalars(
                select(StudyPlanAssignment).where(
                    StudyPlanAssignment.class_plan_assignment_id == row.id
                )
            )
        )
        days = list(
            db.scalars(
                select(ClassPlanDay)
                .where(ClassPlanDay.class_plan_assignment_id == row.id)
                .order_by(ClassPlanDay.position)
            )
        )
        plan = plans.get(row.plan_id)
        visible_assignments = [item for item in assignments if item.visible]
        completed = sum(1 for item in visible_assignments if item.status == "completed")
        out.append(
            {
                "id": row.id,
                "class_id": row.class_id,
                "plan_id": row.plan_id,
                "plan_title": plan.title if plan else "",
                "plan_color": plan.color if plan else "primary",
                "start_date": row.start_date.isoformat(),
                "end_date": row.end_date.isoformat(),
                "study_dates": [day.study_date.isoformat() for day in days],
                "status": row.status,
                "student_count": len(visible_assignments),
                "completed_students": completed,
                "total_items": sum(item.total_items for item in visible_assignments),
                "completed_items": sum(item.completed_items for item in visible_assignments),
                "created_at": row.created_at,
            }
        )
    return out


def cancel_class_plan_assignment(
    db: Session,
    *,
    class_plan: ClassPlanAssignment,
    admin_id: Optional[str],
    reason: Optional[str] = None,
) -> dict[str, Any]:
    if class_plan.status == "cancelled":
        return {"id": class_plan.id, "status": "cancelled", "already": True}
    class_plan.status = "cancelled"
    class_plan.active_slot = None
    class_plan.cancelled_at = utcnow()
    class_plan.cancelled_by = admin_id
    assignments = list(
        db.scalars(
            select(StudyPlanAssignment).where(
                StudyPlanAssignment.class_plan_assignment_id == class_plan.id
            )
        )
    )
    for assignment in assignments:
        study_plans.cancel_assignment(
            db, assignment, admin_id, reason, commit=False
        )
    db.commit()
    return {"id": class_plan.id, "status": "cancelled", "already": False}
