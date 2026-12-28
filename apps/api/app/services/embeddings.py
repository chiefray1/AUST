from __future__ import annotations

import hashlib
import io
import json
import math
import re
import uuid
import zipfile
from collections import Counter

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.ai import ProjectKnowledge
from app.models.library import LibraryChunk, LibraryResource

HASH_DIM = 384
_TOKEN_RE = re.compile(r"[a-z0-9]+")

STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "will", "have", "has", "had",
    "not", "but", "you", "your", "our", "their", "they", "them", "its", "into", "about", "how", "what", "when",
    "where", "which", "who", "why", "can", "could", "should", "would", "may", "might", "must", "than", "then",
    "there", "here", "also", "been", "being", "each", "more", "most", "some", "such", "only", "other", "over",
    "very", "just", "use", "using", "used", "does", "did", "doing", "a", "an", "of", "to", "in", "on", "is", "be",
    "as", "at", "by", "or", "if", "it", "we", "i",
}


def tokenize(text: str) -> list[str]:
    return _TOKEN_RE.findall((text or "").lower())


def content_terms(text: str) -> list[str]:
    return [t for t in tokenize(text) if len(t) > 2 and t not in STOPWORDS]


def embed_text(text: str, dim: int = HASH_DIM) -> list[float]:
    """Deterministic hashing embedder (bag of words + bigrams) — no external service needed."""
    tokens = content_terms(text)
    vec = [0.0] * dim
    counts = Counter(tokens)
    features: Counter = Counter()
    for tok, count in counts.items():
        features[tok] += 1.0 + math.log(count)
    for a, b in zip(tokens, tokens[1:]):
        features[f"{a}_{b}"] += 0.6
    for feature, weight in features.items():
        digest = hashlib.md5(feature.encode("utf-8")).digest()
        idx = int.from_bytes(digest[:4], "big") % dim
        sign = 1.0 if digest[4] % 2 == 0 else -1.0
        vec[idx] += sign * weight
    norm = math.sqrt(sum(v * v for v in vec))
    if norm == 0:
        return vec
    return [round(v / norm, 6) for v in vec]


def cosine(a: list[float] | None, b: list[float] | None) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    return float(sum(x * y for x, y in zip(a, b)))


def lexical_overlap(query: str, text: str) -> float:
    q = set(content_terms(query))
    if not q:
        return 0.0
    t = set(content_terms(text))
    if not t:
        return 0.0
    return len(q & t) / len(q)


def chunk_text(text: str, size: int = 900, overlap: int = 120) -> list[str]:
    text = re.sub(r"\r\n", "\n", text or "").strip()
    if not text:
        return []
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", text) if p.strip()]
    chunks: list[str] = []
    current = ""
    for para in paragraphs:
        if len(current) + len(para) + 2 <= size:
            current = f"{current}\n\n{para}".strip()
            continue
        if current:
            chunks.append(current)
        if len(para) <= size:
            current = para
            continue
        sentences = re.split(r"(?<=[.!?])\s+", para)
        current = ""
        for sentence in sentences:
            if len(current) + len(sentence) + 1 <= size:
                current = f"{current} {sentence}".strip()
            else:
                if current:
                    chunks.append(current)
                if len(sentence) <= size:
                    current = sentence
                else:
                    words = sentence.split()
                    buf = ""
                    for w in words:
                        if len(buf) + len(w) + 1 <= size:
                            buf = f"{buf} {w}".strip()
                        else:
                            chunks.append(buf)
                            buf = w
                    current = buf
        if current:
            chunks.append(current)
            current = ""
    if current:
        chunks.append(current)
    if overlap and len(chunks) > 1:
        overlapped = []
        for i, c in enumerate(chunks):
            if i == 0:
                overlapped.append(c)
            else:
                tail = chunks[i - 1][-overlap:]
                overlapped.append((tail + "\n" + c).strip())
        chunks = overlapped
    return [c for c in chunks if c.strip()][:60]


def estimate_tokens(text: str) -> int:
    if not text:
        return 0
    return max(1, int(len(text.split()) * 1.33))


