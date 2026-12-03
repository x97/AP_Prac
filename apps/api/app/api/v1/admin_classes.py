from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.api.v1.schemas import (
    ClassCreate,
    ClassMembersAdd,
    ClassPlanAssign,
    ClassPlanAssignPreview,
    ClassUpdate,
)
from app.core.admin_deps import get_current_admin, require_admin_roles
from app.core.db import get_db
from app.core.errors import AppError
from app.services import classes, subject_catalog
from app.services.admin_auth import record_audit
from app.users.models import AdminUser, ClassPlanAssignment, StudyPlan

router = APIRouter(prefix="/admin", tags=["admin-classes"])
WRITE_ROLES = ("super_admin", "content_editor")


def _admin_subject(subject: Optional[str]) -> str:
    subject_id = (subject or "psychology").strip().lower()
    if not subject_catalog.get_subject_config(subject_id):
        raise AppError(400, "SUBJECT_INVALID", "科目分类不存在")
    return subject_id


@router.get("/classes")
def list_classes(
    q: Optional[str] = None,
    status: str = "active",
    subject: Optional[str] = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(get_current_admin),
):
    return classes.list_classes(
        db,
        subject_id=_admin_subject(subject),
        q=q,
        status=status,
        limit=limit,
        offset=offset,
    )


@router.post("/classes")
def create_class(
    body: ClassCreate,
    request: Request,
    subject: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin_roles(*WRITE_ROLES)),
):
    subject_id = _admin_subject(body.subject_id or subject)
    result = classes.create_class(
        db,
        subject_id=subject_id,
        name=body.name,
        note=body.note,
        created_by=admin.id,
    )
    record_audit(
        db,
        admin,
        "class.create",
        target_type="class",
        target_id=result["id"],
        detail={"subject_id": subject_id},
        request=request,
    )
    db.commit()
    return result


@router.get("/classes/{class_id}")
def get_class(
    class_id: str,
    subject: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(get_current_admin),
):
    row = classes.get_class(db, class_id, _admin_subject(subject))
    return {
        **classes._class_payload(
            row,
            len(classes.list_members(db, row.id)),
            len(
                [
                    item
                    for item in classes.list_class_plan_assignments(db, row.id)
                    if item["status"] == "active"
                ]
            ),
        ),
        "students": classes.list_members(db, row.id),
        "plan_assignments": classes.list_class_plan_assignments(db, row.id),
    }


@router.patch("/classes/{class_id}")
def update_class(
    class_id: str,
    body: ClassUpdate,
    request: Request,
    subject: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin_roles(*WRITE_ROLES)),
):
    row = classes.get_class(db, class_id, _admin_subject(subject))
    result = classes.update_class(
        db, row, name=body.name, note=body.note, status=body.status
    )
    record_audit(
        db,
        admin,
        "class.update",
        target_type="class",
        target_id=class_id,
        detail={"fields": sorted(body.model_dump(exclude_unset=True))},
        request=request,
    )
    db.commit()
    return result


@router.get("/classes/{class_id}/students")
def list_class_students(
    class_id: str,
    subject: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(get_current_admin),
):
    row = classes.get_class(db, class_id, _admin_subject(subject))
    return {"students": classes.list_members(db, row.id)}


@router.post("/classes/{class_id}/students")
def add_class_students(
    class_id: str,
    body: ClassMembersAdd,
    request: Request,
    subject: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin_roles(*WRITE_ROLES)),
):
    row = classes.get_class(db, class_id, _admin_subject(subject))
    result = classes.add_members(db, row=row, user_ids=body.student_ids)
    record_audit(
        db,
        admin,
        "class.students.add",
        target_type="class",
        target_id=class_id,
        detail={"added": len(result["added"]), "skipped": len(result["skipped"])},
        request=request,
    )
    db.commit()
    return result


@router.delete("/classes/{class_id}/students/{user_id}")
def remove_class_student(
    class_id: str,
    user_id: str,
    request: Request,
    subject: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin_roles(*WRITE_ROLES)),
):
    row = classes.get_class(db, class_id, _admin_subject(subject))
    result = classes.remove_member(db, row=row, user_id=user_id)
    record_audit(
        db,
        admin,
        "class.students.remove",
        target_type="class",
        target_id=class_id,
        detail={"user_id": user_id},
        request=request,
    )
    db.commit()
    return result


@router.get("/classes/{class_id}/plan-assignments")
def list_class_plan_assignments(
    class_id: str,
    subject: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(get_current_admin),
):
    row = classes.get_class(db, class_id, _admin_subject(subject))
    return {"assignments": classes.list_class_plan_assignments(db, row.id)}


@router.post("/classes/{class_id}/plan-assignments/preview")
def preview_class_plan(
    class_id: str,
    body: ClassPlanAssignPreview,
    subject: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin_roles(*WRITE_ROLES)),
):
    row = classes.get_class(db, class_id, _admin_subject(subject))
    plan = db.get(StudyPlan, body.plan_id)
    if plan is None or plan.subject_id != row.subject_id:
        raise AppError(404, "PLAN_NOT_FOUND", "学习计划不存在")
    return classes.preview_class_plan_assignment(
        db,
        plan=plan,
        start_date=body.start_date,
        end_date=body.end_date,
        study_dates=body.study_dates,
    )


@router.post("/classes/{class_id}/plan-assignments")
def assign_class_plan(
    class_id: str,
    body: ClassPlanAssign,
    request: Request,
    subject: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin_roles(*WRITE_ROLES)),
):
    row = classes.get_class(db, class_id, _admin_subject(subject))
    plan = db.get(StudyPlan, body.plan_id)
    if plan is None or plan.subject_id != row.subject_id:
        raise AppError(404, "PLAN_NOT_FOUND", "学习计划不存在")
    result = classes.create_class_plan_assignment(
        db,
        row=row,
        plan=plan,
        start_date=body.start_date,
        end_date=body.end_date,
        study_dates=body.study_dates,
        assigned_by=admin.id,
    )
    record_audit(
        db,
        admin,
        "class.plan.assign",
        target_type="class",
        target_id=class_id,
        detail={
            "plan_id": plan.id,
            "class_plan_assignment_id": result["id"],
            "student_count": result["assigned_count"],
        },
        request=request,
    )
    db.commit()
    return result


@router.post("/classes/{class_id}/plan-assignments/{class_plan_id}/cancel")
def cancel_class_plan(
    class_id: str,
    class_plan_id: str,
    request: Request,
    subject: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin_roles(*WRITE_ROLES)),
):
    row = classes.get_class(db, class_id, _admin_subject(subject))
    class_plan = db.get(ClassPlanAssignment, class_plan_id)
    if class_plan is None or class_plan.class_id != row.id:
        raise AppError(404, "CLASS_PLAN_NOT_FOUND", "班级计划不存在")
    result = classes.cancel_class_plan_assignment(
        db, class_plan=class_plan, admin_id=admin.id
    )
    record_audit(
        db,
        admin,
        "class.plan.cancel",
        target_type="class",
        target_id=class_id,
        detail={"class_plan_assignment_id": class_plan_id},
        request=request,
    )
    db.commit()
    return result
