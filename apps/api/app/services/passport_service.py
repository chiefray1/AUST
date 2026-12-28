from __future__ import annotations

import io
import uuid
from datetime import datetime
from xml.sax.saxutils import escape

from sqlalchemy.orm import Session

from app.core.utils import new_token, random_code, utcnow
from app.models.assessment import Grade
from app.models.passport import InnovationPassport, PassportEntry
from app.models.projects import Project, ProjectMember


def ensure_passport(db: Session, student_id: uuid.UUID) -> InnovationPassport:
    passport = db.query(InnovationPassport).filter(InnovationPassport.student_id == student_id).first()
    if passport is not None:
        return passport
    year = utcnow().year
    seq = db.query(InnovationPassport).count() + 1
    number = f"AUST-IP-{year}-{seq:06d}"
    while db.query(InnovationPassport).filter(InnovationPassport.passport_number == number).first() is not None:
        seq += 1
        number = f"AUST-IP-{year}-{seq:06d}"
    passport = InnovationPassport(
        student_id=student_id,
        passport_number=number,
        share_token=new_token(24),
        visibility="private",
        issued_at=utcnow(),
    )
    db.add(passport)
    db.flush()
    return passport


def add_passport_entry(
    db: Session,
    student_id: uuid.UUID,
    entry_type: str,
    title: str,
    description: str | None = None,
    project_id: uuid.UUID | None = None,
    stage_number: int | None = None,
    verified: bool = False,
    verification_code: str | None = None,
    issued_by: uuid.UUID | None = None,
    evidence_document_id: uuid.UUID | None = None,
    meta: dict | None = None,
    is_public: bool = True,
    occurred_on: datetime | None = None,
    dedupe: bool = True,
) -> PassportEntry | None:
    passport = ensure_passport(db, student_id)
    if dedupe:
        q = db.query(PassportEntry).filter(
            PassportEntry.passport_id == passport.id,
            PassportEntry.entry_type == entry_type,
            PassportEntry.project_id == project_id,
        )
        if stage_number is not None:
            q = q.filter(PassportEntry.stage_number == stage_number)
        if q.first() is not None:
            return None
    if verified and not verification_code:
        verification_code = random_code("AUST-VC", 10)
        while db.query(PassportEntry).filter(PassportEntry.verification_code == verification_code).first() is not None:
            verification_code = random_code("AUST-VC", 10)
    entry = PassportEntry(
        passport_id=passport.id,
        entry_type=entry_type,
        title=title[:300],
        description=description,
        project_id=project_id,
        stage_number=stage_number,
        evidence_document_id=evidence_document_id,
        verified=verified,
        verification_code=verification_code,
        issued_by=issued_by,
        meta=meta or {},
        occurred_on=occurred_on or utcnow(),
        is_public=is_public,
    )
    db.add(entry)
    db.flush()
    return entry


def serialize_entry(entry: PassportEntry) -> dict:
    return {
        "id": str(entry.id),
        "entry_type": entry.entry_type,
        "title": entry.title,
        "description": entry.description,
        "project_id": str(entry.project_id) if entry.project_id else None,
        "stage_number": entry.stage_number,
        "verified": entry.verified,
        "verification_code": entry.verification_code,
        "evidence_document_id": str(entry.evidence_document_id) if entry.evidence_document_id else None,
        "meta": entry.meta or {},
        "occurred_on": entry.occurred_on.isoformat() if entry.occurred_on else None,
        "is_public": entry.is_public,
    }