# --------------------------------------------------------------------------- text extraction
def extract_text(filename: str, data: bytes) -> str:
    ext = (filename or "").lower().rsplit(".", 1)[-1] if "." in (filename or "") else ""
    try:
        if ext in {"txt", "md", "csv", "json", "py", "js", "ts", "tsx", "html", "css", "sql"}:
            return data.decode("utf-8", errors="ignore")[:200_000]
        if ext == "pdf":
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(data))
            pages = [(page.extract_text() or "") for page in reader.pages[:80]]
            return "\n".join(pages)[:200_000]
        if ext == "docx":
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                xml = zf.read("word/document.xml").decode("utf-8", errors="ignore")
            xml = re.sub(r"</w:p>", "\n", xml)
            text = re.sub(r"<[^>]+>", " ", xml)
            return re.sub(r"[ \t]+", " ", text).strip()[:200_000]
        if ext == "pptx":
            parts = []
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                names = sorted(n for n in zf.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml"))
                for name in names[:80]:
                    xml = zf.read(name).decode("utf-8", errors="ignore")
                    parts.append(" ".join(re.findall(r"<a:t>([^<]*)</a:t>", xml)))
            return "\n".join(parts)[:200_000]
        if ext == "xlsx":
            import openpyxl

            wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
            lines = []
            for ws in wb.worksheets[:15]:
                lines.append(f"# Sheet: {ws.title}")
                for row in ws.iter_rows(min_row=1, max_row=200, values_only=True):
                    vals = [str(v) for v in row if v is not None]
                    if vals:
                        lines.append(" | ".join(vals))
            return "\n".join(lines)[:200_000]
    except Exception:
        return ""
    return ""


# --------------------------------------------------------------------------- indexing helpers
def index_project_knowledge(db: Session, project_id, source_type: str, source_id, title: str, text: str, max_chunks: int = 12) -> int:
    source_id_str = str(source_id) if source_id is not None else None
    q = db.query(ProjectKnowledge).filter(
        ProjectKnowledge.project_id == project_id, ProjectKnowledge.source_type == source_type
    )
    if source_id_str is not None:
        q = q.filter(ProjectKnowledge.source_id == source_id_str)
    q.delete(synchronize_session=False)
    chunks = chunk_text(text)
    for idx, chunk in enumerate(chunks[:max_chunks]):
        db.add(ProjectKnowledge(
            project_id=project_id, source_type=source_type, source_id=source_id_str,
            title=title[:300], content=chunk, chunk_index=idx,
            embedding=embed_text(f"{title}\n{chunk}"), token_count=estimate_tokens(chunk),
        ))
    db.flush()
    return len(chunks[:max_chunks])


# --------------------------------------------------------------------------- Qdrant (optional mirror)
def qdrant_enabled() -> bool:
    return bool(get_settings().qdrant_url)


def qdrant_upsert(collection: str, point_id: str, vector: list[float], payload: dict) -> bool:
    if not qdrant_enabled():
        return False
    import httpx

    settings = get_settings()
    base = settings.qdrant_url.rstrip("/")
    headers = {"Content-Type": "application/json"}
    if settings.qdrant_api_key:
        headers["api-key"] = settings.qdrant_api_key
    try:
        with httpx.Client(timeout=5.0) as client:
            client.put(
                f"{base}/collections/{collection}",
                headers=headers,
                json={"vectors": {"size": HASH_DIM, "distance": "Cosine"}},
            )
            resp = client.put(
                f"{base}/collections/{collection}/points?wait=true",
                headers=headers,
                json={"points": [{"id": point_id, "vector": vector, "payload": payload}]},
            )
            return resp.status_code < 300
    except Exception:
        return False


def qdrant_search(collection: str, vector: list[float], limit: int = 8, query_filter: dict | None = None):
    if not qdrant_enabled():
        return None
    import httpx

    settings = get_settings()
    base = settings.qdrant_url.rstrip("/")
    headers = {"Content-Type": "application/json"}
    if settings.qdrant_api_key:
        headers["api-key"] = settings.qdrant_api_key
    body: dict = {"vector": vector, "limit": limit, "with_payload": True}
    if query_filter:
        body["filter"] = query_filter
    try:
        with httpx.Client(timeout=5.0) as client:
            resp = client.post(f"{base}/collections/{collection}/points/search", headers=headers, json=body)
            if resp.status_code >= 300:
                return None
            result = resp.json().get("result", [])
            return [{"id": r.get("id"), "score": r.get("score", 0.0), "payload": r.get("payload", {})} for r in result]
    except Exception:
        return None


def index_library_resource(db: Session, resource: LibraryResource, document_text: str | None = None) -> int:
    from app.core.storage import get_storage
    from app.models.development import Document

    db.query(LibraryChunk).filter(LibraryChunk.resource_id == resource.id).delete(synchronize_session=False)
    parts = [resource.title or "", resource.description or "", " ".join(resource.tags or [])]
    if resource.external_url:
        parts.append(f"External resource link: {resource.external_url}")
    text = "\n".join(parts)
    if document_text is None and resource.document_id:
        doc = db.get(Document, resource.document_id)
        if doc is not None:
            try:
                document_text = extract_text(doc.filename, get_storage().read(doc.storage_key))
            except Exception:
                document_text = ""
    if document_text:
        text = f"{text}\n\n{document_text}"
    chunks = chunk_text(text, size=950, overlap=100) or [text[:950]]
    for idx, chunk in enumerate(chunks[:40]):
        emb = embed_text(chunk)
        row = LibraryChunk(resource_id=resource.id, chunk_index=idx, content=chunk, embedding=emb)
        db.add(row)
        db.flush()
        if qdrant_enabled():
            qdrant_upsert(
                "aust_library", str(row.id), emb,
                {
                    "resource_id": str(resource.id), "chunk_index": idx, "is_published": bool(resource.is_published),
                    "allowed_roles": list(resource.allowed_roles or []), "stage_numbers": list(resource.stage_numbers or []),
                },
            )
    return len(chunks[:40])


def search_library_chunks(db: Session, query: str, allowed_resource_ids: set[uuid.UUID], limit: int = 8) -> list[dict]:
    """Hybrid semantic + lexical search; uses Qdrant when configured, otherwise DB vectors."""
    if not query.strip() or not allowed_resource_ids:
        return []
    q_vec = embed_text(query)
    qdrant_results = None
    if qdrant_enabled():
        qdrant_results = qdrant_search(
            "aust_library", q_vec, limit=limit * 3,
            query_filter={"must": [{"key": "is_published", "match": {"value": True}}]},
        )
        if qdrant_results is None:
            return _local_library_search(db, query, q_vec, allowed_resource_ids, limit)
        scored = []
        for r in qdrant_results:
            payload = r.get("payload", {})
            try:
                rid = uuid.UUID(payload.get("resource_id", ""))
            except ValueError:
                continue
            if rid not in allowed_resource_ids:
                continue
            chunk = db.query(LibraryChunk).filter(
                LibraryChunk.resource_id == rid, LibraryChunk.chunk_index == payload.get("chunk_index", 0)
            ).first()
            if chunk is None:
                continue
            lex = lexical_overlap(query, chunk.content)
            scored.append((0.7 * float(r.get("score", 0.0)) + 0.3 * lex, chunk))
        scored.sort(key=lambda x: x[0], reverse=True)
        return [_chunk_payload(chunk, score, query) for score, chunk in scored[:limit]]
    return _local_library_search(db, query, q_vec, allowed_resource_ids, limit)


def _local_library_search(db: Session, query: str, q_vec: list[float], allowed_resource_ids: set[uuid.UUID], limit: int) -> list[dict]:
    chunks = db.query(LibraryChunk).filter(LibraryChunk.resource_id.in_(list(allowed_resource_ids))).all()
    scored = []
    for chunk in chunks:
        sim = cosine(q_vec, chunk.embedding)
        lex = lexical_overlap(query, chunk.content)
        score = 0.65 * sim + 0.35 * lex
        if score > 0.05:
            scored.append((score, chunk))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [_chunk_payload(chunk, score, query) for score, chunk in scored[:limit]]


def _chunk_payload(chunk: LibraryChunk, score: float, query: str) -> dict:
    res = chunk.resource
    snippet = chunk.content.strip()
    terms = set(content_terms(query))
    best_pos = 0
    for term in terms:
        pos = snippet.lower().find(term)
        if pos != -1:
            best_pos = pos
            break
    start = max(0, best_pos - 120)
    excerpt = snippet[start : start + 420].strip()
    return {
        "resource_id": str(res.id),
        "title": res.title,
        "category": res.category,
        "score": round(float(score), 4),
        "excerpt": excerpt,
        "document_id": str(res.document_id) if res.document_id else None,
        "external_url": res.external_url,
    }


def project_knowledge_search(db: Session, project_id, query: str, limit: int = 5) -> list[dict]:
    chunks = db.query(ProjectKnowledge).filter(ProjectKnowledge.project_id == project_id).all()
    if not chunks:
        return []
    q_vec = embed_text(query)
    scored = []
    for c in chunks:
        score = 0.65 * cosine(q_vec, c.embedding) + 0.35 * lexical_overlap(query, f"{c.title} {c.content}")
        scored.append((score, c))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [
        {"title": c.title, "source_type": c.source_type, "excerpt": c.content[:400], "score": round(float(s), 4)}
        for s, c in scored[:limit] if s > 0.03
    ]
