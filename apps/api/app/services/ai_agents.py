"""Specialist AI agents: routing, local deterministic mentoring, and prompt builders."""

from __future__ import annotations

import json
import re

STAGE_FOCUS: dict[int, list[str]] = {
    1: [
        "Write the problem as a specific situation for a specific group of people, with evidence that they experience it.",
        "Describe the proposed solution in one clear paragraph: what it does, for whom, and why it is better than the status quo.",
        "List every assumption your idea depends on and how you will test the riskiest one first.",
        "Keep the concept document to 2–4 pages and attach it as a deliverable in Stage 1.",
    ],
    2: [
        "Talk to at least five real people in your target audience before building anything. Ask about their experience, not whether they like your idea.",
        "Check technical, operational and regulatory feasibility honestly; note what you do not yet know.",
        "Compare existing alternatives, including doing nothing — your differentiation must matter to users.",
        "Record evidence that supports AND evidence that contradicts your assumptions.",
    ],
    3: [
        "Search academic databases and credible industry reports; record each source with a working link or DOI in Research Sources.",
        "Size the market transparently: show the formula you used and label every estimate.",
        "Compare direct competitors and substitutes on price, features, distribution and weaknesses.",
        "Define one primary target customer profile before expanding to secondary segments.",
    ],
    4: [
        "Complete every block of the Business Model Canvas with evidence-based notes rather than guesses.",
        "State pricing, revenue and cost assumptions explicitly with their basis.",
        "For research or social innovations, use an impact and sustainability model instead of forcing a commercial model.",
        "Identify the partners and activities that are essential to delivering your value proposition.",
    ],
    5: [
        "Keep the MVP scope small: prioritise requirements using MoSCoW (must, should, could, won't).",
        "Write testable requirements with acceptance criteria and map each user journey step by step.",
        "Justify every major technology or material choice against your team's skills and constraints.",
        "Produce architecture diagrams, wireframes or engineering drawings before coding or fabrication.",
    ],
    6: [
        "Build the smallest end-to-end version that demonstrates the core value, then iterate.",
        "Submit concrete evidence: repository link, demo video, screenshots, prototype link, design files or photos.",
        "Document technical decisions, external components and known limitations honestly.",
        "Demonstrate the prototype to your supervisor and capture their feedback.",
    ],
    7: [
        "Define what you are testing, with whom, how many participants and which metrics.",
        "Combine user testing, functional testing and performance/safety checks relevant to your prototype.",
        "Log every defect and improvement, then show before/after evidence of what changed.",
        "Report negative or mixed results honestly — they are valuable evidence.",
    ],
    8: [
        "Assess readiness across legal, financial, operational and team dimensions.",
        "Build 12–24 month projections with clearly labelled assumptions for revenue, costs and cash needs.",
        "Never claim your business is registered unless you attach verifiable evidence; the university records verification separately.",
        "Document your IP position, third-party components and ownership agreements.",
    ],
    9: [
        "Define measurable launch targets: users, pilots, sales, partners or beneficiaries.",
        "Choose channels and tactics that match your target segment and budget.",
        "Collect initial customer or user feedback and record traction accurately.",
        "Upload launch evidence: link, photos, pilot letter, press or event records.",
    ],
    10: [
        "Structure your pitch deck: problem, solution, market, product, traction, team, financials and the ask.",
        "Show a credible growth strategy with unit economics and 3-year projections.",
        "Anticipate investor or panel questions about risks, competition and defensibility.",
        "Rehearse your defence and ensure your Innovation Passport portfolio is complete.",
    ],
}

