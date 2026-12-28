"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, CheckCircle2, Gavel, MessageSquareWarning, Percent, Scale, ShieldAlert, Upload } from "lucide-react";
import { useMemo, useState } from "react";

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Tabs,
  Textarea,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, errorMessage, queryString } from "@/lib/api";
import { hasAnyPerm, hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDateTime, statusLabel, statusTone } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import { useAction } from "@/lib/use-action";
import type { Grade, GradeAppeal, Paginated } from "@/lib/types";

type StaffTab = "grades" | "appeals";

export default function GradesPage() {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();

  const isStudent = Boolean(user?.student_profile);
  const canViewAllGrades = hasAnyPerm(user, [
    "assessments:view_all",
    "assessments:approve",
    "assessments:grade_supervisor",
    "assessments:grade_panel",
  ]);
  const canApprove = hasPerm(user, "assessments:approve");
  const canPublish = hasPerm(user, "assessments:publish");
  const canModerate = hasPerm(user, "assessments:moderate");
  const canManageAppeals = hasPerm(user, "assessments:manage_appeals");

  const [requestedView, setRequestedView] = useQueryParam("tab", "");
  const defaultView: "mine" | StaffTab = isStudent && !canViewAllGrades ? "mine" : "grades";
  const allowedViews = useMemo(() => {
    const list: ("mine" | StaffTab)[] = [];
    if (isStudent) list.push("mine");
    if (canViewAllGrades) list.push("grades");
    if (canManageAppeals) list.push("appeals");
    return list;
  }, [isStudent, canViewAllGrades, canManageAppeals]);
  const view = (allowedViews as string[]).includes(requestedView)
    ? (requestedView as "mine" | StaffTab)
    : (allowedViews.includes(defaultView) ? defaultView : allowedViews[0] ?? "grades");
  const setView = (next: "mine" | StaffTab) => setRequestedView(next === defaultView ? "" : next);
  const [gradeStatus, setGradeStatus] = useState("");
  const [gradePage, setGradePage] = useState(1);
  const [appealStatus, setAppealStatus] = useState("");
  const [appealPage, setAppealPage] = useState(1);

  const [appealGrade, setAppealGrade] = useState<Grade | null>(null);
  const [appealReason, setAppealReason] = useState("");
  const [appealEvidence, setAppealEvidence] = useState("");

  const [moderating, setModerating] = useState<Grade | null>(null);
  const [moderatePercent, setModeratePercent] = useState("");
  const [moderateReason, setModerateReason] = useState("");

  const [resolving, setResolving] = useState<GradeAppeal | null>(null);
  const [resolveDecision, setResolveDecision] = useState<"accepted" | "rejected">("accepted");
  const [resolution, setResolution] = useState("");
  const [resolvePercent, setResolvePercent] = useState("");

  const myGradesQuery = useQuery({
    queryKey: ["grades", "mine"],
    queryFn: () => api.get<Grade[]>("/grades/mine"),
    enabled: isStudent,
    retry: 0,
  });
  const gradesQuery = useQuery({
    queryKey: ["grades", "all", gradeStatus, gradePage],
    queryFn: () =>
      api.get<Paginated<Grade>>(`/grades${queryString({ status: gradeStatus || undefined, page: gradePage, page_size: 12 })}`),
    enabled: canViewAllGrades && view === "grades",
    retry: 0,
  });
  const appealsQuery = useQuery({
    queryKey: ["appeals", appealStatus, appealPage],
    queryFn: () =>
      api.get<Paginated<GradeAppeal>>(`/appeals${queryString({ status: appealStatus || undefined, page: appealPage, page_size: 12 })}`),
    enabled: canManageAppeals && view === "appeals",
    retry: 0,
  });

  const tabs = useMemo(
    () => [
      { value: "mine", label: "My published grades", hidden: !isStudent },
      { value: "grades", label: "All grades", hidden: !canViewAllGrades },
      { value: "appeals", label: "Appeals", hidden: !canManageAppeals },
    ],
    [isStudent, canViewAllGrades, canManageAppeals],
  );

  async function refreshAll() {
    await queryClient.invalidateQueries({ queryKey: ["grades"] });
    await queryClient.invalidateQueries({ queryKey: ["appeals"] });
  }

  async function approveGrade(id: string) {
    await run(async () => {
      await api.post(`/grades/${id}/approve`);
      await refreshAll();
    }, "Grade approved.");
  }

  async function publishGrade(id: string) {
    await run(async () => {
      await api.post(`/grades/${id}/publish`);
      await refreshAll();
    }, "Grade published — the student can now see it.");
  }

  async function submitModeration() {
    if (!moderating) return;
    const pct = Number(moderatePercent);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100 || moderateReason.trim().length < 5) return;
    const ok = await run(async () => {
      await api.post(`/grades/${moderating.id}/moderate`, { new_percentage: pct, reason: moderateReason.trim() });
      await refreshAll();
    }, "Grade moderated.");
    if (ok) setModerating(null);
  }

  async function submitAppeal() {
    if (!appealGrade) return;
    if (appealReason.trim().length < 10) {
      toast.error("Explain your appeal in at least 10 characters.");
      return;
    }
    const evidence = appealEvidence
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const ok = await run(async () => {
      await api.post(`/grades/${appealGrade.id}/appeals`, { reason: appealReason.trim(), evidence });
    }, "Appeal submitted. The faculty will review your appeal.");
    if (ok) {
      setAppealGrade(null);
      setAppealReason("");
      setAppealEvidence("");
    }
  }

  async function resolveAppeal() {
    if (!resolving) return;
    if (resolution.trim().length < 5) return;
    const payload: Record<string, unknown> = {
      decision: resolveDecision,
      resolution: resolution.trim(),
    };
    if (resolveDecision === "accepted" && resolvePercent.trim()) payload.new_percentage = Number(resolvePercent);
    const ok = await run(async () => {
      await api.post(`/appeals/${resolving.id}/resolve`, payload);
      await refreshAll();
    }, "Appeal resolved.");
    if (ok) {
      setResolving(null);
      setResolution("");
      setResolvePercent("");
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Academic assessment"
        title="Grades & assessment"
        description="Official grades are computed from approved assessments, approved by an authorised reviewer, and published manually. AI suggestions never contribute to official grades."
      />

      {tabs.filter((t) => !t.hidden).length > 1 ? (
        <Tabs items={tabs} value={view} onChange={(v) => setView(v as typeof view)} className="mb-5" />
      ) : null}

      {view === "mine" && isStudent ? (
        <div className="space-y-5">
          <Alert tone="info" title="About your official grades">
            Only published grades appear here. A grade is derived from rubric-based assessments that were approved by a different
            authorised approver, then approved and published by the faculty. You can appeal a published grade within the appeal
            window set by your faculty.
          </Alert>
          {myGradesQuery.isLoading ? (
            <div className="space-y-3">
              {[0, 1].map((i) => (
                <Skeleton key={i} className="h-28" />
              ))}
            </div>
          ) : myGradesQuery.isError ? (
            <ErrorState message={errorMessage(myGradesQuery.error)} onRetry={() => myGradesQuery.refetch()} />
          ) : (myGradesQuery.data ?? []).length === 0 ? (
            <EmptyState
              title="No published grades yet"
              description="Once your faculty publishes an official grade for a project, it will appear here along with the rubric breakdown."
            />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {(myGradesQuery.data ?? []).map((g) => (
                <Card key={g.id} className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                        {g.project?.project_code ?? "Project"}
                      </div>
                      <h3 className="mt-0.5 text-base font-bold text-slate-900">{g.project?.title ?? "Project grade"}</h3>
                      <div className="mt-1 text-xs text-slate-500">
                        {g.semester ? `${g.semester} · ` : ""}Published {formatDateTime(g.published_at)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-2xl font-extrabold text-navy-900">
                        {g.percentage != null ? `${g.percentage.toFixed(1)}%` : "—"}
                      </div>
                      <div className="text-sm font-bold text-emerald-700">
                        {g.letter_grade ?? "—"}
                        {g.grade_point != null ? ` · ${g.grade_point.toFixed(1)} GP` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <Badge tone={statusTone(g.status)}>{statusLabel(g.status)}</Badge>
                    {g.status === "published" || g.status === "locked" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAppealGrade(g);
                          setAppealReason("");
                          setAppealEvidence("");
                        }}
                      >
                        <MessageSquareWarning className="h-3.5 w-3.5" /> Appeal grade
                      </Button>
                    ) : null}
                  </div>
                  {g.moderations && g.moderations.length > 0 ? (
                    <div className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                      <div className="font-bold">Moderation history</div>
                      {g.moderations.map((m) => (
                        <div key={m.id} className="mt-1">
                          {m.previous_percentage != null ? `${m.previous_percentage.toFixed(1)}%` : "—"} →{" "}
                          {m.new_percentage != null ? `${m.new_percentage.toFixed(1)}%` : "—"} ({m.previous_letter ?? "—"} →{" "}
                          {m.new_letter ?? "—"}) · {m.reason}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {view === "grades" && canViewAllGrades ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Select
              value={gradeStatus}
              onChange={(e) => {
                setGradeStatus(e.target.value);
                setGradePage(1);
              }}
              className="w-full sm:w-48"
            >
              <option value="">All statuses</option>
              <option value="draft">Draft</option>
              <option value="approved">Approved</option>
              <option value="published">Published</option>
              <option value="locked">Locked</option>
            </Select>
          </div>

          <Card className="p-0">
            {gradesQuery.isLoading ? (
              <div className="space-y-2 p-5">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : gradesQuery.isError ? (
              <div className="p-5">
                <ErrorState message={errorMessage(gradesQuery.error)} onRetry={() => gradesQuery.refetch()} />
              </div>
            ) : (gradesQuery.data?.items ?? []).length === 0 ? (
              <EmptyState
                title="No grades found"
                description="Grades are computed per project from the project workspace (Assessment & Grades tab) once assessments are approved."
                className="py-12"
              />
            ) : (
              <div className="divide-y divide-slate-100">
                {(gradesQuery.data?.items ?? []).map((g) => (
                  <div key={g.id} className="flex flex-wrap items-start justify-between gap-3 p-4 sm:px-5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{g.student?.full_name ?? "Student"}</span>
                        <Badge tone={statusTone(g.status)}>{statusLabel(g.status)}</Badge>
                        {g.status === "locked" ? <Badge tone="danger">Locked</Badge> : null}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {g.project?.project_code} · {g.project?.title ?? "Project"}
                        {g.semester ? ` · ${g.semester}` : ""}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Percent className="h-3.5 w-3.5" />
                          {g.percentage != null ? `${g.percentage.toFixed(1)}%` : "—"}
                        </span>
                        <span>Letter: {g.letter_grade ?? "—"}</span>
                        <span>GP: {g.grade_point != null ? g.grade_point.toFixed(1) : "—"}</span>
                        <span>Completeness: {g.completeness != null ? `${g.completeness.toFixed(0)}%` : "—"}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {g.status === "draft" && canApprove ? (
                        <Button size="sm" variant="success" loading={busy} onClick={() => approveGrade(g.id)}>
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                        </Button>
                      ) : null}
                      {g.status === "approved" && canPublish ? (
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
                ))}
              </div>
            )}
          </Card>
          {(gradesQuery.data?.pages ?? 0) > 1 ? (
            <div className="flex items-center justify-between text-sm text-slate-600">
              <span>
                Page {gradePage} of {gradesQuery.data?.pages} · {gradesQuery.data?.total ?? 0} grades
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={gradePage <= 1} onClick={() => setGradePage(gradePage - 1)}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={gradePage >= (gradesQuery.data?.pages ?? 1)}
                  onClick={() => setGradePage(gradePage + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {view === "appeals" && canManageAppeals ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Select
              value={appealStatus}
              onChange={(e) => {
                setAppealStatus(e.target.value);
                setAppealPage(1);
              }}
              className="w-full sm:w-48"
            >
              <option value="">All statuses</option>
              <option value="submitted">Submitted</option>
              <option value="under_review">Under review</option>
              <option value="accepted">Accepted</option>
              <option value="rejected">Rejected</option>
            </Select>
          </div>
          {appealsQuery.isLoading ? (
            <div className="space-y-2">
              {[0, 1].map((i) => (
                <Skeleton key={i} className="h-28" />
              ))}
            </div>
          ) : appealsQuery.isError ? (
            <ErrorState message={errorMessage(appealsQuery.error)} onRetry={() => appealsQuery.refetch()} />
          ) : (appealsQuery.data?.items ?? []).length === 0 ? (
            <EmptyState title="No appeals found" description="Student appeals against published grades appear here for resolution." />
          ) : (
            <div className="space-y-3">
              {(appealsQuery.data?.items ?? []).map((a) => (
                <Card key={a.id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{a.student?.full_name ?? "Student"}</span>
                        <Badge tone={statusTone(a.status)}>{statusLabel(a.status)}</Badge>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {a.grade?.project_title ?? "Project"} · Current:{" "}
                        {a.grade?.percentage != null ? `${a.grade.percentage.toFixed(1)}%` : "—"} ({a.grade?.letter_grade ?? "—"}) ·
                        Submitted {formatDateTime(a.submitted_at)}
                      </div>
                    </div>
                    {a.status === "submitted" || a.status === "under_review" ? (
                      <Button
                        size="sm"
                        onClick={() => {
                          setResolving(a);
                          setResolveDecision("accepted");
                          setResolution("");
                          setResolvePercent(a.grade?.percentage != null ? String(a.grade.percentage) : "");
                        }}
                      >
                        <Gavel className="h-3.5 w-3.5" /> Resolve appeal
                      </Button>
                    ) : null}
                  </div>
                  <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Student’s reason</div>
                    <p className="mt-1 whitespace-pre-line">{a.reason}</p>
                    {a.evidence.length > 0 ? (
                      <ul className="mt-2 list-inside list-disc text-xs text-slate-600">
                        {a.evidence.map((e, i) => (
                          <li key={i}>{e}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                  {a.resolution ? (
                    <Alert tone={a.status === "accepted" ? "success" : "info"} className="mt-3" title={`Resolution — ${statusLabel(a.status)}`}>
                      {a.resolution}
                      {a.resolved_at ? <span className="block text-xs opacity-70">{formatDateTime(a.resolved_at)}</span> : null}
                    </Alert>
                  ) : null}
                </Card>
              ))}
            </div>
          )}
          {(appealsQuery.data?.pages ?? 0) > 1 ? (
            <div className="flex items-center justify-between text-sm text-slate-600">
              <span>
                Page {appealPage} of {appealsQuery.data?.pages}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={appealPage <= 1} onClick={() => setAppealPage(appealPage - 1)}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={appealPage >= (appealsQuery.data?.pages ?? 1)}
                  onClick={() => setAppealPage(appealPage + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {!isStudent && !canViewAllGrades && !canManageAppeals ? (
        <EmptyState
          title="Grades are not available for your role"
          description="Grades are only visible to students (their own published grades) and authorised academic staff."
        />
      ) : null}

      <Modal
        open={Boolean(appealGrade)}
        onClose={() => setAppealGrade(null)}
        title="Appeal a published grade"
        description={appealGrade ? `${appealGrade.project?.title ?? "Project"} · ${appealGrade.percentage?.toFixed(1)}% (${appealGrade.letter_grade})` : undefined}
      >
        <div className="space-y-4">
          <Alert tone="info">
            Appeals are reviewed by the faculty. Provide a clear academic reason and reference any supporting evidence (e.g.
            document URLs or evidence IDs).
          </Alert>
          <Field label="Reason for appeal" required hint="Minimum 10 characters.">
            <Textarea rows={4} value={appealReason} onChange={(e) => setAppealReason(e.target.value)} placeholder="Explain why you believe the grade is incorrect, referencing the rubric criteria and evidence." />
          </Field>
          <Field label="Supporting evidence" hint="One item per line (URLs, document references or descriptions). Optional.">
            <Textarea rows={3} value={appealEvidence} onChange={(e) => setAppealEvidence(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAppealGrade(null)}>
              Cancel
            </Button>
            <Button loading={busy} disabled={appealReason.trim().length < 10} onClick={submitAppeal}>
              <Upload className="h-4 w-4" /> Submit appeal
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(moderating)}
        onClose={() => setModerating(null)}
        title="Moderate grade"
        description="Moderation overrides the computed percentage and is recorded permanently."
      >
        <div className="space-y-4">
          <Field label="New percentage (0–100)" required>
            <Input type="number" min="0" max="100" step="0.1" value={moderatePercent} onChange={(e) => setModeratePercent(e.target.value)} />
          </Field>
          <Field label="Reason" required>
            <Textarea rows={3} value={moderateReason} onChange={(e) => setModerateReason(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setModerating(null)}>
              Cancel
            </Button>
            <Button loading={busy} disabled={moderateReason.trim().length < 5 || moderatePercent === ""} onClick={submitModeration}>
              Apply moderation
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(resolving)}
        onClose={() => setResolving(null)}
        title="Resolve grade appeal"
        description={resolving ? `${resolving.student?.full_name ?? "Student"} · ${resolving.grade?.project_title ?? "Project"}` : undefined}
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Decision" required>
              <Select value={resolveDecision} onChange={(e) => setResolveDecision(e.target.value as "accepted" | "rejected")}>
                <option value="accepted">Accept appeal</option>
                <option value="rejected">Reject appeal</option>
              </Select>
            </Field>
            {resolveDecision === "accepted" ? (
              <Field label="New percentage (optional)">
                <Input type="number" min="0" max="100" step="0.1" value={resolvePercent} onChange={(e) => setResolvePercent(e.target.value)} />
              </Field>
            ) : null}
          </div>
          <Field label="Resolution notes" required hint="Minimum 5 characters.">
            <Textarea rows={4} value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="Explain the decision to the student." />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setResolving(null)}>
              Cancel
            </Button>
            <Button loading={busy} disabled={resolution.trim().length < 5} onClick={resolveAppeal}>
              <Scale className="h-4 w-4" /> Resolve appeal
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