def serialize_passport(db: Session, passport: InnovationPassport, *, privileged: bool) -> dict:
    student = passport.student
    entries = list(passport.entries)
    if not privileged:
        entries = [e for e in entries if e.is_public and e.verified]
    profile = getattr(student, "student_profile", None)
    payload = {
        "id": str(passport.id),
        "passport_number": passport.passport_number,
        "headline": passport.headline,
        "bio": passport.bio,
        "visibility": passport.visibility,
        "issued_at": passport.issued_at.isoformat() if passport.issued_at else None,
        "holder": {
            "full_name": student.full_name,
            "matric_number": profile.matric_number if profile else None,
            "programme": profile.programme.name if profile and profile.programme else None,
            "department": profile.department.name if profile and profile.department else None,
            "faculty": profile.faculty.name if profile and profile.faculty else None,
            "level": profile.level if profile else None,
        },
        "entries": [serialize_entry(e) for e in entries],
        "stats": {
            **{t: sum(1 for e in entries if e.entry_type == t) for t in sorted({e.entry_type for e in entries})},
            "verified_credentials": sum(1 for e in entries if e.verified),
            "total_entries": len(entries),
        },
    }
    if not privileged:
        payload["holder"] = {
            "full_name": student.full_name,
            "department": payload["holder"]["department"],
            "faculty": payload["holder"]["faculty"],
        }
    if privileged:
        payload["share_token"] = passport.share_token
        projects = (
            db.query(Project).join(ProjectMember, ProjectMember.project_id == Project.id)
            .filter(ProjectMember.user_id == passport.student_id, ProjectMember.is_active.is_(True)).all()
        )
        payload["holder"]["email"] = student.email
        payload["projects"] = [
            {
                "id": str(p.id),
                "project_code": p.project_code,
                "title": p.title,
                "status": p.status,
                "current_stage": p.current_stage,
                "progress_percent": p.progress_percent,
                "incubation_status": p.incubation_status,
            }
            for p in projects
        ]
        grades = (
            db.query(Grade).filter(Grade.student_id == passport.student_id, Grade.status.in_(["published", "locked"]))
            .order_by(Grade.published_at.desc()).limit(10).all()
        )
        payload["grades"] = [
            {
                "id": str(g.id),
                "project_id": str(g.project_id),
                "project_title": g.project.title if g.project else None,
                "percentage": g.percentage,
                "letter_grade": g.letter_grade,
                "grade_point": g.grade_point,
                "status": g.status,
                "published_at": g.published_at.isoformat() if g.published_at else None,
            }
            for g in grades
        ]
    return payload


