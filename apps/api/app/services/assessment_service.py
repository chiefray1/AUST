from __future__ import annotations

from sqlalchemy.orm import Session

from app.models.assessment import AssessmentRubric, GradeScaleBand, RubricCriterion


def active_rubric(db: Session) -> AssessmentRubric | None:
    return (
        db.query(AssessmentRubric)
        .filter(AssessmentRubric.is_active.is_(True))
        .order_by(AssessmentRubric.version.desc(), AssessmentRubric.created_at.desc())
        .first()
    )


def criterion_map(rubric: AssessmentRubric | None) -> dict[str, RubricCriterion]:
    if rubric is None:
        return {}
    return {c.key: c for c in rubric.criteria}


def normalize_scores(rubric: AssessmentRubric | None, raw_scores: list[dict]) -> list[dict]:
    """Validate score rows against the rubric, clamping values and dropping unknown keys."""
    criteria = criterion_map(rubric)
    cleaned: list[dict] = []
    seen: set[str] = set()
    for row in raw_scores or []:
        key = str(row.get("criterion_key") or row.get("key") or "")
        if key not in criteria or key in seen:
            continue
        crit = criteria[key]
        max_score = float(crit.max_score or 100.0)
        try:
            score = float(row.get("score"))
        except (TypeError, ValueError):
            continue
        score = round(max(0.0, min(max_score, score)), 2)
        seen.add(key)
        cleaned.append({
            "criterion_key": key,
            "score": score,
            "max_score": max_score,
            "comment": (str(row.get("comment"))[:1000] if row.get("comment") is not None else None),
        })
    return cleaned


def compute_score_summary(rubric: AssessmentRubric | None, scores: list[dict]) -> dict:
    if rubric is None:
        return {"total_score": None, "percentage": None, "covered_weight": 0.0, "total_weight": 0.0, "completeness": 0.0, "by_criterion": {}}
    criteria = criterion_map(rubric)
    total_weight = sum(float(c.weight) for c in criteria.values()) or 0.0
    covered_weight = 0.0
    weighted_points = 0.0
    by_criterion: dict[str, dict] = {}
    for row in scores or []:
        key = row.get("criterion_key")
        crit = criteria.get(key)
        if crit is None:
            continue
        try:
            score = float(row.get("score"))
            max_score = float(row.get("max_score") or crit.max_score or 100.0)
        except (TypeError, ValueError):
            continue
        if max_score <= 0:
            continue
        pct = max(0.0, min(100.0, score / max_score * 100.0))
        weight = float(crit.weight)
        covered_weight += weight
        weighted_points += weight * pct / 100.0
        by_criterion[key] = {"score": round(score, 2), "max_score": max_score, "percentage": round(pct, 2), "weight": weight, "weighted_points": round(weight * pct / 100.0, 2)}
    if covered_weight <= 0:
        return {"total_score": None, "percentage": None, "covered_weight": 0.0, "total_weight": total_weight, "completeness": 0.0, "by_criterion": {}}
    percentage = round(weighted_points / covered_weight * 100.0, 2)
    return {
        "total_score": round(weighted_points, 2),
        "percentage": percentage,
        "covered_weight": round(covered_weight, 2),
        "total_weight": round(total_weight, 2),
        "completeness": round(covered_weight / total_weight * 100.0, 2) if total_weight else 0.0,
        "by_criterion": by_criterion,
    }


def grade_bands(db: Session) -> list[GradeScaleBand]:
    return db.query(GradeScaleBand).filter(GradeScaleBand.is_active.is_(True)).order_by(GradeScaleBand.min_percentage.desc()).all()


def letter_for_percentage(db: Session, percentage: float | None) -> tuple[str | None, float | None]:
    if percentage is None:
        return None, None
    for band in grade_bands(db):
        if band.min_percentage - 0.0001 <= percentage <= band.max_percentage + 0.0001:
            return band.letter, band.grade_point
    return None, None


def serialize_bands(db: Session) -> list[dict]:
    bands = db.query(GradeScaleBand).filter(GradeScaleBand.is_active.is_(True)).order_by(GradeScaleBand.order_index).all()
    return [
        {"id": str(b.id), "name": b.name, "letter": b.letter, "min_percentage": b.min_percentage,
         "max_percentage": b.max_percentage, "grade_point": b.grade_point}
        for b in bands
    ]
