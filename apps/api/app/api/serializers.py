from __future__ import annotations

from datetime import datetime, timezone

from app.core.constants import ROLE_LABELS
from app.core.permissions import expand_permissions, primary_role, role_names

NAVY = "#0B1F3A"


def iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


def user_brief(user) -> dict | None:
    if user is None:
        return None
    return {"id": str(user.id), "full_name": user.full_name, "email": user.email, "avatar_url": user.avatar_url}


def student_scope(profile) -> dict | None:
    if profile is None:
        return None
    return {
        "matric_number": profile.matric_number,
        "programme_id": str(profile.programme_id),
        "programme": profile.programme.name if profile.programme else None,
        "department_id": str(profile.department_id),
        "department": profile.department.name if profile.department else None,
        "faculty_id": str(profile.faculty_id),
        "faculty": profile.faculty.name if profile.faculty else None,
        "level": profile.level,
        "admission_year": profile.admission_year,
        "current_session": profile.current_session.name if profile.current_session else None,
        "status": profile.status,
    }


def staff_scope(profile) -> dict | None:
    if profile is None:
        return None
    return {
        "staff_number": profile.staff_number,
        "title": profile.title,
        "department_id": str(profile.department_id) if profile.department_id else None,
        "department": profile.department.name if profile.department else None,
        "faculty_id": str(profile.faculty_id) if profile.faculty_id else None,
        "faculty": profile.faculty.name if profile.faculty else None,
        "specializations": profile.specializations or [],
    }


def user_public(user, *, include_permissions: bool = True) -> dict:
    profile = getattr(user, "student_profile", None)
    staff = getattr(user, "staff_profile", None)
    return {
        "id": str(user.id),
        "email": user.email,
        "full_name": user.full_name,
        "phone": user.phone,
        "avatar_url": user.avatar_url,
        "is_active": user.is_active,
        "is_verified": user.is_verified,
        "mfa_enabled": user.mfa_enabled,
        "roles": [{"name": r.name, "label": ROLE_LABELS.get(r.name, r.label)} for r in (user.roles or [])],
        "role": primary_role(user),
        "role_names": role_names(user),
        "permissions": sorted(p for p in expand_permissions(user) if p != "*") if include_permissions and "*" not in expand_permissions(user) else (["*"] if include_permissions else []),
        "student_profile": student_scope(profile),
        "staff_profile": staff_scope(staff),
        "last_login_at": iso(user.last_login_at),
        "created_at": iso(user.created_at),
    }


def category_out(c) -> dict | None:
    if c is None:
        return None
    return {"id": str(c.id), "name": c.name, "slug": c.slug, "description": c.description}


def department_out(d) -> dict:
    return {
        "id": str(d.id), "name": d.name, "code": d.code, "description": d.description, "is_active": d.is_active,
        "faculty_id": str(d.faculty_id), "faculty": {"id": str(d.faculty.id), "name": d.faculty.name, "code": d.faculty.code} if d.faculty else None,
    }


def faculty_out(f) -> dict:
    return {"id": str(f.id), "name": f.name, "code": f.code, "description": f.description, "is_active": f.is_active}


def member_brief(member) -> dict:
    return {
        "id": str(member.id),
        "user_id": str(member.user_id),
        "user": user_brief(member.user),
        "role": member.role,
        "is_active": member.is_active,
        "joined_at": iso(member.joined_at),
    }


def project_brief(p) -> dict:
    return {
        "id": str(p.id),
        "project_code": p.project_code,
        "title": p.title,
        "status": p.status,
        "current_stage": p.current_stage,
        "stage_status": p.stage_status,
        "progress_percent": p.progress_percent,
        "category": category_out(p.category),
        "owner": user_brief(p.owner),
        "department": {"id": str(p.department_id), "name": p.department.name} if p.department else None,
        "faculty": {"id": str(p.faculty_id), "name": p.faculty.name} if p.faculty else None,
        "incubation_status": p.incubation_status,
        "is_startup": p.is_startup,
        "visibility": p.visibility,
        "confidentiality_level": p.confidentiality_level,
        "start_date": p.start_date.isoformat() if p.start_date else None,
        "target_end_date": p.target_end_date.isoformat() if p.target_end_date else None,
        "completed_at": iso(p.completed_at),
        "created_at": iso(p.created_at),
        "updated_at": iso(p.updated_at),
    }


