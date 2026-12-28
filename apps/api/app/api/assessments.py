from __future__ import annotations

import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.serializers import assessment_out, grade_out, iso, project_brief, user_brief
from app.api.utils import get_or_404, page_params, paginate, parse_uuid
from app.core.audit import record_audit
from app.core.deps import get_current_user, get_db, require_perms
from app.core.errors import AppError, conflict, forbidden, not_found, unprocessable
from app.core.permissions import has_perm, primary_role, role_names
from app.core.settings_service import get_setting
from app.core.utils import ensure_utc, utcnow
from app.models.ai import AIUsageRecord
from app.models.assessment import (
    Assessment,
    AssessmentRubric,
    Grade,
    GradeAppeal,
    GradeModeration,
    GradeScaleBand,
    RubricCriterion,
)
from app.models.auth import User
from app.models.development import Assignment, Milestone, ProjectStage, Submission
from app.models.projects import Project, ProjectMember
from app.models.university import Semester
from app.services import notifications as notify_svc
from app.services.access import (
    accessible_project_ids,
    can_review_project,
    chancellor_ids,
    get_project,
    is_chancellor,
    is_supervisor,
    member_user_ids,
    supervisor_user_ids,
)
from app.services.assessment_service import (
    active_rubric,
    compute_score_summary,
    criterion_map,
    letter_for_percentage,
    normalize_scores,
    serialize_bands,
)
from app.services.project_service import latest_submissions_map

router = APIRouter(tags=["Assessment & Grades"])

STAFF_GRADE_PERMS = ("assessments:view_all", "assessments:approve", "assessments:grade_supervisor", "assessments:grade_panel")


# =========================================================================== helpers
def rubric_out(r: AssessmentRubric) -> dict:
    return {
        "id": str(r.id), "name": r.name, "description": r.description, "total_points": r.total_points,
        "version": r.version, "is_active": r.is_active,
        "academic_session_id": str(r.academic_session_id) if r.academic_session_id else None,
        "created_at": iso(r.created_at),
        "criteria": [
            {
                "id": str(c.id), "key": c.key, "name": c.name, "description": c.description, "weight": c.weight,
                "max_score": c.max_score, "stage_numbers": c.stage_numbers or [], "order_index": c.order_index,
            }
            for c in sorted(r.criteria, key=lambda x: x.order_index)
        ],
    }


def appeal_out(a: GradeAppeal, db: Session | None = None) -> dict:
    data = {
        "id": str(a.id), "grade_id": str(a.grade_id), "student_id": str(a.student_id), "reason": a.reason,
        "evidence": a.evidence or [], "status": a.status, "resolution": a.resolution,
        "resolved_by": str(a.resolved_by) if a.resolved_by else None, "resolved_at": iso(a.resolved_at),
        "submitted_at": iso(a.created_at), "updated_at": iso(a.updated_at),
    }
    if db is not None:
        grade = db.get(Grade, a.grade_id)
        if grade is not None:
            data["grade"] = {"id": str(grade.id), "project_id": str(grade.project_id), "project_title": grade.project.title if grade.project else None,
                             "percentage": grade.percentage, "letter_grade": grade.letter_grade, "status": grade.status}
            data["student"] = user_brief(grade.student)
    return data


def _current_semester(db: Session) -> Semester | None:
    sid = get_setting(db, "academic.current_semester_id")
    if not sid:
        return None
    try:
        return db.get(Semester, uuid.UUID(str(sid)))
    except (ValueError, TypeError):
        return None


def _ensure_not_locked(db: Session) -> Semester | None:
    sem = _current_semester(db)
    if sem is not None and sem.is_locked:
        raise AppError(409, "semester_locked", f"Semester '{sem.name}' is locked. Grade and assessment changes are blocked until it is unlocked.")
    return sem


def _is_staff_grader(user: User) -> bool:
    return any(has_perm(user, p) for p in STAFF_GRADE_PERMS) or is_chancellor(user)


def _grade_staff_access(db: Session, user: User, grade: Grade) -> Project:
    if not _is_staff_grader(user):
        raise forbidden("You do not have permission to manage grades.")
    return get_project(db, user, grade.project_id)


# =========================================================================== rubrics
class CriterionIn(BaseModel):
    key: str = Field(min_length=2, max_length=60, pattern=r"^[a-z0-9_]+$")
    name: str = Field(min_length=2, max_length=200)
    description: str | None = None
    weight: float = Field(gt=0, le=100)
    max_score: float = Field(default=100.0, gt=0, le=1000)
    stage_numbers: list[int] = Field(default_factory=list)
    order_index: int = 0


class RubricIn(BaseModel):
    name: str = Field(min_length=3, max_length=200)
    description: str | None = None
    total_points: float = 100.0
    criteria: list[CriterionIn] = Field(min_length=1)


class RubricPatch(BaseModel):
    name: str | None = None
    description: str | None = None


