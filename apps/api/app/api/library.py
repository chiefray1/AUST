from __future__ import annotations

import hashlib
import uuid

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import RedirectResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.serializers import iso, user_brief
from app.api.utils import clean_url, get_or_404
from app.core.audit import record_audit
from app.core.constants import RoleName
from app.core.deps import get_current_user, get_db, require_perms
from app.core.errors import AppError, conflict, not_found, unprocessable
from app.core.permissions import has_perm
from app.core.storage import get_storage, read_upload_limited, sanitize_filename, validate_upload
from app.core.config import get_settings
from app.models.auth import User
from app.models.development import Document
from app.models.library import LibraryChunk, LibraryResource
from app.services.ai_service import resource_visible_to_user, search_library
from app.services.embeddings import index_library_resource

router = APIRouter(prefix="/library", tags=["Knowledge library"])

LIBRARY_CATEGORIES: dict[str, str] = {
    "learning_material": "Learning materials & lecture notes",
    "research_paper": "Research papers & publications",
    "template": "Templates & canvases",
    "case_study": "Case studies",
    "guideline": "Guidelines & policies",
    "video": "Videos & recordings",
    "toolkit": "Tools & toolkits",
    "other": "Other resources",
}
ALL_ROLES = {
    RoleName.STUDENT, RoleName.DEPARTMENTAL_SUPERVISOR, RoleName.EXTERNAL_MENTOR, RoleName.ASSESSMENT_PANEL,
    RoleName.FACULTY_ADMIN, RoleName.IDEA_CHANCELLOR, RoleName.UNIVERSITY_MANAGEMENT, RoleName.SUPER_ADMIN,
}


# =========================================================================== helpers
def resource_out(db: Session, r: LibraryResource) -> dict:
    chunk_count = db.query(LibraryChunk).filter(LibraryChunk.resource_id == r.id).count()
    uploader = db.get(User, r.uploaded_by) if r.uploaded_by else None
    return {
        "id": str(r.id),
        "title": r.title,
        "description": r.description,
        "category": r.category,
        "category_label": LIBRARY_CATEGORIES.get(r.category, r.category.replace("_", " ").title()),
        "external_url": r.external_url,
        "document_id": str(r.document_id) if r.document_id else None,
        "tags": r.tags or [],
        "allowed_roles": r.allowed_roles or [],
        "stage_numbers": r.stage_numbers or [],
        "is_published": r.is_published,
        "uploaded_by": user_brief(uploader) if uploader else None,
        "chunk_count": chunk_count,
        "download_url": f"/api/v1/library/resources/{r.id}/download",
        "created_at": iso(r.created_at),
        "updated_at": iso(r.updated_at),
    }


def _validate_category(category: str | None) -> str:
    cat = (category or "learning_material").strip().lower()
    if cat not in LIBRARY_CATEGORIES:
        raise unprocessable(
            "Invalid library category. Allowed: " + ", ".join(sorted(LIBRARY_CATEGORIES)), "invalid_category"
        )
    return cat


def _validate_roles(roles: list[str] | None) -> list[str]:
    clean: list[str] = []
    for role in roles or []:
        value = str(role).strip()
        if value not in ALL_ROLES:
            raise unprocessable("Unknown role in allowed_roles.", "invalid_role", fields={"role": value})
        if value not in clean:
            clean.append(value)
    return clean


def _validate_stages(stages: list[int] | None) -> list[int]:
    clean: list[int] = []
    for raw in stages or []:
        try:
            n = int(raw)
        except (TypeError, ValueError):
            raise unprocessable("stage_numbers must be integers between 1 and 10.", "invalid_stage")
        if not 1 <= n <= 10:
            raise unprocessable("stage_numbers must be integers between 1 and 10.", "invalid_stage")
        if n not in clean:
            clean.append(n)
    return sorted(clean)


def _split_list(value) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        out: list[str] = []
        for v in value:
            out.extend(_split_list(v))
        return out
    return [part.strip() for part in str(value).replace(";", ",").split(",") if part.strip()]


def _parse_int_list(value) -> list[int]:
    out: list[int] = []
    for part in _split_list(value):
        try:
            out.append(int(part))
        except ValueError:
            raise unprocessable("stage_numbers must be integers between 1 and 10.", "invalid_stage")
    return out


def _parse_bool(value, default: bool) -> bool:
    if value is None or value == "":
        return default
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


class _Fields:
    def __init__(self, data: dict):
        self.title = data.get("title")
        self.description = data.get("description")
        self.category = data.get("category")
        self.external_url = data.get("external_url")
        self.document_id = data.get("document_id")
        self.tags = data.get("tags") or []
        self.allowed_roles = data.get("allowed_roles") or []
        self.stage_numbers = data.get("stage_numbers") or []
        self.is_published = data.get("is_published", True)


def _validate_title(title: str | None) -> str:
    value = (title or "").strip()
    if len(value) < 3 or len(value) > 300:
        raise unprocessable("title must be between 3 and 300 characters.", "invalid_title")
    return value


