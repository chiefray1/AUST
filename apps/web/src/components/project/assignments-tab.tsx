"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  MessageSquareWarning,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Upload,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, Modal, Select, Skeleton, Textarea } from "@/components/ui";
import { useToast } from "@/components/toast";
import type { ProjectTabProps } from "@/components/project/types";
import { api, downloadFile, errorMessage } from "@/lib/api";
import { hasPerm, useAuthStore } from "@/lib/auth-store";
import { cn, formatDate, formatDateTime, statusLabel, statusTone } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { Assessment, Assignment, DocumentItem, Rubric, Submission } from "@/lib/types";

interface AssignmentWithSubs extends Assignment {
  submissions?: Submission[];
}

const DECISION_LABEL: Record<string, string> = {
  approved: "Approve submission",
  revision_requested: "Request revision",
  rejected: "Reject submission",
};

export function AssignmentsTab({ project }: ProjectTabProps) {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeSubmissionId, setActiveSubmissionId] = useState<string | null>(null);
  const [reviewDecision, setReviewDecision] = useState<"approved" | "revision_requested" | "rejected">("approved");
  const [reviewNotes, setReviewNotes] = useState("");
  const [assessmentOpen, setAssessmentOpen] = useState(false);
  const [strengths, setStrengths] = useState("");
  const [weaknesses, setWeaknesses] = useState("");
  const [comments, setComments] = useState("");
  const [scoreDraft, setScoreDraft] = useState<Record<string, string>>({});
  const [addOpen, setAddOpen] = useState(false);
  const [analysis, setAnalysis] = useState<Record<string, unknown> | null>(null);

  const canManage = hasPerm(user, "projects:customize_stage");
  const canReview = project.viewer.can_review;
  const canGrade = project.viewer.can_grade || canReview;
  const canUseAi = project.viewer.is_member || canReview;

  const assignmentsQuery = useQuery({
    queryKey: ["project-assignments", project.id],
    queryFn: () => api.get<Assignment[]>(`/projects/${project.id}/assignments`),
    retry: 0,
  });
  const assignments = useMemo(() => assignmentsQuery.data ?? [], [assignmentsQuery.data]);
  const selected = useMemo(
    () => assignments.find((a) => a.id === selectedId) ?? assignments[0] ?? null,
    [assignments, selectedId],
  );

  useEffect(() => {
    if (!selectedId && assignments.length > 0) setSelectedId(assignments[0].id);
  }, [assignments, selectedId]);

  const detailQuery = useQuery({
    queryKey: ["assignment", selected?.id],
    queryFn: () => api.get<AssignmentWithSubs>(`/assignments/${selected?.id}`),
    enabled: Boolean(selected?.id),
    retry: 0,
  });
  const submissionsQuery = useQuery({
    queryKey: ["assignment-submissions", selected?.id],
    queryFn: () => api.get<Submission[]>(`/assignments/${selected?.id}/submissions`),
    enabled: Boolean(selected?.id),
    retry: 0,
  });
  const rubricsQuery = useQuery({
    queryKey: ["rubrics"],
    queryFn: () => api.get<Rubric[]>("/rubrics"),
    enabled: canGrade,
    retry: 0,
  });
  const activeRubric = useMemo(() => (rubricsQuery.data ?? []).find((r) => r.is_active) ?? (rubricsQuery.data ?? [])[0] ?? null, [rubricsQuery.data]);

  const submissions = submissionsQuery.data ?? [];
  const activeSubmission = submissions.find((s) => s.id === activeSubmissionId) ?? submissions[0] ?? null;

  useEffect(() => {
    if (activeSubmissionId && !submissions.some((s) => s.id === activeSubmissionId)) setActiveSubmissionId(null);
  }, [submissions, activeSubmissionId]);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["project-assignments", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["assignment", selected?.id] });
    await queryClient.invalidateQueries({ queryKey: ["assignment-submissions", selected?.id] });
    await queryClient.invalidateQueries({ queryKey: ["project-stages", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["project", project.id] });
  }

  async function createSubmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const form = event.currentTarget;
    const fd = new FormData(form);
    const files = Array.from(fd.getAll("files")).filter((f): f is File => f instanceof File && f.size > 0);
    const ok = await run(async () => {
      const documentIds: string[] = [];
      for (const file of files) {
        const upload = new FormData();
        upload.append("file", file);
        upload.append("title", file.name);
        upload.append("category", "assignment");
        upload.append("visibility", "team");
        upload.append("project_id", project.id);
        upload.append("stage_number", String(selected.stage_number));
        const doc = await api.upload<DocumentItem>("/documents", upload);
        documentIds.push(doc.id);
      }
      await api.post(`/assignments/${selected.id}/submissions`, {
        content: String(fd.get("content") || "").trim() || null,
        repo_url: String(fd.get("repo_url") || "").trim() || null,
        demo_url: String(fd.get("demo_url") || "").trim() || null,
        document_ids: documentIds,
      });
      form.reset();
      await refresh();
    }, "Submission sent for review.");
    if (ok) setAnalysis(null);
  }

  async function reviewSubmission(submissionId: string) {
    const ok = await run(async () => {
      await api.post(`/submissions/${submissionId}/review`, {
        decision: reviewDecision,
        notes: reviewNotes.trim() || null,
      });
      setReviewNotes("");
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ["project-assessments", project.id] });
    }, reviewDecision === "approved" ? "Submission approved." : "Review recorded and the student notified.");
    if (ok) setReviewDecision("approved");
  }

  async function runAiEvaluation(submissionId: string) {
    const ok = await run(async () => {
      const res = await api.post<Assessment>(`/submissions/${submissionId}/ai-evaluate`);
      setAnalysis(res as unknown as Record<string, unknown>);
      await queryClient.invalidateQueries({ queryKey: ["project-assessments", project.id] });
    }, "AI suggestion generated. It is provisional and cannot be treated as an official grade.");
    if (ok) {
      const res = await api.get<Submission>(`/submissions/${submissionId}`);
      setAnalysis(res as unknown as Record<string, unknown>);
    }
  }

  function openAssessment() {
    if (!activeRubric) {
      toast.error("No active grading rubric is configured.");
      return;
    }
    const initial: Record<string, string> = {};
    for (const c of activeRubric.criteria) initial[c.key] = String(Math.round(c.max_score * 0.7));
    setScoreDraft(initial);
    setStrengths("");
    setWeaknesses("");
    setComments("");
    setAssessmentOpen(true);
  }

  async function submitAssessment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeSubmission || !activeRubric) return;
    const scores = activeRubric.criteria.map((c) => ({
      criterion_key: c.key,
      score: Number(scoreDraft[c.key] ?? 0),
    }));
    const ok = await run(async () => {
      await api.post(`/submissions/${activeSubmission.id}/assessments`, {
        rubric_id: activeRubric.id,
        scores,
        strengths: strengths.trim() || null,
        weaknesses: weaknesses.trim() || null,
        comments: comments.trim() || null,
      });
      setAssessmentOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["project-assessments", project.id] });
    }, "Assessment submitted. An authorised approver can now review it.");
    if (!ok) return;
  }

  async function createAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const due = String(fd.get("due_date") || "");
    const payload = {
      stage_number: Number(fd.get("stage_number") || project.current_stage),
      title: String(fd.get("title") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      instructions: String(fd.get("instructions") || "").trim() || null,
      due_date: due ? new Date(due).toISOString() : null,
      is_required: fd.get("is_required") === "on",
      weight: Number(fd.get("weight") || 1),
      criterion_keys: String(fd.get("criterion_keys") || "").split(",").map((v) => v.trim()).filter(Boolean),
    };
    const ok = await run(async () => {
      await api.post(`/projects/${project.id}/assignments`, payload);
      form.reset();
      await refresh();
      setAddOpen(false);
    }, "Assignment added.");
    if (!ok) return;
  }

  if (assignmentsQuery.isLoading) {
    return (
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <Skeleton className="h-96" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (assignmentsQuery.isError) {
    return <ErrorState message={errorMessage(assignmentsQuery.error)} onRetry={() => assignmentsQuery.refetch()} />;
  }

  const grouped = new Map<number, Assignment[]>();
  for (const a of assignments) {
    grouped.set(a.stage_number, [...(grouped.get(a.stage_number) ?? []), a]);
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
      <div className="space-y-3">
        <Card className="p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Assignments</h3>
              <p className="text-xs text-slate-500">{assignments.length} across all stages</p>
            </div>
            {canManage ? (
              <Button size="sm" variant="outline" onClick={() => setAddOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> Add
              </Button>
            ) : null}
          </div>
        </Card>
        {assignments.length === 0 ? (
          <Card className="p-5 text-sm text-slate-500">No assignments have been configured for this project yet.</Card>
        ) : (
          Array.from(grouped.entries())
            .sort(([a], [b]) => a - b)
            .map(([stage, rows]) => (
              <div key={stage}>
                <div className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">Stage {stage}</div>
                <div className="space-y-1.5">
                  {rows.map((a) => {
                    const active = selected?.id === a.id;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          setSelectedId(a.id);
                          setActiveSubmissionId(null);
                          setAnalysis(null);
                        }}
                        className={cn(
                          "w-full rounded-xl border px-3.5 py-3 text-left transition",
                          active ? "border-navy-700 bg-navy-900 text-white shadow-sm" : "border-slate-200 bg-white hover:border-navy-300",
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className={cn("text-sm font-semibold leading-snug", active ? "text-white" : "text-slate-800")}>{a.title}</span>
                          <Badge tone={a.latest_submission ? statusTone(a.latest_submission.status) : "neutral"}>
                            {a.latest_submission ? statusLabel(a.latest_submission.status) : "Pending"}
                          </Badge>
                        </div>
                        <div className={cn("mt-1 text-[11px]", active ? "text-navy-200" : "text-slate-500")}>
                          {a.is_required ? "Required" : "Optional"}
                          {a.due_date ? ` · Due ${formatDate(a.due_date)}` : ""}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
        )}
      </div>

      {selected ? (
        <div className="space-y-5">
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-widest text-emerald-700">
                  Stage {selected.stage_number} assignment
                </div>
                <h2 className="mt-1 text-xl font-extrabold tracking-tight text-slate-900">{selected.title}</h2>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <Badge tone={selected.is_required ? "warn" : "neutral"}>{selected.is_required ? "Required" : "Optional"}</Badge>
                  {selected.due_date ? (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" /> Due {formatDateTime(selected.due_date)}
                    </span>
                  ) : null}
                  <span>Weight {selected.weight}</span>
                </div>
              </div>
              {selected.stage_number > project.current_stage ? <Badge tone="neutral">Locked stage</Badge> : null}
            </div>
            {selected.description ? <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-slate-700">{selected.description}</p> : null}
            {selected.instructions ? (
              <div className="mt-4 rounded-xl bg-slate-50 p-4">
                <div className="text-xs font-bold uppercase tracking-wide text-slate-500">Instructions</div>
                <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-700">{selected.instructions}</p>
              </div>
            ) : null}
            {selected.required_documents.length > 0 ? (
              <div className="mt-4">
                <div className="text-xs font-bold uppercase tracking-wide text-slate-500">Required documents</div>
                <ul className="mt-1.5 list-inside list-disc text-sm text-slate-700">
                  {selected.required_documents.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {selected.criterion_keys.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {selected.criterion_keys.map((k) => (
                  <Badge key={k} tone="info">{k}</Badge>
                ))}
              </div>
            ) : null}
          </Card>

          {project.viewer.is_member && selected.stage_number <= project.current_stage ? (
            <Card className="p-5">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Upload className="h-4 w-4 text-emerald-600" /> Submit work
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Each submission creates a new version. While a submission is awaiting review you cannot submit again until
                it is reviewed.
              </p>
              <form onSubmit={createSubmission} className="mt-4 space-y-4">
                <Field label="Written response">
                  <Textarea name="content" rows={5} placeholder="Summarise what you did, evidence gathered, decisions and next steps…" />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Repository URL (optional)">
                    <Input name="repo_url" type="url" placeholder="https://github.com/…" />
                  </Field>
                  <Field label="Demo URL (optional)">
                    <Input name="demo_url" type="url" placeholder="https://…" />
                  </Field>
                </div>
                <Field label="Attachments (optional)" hint="Uploaded files are stored as project documents visible to the team and supervisors.">
                  <Input name="files" type="file" multiple />
                </Field>
                <Button type="submit" loading={busy}>
                  <Send className="h-4 w-4" /> Submit assignment
                </Button>
              </form>
            </Card>
          ) : null}

          <Card className="p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Submission history</h3>
                <p className="text-xs text-slate-500">{submissions.length} version{submissions.length === 1 ? "" : "s"}</p>
              </div>
              {submissionsQuery.isFetching ? <span className="text-xs text-slate-400">Refreshing…</span> : null}
            </div>
            {submissionsQuery.isLoading ? (
              <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-16" />)}</div>
            ) : submissions.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 p-5 text-center text-sm text-slate-500">
                No submissions yet.
              </p>
            ) : (
              <div className="space-y-3">
                {submissions.map((s) => {
                  const expanded = activeSubmission?.id === s.id;
                  return (
                    <div key={s.id} className={cn("rounded-xl border", expanded ? "border-navy-300" : "border-slate-200")}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSubmissionId(s.id);
                          setAnalysis(null);
                        }}
                        className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left"
                      >
                        <div>
                          <div className="text-sm font-semibold text-slate-800">
                            Version {s.version} · {s.submitter?.full_name ?? "Member"}
                          </div>
                          <div className="text-xs text-slate-500">
                            {formatDateTime(s.submitted_at)}
                            {s.is_late ? " · Late" : ""}
                          </div>
                        </div>
                        <Badge tone={statusTone(s.status)}>{statusLabel(s.status)}</Badge>
                      </button>
                      {expanded ? (
                        <div className="border-t border-slate-100 px-4 py-4">
                          {s.content ? <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">{s.content}</p> : null}
                          <div className="mt-3 flex flex-wrap gap-3 text-xs">
                            {s.repo_url ? (
                              <a href={s.repo_url} target="_blank" rel="noreferrer" className="font-semibold text-navy-700 underline">
                                Repository
                              </a>
                            ) : null}
                            {s.demo_url ? (
                              <a href={s.demo_url} target="_blank" rel="noreferrer" className="font-semibold text-navy-700 underline">
                                Demo
                              </a>
                            ) : null}
                          </div>
                          {s.documents?.length > 0 ? (
                            <ul className="mt-3 space-y-1.5">
                              {s.documents.map((d) => (
                                <li key={d.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                                  <span className="flex min-w-0 items-center gap-2">
                                    <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                                    <span className="truncate font-medium text-slate-700">{d.title}</span>
                                  </span>
                                  <button
                                    type="button"
                                    className="inline-flex items-center gap-1 font-semibold text-navy-700 hover:underline"
                                    onClick={() => downloadFile(`/documents/${d.id}/download`, d.filename).catch((err) => toast.error(errorMessage(err)))}
                                  >
                                    <Download className="h-3.5 w-3.5" /> Download
                                  </button>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                          {s.review_notes || s.reviewed_at ? (
                            <Alert tone={s.status === "approved" ? "success" : "warn"} className="mt-4" title={`Review — ${statusLabel(s.status)}`}>
                              {s.review_notes || "No reviewer notes."}
                              {s.reviewer ? <div className="mt-1 text-xs opacity-80">by {s.reviewer.full_name}</div> : null}
                            </Alert>
                          ) : null}
                          {s.ai_assessments && s.ai_assessments.length > 0 ? (
                            <div className="mt-4 rounded-xl border border-violet-200 bg-violet-50 p-3 text-xs text-violet-900">
                              <div className="font-bold">AI suggestions (advisory only)</div>
                              {s.ai_assessments.map((a) => (
                                <div key={a.id} className="mt-1">
                                  {statusLabel(a.status)} · {a.percentage !== null ? `${a.percentage.toFixed(1)}%` : "Not scored"}
                                </div>
                              ))}
                            </div>
                          ) : null}

                          <div className="mt-4 flex flex-wrap gap-2">
                            {canUseAi && s.status !== "revision_requested" ? (
                              <Button size="sm" variant="outline" loading={busy} onClick={() => runAiEvaluation(s.id)}>
                                <Bot className="h-3.5 w-3.5" /> AI evaluate (advisory)
                              </Button>
                            ) : null}
                            {canGrade ? (
                              <Button size="sm" variant="outline" onClick={openAssessment}>
                                <Sparkles className="h-3.5 w-3.5" /> Submit assessment
                              </Button>
                            ) : null}
                          </div>

                          {canReview && (s.status === "submitted" || s.status === "under_review") ? (
                            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                              <div className="text-sm font-bold text-slate-900">Reviewer decision</div>
                              <div className="mt-3 grid gap-3 sm:grid-cols-[200px_1fr]">
                                <Field label="Decision">
                                  <Select value={reviewDecision} onChange={(e) => setReviewDecision(e.target.value as typeof reviewDecision)}>
                                    <option value="approved">Approve</option>
                                    <option value="revision_requested">Request revision</option>
                                    <option value="rejected">Reject</option>
                                  </Select>
                                </Field>
                                <Field label="Notes" required={reviewDecision !== "approved"}>
                                  <Textarea rows={2} value={reviewNotes} onChange={(e) => setReviewNotes(e.target.value)} placeholder="Explain your decision…" />
                                </Field>
                              </div>
                              <Button
                                size="sm"
                                className="mt-3"
                                variant={reviewDecision === "approved" ? "success" : "primary"}
                                loading={busy}
                                onClick={() => reviewSubmission(s.id)}
                              >
                                {reviewDecision === "approved" ? <CheckCircle2 className="h-3.5 w-3.5" /> : reviewDecision === "rejected" ? <XCircle className="h-3.5 w-3.5" /> : <MessageSquareWarning className="h-3.5 w-3.5" />}
                                {DECISION_LABEL[reviewDecision]}
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {analysis ? (
            <Card className="p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Sparkles className="h-4 w-4 text-violet-600" /> AI evaluation detail (advisory only)
                </h3>
                <Button size="sm" variant="ghost" onClick={() => setAnalysis(null)}>
                  Hide
                </Button>
              </div>
              <pre className="scrollbar-thin mt-3 max-h-80 overflow-auto rounded-xl bg-slate-950 p-4 text-xs leading-relaxed text-slate-100">
                {JSON.stringify(analysis, null, 2)}
              </pre>
            </Card>
          ) : null}
        </div>
      ) : (
        <EmptyState title="Select an assignment" description="Choose an assignment on the left to view details and submissions." />
      )}

      <Modal
        open={assessmentOpen}
        onClose={() => setAssessmentOpen(false)}
        title="Submit an assessment"
        description={activeRubric ? `Rubric: ${activeRubric.name} (v${activeRubric.version})` : undefined}
        size="lg"
      >
        {activeSubmission && activeRubric ? (
          <form onSubmit={submitAssessment} className="space-y-4">
            <Alert tone="info">
              Your assessment is provisional. A separate authorised approver must review it before it contributes to an
              official grade. You cannot approve your own assessment.
            </Alert>
            <div className="space-y-3">
              {activeRubric.criteria.map((c) => (
                <div key={c.key} className="rounded-xl border border-slate-200 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-800">{c.name}</div>
                      <div className="text-xs text-slate-500">
                        Max {c.max_score} · weight {c.weight}
                      </div>
                    </div>
                    <Input
                      type="number"
                      min={0}
                      max={c.max_score}
                      step="0.5"
                      required
                      value={scoreDraft[c.key] ?? ""}
                      onChange={(e) => setScoreDraft({ ...scoreDraft, [c.key]: e.target.value })}
                      className="w-24"
                    />
                  </div>
                  {c.description ? <p className="mt-1.5 text-xs text-slate-500">{c.description}</p> : null}
                </div>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Strengths">
                <Textarea rows={2} value={strengths} onChange={(e) => setStrengths(e.target.value)} />
              </Field>
              <Field label="Weaknesses">
                <Textarea rows={2} value={weaknesses} onChange={(e) => setWeaknesses(e.target.value)} />
              </Field>
            </div>
            <Field label="Comments">
              <Textarea rows={2} value={comments} onChange={(e) => setComments(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setAssessmentOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Submit assessment
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add a stage assignment" description="Custom assignments are visible to the project team and reviewers.">
        <form onSubmit={createAssignment} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Stage number" required>
              <Select name="stage_number" defaultValue={String(project.current_stage)}>
                {Array.from({ length: 10 - project.current_stage + 1 }, (_, i) => project.current_stage + i).map((n) => (
                  <option key={n} value={n}>
                    Stage {n}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Due date">
              <Input name="due_date" type="datetime-local" />
            </Field>
          </div>
          <Field label="Title" required>
            <Input name="title" required minLength={3} maxLength={300} />
          </Field>
          <Field label="Description">
            <Textarea name="description" rows={2} />
          </Field>
          <Field label="Instructions">
            <Textarea name="instructions" rows={3} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Weight" hint="Between 0.1 and 20">
              <Input name="weight" type="number" defaultValue="1" min="0.1" max="20" step="0.1" />
            </Field>
            <Field label="Criterion keys" hint="Comma-separated rubric keys, optional">
              <Input name="criterion_keys" placeholder="research, presentation" />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="is_required" defaultChecked className="h-4 w-4 rounded border-slate-300" /> Required
            assignment (must be submitted before the stage can be submitted)
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              <Plus className="h-4 w-4" /> Add assignment
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export const _assignmentIcons = { Paperclip };