def stage_out(stage, *, counts: dict | None = None) -> dict:
    data = {
        "id": str(stage.id),
        "project_id": str(stage.project_id),
        "stage_number": stage.stage_number,
        "name": stage.name,
        "description": stage.description,
        "status": stage.status,
        "learning_objectives": stage.learning_objectives or [],
        "completion_criteria": stage.completion_criteria or [],
        "custom_requirements": stage.custom_requirements or [],
        "due_date": iso(stage.due_date),
        "started_at": iso(stage.started_at),
        "submitted_at": iso(stage.submitted_at),
        "approved_at": iso(stage.approved_at),
        "approved_by": str(stage.approved_by) if stage.approved_by else None,
        "revision_notes": stage.revision_notes,
        "decision_notes": stage.decision_notes,
    }
    if counts:
        data.update(counts)
    return data


def milestone_out(m) -> dict:
    return {
        "id": str(m.id),
        "project_id": str(m.project_id),
        "stage_number": m.stage_number,
        "title": m.title,
        "description": m.description,
        "due_date": iso(m.due_date),
        "status": m.status,
        "is_custom": m.is_custom,
        "order_index": m.order_index,
        "submitted_at": iso(m.submitted_at),
        "submission_note": m.submission_note,
        "approved_by": str(m.approved_by) if m.approved_by else None,
        "approved_at": iso(m.approved_at),
        "revision_notes": m.revision_notes,
    }


def task_out(t) -> dict:
    return {
        "id": str(t.id),
        "project_id": str(t.project_id),
        "stage_number": t.stage_number,
        "milestone_id": str(t.milestone_id) if t.milestone_id else None,
        "assignment_id": str(t.assignment_id) if t.assignment_id else None,
        "title": t.title,
        "description": t.description,
        "due_date": iso(t.due_date),
        "status": t.status,
        "priority": t.priority,
        "assigned_to": str(t.assigned_to) if t.assigned_to else None,
        "is_ai_generated": t.is_ai_generated,
        "completed_at": iso(t.completed_at),
        "created_at": iso(t.created_at),
    }


def submission_brief(s) -> dict | None:
    if s is None:
        return None
    return {
        "id": str(s.id),
        "assignment_id": str(s.assignment_id),
        "version": s.version,
        "status": s.status,
        "submitted_by": str(s.submitted_by),
        "submitted_at": iso(s.submitted_at),
        "is_late": s.is_late,
        "reviewed_at": iso(s.reviewed_at),
        "reviewed_by": str(s.reviewed_by) if s.reviewed_by else None,
        "review_notes": s.review_notes,
    }


def submission_out(s) -> dict:
    data = submission_brief(s)
    data.update({
        "project_id": str(s.project_id),
        "content": s.content,
        "repo_url": s.repo_url,
        "demo_url": s.demo_url,
        "assignment": {
            "id": str(s.assignment.id), "title": s.assignment.title, "stage_number": s.assignment.stage_number,
            "criterion_keys": s.assignment.criterion_keys or [], "due_date": iso(s.assignment.due_date),
        } if s.assignment else None,
        "submitter": user_brief(s.submitter),
        "reviewer": user_brief(s.reviewer),
        "documents": [document_out(d) for d in (s.documents or []) if d.deleted_at is None],
        "ai_evaluation": s.ai_evaluation,
        "created_at": iso(s.created_at),
    })
    return data


def assignment_out(a, latest=None) -> dict:
    return {
        "id": str(a.id),
        "project_id": str(a.project_id),
        "stage_number": a.stage_number,
        "template_key": a.template_key,
        "title": a.title,
        "description": a.description,
        "instructions": a.instructions,
        "required_documents": a.required_documents or [],
        "criterion_keys": a.criterion_keys or [],
        "due_date": iso(a.due_date),
        "max_score": a.max_score,
        "weight": a.weight,
        "is_required": a.is_required,
        "is_active": a.is_active,
        "latest_submission": submission_brief(latest),
        "created_at": iso(a.created_at),
    }