def _validate_tags(tags: list) -> list[str]:
    clean: list[str] = []
    for raw in tags or []:
        tag = str(raw).strip()[:40]
        if tag and tag not in clean:
            clean.append(tag)
    return clean[:20]


def _can_manage(user: User) -> bool:
    return has_perm(user, "library:manage")


# =========================================================================== categories
@router.get("/categories")
def list_categories(user: User = Depends(get_current_user)):
    return [{"key": k, "label": v} for k, v in LIBRARY_CATEGORIES.items()]


# =========================================================================== resources
@router.get("/resources")
def list_resources(
    category: str | None = None,
    stage_number: int | None = Query(None, ge=1, le=10),
    q: str | None = None,
    published_only: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not has_perm(user, "library:view"):
        raise AppError(403, "forbidden", "You lack the required permission: library:view.")
    manager = _can_manage(user)
    rows = db.query(LibraryResource).order_by(LibraryResource.created_at.desc()).all()
    needle = (q or "").strip().lower()
    out = []
    for r in rows:
        if not manager or published_only:
            if not resource_visible_to_user(r, user, stage_number):
                continue
        elif stage_number and r.stage_numbers and stage_number not in r.stage_numbers:
            continue
        if category and r.category != category.strip().lower():
            continue
        if needle:
            haystack = " ".join([r.title or "", r.description or "", " ".join(r.tags or [])]).lower()
            if needle not in haystack:
                continue
        out.append(resource_out(db, r))
    return out


@router.post("/resources", status_code=201)
async def create_resource(request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("library:manage"))):
    content_type = (request.headers.get("content-type") or "").lower()
    upload = None
    if content_type.startswith("multipart/form-data") or content_type.startswith("application/x-www-form-urlencoded"):
        form = await request.form()
        fields = {k: form.get(k) for k in ("title", "description", "category", "external_url", "document_id", "is_published")}
        fields["tags"] = _split_list(form.getlist("tags")) if hasattr(form, "getlist") else _split_list(form.get("tags"))
        fields["allowed_roles"] = _split_list(form.get("allowed_roles"))
        fields["stage_numbers"] = _parse_int_list(form.get("stage_numbers"))
        fields["is_published"] = _parse_bool(form.get("is_published"), True)
        candidate = form.get("file")
        if candidate is not None and hasattr(candidate, "read") and getattr(candidate, "filename", None):
            upload = candidate
    else:
        try:
            body = await request.json()
        except Exception:
            raise unprocessable("Send a JSON body or multipart form data.", "invalid_body")
        if not isinstance(body, dict):
            raise unprocessable("Send a JSON object.", "invalid_body")
        fields = dict(body)
        fields["tags"] = _split_list(fields.get("tags"))
        fields["allowed_roles"] = _split_list(fields.get("allowed_roles"))
        fields["stage_numbers"] = _validate_stages(fields.get("stage_numbers") or [])
        fields["is_published"] = bool(fields.get("is_published", True))
    data = _Fields(fields)
    title = _validate_title(data.title)
    category = _validate_category(data.category)
    tags = _validate_tags(data.tags)
    allowed_roles = _validate_roles(data.allowed_roles)
    stage_numbers = _validate_stages(data.stage_numbers)
    external_url = clean_url(data.external_url) if data.external_url else None
    description = (str(data.description).strip() or None) if data.description else None
    if not upload and not external_url and not description:
        raise unprocessable("Provide an uploaded file, an external_url or a description.", "empty_resource")
    if not upload and not external_url and not description:
        raise unprocessable("Provide an uploaded file, an external_url or a description.", "empty_resource")
    doc: Document | None = None
    if upload is not None:
        settings = get_settings()
        raw = read_upload_limited(upload, settings.max_upload_mb)
        filename = sanitize_filename(upload.filename or "upload")
        ext = validate_upload(filename, raw)
        mime = (getattr(upload, "content_type", None) or "application/octet-stream")[:120]
        key = f"library/{uuid.uuid4().hex}{ext}"
        get_storage().save(key, raw, mime)
        doc = Document(
            project_id=None, owner_id=actor.id, uploaded_by=actor.id, title=title, description=description,
            category="library", filename=filename, storage_key=key, mime_type=mime, size_bytes=len(raw),
            checksum=hashlib.sha256(raw).hexdigest(), visibility="private", version=1,
        )
        db.add(doc)
        db.flush()
    elif data.document_id:
        try:
            doc = db.get(Document, uuid.UUID(str(data.document_id)))
        except ValueError:
            doc = None
        if doc is None or doc.deleted_at is not None:
            raise unprocessable("The referenced document_id does not exist.", "invalid_document")
        if doc.project_id is not None:
            raise unprocessable("Library documents cannot be project-scoped confidential documents.", "invalid_document")
    resource = LibraryResource(
        title=title, description=description, category=category, external_url=external_url,
        document_id=doc.id if doc else None, tags=tags, allowed_roles=allowed_roles, stage_numbers=stage_numbers,
        is_published=data.is_published, uploaded_by=actor.id,
    )
    db.add(resource)
    db.flush()
    chunks = index_library_resource(db, resource)
    record_audit(db, actor, "library.resource_created", "library_resource", resource.id, {
        "title": resource.title, "category": category, "chunks": chunks, "has_document": doc is not None,
    }, request)
    db.commit()
    db.refresh(resource)
    out = resource_out(db, resource)
    out["chunks_indexed"] = chunks
    return out


