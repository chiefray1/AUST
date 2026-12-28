from __future__ import annotations

import math
from typing import Callable

from fastapi import Query

from app.core.errors import unprocessable


def page_params(page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100)) -> tuple[int, int]:
    return page, page_size


def paginate(query, page: int, page_size: int, serializer: Callable) -> dict:
    total = query.count()
    rows = query.offset((page - 1) * page_size).limit(page_size).all()
    return {
        "items": [serializer(r) for r in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "pages": max(1, math.ceil(total / page_size)) if total else 0,
    }


def get_or_404(db, model, ident, label: str = "Resource"):
    from app.core.errors import not_found
    import uuid as _uuid

    try:
        key = _uuid.UUID(str(ident))
    except (ValueError, TypeError):
        raise not_found(label)
    obj = db.get(model, key)
    if obj is None:
        raise not_found(label)
    return obj


def parse_uuid(value, label: str = "Resource"):
    import uuid as _uuid

    try:
        return _uuid.UUID(str(value))
    except (ValueError, TypeError):
        from app.core.errors import not_found

        raise not_found(label)


def clean_url(url: str | None) -> str | None:
    if not url:
        return None
    url = url.strip()
    if not url:
        return None
    if not (url.startswith("http://") or url.startswith("https://")):
        raise unprocessable("Links must start with http:// or https://.", "invalid_url")
    return url[:500]


def parse_bool(value, default: bool | None = None) -> bool | None:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    lowered = str(value).strip().lower()
    if lowered in {"1", "true", "yes", "on"}:
        return True
    if lowered in {"0", "false", "no", "off"}:
        return False
    return default