AGENT_LENS: dict[str, list[str]] = {
    "idea_analyst": [
        "Restate your idea as: [target user] experiences [specific problem] when [situation], and we propose [solution].",
        "Separate the problem from your solution — the problem should exist even if your solution never did.",
        "Rate each assumption by importance × uncertainty and test the highest-risk one first.",
    ],
    "research_assistant": [
        "Draft a focused research question and 3–5 search terms before searching databases.",
        "Use reputable databases and record full citation details; verify every reference yourself.",
        "Choose a methodology (survey, interviews, experiment, prototype testing) that fits your question.",
    ],
    "market_research": [
        "Define your primary customer segment in one sentence with location and context.",
        "Estimate market size with a transparent bottom-up calculation and state your sources.",
        "Map three direct competitors and two substitutes with their strengths and gaps.",
    ],
    "business_strategy": [
        "Test your value proposition against each customer segment in your canvas.",
        "List every revenue or funding source and the evidence that it is realistic.",
        "Identify the three cost drivers that matter most and how you will control them.",
    ],
    "product_development": [
        "Write user stories in the form: As a [user], I want [action] so that [outcome].",
        "Cut the feature list to what is needed to test the riskiest assumption.",
        "Sketch user journeys and wireframes before committing to implementation.",
    ],
    "technical_mentor": [
        "List the technical components, skills and equipment required, and which ones you already have.",
        "Choose the simplest architecture that can demonstrate the core value safely.",
        "Plan short build–test cycles and record technical risks with mitigations.",
    ],
    "financial_planning": [
        "Build projections from unit economics: price × volume for revenue, and itemised fixed and variable costs.",
        "State the time period and currency for every figure; show your formulas.",
        "Identify your break-even point and the funding needed to reach it.",
    ],
    "marketing_strategist": [
        "Define one clear value proposition for your primary segment.",
        "Pick two or three channels you can realistically execute and set a measurable target for each.",
        "Plan how you will gather and act on early customer feedback.",
    ],
    "startup_development": [
        "Clarify the legal structure options with a qualified adviser before making commitments.",
        "Prepare your evidence file: traction, team, IP position and financial plan.",
        "Structure your pitch around the problem, evidence, solution, traction and ask.",
    ],
    "academic_learning": [
        "Break the task into rubric criteria and check what evidence each criterion requires.",
        "Use active recall: explain the concept in your own words, then check gaps.",
        "Plan short focused study blocks and ask a specific question when you are stuck.",
    ],
}

AGENT_QUESTIONS: dict[str, list[str]] = {
    "idea_analyst": ["Who experiences this problem most acutely, and how do you know?", "What would make you abandon or pivot this idea?", "What is the smallest experiment that could test your riskiest assumption this week?"],
    "research_assistant": ["What is your precise research question?", "Which databases and search terms have you tried?", "How will you judge whether a source is credible?"],
    "market_research": ["Who is your first customer segment and where can you reach them?", "What evidence do you have for the size of the demand?", "Why would a customer switch from their current alternative?"],
    "business_strategy": ["Which customer segment values your solution most?", "What is the evidence behind your main revenue assumption?", "Which partner is indispensable to delivering the solution?"],
    "product_development": ["Which single user problem must the MVP solve first?", "What will you deliberately leave out of version one?", "How will you test that a user can complete the core journey?"],
    "technical_mentor": ["What are your current skills and available tools or equipment?", "What is the riskiest technical part of the build?", "What existing libraries, components or designs could you reuse legally?"],
    "financial_planning": ["What are your three largest cost items?", "What price and volume assumptions underlie your revenue?", "How many months of runway do you need?"],
    "marketing_strategist": ["Where does your target customer already spend attention?", "What is your budget for the first launch?", "What single action do you want a customer to take?"],
    "startup_development": ["What stage of business formation are you actually at?", "Who owns the intellectual property you have created so far?", "What evidence would convince an incubator or investor?"],
    "academic_learning": ["Which rubric criterion is least clear to you?", "What have you already tried?", "Can you explain the idea to someone outside your field in three sentences?"],
}

GENERIC_STAGE_QUESTIONS = {
    1: "What evidence do you already have that this problem is real and painful?",
    2: "What did your interviewees say or do that surprised you?",
    3: "Which sources are verified, and which claims still need a citation?",
    4: "Which assumption in your business or impact model is the riskiest?",
    5: "What is the smallest product scope that still tests your core assumption?",
    6: "What evidence can you show that the prototype actually works?",
    7: "What did testing reveal that you did not expect?",
    8: "What legal or IP question do you need to confirm with an adviser?",
    9: "What traction can you prove with evidence rather than estimates?",
    10: "What will you say when an investor asks about your biggest risk?",
}