def _get_visible_resource(db: Session, user: User, resource_id: str, *, for_manage: bool = False) -> LibraryResource:
    resource = get_or_404(db, LibraryResource, resource_id, "Library resource")
    if not for_manage and not _can_manage(user):
        if not resource_visible_to_user(resource, user):
            raise not_found("Library resource")
    return resource


@router.get("/resources/{resource_id}")
def get_resource(resource_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if not has_perm(user, "library:view"):
        raise AppError(403, "forbidden", "You lack the required permission: library:view.")
    resource = _get_visible_resource(db, user, resource_id)
    return resource_out(db, resource)


class ResourcePatch(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=300)
    description: str | None = None
    category: str | None = None
    external_url: str | None = None
    tags: list[str] | None = None
    allowed_roles: list[str] | None = None
    stage_numbers: list[int] | None = None
    is_published: bool | None = None


@router.patch("/resources/{resource_id}")
def update_resource(
    resource_id: str,
    payload: ResourcePatch,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_perms("library:manage")),
):
    resource = _get_visible_resource(db, actor, resource_id, for_manage=True)
    data = payload.model_dump(exclude_unset=True)
    reindex = False
    if "title" in data and data["title"] is not None:
        resource.title = data["title"].strip()
        reindex = True
    if "description" in data:
        resource.description = (str(data["description"]).strip() or None) if data["description"] else None
        reindex = True
    if "category" in data and data["category"] is not None:
        resource.category = _validate_category(data["category"])
    if "external_url" in data:
        resource.external_url = clean_url(data["external_url"]) if data["external_url"] else None
        reindex = True
    if "tags" in data and data["tags"] is not None:
        resource.tags = _validate_tags(data["tags"])
        reindex = True
    if "allowed_roles" in data and data["allowed_roles"] is not None:
        resource.allowed_roles = _validate_roles(data["allowed_roles"])
    if "stage_numbers" in data and data["stage_numbers"] is not None:
        resource.stage_numbers = _validate_stages(data["stage_numbers"])
    if "is_published" in data and data["is_published"] is not None:
        resource.is_published = bool(data["is_published"])
    chunks = None
    if reindex:
        db.flush()
        chunks = index_library_resource(db, resource)
    record_audit(db, actor, "library.resource_updated", "library_resource", resource.id, {
        "fields": sorted(data.keys()), "reindexed": reindex, "chunks": chunks,
    }, request)
    db.commit()
    db.refresh(resource)
    out = resource_out(db, resource)
    if chunks is not None:
        out["chunks_indexed"] = chunks
    return out


@router.delete("/resources/{resource_id}")
def delete_resource(resource_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("library:manage"))):
    resource = _get_visible_resource(db, actor, resource_id, for_manage=True)
    record_audit(db, actor, "library.resource_deleted", "library_resource", resource.id, {"title": resource.title}, request)
    db.delete(resource)
    db.commit()
    return {"message": "Library resource deleted."}


@router.get("/resources/{resource_id}/download")
def download_resource(resource_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if not has_perm(user, "library:view"):
        raise AppError(403, "forbidden", "You lack the required permission: library:view.")
    resource = _get_visible_resource(db, user, resource_id)
    if resource.document_id:
        doc = db.get(Document, resource.document_id)
        if doc is None or doc.deleted_at is not None:
            raise not_found("Library file")
        try:
            data = get_storage().read(doc.storage_key)
        except Exception:
            raise not_found("Library file")
        safe_name = doc.filename.replace('"', "")
        return Response(
            content=data, media_type=doc.mime_type or "application/octet-stream",
            headers={
                "Content-Disposition": f'attachment; filename="{safe_name}"',
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "private, no-store",
            },
        )
    if resource.external_url:
        return RedirectResponse(url=resource.external_url, status_code=302)
    raise not_found("Library file")


@router.post("/resources/{resource_id}/reindex")
def reindex_resource(resource_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("library:manage"))):
    resource = _get_visible_resource(db, actor, resource_id, for_manage=True)
    chunks = index_library_resource(db, resource)
    record_audit(db, actor, "library.resource_reindexed", "library_resource", resource.id, {"chunks": chunks}, request)
    db.commit()
    out = resource_out(db, resource)
    out["chunks_indexed"] = chunks
    return out


# =========================================================================== search
@router.get("/search")
def search(
    q: str = Query(..., min_length=2, max_length=500),
    limit: int = Query(8, ge=1, le=20),
    stage_number: int | None = Query(None, ge=1, le=10),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not has_perm(user, "library:view"):
        raise AppError(403, "forbidden", "You lack the required permission: library:view.")
    hits = search_library(db, user, q, limit=limit, stage_number=stage_number)
    return {"query": q, "count": len(hits), "results": hits}