def document_out(d) -> dict:
    return {
        "id": str(d.id),
        "project_id": str(d.project_id) if d.project_id else None,
        "owner_id": str(d.owner_id),
        "uploaded_by": str(d.uploaded_by),
        "uploader": user_brief(d.uploader) if d.uploader else None,
        "title": d.title,
        "description": d.description,
        "category": d.category,
        "stage_number": d.stage_number,
        "filename": d.filename,
        "mime_type": d.mime_type,
        "size_bytes": d.size_bytes,
        "visibility": d.visibility,
        "version": d.version,
        "download_url": f"/api/v1/documents/{d.id}/download",
        "created_at": iso(d.created_at),
    }


def idea_out(i) -> dict:
    return {
        "id": str(i.id),
        "title": i.title,
        "category": category_out(i.category),
        "problem_statement": i.problem_statement,
        "proposed_solution": i.proposed_solution,
        "target_audience": i.target_audience,
        "expected_impact": i.expected_impact,
        "existing_alternatives": i.existing_alternatives,
        "differentiation": i.differentiation,
        "required_resources": i.required_resources,
        "technical_requirements": i.technical_requirements,
        "expected_timeline": i.expected_timeline,
        "is_team": i.is_team,
        "supporting_document_ids": i.supporting_document_ids or [],
        "visibility": i.visibility,
        "confidentiality_level": i.confidentiality_level,
        "ip_declaration": i.ip_declaration,
        "status": i.status,
        "submitted_by": user_brief(i.submitter),
        "submitted_at": iso(i.submitted_at),
        "review_notes": i.review_notes,
        "reviewed_at": iso(i.reviewed_at),
        "created_at": iso(i.created_at),
        "updated_at": iso(i.updated_at),
    }


def assessment_out(a) -> dict:
    return {
        "id": str(a.id),
        "project_id": str(a.project_id),
        "submission_id": str(a.submission_id) if a.submission_id else None,
        "rubric_id": str(a.rubric_id),
        "stage_number": a.stage_number,
        "assessor_id": str(a.assessor_id) if a.assessor_id else None,
        "assessor": user_brief(a.assessor) if a.assessor else None,
        "assessor_type": a.assessor_type,
        "scores": a.scores or [],
        "total_score": a.total_score,
        "percentage": a.percentage,
        "letter_grade": a.letter_grade,
        "strengths": a.strengths,
        "weaknesses": a.weaknesses,
        "missing_requirements": a.missing_requirements,
        "recommendations": a.recommendations,
        "comments": a.comments,
        "status": a.status,
        "submitted_at": iso(a.submitted_at),
        "approved_by": str(a.approved_by) if a.approved_by else None,
        "approved_at": iso(a.approved_at),
        "created_at": iso(a.created_at),
        "updated_at": iso(a.updated_at),
    }


def grade_out(g) -> dict:
    return {
        "id": str(g.id),
        "project_id": str(g.project_id),
        "project": {"id": str(g.project_id), "title": g.project.title, "project_code": g.project.project_code} if g.project else None,
        "student_id": str(g.student_id),
        "student": user_brief(g.student),
        "academic_session_id": str(g.academic_session_id) if g.academic_session_id else None,
        "semester_id": str(g.semester_id) if g.semester_id else None,
        "semester": g.semester.name if g.semester else None,
        "rubric_id": str(g.rubric_id) if g.rubric_id else None,
        "total_score": g.total_score,
        "percentage": g.percentage,
        "letter_grade": g.letter_grade,
        "grade_point": g.grade_point,
        "completeness": g.completeness,
        "status": g.status,
        "computed_from": g.computed_from or {},
        "computed_at": iso(g.computed_at),
        "approved_by": str(g.approved_by) if g.approved_by else None,
        "approved_at": iso(g.approved_at),
        "published_by": str(g.published_by) if g.published_by else None,
        "published_at": iso(g.published_at),
        "locked_at": iso(g.locked_at),
        "created_at": iso(g.created_at),
    }


def notification_out(n) -> dict:
    return {
        "id": str(n.id), "type": n.type, "title": n.title, "body": n.body, "link": n.link, "data": n.data or {},
        "is_read": n.is_read, "read_at": iso(n.read_at), "created_at": iso(n.created_at),
    }