def route_agent(agents: list, message: str, stage_number: int | None, requested_key: str | None = None):
    if requested_key:
        for a in agents:
            if a.key == requested_key:
                return a
        return None
    lower = (message or "").lower()
    best = None
    best_score = 0.0
    for agent in sorted(agents, key=lambda a: a.order_index):
        hits = sum(1 for kw in (agent.keywords or []) if kw and kw.lower() in lower)
        if hits == 0:
            continue
        score = hits * 2.0
        if stage_number is not None and stage_number in (agent.allowed_stages or []):
            score += 0.5
        if score > best_score:
            best, best_score = agent, score
    if best is not None:
        return best
    for a in agents:
        if a.key == "academic_learning":
            return a
    return agents[0] if agents else None


def _clean_snippet(text: str | None, limit: int = 140) -> str:
    text = re.sub(r"\s+", " ", (text or "")).strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


def local_mentor_reply(agent, ctx: dict, message: str) -> str:
    stage = ctx.get("stage_number") or 1
    project = ctx.get("project", {})
    pending_assignments = ctx.get("pending_assignments", [])
    pending_milestones = ctx.get("pending_milestones", [])
    feedback = ctx.get("latest_feedback", [])
    lens = AGENT_LENS.get(agent.key, AGENT_LENS["academic_learning"])
    focus = STAGE_FOCUS.get(stage, STAGE_FOCUS[1])
    questions = AGENT_QUESTIONS.get(agent.key, AGENT_QUESTIONS["academic_learning"])

    lines: list[str] = []
    lines.append(f"**{agent.name}** · Local mentor mode")
    lines.append("_No external AI provider is active for this request, so this guidance comes from the built-in AUST mentoring playbook. "
                 "An administrator can configure an OpenRouter-compatible provider for richer, conversational guidance._")
    lines.append("")
    lines.append("**Where your project stands**")
    lines.append(f"- **{project.get('title', 'Your project')}** ({project.get('code', '')}) — Stage {stage}: {project.get('stage_name', '')}")
    if project.get("category"):
        lines.append(f"- Category: {project['category']} · Status: {project.get('status', 'active')} · Progress: {project.get('progress_percent', 0)}%")
    if pending_assignments:
        titles = "; ".join(a["title"] for a in pending_assignments[:4])
        lines.append(f"- Open deliverables before stage submission: {titles}")
    else:
        lines.append("- All required assignments for this stage currently have a valid submission.")
    if pending_milestones:
        lines.append("- Milestones awaiting progress: " + "; ".join(m["title"] for m in pending_milestones[:4]))
    if feedback:
        lines.append(f"- Latest supervisor feedback to act on: \"{_clean_snippet(feedback[0], 200)}\"")
    lines.append("")
    lines.append(f"**On your question: \"{_clean_snippet(message, 160)}\"**")
    lines.append("")
    lines.append("**Specialist guidance**")
    for item in lens:
        lines.append(f"- {item}")
    lines.append("")
    lines.append(f"**Stage {stage} focus — {project.get('stage_name', '')}**")
    for item in focus:
        lines.append(f"- {item}")
    lines.append("")
    lines.append("**Questions to think about**")
    for q in questions[:2]:
        lines.append(f"- {q}")
    lines.append(f"- {GENERIC_STAGE_QUESTIONS.get(stage, GENERIC_STAGE_QUESTIONS[1])}")
    lines.append("")
    lines.append("**Suggested next steps**")
    steps: list[str] = []
    if pending_assignments:
        steps.append(f"Open '{pending_assignments[0]['title']}' and submit a draft with evidence attached.")
    else:
        steps.append(f"Review the Stage {stage} completion criteria and prepare your stage submission for supervisor review.")
    if pending_milestones:
        steps.append(f"Submit milestone '{pending_milestones[0]['title']}' with a short note describing what you completed.")
    steps.append(focus[0])
    steps.append("Record any new sources or assumptions in your workspace so your supervisor and AI mentor can use them.")
    for i, s in enumerate(steps[:4], start=1):
        lines.append(f"{i}. {s}")
    lines.append("")
    lines.append("**Facts, assumptions and predictions**")
    facts = [f"Stage {stage} ({project.get('stage_name', '')}) is the active stage; progress is {project.get('progress_percent', 0)}%."]
    if project.get("summary"):
        facts.append("Registered problem/solution summary: " + _clean_snippet(project["summary"], 160))
    lines.append("- **Facts (from your project record):** " + " ".join(facts))
    lines.append("- **Assumptions to test:** that your target users experience the problem strongly enough to adopt your solution, and that your planned resources and timeline are realistic.")
    lines.append("- **Predictions:** following the stage focus and submitting evidence early should reduce revision cycles; this is guidance, not a guaranteed outcome.")
    lines.append("")
    lines.append("_AI guidance is formative only. It never replaces your supervisor's decisions or official assessment._")
    return "\n".join(lines)