@router.get("/rubrics")
def list_rubrics(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    q = db.query(AssessmentRubric)
    if not (has_perm(user, "assessments:manage_rubrics") or has_perm(user, "assessments:approve") or has_perm(user, "assessments:view_all")):
        q = q.filter(AssessmentRubric.is_active.is_(True))
    rows = q.order_by(AssessmentRubric.version.desc()).all()
    return [rubric_out(r) for r in rows]


@router.post("/rubrics", status_code=201)
def create_rubric(payload: RubricIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("assessments:manage_rubrics"))):
    keys = [c.key for c in payload.criteria]
    if len(set(keys)) != len(keys):
        raise unprocessable("Criterion keys must be unique within a rubric.", "duplicate_criterion_key")
    total_weight = sum(c.weight for c in payload.criteria)
    if abs(total_weight - 100.0) > 0.01:
        raise unprocessable(f"Criterion weights must add up to 100 (currently {round(total_weight, 2)}).", "invalid_weights")
    version = (db.query(func.max(AssessmentRubric.version)).scalar() or 0) + 1
    rubric = AssessmentRubric(
        name=payload.name.strip(), description=payload.description, total_points=payload.total_points,
        version=version, is_active=False, created_by=actor.id,
    )
    db.add(rubric)
    db.flush()
    for idx, c in enumerate(payload.criteria):
        db.add(RubricCriterion(
            rubric_id=rubric.id, key=c.key, name=c.name.strip(), description=c.description, weight=c.weight,
            max_score=c.max_score, stage_numbers=[s for s in c.stage_numbers if 1 <= s <= 10], order_index=c.order_index or idx,
        ))
    db.flush()
    record_audit(db, actor, "assessment.rubric_created", "assessment_rubric", rubric.id, {"version": version, "criteria": keys}, request)
    db.commit()
    db.refresh(rubric)
    return rubric_out(rubric)


@router.patch("/rubrics/{rubric_id}")
def update_rubric(rubric_id: str, payload: RubricPatch, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("assessments:manage_rubrics"))):
    rubric = get_or_404(db, AssessmentRubric, rubric_id, "Rubric")
    if rubric.is_active:
        raise conflict("The active rubric cannot be edited. Create a new rubric version and activate it instead.", "rubric_active_readonly")
    data = payload.model_dump(exclude_unset=True)
    for field in ("name", "description"):
        if field in data and data[field] is not None:
            setattr(rubric, field, data[field])
    record_audit(db, actor, "assessment.rubric_updated", "assessment_rubric", rubric.id, {"fields": sorted(data.keys())}, request)
    db.commit()
    db.refresh(rubric)
    return rubric_out(rubric)


@router.post("/rubrics/{rubric_id}/activate")
def activate_rubric(rubric_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("assessments:manage_rubrics"))):
    rubric = get_or_404(db, AssessmentRubric, rubric_id, "Rubric")
    db.query(AssessmentRubric).filter(AssessmentRubric.id != rubric.id).update({"is_active": False}, synchronize_session=False)
    rubric.is_active = True
    record_audit(db, actor, "assessment.rubric_activated", "assessment_rubric", rubric.id, {"version": rubric.version}, request)
    db.commit()
    db.refresh(rubric)
    return rubric_out(rubric)


# =========================================================================== grade scale
class BandIn(BaseModel):
    name: str | None = None
    letter: str = Field(min_length=1, max_length=8)
    min_percentage: float = Field(ge=0, le=100)
    max_percentage: float = Field(ge=0, le=100)
    grade_point: float = Field(ge=0, le=5)
    is_active: bool = True


class GradeScaleIn(BaseModel):
    bands: list[BandIn] = Field(min_length=1)


@router.get("/grade-scale")
def get_grade_scale(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return {"bands": serialize_bands(db)}


@router.put("/grade-scale")
def put_grade_scale(payload: GradeScaleIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("assessments:manage_rubrics"))):
    ordered = sorted(payload.bands, key=lambda b: b.min_percentage, reverse=True)
    for b in ordered:
        if b.max_percentage <= b.min_percentage:
            raise unprocessable(f"Band {b.letter}: max_percentage must be greater than min_percentage.", "invalid_band")
    for higher, lower in zip(ordered, ordered[1:]):
        if lower.max_percentage > higher.min_percentage + 0.01:
            raise unprocessable(f"Bands {higher.letter} and {lower.letter} overlap.", "overlapping_bands")
    active = db.query(GradeScaleBand).all()
    for b in active:
        db.delete(b)
    db.flush()
    for idx, b in enumerate(sorted(ordered, key=lambda x: x.min_percentage)):
        db.add(GradeScaleBand(
            name=(b.name or "AUST Standard")[:80], letter=b.letter.strip(), min_percentage=b.min_percentage,
            max_percentage=b.max_percentage, grade_point=b.grade_point, is_active=b.is_active, order_index=idx,
        ))
    record_audit(db, actor, "assessment.grade_scale_updated", "grade_scale", None, {"bands": [f"{b.letter}:{b.min_percentage}-{b.max_percentage}" for b in ordered]}, request)
    db.commit()
    return {"bands": serialize_bands(db)}


