"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, Calculator, CheckCircle2, ClipboardCheck, Percent, ShieldAlert, XCircle } from "lucide-react";
import { useState } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Skeleton, Textarea } from "@/components/ui";
import type { ProjectTabProps } from "@/components/project/types";
import { api, errorMessage } from "@/lib/api";
import { hasAnyPerm, hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDateTime, statusLabel, statusTone } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { Assessment, Grade } from "@/lib/types";

interface ComputeResult {
  project: unknown;
  rubric: { id: string; name: string } | null;
  grades: Grade[];
  skipped: { student_id?: string; reason?: string; [k: string]: unknown }[];
}

export function GradesTab({ project }: ProjectTabProps) {
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [rejecting, setRejecting] = useState<Assessment | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [moderating, setModerating] = useState<Grade | null>(null);
  const [moderatePercent, setModeratePercent] = useState("");
  const [moderateReason, setModerateReason] = useState("");
  const [skipped, setSkipped] = useState<ComputeResult["skipped"]>([]);

  const canViewAssessments = hasAnyPerm(user, ["assessments:view_all", "assessments:approve"]) || project.viewer.can_review;
  const canApproveAssessments = hasPerm(user, "assessments:approve");
  const canCompute = hasPerm(user, "assessments:approve");
  const canViewGrades = hasAnyPerm(user, [
    "assessments:view_all",
    "assessments:approve",
    "assessments:grade_supervisor",
    "assessments:grade_panel",
  ]);
  const canApproveGrade = hasPerm(user, "assessments:approve");
  const canPublishGrade = hasPerm(user, "assessments:publish");
  const canModerate = hasPerm(user, "assessments:moderate");

  const assessmentsQuery = useQuery({
    queryKey: ["project-assessments", project.id],
    queryFn: () => api.get<Assessment[]>(`/projects/${project.id}/assessments`),
    enabled: canViewAssessments,
    retry: 0,
  });
  const gradesQuery = useQuery({
    queryKey: ["project-grades", project.id],
    queryFn: () => api.get<Grade[]>(`/projects/${project.id}/grades`),
    enabled: canViewGrades,
    retry: 0,
  });

  const assessments = assessmentsQuery.data ?? [];
  const grades = gradesQuery.data ?? [];

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["project-assessments", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["project-grades", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["project-stages", project.id] });
  }

  async function approveAssessment(id: string) {
    await run(async () => {
      await api.post(`/assessments/${id}/approve`);
      await refresh();
    }, "Assessment approved.");
  }

  async function rejectAssessment() {
    if (!rejecting || rejectReason.trim().length < 3) return;
    const ok = await run(async () => {
      await api.post(`/assessments/${rejecting.id}/reject`, { reason: rejectReason.trim() });
      await refresh();
    }, "Assessment rejected.");
    if (ok) {
      setRejecting(null);
      setRejectReason("");
    }
  }

  async function computeGrades() {
    await run(async () => {
      const res = await api.post<ComputeResult>(`/projects/${project.id}/grades/compute`);
      setSkipped(res.skipped ?? []);
      await refresh();
    }, "Grades computed from approved assessments. Draft grades require approval before publication.");
  }

  async function approveGrade(id: string) {
    await run(async () => {
      await api.post(`/grades/${id}/approve`);
      await refresh();
    }, "Grade approved.");
  }

  async function publishGrade(id: string) {
    await run(async () => {
      await api.post(`/grades/${id}/publish`);
      await refresh();
    }, "Grade published to the student.");
  }

  async function moderateGrade() {
    if (!moderating) return;
    const pct = Number(moderatePercent);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100 || moderateReason.trim().length < 5) return;
    const ok = await run(async () => {
      await api.post(`/grades/${moderating.id}/moderate`, { new_percentage: pct, reason: moderateReason.trim() });
      await refresh();
    }, "Grade moderated. The change is recorded in the audit trail.");
    if (ok) {
      setModerating(null);
      setModeratePercent("");
      setModerateReason("");
    }
  }

  if (!canViewAssessments && !canViewGrades) {
    return (
      <Alert tone="info" title="Assessment information is restricted">
        Official grades and assessments are handled by supervisors, panel members and faculty administrators. Published grades
        appear on your Grades page once released.
      </Alert>
    );
  }

  return (
    <div className="space-y-5">
      <Alert tone="info" title="How grades work">
        Assessors submit provisional assessments against the active rubric. A different authorised approver must approve each
        assessment. Grades are computed from approved assessments, then separately approved and published. AI suggestions are
        provisional, are never official grades, and are never counted.
      </Alert>

      {canViewAssessments ? (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <ClipboardCheck className="h-4 w-4 text-emerald-600" /> Assessments
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {assessments.length} assessment{assessments.length === 1 ? "" : "s"} recorded for this project.
              </p>
            </div>
            {canCompute ? (
              <Button size="sm" loading={busy} onClick={computeGrades}>
                <Calculator className="h-3.5 w-3.5" /> Compute grades
              </Button>
            ) : null}
          </div>

          {skipped.length > 0 ? (
            <Alert tone="warn" className="mt-4" title="Some grades were skipped">
              <ul className="mt-1 list-inside list-disc text-xs">
                {skipped.map((s, i) => (
                  <li key={i}>{String(s.reason ?? "Already approved, published or locked.")}</li>
                ))}
              </ul>
            </Alert>
          ) : null}

          <div className="mt-4 space-y-3">
            {assessmentsQuery.isLoading ? (
              <div className="space-y-2">
                {[0, 1].map((i) => (
                  <Skeleton key={i} className="h-24" />
                ))}
              </div>
            ) : assessmentsQuery.isError ? (
              <Alert tone="danger">{errorMessage(assessmentsQuery.error)}</Alert>
            ) : assessments.length === 0 ? (
              <EmptyState
                title="No assessments yet"
                description="Assessments are created against assignment submissions from the Assignments tab."
                className="py-8"
              />
            ) : (
              assessments.map((a) => {
                const isAi = a.assessor_type === "ai";
                const own = a.assessor_id === user?.id;
                return (
                  <div key={a.id} className={`rounded-xl border p-4 ${isAi ? "border-violet-200 bg-violet-50/50" : "border-slate-200"}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">
                            Stage {a.stage_number} · {statusLabel(a.assessor_type)} assessment
                          </span>
                          <Badge tone={statusTone(a.status)}>{statusLabel(a.status)}</Badge>
                          {isAi ? <Badge tone="purple">AI suggestion — not official</Badge> : null}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {a.assessor?.full_name ?? (isAi ? "AI mentors" : "Assessor")}
                          {a.created_at ? ` · ${formatDateTime(a.created_at)}` : ""}
                          {a.percentage !== null && a.percentage !== undefined ? ` · ${a.percentage.toFixed(1)}%` : ""}
                          {a.letter_grade ? ` (${a.letter_grade})` : ""}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {!isAi && a.status === "submitted" && canApproveAssessments && !own ? (
                          <>
                            <Button size="sm" variant="success" loading={busy} onClick={() => approveAssessment(a.id)}>
                              <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setRejecting(a);
                                setRejectReason("");
                              }}
                            >
                              <XCircle className="h-3.5 w-3.5" /> Reject
                            </Button>
                          </>
                        ) : null}
                        {a.approved_at ? <span className="text-[11px] text-slate-400">Approved {formatDateTime(a.approved_at)}</span> : null}
                      </div>
                    </div>

                    {a.scores.length > 0 ? (
                      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {a.scores.map((s) => (
                          <div key={s.criterion_key} className="rounded-lg bg-white/80 px-3 py-2 text-xs ring-1 ring-slate-200">
                            <div className="font-semibold text-slate-700">{statusLabel(s.criterion_key)}</div>
                            <div className="text-slate-500">
                              {s.score}
                              {s.max_score != null ? ` / ${s.max_score}` : ""}
                              {s.weight != null ? ` · weight ${s.weight}` : ""}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {(a.strengths || a.weaknesses || a.comments) && (
                      <div className="mt-3 grid gap-2 text-xs text-slate-700 sm:grid-cols-3">
                        {a.strengths ? (
                          <div>
                            <span className="font-bold text-emerald-700">Strengths: </span>
                            {a.strengths}
                          </div>
                        ) : null}
                        {a.weaknesses ? (
                          <div>
                            <span className="font-bold text-amber-700">Weaknesses: </span>
                            {a.weaknesses}
                          </div>
                        ) : null}
                        {a.comments ? (
                          <div>
                            <span className="font-bold text-slate-700">Comments: </span>
                            {a.comments}
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </Card>
      ) : null}

      {canViewGrades ? (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Award className="h-4 w-4 text-emerald-600" /> Project grades
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Draft → Approved → Published → Locked (when the semester is locked). Every change is audited.
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {gradesQuery.isLoading ? (
              <div className="space-y-2">
                {[0, 1].map((i) => (
                  <Skeleton key={i} className="h-24" />
                ))}
              </div>
            ) : gradesQuery.isError ? (
              <Alert tone="danger">{errorMessage(gradesQuery.error)}</Alert>
            ) : grades.length === 0 ? (
              <EmptyState
                title="No grades computed yet"
                description="Once assessments have been approved, an authorised approver can compute draft grades for each active member."
                className="py-8"
              />
            ) : (
              grades.map((g) => (
                <div key={g.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{g.student?.full_name ?? "Student"}</span>
                        <Badge tone={statusTone(g.status)}>{statusLabel(g.status)}</Badge>
                        {g.semester ? <Badge tone="neutral">{g.semester}</Badge> : null}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Percent className="h-3.5 w-3.5" />
                          {g.percentage != null ? `${g.percentage.toFixed(1)}%` : "—"}
                        </span>
                        <span>Letter: {g.letter_grade ?? "—"}</span>
                        <span>Grade point: {g.grade_point != null ? g.grade_point.toFixed(1) : "—"}</span>
                        <span>Completeness: {g.completeness != null ? `${g.completeness.toFixed(0)}%` : "—"}</span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {g.computed_at ? `Computed ${formatDateTime(g.computed_at)}` : ""}
                        {g.approved_at ? ` · Approved ${formatDateTime(g.approved_at)}` : ""}
                        {g.published_at ? ` · Published ${formatDateTime(g.published_at)}` : ""}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {g.status === "draft" && canApproveGrade ? (
                        <Button size="sm" variant="success" loading={busy} onClick={() => approveGrade(g.id)}>
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                        </Button>
                      ) : null}
                      {g.status === "approved" && canPublishGrade ? (
                        <Button size="sm" loading={busy} onClick={() => publishGrade(g.id)}>
                          <Award className="h-3.5 w-3.5" /> Publish
                        </Button>
                      ) : null}
                      {(g.status === "approved" || g.status === "published") && canModerate ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setModerating(g);
                            setModeratePercent(g.percentage != null ? String(g.percentage) : "");
                            setModerateReason("");
                          }}
                        >
                          <ShieldAlert className="h-3.5 w-3.5" /> Moderate
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {g.computed_from?.missing_criteria && g.computed_from.missing_criteria.length > 0 ? (
                    <div className="mt-2 text-[11px] text-amber-700">
                      Missing criteria: {g.computed_from.missing_criteria.join(", ")}
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </Card>
      ) : null}

      <Modal
        open={Boolean(rejecting)}
        onClose={() => setRejecting(null)}
        title="Reject assessment"
        description="Explain why this assessment is being returned to the assessor."
      >
        <div className="space-y-4">
          <Field label="Reason" required>
            <Textarea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="What needs to be corrected?" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={busy} disabled={rejectReason.trim().length < 3} onClick={rejectAssessment}>
              Reject assessment
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(moderating)}
        onClose={() => setModerating(null)}
        title="Moderate grade"
        description="Moderation overrides the computed percentage and is permanently recorded with your reason."
      >
        <div className="space-y-4">
          <Field label="New percentage (0–100)" required>
            <Input type="number" min="0" max="100" step="0.1" value={moderatePercent} onChange={(e) => setModeratePercent(e.target.value)} />
          </Field>
          <Field label="Reason" required>
            <Textarea rows={3} value={moderateReason} onChange={(e) => setModerateReason(e.target.value)} placeholder="Explain the moderation decision (min 5 characters)." />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setModerating(null)}>
              Cancel
            </Button>
            <Button
              loading={busy}
              disabled={moderateReason.trim().length < 5 || moderatePercent === ""}
              onClick={moderateGrade}
            >
              Apply moderation
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