def _clamp(value: float, low: float = 35.0, high: float = 92.0) -> float:
    return round(max(low, min(high, value)), 1)


def local_idea_assessment(idea: dict, project: dict) -> dict:
    fields = {
        "problem_statement": idea.get("problem_statement") or "",
        "proposed_solution": idea.get("proposed_solution") or "",
        "target_audience": idea.get("target_audience") or "",
        "expected_impact": idea.get("expected_impact") or "",
        "existing_alternatives": idea.get("existing_alternatives") or "",
        "differentiation": idea.get("differentiation") or "",
        "required_resources": idea.get("required_resources") or "",
        "technical_requirements": idea.get("technical_requirements") or "",
    }
    labels = {
        "problem_statement": "problem statement", "proposed_solution": "proposed solution", "target_audience": "target audience",
        "expected_impact": "expected impact", "existing_alternatives": "existing alternatives", "differentiation": "differentiation",
        "required_resources": "required resources", "technical_requirements": "technical requirements",
    }
    present = {k: v for k, v in fields.items() if len(v.strip()) >= 25}
    missing = [labels[k] for k, v in fields.items() if len(v.strip()) < 25]
    depth = sum(min(len(v), 400) for v in present.values()) / max(1, len(fields))
    clarity = _clamp(30 + len(present) * 5.0 + depth / 22.0, 30, 90)
    originality = _clamp(35 + (12 if len(fields["problem_statement"]) >= 120 else 4) + (14 if len(fields["differentiation"]) >= 80 else 3) + (8 if len(fields["proposed_solution"]) >= 120 else 2), 35, 88)
    research = _clamp(40 + (10 if fields["existing_alternatives"] else 0) + (8 if fields["target_audience"] else 0) + (6 if fields["expected_impact"] else 0), 38, 70)

    strengths: list[str] = []
    if len(fields["problem_statement"]) >= 120:
        strengths.append("The problem statement is developed rather than a single slogan.")
    if fields["differentiation"]:
        strengths.append("You have stated what makes the idea different from existing alternatives.")
    if fields["target_audience"]:
        strengths.append("A target audience is identified, which gives the validation stage a clear starting point.")
    if fields["technical_requirements"] or fields["required_resources"]:
        strengths.append("You have started to think about the resources and technical requirements needed.")
    if not strengths:
        strengths.append("The idea is registered with a title and category, which gives the project a starting point.")

    weaknesses: list[str] = []
    if missing:
        weaknesses.append("The following fields are thin or missing: " + ", ".join(missing) + ".")
    if len(fields["problem_statement"]) < 120:
        weaknesses.append("The problem statement needs more specificity: who is affected, where, and how often?")
    if not fields["existing_alternatives"]:
        weaknesses.append("No existing alternatives are described, so differentiation cannot yet be judged.")
    weaknesses.append("No user-validation evidence is attached yet; this is expected at Stage 1 and must be gathered in Stage 2.")

    assumptions = [
        "Target users experience the problem frequently and intensely enough to seek a solution.",
        "The proposed solution is technically feasible with the resources available to the team.",
        "Users or beneficiaries will adopt the solution over current alternatives.",
        "The expected impact can be delivered within the stated timeline.",
    ]
    if project.get("category"):
        assumptions.append(f"The idea fits the '{project['category']}' category and any relevant regulatory requirements can be met.")

    questions = [
        "Who are the first five people or organisations you can speak with about this problem this week?",
        "What is the strongest evidence that the problem is painful enough for users to change their behaviour?",
        "Which assumption, if proven wrong, would force you to change the idea most?",
        "What is the simplest version of the solution you could demonstrate in four to six weeks?",
        "Who else is solving this problem today, and why would users choose your approach?",
    ]

    recommendations = [
        "Refine the problem statement to one specific user group, context and measurable consequence.",
        "Use the Idea Analyst to tighten your value proposition, then draft the Stage 1 concept document.",
        "Plan five validation interviews for Stage 2 using open questions about past behaviour.",
        "Research existing alternatives and record credible sources in your Research Sources tab.",
        "Create a risk register from the assumptions above and mark which ones you will test first.",
    ]

    suggested_tasks = [
        {"title": "Refine the problem statement with one specific user group", "description": "Rewrite the problem as: [who] experiences [what problem] when [situation], leading to [consequence].", "stage_number": 1, "priority": "high"},
        {"title": "Draft and upload the Idea Concept Document", "description": "2–4 pages covering problem, solution, audience, impact and differentiation (Stage 1 assignment).", "stage_number": 1, "priority": "high"},
        {"title": "Build the Assumptions & Open Questions Log", "description": "List desirability, feasibility and viability assumptions and how each will be tested.", "stage_number": 1, "priority": "high"},
        {"title": "Plan five problem-validation interviews", "description": "Identify interviewees from your target audience and prepare open-ended questions for Stage 2.", "stage_number": 2, "priority": "medium"},
        {"title": "Map existing alternatives", "description": "Find three existing solutions or substitutes and note their strengths and gaps.", "stage_number": 2, "priority": "medium"},
    ]

    criterion_scores = {"originality": originality, "research": research}
    summary = (
        f"Local analysis of '{idea.get('title', '')}': conceptual clarity estimated at {round(clarity)}/100 based on completeness of the "
        f"registered fields. {len(present)} of {len(fields)} key fields are developed. Originality and research are scored provisionally; "
        "no external AI model was used."
    )
    return {
        "mode": "local_deterministic",
        "summary": summary,
        "clarity_score": clarity,
        "criterion_scores": criterion_scores,
        "strengths": strengths,
        "weaknesses": weaknesses,
        "missing_information": missing,
        "assumptions": assumptions,
        "questions": questions,
        "recommendations": recommendations,
        "suggested_tasks": suggested_tasks,
        "citations": [],
        "integrity_flags": [],
    }