# =========================================================================== assessments
def _assessment_map_access(db: Session, user: User, assessment: Assessment) -> Project:
    project = db.get(Project, assessment.project_id)
    if project is None:
        raise not_found("Assessment")
    if assessment.assessor_id == user.id:
        get_project(db, user, project.id)
        return project
    if not (has_perm(user, "assessments:view_all") or has_perm(user, "assessments:approve") or has_perm(user, "projects:review")):
        raise not_found("Assessment")
    return get_project(db, user, project.id)


@router.post("/submissions/{submission_id}/ai-evaluate")
def ai_evaluate_submission(submission_id: str, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.development import Submission
    from app.services.ai_service import evaluate_submission

    s = get_or_404(db, Submission, submission_id, "Submission")
    project = get_project(db, user, s.project_id)
    if not (can_review_project(db, user, project) or is_supervisor(db, user, project.id) or is_chancellor(user) or any(m.is_active and m.user_id == user.id for m in project.members)):
        raise forbidden("You cannot request an AI evaluation for this submission.")
    assessment = evaluate_submission(db, s, background_tasks=background_tasks, actor=user)
    record_audit(db, user, "assessment.ai_evaluation_requested", "submission", s.id, {"assessment_id": str(assessment.id) if assessment else None, "project_id": str(project.id)}, request)
    db.commit()
    db.refresh(assessment)
    return assessment_out(assessment)


class ScoreIn(BaseModel):
    criterion_key: str
    score: float
    comment: str | None = None


class AssessmentIn(BaseModel):
    rubric_id: uuid.UUID | None = None
    scores: list[ScoreIn] = Field(min_length=1)
    strengths: str | None = None
    weaknesses: str | None = None
    missing_requirements: str | None = None
    recommendations: str | None = None
    comments: str | None = None


def _assessor_type(user: User, project: Project, db: Session) -> str:
    if has_perm(user, "assessments:grade_supervisor") and (is_supervisor(db, user, project.id) or is_chancellor(user) or has_perm(user, "projects:view_all")):
        return "supervisor"
    if has_perm(user, "assessments:grade_panel"):
        return "panel"
    if has_perm(user, "assessments:grade_supervisor"):
        return "supervisor"
    raise forbidden("You do not have permission to grade submissions.")


@router.post("/submissions/{submission_id}/assessments", status_code=201)
def create_assessment(submission_id: str, payload: AssessmentIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    from app.models.development import Submission

    _ensure_not_locked(db)
    s = get_or_404(db, Submission, submission_id, "Submission")
    project = get_project(db, actor, s.project_id)
    assessor_type = _assessor_type(actor, project, db)
    if s.status in {"revision_requested"}:
        raise conflict("A submission with a requested revision cannot be graded until it is resubmitted.", "submission_revision_pending")
    rubric = db.get(AssessmentRubric, payload.rubric_id) if payload.rubric_id else active_rubric(db)
    if rubric is None:
        raise AppError(500, "rubric_missing", "No assessment rubric is configured.")
    criteria = criterion_map(rubric)
    unknown = [row.criterion_key for row in payload.scores if row.criterion_key not in criteria]
    if unknown:
        raise unprocessable("Unknown rubric criteria: " + ", ".join(sorted(set(unknown))), "unknown_criteria", fields={"unknown_criteria": sorted(set(unknown))})
    valid_rows = [row for row in payload.scores if any(row.criterion_key == r.criterion_key for r in payload.scores)]
    seen = set()
    raw_scores = []
    for row in payload.scores:
        if row.criterion_key in seen:
            continue
        seen.add(row.criterion_key)
        raw_scores.append({"criterion_key": row.criterion_key, "score": row.score, "comment": row.comment})
    scores = normalize_scores(rubric, raw_scores)
    if not scores:
        raise unprocessable("Provide valid scores for at least one rubric criterion.", "scores_required")
    summary = compute_score_summary(rubric, scores)
    letter, _ = letter_for_percentage(db, summary["percentage"])
    assessment = Assessment(
        project_id=project.id, submission_id=s.id, rubric_id=rubric.id, stage_number=s.assignment.stage_number if s.assignment else project.current_stage,
        assessor_id=actor.id, assessor_type=assessor_type, scores=scores, total_score=summary["total_score"],
        percentage=summary["percentage"], letter_grade=letter, strengths=payload.strengths, weaknesses=payload.weaknesses,
        missing_requirements=payload.missing_requirements, recommendations=payload.recommendations, comments=payload.comments,
        status="submitted", submitted_at=utcnow(),
    )
    db.add(assessment)
    if s.status in {"submitted", "under_review"}:
        s.status = "under_review"
    db.flush()
    record_audit(db, actor, "assessment.submitted", "assessment", assessment.id, {
        "project_id": str(project.id), "submission_id": str(s.id), "assessor_type": assessor_type,
        "percentage": summary["percentage"], "completeness": summary["completeness"],
    }, request)
    if assessor_type == "panel":
        notify_svc.notify_many(
            db, supervisor_user_ids(db, project.id), "assessment_submitted", "Panel assessment submitted for approval",
            f"A panel assessment for '{s.assignment.title if s.assignment else 'submission'}' in {project.title} is awaiting approval.",
            link=f"/app/projects/{project.id}?tab=assessments", data={"project_id": str(project.id), "assessment_id": str(assessment.id)}, background_tasks=background_tasks,
        )
    db.commit()
    db.refresh(assessment)
    return assessment_out(assessment)


@router.get("/assessments/{assessment_id}")
def get_assessment(assessment_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a = get_or_404(db, Assessment, assessment_id, "Assessment")
    _assessment_map_access(db, user, a)
    return assessment_out(a)


@router.get("/projects/{project_id}/assessments")
def list_project_assessments(project_id: str, stage_number: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    if not (has_perm(user, "assessments:view_all") or has_perm(user, "assessments:approve") or has_perm(user, "projects:review")):
        raise forbidden("You do not have permission to view assessments for this project.")
    q = db.query(Assessment).filter(Assessment.project_id == project.id)
    if stage_number:
        q = q.filter(Assessment.stage_number == stage_number)
    return [assessment_out(a) for a in q.order_by(Assessment.created_at.desc()).all()]


class AssessmentPatch(BaseModel):
    scores: list[ScoreIn] | None = None
    strengths: str | None = None
    weaknesses: str | None = None
    missing_requirements: str | None = None
    recommendations: str | None = None
    comments: str | None = None


@router.patch("/assessments/{assessment_id}")
def edit_assessment(assessment_id: str, payload: AssessmentPatch, request: Request, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    _ensure_not_locked(db)
    a = get_or_404(db, Assessment, assessment_id, "Assessment")
    if a.assessor_type == "ai" or a.status == "ai_suggested":
        raise conflict("AI suggestions are provisional and cannot be edited as official assessments. Submit your own assessment instead.", "ai_suggestion_not_editable")
    if a.assessor_id != actor.id:
        raise forbidden("Only the assessor who submitted this assessment can edit it while it is provisional.")
    if a.status != "submitted":
        raise conflict(f"Only assessments in 'submitted' status can be edited (current: {a.status}).", "assessment_not_editable")
    data = payload.model_dump(exclude_unset=True)
    if data.get("scores") is not None:
        rubric = db.get(AssessmentRubric, a.rubric_id)
        criteria = criterion_map(rubric)
        raw = [{"criterion_key": r["criterion_key"], "score": r["score"], "comment": r.get("comment")} for r in data["scores"]]
        unknown = [r["criterion_key"] for r in raw if r["criterion_key"] not in criteria]
        if unknown:
            raise unprocessable("Unknown rubric criteria: " + ", ".join(sorted(set(unknown))), "unknown_criteria")
        scores = normalize_scores(rubric, raw)
        if not scores:
            raise unprocessable("Provide valid scores for at least one rubric criterion.", "scores_required")
        summary = compute_score_summary(rubric, scores)
        letter, _ = letter_for_percentage(db, summary["percentage"])
        a.scores = scores
        a.total_score = summary["total_score"]
        a.percentage = summary["percentage"]
        a.letter_grade = letter
    for field in ("strengths", "weaknesses", "missing_requirements", "recommendations", "comments"):
        if field in data:
            setattr(a, field, data[field])
    record_audit(db, actor, "assessment.updated", "assessment", a.id, {"fields": sorted(data.keys())}, request)
    db.commit()
    db.refresh(a)
    return assessment_out(a)


class AssessmentRejectIn(BaseModel):
    reason: str = Field(min_length=3, max_length=3000)


def _approval_access(db: Session, actor: User, a: Assessment) -> Project:
    if not has_perm(actor, "assessments:approve"):
        raise forbidden("You do not have permission to approve assessments.")
    project = get_project(db, actor, a.project_id)
    return project


@router.post("/assessments/{assessment_id}/approve")
def approve_assessment(assessment_id: str, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    _ensure_not_locked(db)
    a = get_or_404(db, Assessment, assessment_id, "Assessment")
    project = _approval_access(db, actor, a)
    if a.assessor_id is not None and a.assessor_id == actor.id:
        raise forbidden("Assessors cannot approve or reject their own assessments.")
    if a.assessor_type == "ai" or a.status == "ai_suggested":
        raise conflict("AI suggestions are never official and cannot be approved. Submit an assessor's own assessment instead.", "ai_suggestion_cannot_be_approved")
    if a.status != "submitted":
        raise conflict(f"Only assessments in 'submitted' status can be approved (current: {a.status}).", "assessment_not_submitted")
    a.status = "approved"
    a.approved_by = actor.id
    a.approved_at = utcnow()
    record_audit(db, actor, "assessment.approved", "assessment", a.id, {"project_id": str(project.id), "percentage": a.percentage}, request)
    db.commit()
    db.refresh(a)
    return assessment_out(a)


@router.post("/assessments/{assessment_id}/reject")
def reject_assessment(assessment_id: str, payload: AssessmentRejectIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    _ensure_not_locked(db)
    a = get_or_404(db, Assessment, assessment_id, "Assessment")
    project = _approval_access(db, actor, a)
    if a.assessor_id is not None and a.assessor_id == actor.id:
        raise forbidden("Assessors cannot approve or reject their own assessments.")
    if a.status != "submitted":
        raise conflict(f"Only assessments in 'submitted' status can be rejected (current: {a.status}).", "assessment_not_submitted")
    a.status = "rejected"
    a.approved_by = actor.id
    a.approved_at = utcnow()
    record_audit(db, actor, "assessment.rejected", "assessment", a.id, {"project_id": str(project.id), "reason": payload.reason}, request)
    if a.assessor_id:
        notify_svc.notify(db, a.assessor_id, "assessment_rejected", "Your assessment was rejected",
                          f"An assessment for {project.title} was rejected: {payload.reason}",
                          link=f"/app/projects/{project.id}?tab=assessments", data={"assessment_id": str(a.id)}, background_tasks=background_tasks)
    db.commit()
    db.refresh(a)
    return assessment_out(a)


# =========================================================================== grade computation
def _auto_progress_score(db: Session, project: Project) -> tuple[float, dict]:
    stages = db.query(ProjectStage).filter(ProjectStage.project_id == project.id).all()
    stage_ratio = (sum(1 for s in stages if s.status == "approved") / len(stages)) if stages else 0.0
    milestones = db.query(Milestone).filter(Milestone.project_id == project.id).all()
    milestone_ratio = (sum(1 for m in milestones if m.status == "approved") / len(milestones)) if milestones else 0.0
    assignments = db.query(Assignment).filter(Assignment.project_id == project.id, Assignment.is_active.is_(True)).all()
    latest = latest_submissions_map(db, project.id)
    valid = sum(1 for a in assignments if (latest.get(a.id) is not None and latest[a.id].status in {"submitted", "under_review", "approved"}))
    assignment_ratio = (valid / len(assignments)) if assignments else 0.0
    pct = round(100.0 * (0.35 * stage_ratio + 0.35 * milestone_ratio + 0.30 * assignment_ratio), 2)
    return pct, {
        "stage_completion_pct": round(stage_ratio * 100, 2),
        "milestone_completion_pct": round(milestone_ratio * 100, 2),
        "valid_submission_pct": round(assignment_ratio * 100, 2),
        "formula": "0.35*stages + 0.35*milestones + 0.30*submissions",
    }


def _compute_student_grade(db: Session, project: Project, student_id: uuid.UUID, rubric: AssessmentRubric) -> dict:
    criteria = criterion_map(rubric)
    assessments = (
        db.query(Assessment)
        .filter(Assessment.project_id == project.id, Assessment.status == "approved")
        .order_by(Assessment.approved_at.asc().nullsfirst(), Assessment.created_at.asc(), Assessment.id.asc())
        .all()
    )
    per_criterion: dict[str, dict] = {}
    used_assessments: dict[str, list[str]] = {}
    for a in assessments:
        # Only assessments that are approved with a linked submission or are direct project assessments count.
        for row in a.scores or []:
            key = row.get("criterion_key")
            if key not in criteria:
                continue
            try:
                score = float(row.get("score"))
                max_score = float(row.get("max_score") or criteria[key].max_score or 100.0)
            except (TypeError, ValueError):
                continue
            per_criterion[key] = {
                "criterion_key": key, "score": round(max(0.0, min(max_score, score)), 2), "max_score": max_score,
                "comment": row.get("comment"), "assessment_id": str(a.id), "source": a.assessor_type,
            }
            used_assessments.setdefault(key, [])
            if str(a.id) not in used_assessments[key]:
                used_assessments[key].append(str(a.id))
    auto_progress = None
    if "progress" in criteria and "progress" not in per_criterion:
        pct, details = _auto_progress_score(db, project)
        max_score = float(criteria["progress"].max_score or 100.0)
        per_criterion["progress"] = {
            "criterion_key": "progress", "score": round(pct / 100.0 * max_score, 2), "max_score": max_score,
            "comment": "Auto-suggested from stage, milestone and submission progress (not an assessor score).",
            "assessment_id": None, "source": "auto_suggested", "auto_details": details,
        }
        auto_progress = details
    scores = list(per_criterion.values())
    summary = compute_score_summary(rubric, scores)
    letter, gp = letter_for_percentage(db, summary["percentage"])
    missing = [k for k in criteria if k not in per_criterion]
    return {
        "scores": scores, "summary": summary, "letter": letter, "grade_point": gp, "missing_criteria": missing,
        "auto_progress": auto_progress, "used_assessments": used_assessments,
    }


@router.post("/projects/{project_id}/grades/compute")
def compute_project_grades(project_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("assessments:approve"))):
    semester = _ensure_not_locked(db)
    project = get_project(db, actor, project_id)
    rubric = active_rubric(db)
    if rubric is None:
        raise AppError(500, "rubric_missing", "No assessment rubric is configured.")
    session_id = None
    sid = get_setting(db, "academic.current_session_id")
    if sid:
        try:
            session_id = uuid.UUID(str(sid))
        except ValueError:
            session_id = None
    members = [m for m in project.members if m.is_active]
    if not members:
        raise conflict("The project has no active members to grade.", "no_members")
    results, skipped = [], []
    for member in members:
        existing = (
            db.query(Grade)
            .filter(Grade.project_id == project.id, Grade.student_id == member.user_id, Grade.semester_id == (semester.id if semester else None))
            .first()
        )
        if existing is not None and existing.status in {"approved", "published", "locked"}:
            skipped.append({"student_id": str(member.user_id), "grade_id": str(existing.id), "reason": f"grade_{existing.status}"})
            continue
        computed = _compute_student_grade(db, project, member.user_id, rubric)
        summary = computed["summary"]
        now = utcnow()
        grade = existing or Grade(project_id=project.id, student_id=member.user_id, semester_id=semester.id if semester else None)
        grade.academic_session_id = session_id
        grade.rubric_id = rubric.id
        grade.total_score = summary["total_score"]
        grade.percentage = summary["percentage"]
        grade.letter_grade = computed["letter"]
        grade.grade_point = computed["grade_point"]
        grade.completeness = summary["completeness"]
        grade.status = "draft"
        grade.computed_at = now
        grade.computed_from = {
            "rubric_id": str(rubric.id), "rubric_version": rubric.version, "criteria": summary["by_criterion"],
            "covered_weight": summary["covered_weight"], "total_weight": summary["total_weight"],
            "missing_criteria": computed["missing_criteria"], "auto_progress": computed["auto_progress"],
            "assessments_used": computed["used_assessments"], "student_id": str(member.user_id),
            "computed_at": now.isoformat(),
        }
        if existing is None:
            db.add(grade)
        db.flush()
        results.append(grade)
    record_audit(db, actor, "grades.computed", "project", project.id, {
        "rubric_id": str(rubric.id), "computed": len(results), "skipped": len(skipped), "semester_id": str(semester.id) if semester else None,
    }, request)
    db.commit()
    for g in results:
        db.refresh(g)
    return {"project": project_brief(project), "rubric": rubric_out(rubric), "grades": [grade_out(g) for g in results], "skipped": skipped}


# =========================================================================== grade listing & lifecycle
@router.get("/projects/{project_id}/grades")
def list_project_grades(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if not _is_staff_grader(user):
        raise forbidden("You do not have permission to view project grades.")
    project = get_project(db, user, project_id)
    rows = db.query(Grade).filter(Grade.project_id == project.id).order_by(Grade.created_at.desc()).all()
    return [grade_out(g) for g in rows]


@router.get("/grades/mine")
def my_grades(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = (
        db.query(Grade).filter(Grade.student_id == user.id, Grade.status.in_(["published", "locked"]))
        .order_by(Grade.published_at.desc()).all()
    )
    return [grade_out(g) for g in rows]


@router.get("/grades")
def list_grades(
    project_id: str | None = None,
    student_id: str | None = None,
    status_filter: str | None = Query(None, alias="status"),
    semester_id: str | None = None,
    page_data: tuple[int, int] = Depends(page_params),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not _is_staff_grader(user):
        raise forbidden("You do not have permission to view grades.")
    page, page_size = page_data
    q = db.query(Grade)
    ids = accessible_project_ids(db, user)
    if ids is not None:
        if not ids:
            return {"items": [], "total": 0, "page": page, "page_size": page_size, "pages": 0}
        q = q.filter(Grade.project_id.in_(list(ids)))
    if project_id:
        q = q.filter(Grade.project_id == parse_uuid(project_id, "Project"))
    if student_id:
        q = q.filter(Grade.student_id == parse_uuid(student_id, "Student"))
    if status_filter:
        q = q.filter(Grade.status == status_filter)
    if semester_id:
        q = q.filter(Grade.semester_id == parse_uuid(semester_id, "Semester"))
    return paginate(q.order_by(Grade.updated_at.desc()), page, page_size, grade_out)


@router.post("/grades/{grade_id}/approve")
def approve_grade(grade_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("assessments:approve"))):
    _ensure_not_locked(db)
    grade = get_or_404(db, Grade, grade_id, "Grade")
    project = get_project(db, actor, grade.project_id)
    if grade.status != "draft":
        raise conflict(f"Only draft grades can be approved (current: {grade.status}).", "grade_not_draft")
    if (grade.completeness or 0.0) < 99.99:
        from app.services.assessment_service import active_rubric as _ar

        rubric = db.get(AssessmentRubric, grade.rubric_id) if grade.rubric_id else _ar(db)
        criteria = criterion_map(rubric)
        covered = set((grade.computed_from or {}).get("criteria", {}).keys())
        missing = [k for k in criteria if k not in covered]
        raise AppError(
            409, "grade_incomplete",
            f"The grade is only {grade.completeness:.1f}% complete. Approve assessments covering every rubric criterion before approving the grade.",
            fields={"completeness": grade.completeness, "missing_criteria": missing},
        )
    grade.status = "approved"
    grade.approved_by = actor.id
    grade.approved_at = utcnow()
    record_audit(db, actor, "grade.approved", "grade", grade.id, {"project_id": str(project.id), "student_id": str(grade.student_id), "percentage": grade.percentage}, request)
    db.commit()
    db.refresh(grade)
    return grade_out(grade)


@router.post("/grades/{grade_id}/publish")
def publish_grade(grade_id: str, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(require_perms("assessments:publish"))):
    _ensure_not_locked(db)
    grade = get_or_404(db, Grade, grade_id, "Grade")
    project = get_project(db, actor, grade.project_id)
    if grade.status != "approved":
        raise conflict(f"Only approved grades can be published (current: {grade.status}).", "grade_not_approved")
    if grade.percentage is None:
        raise conflict("A grade without a computed percentage cannot be published.", "grade_incomplete")
    grade.status = "published"
    grade.published_by = actor.id
    grade.published_at = utcnow()
    record_audit(db, actor, "grade.published", "grade", grade.id, {"project_id": str(project.id), "student_id": str(grade.student_id), "percentage": grade.percentage}, request)
    notify_svc.notify(
        db, grade.student_id, "grade_published", "Your grade has been published",
        f"Your grade for {project.title} ({project.project_code}) is now available: {grade.percentage:.1f}% ({grade.letter_grade}).",
        link="/app/grades", data={"grade_id": str(grade.id), "project_id": str(project.id)}, email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(grade)
    return grade_out(grade)


class ModerateIn(BaseModel):
    new_percentage: float = Field(ge=0, le=100)
    reason: str = Field(min_length=5, max_length=3000)


@router.post("/grades/{grade_id}/moderate")
def moderate_grade(grade_id: str, payload: ModerateIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(require_perms("assessments:moderate"))):
    _ensure_not_locked(db)
    grade = get_or_404(db, Grade, grade_id, "Grade")
    project = get_project(db, actor, grade.project_id)
    if grade.status not in {"approved", "published"}:
        raise conflict("Only approved or published grades can be moderated.", "grade_not_moderatable")
    previous_pct, previous_letter = grade.percentage, grade.letter_grade
    new_letter, new_gp = letter_for_percentage(db, payload.new_percentage)
    if new_letter is None:
        raise unprocessable("No active grade scale band covers the new percentage.", "no_grade_band")
    grade.percentage = round(payload.new_percentage, 2)
    grade.total_score = round(payload.new_percentage, 2)
    grade.letter_grade = new_letter
    grade.grade_point = new_gp
    db.add(GradeModeration(
        grade_id=grade.id, moderator_id=actor.id, previous_percentage=previous_pct, new_percentage=grade.percentage,
        previous_letter=previous_letter, new_letter=new_letter, reason=payload.reason,
    ))
    record_audit(db, actor, "grade.moderated", "grade", grade.id, {
        "project_id": str(project.id), "previous_percentage": previous_pct, "new_percentage": grade.percentage,
        "previous_letter": previous_letter, "new_letter": new_letter, "reason": payload.reason,
    }, request)
    if grade.status == "published":
        notify_svc.notify(db, grade.student_id, "grade_updated", "Your grade was moderated",
                          f"Your published grade for {project.title} was updated after moderation: {grade.percentage:.1f}% ({grade.letter_grade}).",
                          link="/app/grades", data={"grade_id": str(grade.id)}, email=True, background_tasks=background_tasks)
    db.commit()
    db.refresh(grade)
    out = grade_out(grade)
    moderations = db.query(GradeModeration).filter(GradeModeration.grade_id == grade.id).order_by(GradeModeration.created_at.desc()).all()
    out["moderations"] = [
        {"id": str(m.id), "moderator": user_brief(m.moderator), "previous_percentage": m.previous_percentage, "new_percentage": m.new_percentage,
         "previous_letter": m.previous_letter, "new_letter": m.new_letter, "reason": m.reason, "created_at": iso(m.created_at)}
        for m in moderations
    ]
    return out


# =========================================================================== appeals
class AppealIn(BaseModel):
    reason: str = Field(min_length=10, max_length=5000)
    evidence: list[str] = Field(default_factory=list)


@router.post("/grades/{grade_id}/appeals", status_code=201)
def create_appeal(grade_id: str, payload: AppealIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    grade = get_or_404(db, Grade, grade_id, "Grade")
    if grade.student_id != user.id:
        raise not_found("Grade")
    if grade.status not in {"published", "locked"}:
        raise conflict("Only published grades can be appealed.", "grade_not_published")
    open_appeal = db.query(GradeAppeal).filter(GradeAppeal.grade_id == grade.id, GradeAppeal.status.in_(["submitted", "under_review"])).first()
    if open_appeal is not None:
        raise conflict("An appeal for this grade is already open.", "appeal_already_open")
    appeal = GradeAppeal(grade_id=grade.id, student_id=user.id, reason=payload.reason.strip(), evidence=payload.evidence or [], status="submitted")
    db.add(appeal)
    db.flush()
    record_audit(db, user, "grade.appeal_submitted", "grade", grade.id, {"appeal_id": str(appeal.id)}, request)
    project = db.get(Project, grade.project_id)
    targets = supervisor_user_ids(db, grade.project_id) + chancellor_ids(db)
    notify_svc.notify_many(
        db, targets, "grade_appeal_submitted", "Grade appeal submitted",
        f"{user.full_name} appealed a grade for {project.title if project else 'a project'}: {payload.reason[:240]}",
        link="/app/admin/appeals", data={"appeal_id": str(appeal.id), "grade_id": str(grade.id)}, email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(appeal)
    return appeal_out(appeal, db)


@router.get("/appeals")
def list_appeals(
    status_filter: str | None = Query(None, alias="status"),
    page_data: tuple[int, int] = Depends(page_params),
    db: Session = Depends(get_db),
    user: User = Depends(require_perms("assessments:manage_appeals")),
):
    page, page_size = page_data
    q = db.query(GradeAppeal)
    if status_filter:
        q = q.filter(GradeAppeal.status == status_filter)
    return paginate(q.order_by(GradeAppeal.created_at.desc()), page, page_size, lambda a: appeal_out(a, db))


class ResolveAppealIn(BaseModel):
    decision: str = Field(pattern="^(accepted|rejected)$")
    resolution: str = Field(min_length=5, max_length=5000)
    new_percentage: float | None = Field(default=None, ge=0, le=100)


@router.post("/appeals/{appeal_id}/resolve")
def resolve_appeal(appeal_id: str, payload: ResolveAppealIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(require_perms("assessments:manage_appeals"))):
    appeal = get_or_404(db, GradeAppeal, appeal_id, "Appeal")
    if appeal.status not in {"submitted", "under_review"}:
        raise conflict(f"This appeal has already been resolved (status: {appeal.status}).", "appeal_not_open")
    grade = db.get(Grade, appeal.grade_id)
    if grade is None:
        raise not_found("Grade")
    project = get_project(db, actor, grade.project_id)
    if payload.decision == "accepted" and payload.new_percentage is not None:
        if grade.status == "locked":
            raise AppError(409, "grade_locked", "This grade belongs to a locked semester and cannot be changed.")
        semester = db.get(Semester, grade.semester_id) if grade.semester_id else None
        if semester is not None and semester.is_locked:
            raise AppError(409, "semester_locked", "The semester for this grade is locked.")
        new_letter, new_gp = letter_for_percentage(db, payload.new_percentage)
        if new_letter is None:
            raise unprocessable("No active grade scale band covers the new percentage.", "no_grade_band")
        previous_pct, previous_letter = grade.percentage, grade.letter_grade
        grade.percentage = round(payload.new_percentage, 2)
        grade.total_score = round(payload.new_percentage, 2)
        grade.letter_grade = new_letter
        grade.grade_point = new_gp
        db.add(GradeModeration(
            grade_id=grade.id, moderator_id=actor.id, previous_percentage=previous_pct, new_percentage=grade.percentage,
            previous_letter=previous_letter, new_letter=new_letter, reason=f"Appeal accepted: {payload.resolution}",
        ))
        record_audit(db, actor, "grade.moderated_via_appeal", "grade", grade.id, {"appeal_id": str(appeal.id), "previous_percentage": previous_pct, "new_percentage": grade.percentage}, request)
    appeal.status = payload.decision
    appeal.resolution = payload.resolution
    appeal.resolved_by = actor.id
    appeal.resolved_at = utcnow()
    record_audit(db, actor, "grade.appeal_resolved", "grade", grade.id, {"appeal_id": str(appeal.id), "decision": payload.decision, "new_percentage": payload.new_percentage}, request)
    notify_svc.notify(
        db, appeal.student_id, "grade_appeal_resolved", f"Grade appeal {payload.decision}",
        f"Your appeal regarding {project.title} was {payload.decision}. Resolution: {payload.resolution}",
        link="/app/grades", data={"appeal_id": str(appeal.id), "grade_id": str(grade.id)}, email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(appeal)
    return appeal_out(appeal, db)