def render_passport_pdf(payload: dict, verify_base_url: str) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    navy = colors.HexColor("#0B1F3A")
    blue = colors.HexColor("#1D4ED8")
    green = colors.HexColor("#0F9D6B")
    grey = colors.HexColor("#64748B")

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                            title=f"Innovation Passport {payload.get('passport_number')}")
    styles = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=22, leading=26, textColor=navy, alignment=0)
    sub = ParagraphStyle("sub", parent=styles["Normal"], fontSize=10, leading=14, textColor=grey)
    h2 = ParagraphStyle("h2", parent=styles["Heading2"], fontName="Helvetica-Bold", fontSize=13, textColor=navy, spaceBefore=10, spaceAfter=6)
    body = ParagraphStyle("body", parent=styles["Normal"], fontSize=9.5, leading=13, textColor=colors.HexColor("#1E293B"))
    small = ParagraphStyle("small", parent=styles["Normal"], fontSize=8, leading=10, textColor=grey)

    holder = payload.get("holder", {})
    story = []
    story.append(Paragraph("AUST INNOVATION PASSPORT", sub))
    story.append(Paragraph(escape(holder.get("full_name", "Student")), h1))
    story.append(Paragraph(
        f"African University of Science and Technology &nbsp;•&nbsp; Passport No. {escape(payload.get('passport_number', ''))} "
        f"&nbsp;•&nbsp; Issued {escape((payload.get('issued_at') or '')[:10])}", sub))
    story.append(Spacer(1, 6 * mm))

    meta_rows = [
        ["Matriculation No.", holder.get("matric_number") or "-", "Faculty", holder.get("faculty") or "-"],
        ["Programme", holder.get("programme") or "-", "Department", holder.get("department") or "-"],
        ["Level", holder.get("level") or "-", "Visibility", payload.get("visibility", "private")],
    ]
    meta_table = Table([[Paragraph(f"<b>{escape(str(c))}</b>", small) if i % 2 == 0 else Paragraph(escape(str(c)), body)
                         for i, c in enumerate(row)] for row in meta_rows],
                       colWidths=[30 * mm, 52 * mm, 26 * mm, 52 * mm])
    meta_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F1F5F9")),
        ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
        ("INNERGRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#E2E8F0")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 4 * mm))
    if payload.get("headline"):
        story.append(Paragraph(escape(payload["headline"]), h2))
    if payload.get("bio"):
        story.append(Paragraph(escape(payload["bio"]), body))

    stats = payload.get("stats", {})
    story.append(Paragraph("Portfolio Summary", h2))
    story.append(Paragraph(
        f"Total entries: <b>{stats.get('total_entries', 0)}</b> &nbsp;•&nbsp; Verified credentials: "
        f"<b>{stats.get('verified_credentials', 0)}</b> &nbsp;•&nbsp; Stage completions: "
        f"<b>{stats.get('stage_completion', 0)}</b> &nbsp;•&nbsp; Awards: <b>{stats.get('award', 0)}</b>", body))

    entries = payload.get("entries", [])
    if entries:
        story.append(Paragraph("Verified Innovation Record", h2))
        rows = [[Paragraph("<b>Date</b>", small), Paragraph("<b>Entry</b>", small), Paragraph("<b>Type</b>", small),
                 Paragraph("<b>Verification</b>", small)]]
        for e in entries[:60]:
            code = e.get("verification_code") or ("Verified" if e.get("verified") else "Self-reported")
            rows.append([
                Paragraph(escape((e.get("occurred_on") or "")[:10]), small),
                Paragraph(f"<b>{escape(e.get('title', ''))}</b><br/>{escape((e.get('description') or '')[:160])}", body),
                Paragraph(escape(str(e.get("entry_type", "")).replace("_", " ").title()), small),
                Paragraph(escape(code), small),
            ])
        table = Table(rows, colWidths=[20 * mm, 88 * mm, 26 * mm, 26 * mm], repeatRows=1)
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), navy),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
            ("LINEBELOW", (0, 0), (-1, -1), 0.25, colors.HexColor("#E2E8F0")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        # Header row text colour is defined in Paragraph style; rebuild header with light style
        header_light = ParagraphStyle("hl", parent=small, textColor=colors.white)
        for i, label in enumerate(["Date", "Entry", "Type", "Verification"]):
            rows[0][i] = Paragraph(f"<b>{label}</b>", header_light)
        table = Table(rows, colWidths=[20 * mm, 88 * mm, 26 * mm, 26 * mm], repeatRows=1)
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), navy),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
            ("LINEBELOW", (0, 0), (-1, -1), 0.25, colors.HexColor("#E2E8F0")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        story.append(table)
    else:
        story.append(Spacer(1, 3 * mm))
        story.append(Paragraph("No verified entries have been recorded yet.", body))

    if payload.get("grades"):
        story.append(Paragraph("Published Academic Assessment", h2))
        grows = [[Paragraph("<b>Project</b>", small), Paragraph("<b>Score</b>", small), Paragraph("<b>Grade</b>", small),
                  Paragraph("<b>Published</b>", small)]]
        for g in payload["grades"]:
            grows.append([
                Paragraph(escape(str(g.get("project_title") or "")), body),
                Paragraph(f"{g.get('percentage', 0):.1f}%", body),
                Paragraph(escape(str(g.get("letter_grade") or "")), body),
                Paragraph(escape(str(g.get("published_at") or "")[:10]), small),
            ])
        gtable = Table(grows, colWidths=[90 * mm, 25 * mm, 20 * mm, 25 * mm], repeatRows=1)
        gtable.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#E2E8F0")),
            ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#CBD5E1")),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ]))
        story.append(gtable)

    # Verification QR (links to the public passport or the first credential)
    try:
        import qrcode

        first_code = next((e.get("verification_code") for e in entries if e.get("verification_code")), None)
        target = f"{verify_base_url}/p/{payload['share_token']}" if payload.get("share_token") else (
            f"{verify_base_url}/verify/{first_code}" if first_code else verify_base_url)
        qr = qrcode.make(target)
        qbuf = io.BytesIO()
        qr.save(qbuf, format="PNG")
        qbuf.seek(0)
        story.append(Spacer(1, 6 * mm))
        story.append(Image(qbuf, width=28 * mm, height=28 * mm))
        story.append(Paragraph(
            "Scan to verify this Innovation Passport. Credentials marked with an AUST-VC code can be verified individually at "
            f"{escape(verify_base_url)}/verify/&lt;code&gt;. Generated {utcnow().strftime('%Y-%m-%d %H:%M UTC')}.", small))
    except Exception:  # pragma: no cover - QR rendering must never break PDF export
        story.append(Spacer(1, 3 * mm))
        story.append(Paragraph(f"Verify at {escape(verify_base_url)}", small))

    doc.build(story, onFirstPage=_footer(navy, grey), onLaterPages=_footer(navy, grey))
    return buf.getvalue()


def _footer(navy, grey):
    from reportlab.lib.units import mm

    def _draw(canvas, doc):
        canvas.saveState()
        canvas.setStrokeColor(navy)
        canvas.setLineWidth(0.6)
        canvas.line(18 * mm, 12 * mm, A4_WIDTH - 18 * mm, 12 * mm)
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(grey)
        canvas.drawString(18 * mm, 8 * mm, "African University of Science and Technology — Innovation & Startup Development Ecosystem")
        canvas.drawRightString(A4_WIDTH - 18 * mm, 8 * mm, f"Page {doc.page}")
        canvas.restoreState()

    return _draw


A4_WIDTH = 595.2756