def local_submission_evaluation(assignment_title: str, criterion_keys: list[str], submission: dict, docs_count: int) -> dict:
    content = submission.get("content") or ""
    repo_url = submission.get("repo_url") or ""
    demo_url = submission.get("demo_url") or ""
    words = len(content.split())
    has_docs = docs_count > 0
    evidence_bonus = min(14.0, words / 45.0) + (7.0 if has_docs else 0.0) + (4.0 if repo_url else 0.0) + (4.0 if demo_url else 0.0)
    keys = [k for k in (criterion_keys or []) if k != "progress"] or ["progress"]
    scores = []
    adjustments = {"originality": 0.0, "research": 2.0, "business_model": 0.0, "product_design": 1.0, "prototype": -1.0, "testing": 0.0, "progress": 2.0, "presentation": 3.0}
    for key in keys:
        value = _clamp(48.0 + evidence_bonus + adjustments.get(key, 0.0), 35.0, 86.0)
        scores.append({
            "criterion_key": key,
            "score": value,
            "max_score": 100.0,
            "comment": f"Provisional local estimate based on the length and evidence attached to this submission ({words} words, {docs_count} document(s)).",
        })
    strengths, weaknesses, missing, recs, flags = [], [], [], [], []
    if words >= 120:
        strengths.append("The submission narrative is substantial enough to explain the work.")
    if has_docs:
        strengths.append(f"{docs_count} supporting document(s) were attached.")
    if repo_url or demo_url:
        strengths.append("Working links (repository or demonstration) were provided as evidence.")
    if words < 80:
        weaknesses.append("The written explanation is very short; reviewers may not see your reasoning.")
        missing.append("A clear written narrative explaining what was done and why.")
    if not has_docs:
        weaknesses.append("No supporting documents are attached to this submission.")
        missing.append("Supporting document(s) required by the assignment brief.")
    if not strengths:
        strengths.append("A submission was received on time and is ready for supervisor review.")
    recs.append("Review the assignment brief and confirm every required document is attached and clearly named.")
    recs.append("Add a short reflection on what you learned and what you would improve next.")
    sentences = [s.strip().lower() for s in re.split(r"[.!?]+", content) if len(s.strip()) > 25]
    if len(sentences) >= 4 and len(set(sentences)) / len(sentences) < 0.6:
        flags.append("Repeated sentences detected — flagged for human review only.")
    if re.search(r"lorem ipsum|\[insert .*?\]|as an ai language model", content, re.I):
        flags.append("Placeholder or boilerplate language detected — flagged for human review only.")
    return {
        "mode": "local_deterministic",
        "summary": f"Local provisional evaluation for '{assignment_title}' ({words} words, {docs_count} document(s)). This is formative feedback only and does not affect official grades.",
        "scores": scores,
        "strengths": strengths,
        "weaknesses": weaknesses,
        "missing_requirements": missing or ["No mandatory requirement is obviously missing based on available evidence; supervisor review confirms."],
        "recommendations": recs,
        "integrity_flags": flags,
        "citations": [],
    }


def parse_json_object(text: str) -> dict | None:
    if not text:
        return None
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        obj = json.loads(cleaned)
        return obj if isinstance(obj, dict) else None
    except Exception:
        pass
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        try:
            obj = json.loads(cleaned[start : end + 1])
            return obj if isinstance(obj, dict) else None
        except Exception:
            return None
    return None


IDEA_ANALYSIS_SCHEMA = """Return ONLY a JSON object with this exact structure:
{
  "summary": "2-3 sentence assessment",
  "clarity_score": 0-100,
  "criterion_scores": {"originality": 0-100 or null, "research": 0-100 or null},
  "strengths": ["..."],
  "weaknesses": ["..."],
  "missing_information": ["..."],
  "assumptions": ["..."],
  "questions": ["... at least 3 clarifying questions"],
  "recommendations": ["..."],
  "suggested_tasks": [{"title": "...", "description": "...", "stage_number": 1, "priority": "high|medium|low"}],
  "citations": [{"title": "...", "url": "..."}],
  "integrity_flags": []
}"""

SUBMISSION_EVAL_SCHEMA = """Return ONLY a JSON object with this exact structure:
{
  "summary": "2-3 sentence provisional evaluation summary",
  "scores": [{"criterion_key": "key from the provided list", "score": 0-100, "max_score": 100, "comment": "brief justification"}],
  "strengths": ["..."],
  "weaknesses": ["..."],
  "missing_requirements": ["..."],
  "recommendations": ["..."],
  "integrity_flags": ["only if there are neutral signs of copied/boilerplate work for human review; otherwise empty"],
  "citations": []
}"""


def build_idea_analysis_messages(idea: dict, context_text: str) -> list[dict]:
    system = (
        "You are the Idea Analyst for the African University of Science and Technology (AUST) innovation platform. "
        "Evaluate the registered idea rigorously but constructively against the rubric criteria. Ask clarifying questions. "
        "Never fabricate references. Distinguish facts, assumptions and predictions. " + IDEA_ANALYSIS_SCHEMA + "\n\n"
        "OPERATING RULES: Teach, do not write deliverables for the student; never award official grades; be specific to this project."
    )
    user = f"REGISTERED IDEA:\n{json.dumps(idea, ensure_ascii=False, indent=2)}\n\nPROJECT CONTEXT:\n{context_text}\n\nProduce the JSON assessment."
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def build_submission_eval_messages(assignment: dict, submission: dict, rubric_text: str, context_text: str) -> list[dict]:
    system = (
        "You are an academic quality reviewer for AUST. Provide a PROVISIONAL, formative evaluation of a student submission "
        "against the listed rubric criteria. Be fair, specific and concise. Never invent sources. " + SUBMISSION_EVAL_SCHEMA
    )
    user = (
        f"ASSIGNMENT:\n{json.dumps(assignment, ensure_ascii=False, indent=2)}\n\n"
        f"RUBRIC CRITERIA:\n{rubric_text}\n\nSUBMISSION:\n{json.dumps(submission, ensure_ascii=False, indent=2)}\n\n"
        f"PROJECT CONTEXT:\n{context_text}\n\nProduce the JSON evaluation."
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]
