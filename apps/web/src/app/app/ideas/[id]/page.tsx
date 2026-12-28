"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  FileText,
  FolderKanban,
  MessageSquareWarning,
  Save,
  Send,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, ErrorState, Field, PageHeader, Select, Skeleton, Textarea } from "@/components/ui";
import { useToast } from "@/components/toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDateTime, statusLabel, statusTone } from "@/lib/format";
import { fieldText, useAction } from "@/lib/use-action";
import type { Category, Idea } from "@/lib/types";

export default function IdeaDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const { busy, run } = useAction();
  const [reviewNotes, setReviewNotes] = useState("");
  const [reviewDecision, setReviewDecision] = useState<"approved" | "changes_requested">("approved");

  const ideaQuery = useQuery({
    queryKey: ["idea", id],
    queryFn: () => api.get<Idea>(`/ideas/${id}`),
    enabled: Boolean(id),
    retry: 0,
  });
  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.get<Category[]>("/university/categories"),
  });
  const idea = ideaQuery.data;
  const categories = categoriesQuery.data ?? [];

  const isOwner = Boolean(idea && user && idea.submitted_by?.id === user.id);
  const editable = Boolean(isOwner && idea && (idea.status === "draft" || idea.status === "changes_requested"));
  const canReview = hasPerm(user, "projects:review") && !isOwner && Boolean(idea && (idea.status === "submitted" || idea.status === "under_review"));

  useEffect(() => {
    if (idea?.status === "changes_requested" && idea.review_notes) setReviewDecision("changes_requested");
  }, [idea?.status, idea?.review_notes]);

  async function saveEdits(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const payload = {
      title: fieldText(fd, "title"),
      category_id: fieldText(fd, "category_id"),
      problem_statement: fieldText(fd, "problem_statement") || null,
      proposed_solution: fieldText(fd, "proposed_solution") || null,
      target_audience: fieldText(fd, "target_audience") || null,
      expected_impact: fieldText(fd, "expected_impact") || null,
      existing_alternatives: fieldText(fd, "existing_alternatives") || null,
      differentiation: fieldText(fd, "differentiation") || null,
      required_resources: fieldText(fd, "required_resources") || null,
      technical_requirements: fieldText(fd, "technical_requirements") || null,
      expected_timeline: fieldText(fd, "expected_timeline") || null,
      visibility: fieldText(fd, "visibility"),
      confidentiality_level: fieldText(fd, "confidentiality_level"),
      is_team: fd.get("is_team") === "on",
      ip_declaration: fd.get("ip_declaration") === "on",
    };
    const ok = await run(async () => {
      await api.patch<Idea>(`/ideas/${id}`, payload);
      await queryClient.invalidateQueries({ queryKey: ["idea", id] });
      await queryClient.invalidateQueries({ queryKey: ["ideas"] });
    }, "Idea updated.");
    if (!ok) return;
  }

  async function submitIdea() {
    const ok = await run(async () => {
      const res = await api.post<{ idea: Idea; project: { id: string; project_code: string } }>(`/ideas/${id}/submit`);
      await queryClient.invalidateQueries({ queryKey: ["idea", id] });
      await queryClient.invalidateQueries({ queryKey: ["ideas"] });
      toast.success(`Idea submitted. Project ${res.project.project_code} is ready for review.`);
    });
    if (ok) {
      await ideaQuery.refetch();
    }
  }

  async function reviewIdea(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ok = await run(async () => {
      await api.post<Idea>(`/ideas/${id}/review`, { decision: reviewDecision, notes: reviewNotes.trim() || null });
      await queryClient.invalidateQueries({ queryKey: ["idea", id] });
      await queryClient.invalidateQueries({ queryKey: ["ideas"] });
      setReviewNotes("");
      toast.success(reviewDecision === "approved" ? "Idea approved and project workspace activated." : "Changes requested. The student has been notified.");
    });
    if (ok) await ideaQuery.refetch();
  }

  if (ideaQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (ideaQuery.isError || !idea) {
    return (
      <div>
        <Link href="/app/ideas" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900">
          <ArrowLeft className="h-4 w-4" /> Back to ideas
        </Link>
        <ErrorState message={ideaQuery.error ? errorMessage(ideaQuery.error) : "Idea not found."} onRetry={() => ideaQuery.refetch()} />
      </div>
    );
  }

  const missing: string[] = [];
  if ((idea.problem_statement ?? "").trim().length < 20) missing.push("Problem statement (min 20 characters)");
  if ((idea.proposed_solution ?? "").trim().length < 20) missing.push("Proposed solution (min 20 characters)");
  if ((idea.target_audience ?? "").trim().length < 20) missing.push("Target audience (min 20 characters)");
  if ((idea.expected_impact ?? "").trim().length < 20) missing.push("Expected impact (min 20 characters)");
  if ((idea.differentiation ?? "").trim().length < 20) missing.push("Differentiation (min 20 characters)");
  if (!idea.ip_declaration) missing.push("Originality & IP declaration");

  return (
    <div>
      <Link href="/app/ideas" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" /> Back to ideas
      </Link>
      <PageHeader
        eyebrow={idea.category?.name ?? "Idea"}
        title={idea.title}
        description={`Submitted by ${idea.submitted_by?.full_name ?? "you"} · Created ${formatDateTime(idea.created_at)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTone(idea.status)}>{statusLabel(idea.status)}</Badge>
            {idea.project ? (
              <Link href={`/app/projects/${idea.project.id}`}>
                <Button size="sm">
                  <FolderKanban className="h-4 w-4" /> Open project {idea.project.project_code}
                </Button>
              </Link>
            ) : null}
          </div>
        }
      />

      {idea.status === "changes_requested" && idea.review_notes ? (
        <Alert tone="warn" className="mb-5" title="Reviewer requested changes">
          {idea.review_notes}
        </Alert>
      ) : null}
      {idea.status === "submitted" ? (
        <Alert tone="info" className="mb-5" title="Awaiting review">
          Your idea has been submitted. A reviewer will approve it or request changes.
        </Alert>
      ) : null}

      {editable ? (
        <form onSubmit={saveEdits} className="grid gap-6 xl:grid-cols-[1.65fr_1fr]">
          <div className="space-y-5">
            <Card className="p-5">
              <h2 className="mb-4 text-sm font-bold text-slate-900">Edit idea</h2>
              <div className="grid gap-4">
                <Field label="Title" required>
                  <input name="title" defaultValue={idea.title} required minLength={4} maxLength={300} className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm shadow-sm focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-200" />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Category" required>
                    <Select name="category_id" defaultValue={idea.category?.id ?? ""} required>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Expected timeline">
                    <input name="expected_timeline" defaultValue={idea.expected_timeline ?? ""} maxLength={200} className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm shadow-sm focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-200" />
                  </Field>
                </div>
                <Field label="Problem statement" hint={`${(idea.problem_statement ?? "").length} characters currently — minimum 20 to submit`}>
                  <Textarea name="problem_statement" rows={4} defaultValue={idea.problem_statement ?? ""} />
                </Field>
                <Field label="Proposed solution">
                  <Textarea name="proposed_solution" rows={4} defaultValue={idea.proposed_solution ?? ""} />
                </Field>
                <Field label="Target audience">
                  <Textarea name="target_audience" rows={2} defaultValue={idea.target_audience ?? ""} />
                </Field>
                <Field label="Expected impact">
                  <Textarea name="expected_impact" rows={3} defaultValue={idea.expected_impact ?? ""} />
                </Field>
                <Field label="Existing alternatives">
                  <Textarea name="existing_alternatives" rows={2} defaultValue={idea.existing_alternatives ?? ""} />
                </Field>
                <Field label="Differentiation">
                  <Textarea name="differentiation" rows={2} defaultValue={idea.differentiation ?? ""} />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Required resources">
                    <Textarea name="required_resources" rows={3} defaultValue={idea.required_resources ?? ""} />
                  </Field>
                  <Field label="Technical requirements">
                    <Textarea name="technical_requirements" rows={3} defaultValue={idea.technical_requirements ?? ""} />
                  </Field>
                </div>
              </div>
            </Card>
          </div>
          <div className="space-y-5">
            <Card className="p-5">
              <h2 className="mb-4 text-sm font-bold text-slate-900">Visibility &amp; declarations</h2>
              <div className="grid gap-4">
                <Field label="Visibility">
                  <Select name="visibility" defaultValue={idea.visibility}>
                    <option value="private">Private — only me</option>
                    <option value="team">Team</option>
                    <option value="supervisors">Supervisors</option>
                    <option value="university">University</option>
                    <option value="public">Public</option>
                  </Select>
                </Field>
                <Field label="Confidentiality level">
                  <Select name="confidentiality_level" defaultValue={idea.confidentiality_level}>
                    <option value="standard">Standard</option>
                    <option value="confidential">Confidential</option>
                    <option value="highly_confidential">Highly confidential</option>
                  </Select>
                </Field>
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" name="is_team" defaultChecked={idea.is_team} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                  <span>This is a team idea</span>
                </label>
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" name="ip_declaration" defaultChecked={idea.ip_declaration} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                  <span>Originality &amp; IP declaration confirmed</span>
                </label>
              </div>
              <Button type="submit" className="mt-5 w-full" loading={busy}>
                <Save className="h-4 w-4" /> Save changes
              </Button>
            </Card>

            <Card className="p-5">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Send className="h-4 w-4 text-emerald-600" /> Submit for review
              </h2>
              {missing.length > 0 ? (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                  <div className="font-semibold">Complete these before submitting:</div>
                  <ul className="mt-1 list-inside list-disc">
                    {missing.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                  <p className="mt-1.5">Save your edits first, then submit.</p>
                </div>
              ) : (
                <p className="mt-2 text-xs leading-relaxed text-slate-600">
                  Your idea meets the minimum requirements. On submission it enters the review queue. When approved, a
                  10-stage project workspace is provisioned.
                </p>
              )}
              <Button variant="success" className="mt-4 w-full" loading={busy} disabled={missing.length > 0} onClick={submitIdea}>
                <Send className="h-4 w-4" /> Submit idea for review
              </Button>
            </Card>
          </div>
        </form>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1.65fr_1fr]">
          <div className="space-y-5">
            <Card className="p-5">
              <h2 className="text-sm font-bold text-slate-900">Idea dossier</h2>
              <dl className="mt-4 grid gap-5">
                <Detail label="Problem statement" value={idea.problem_statement} />
                <Detail label="Proposed solution" value={idea.proposed_solution} />
                <Detail label="Target audience" value={idea.target_audience} />
                <Detail label="Expected impact" value={idea.expected_impact} />
                <div className="grid gap-5 sm:grid-cols-2">
                  <Detail label="Existing alternatives" value={idea.existing_alternatives} />
                  <Detail label="Differentiation" value={idea.differentiation} />
                  <Detail label="Required resources" value={idea.required_resources} />
                  <Detail label="Technical requirements" value={idea.technical_requirements} />
                </div>
              </dl>
            </Card>
          </div>
          <div className="space-y-5">
            <Card className="p-5">
              <h2 className="text-sm font-bold text-slate-900">Metadata</h2>
              <dl className="mt-3 space-y-2.5 text-sm">
                <Meta label="Category" value={idea.category?.name ?? "—"} />
                <Meta label="Visibility" value={idea.visibility.replace(/_/g, " ")} />
                <Meta label="Confidentiality" value={idea.confidentiality_level.replace(/_/g, " ")} />
                <Meta label="Team idea" value={idea.is_team ? "Yes" : "No"} />
                <Meta label="Expected timeline" value={idea.expected_timeline || "—"} />
                <Meta label="IP declaration" value={idea.ip_declaration ? "Confirmed" : "Not confirmed"} />
                {idea.submitted_at ? <Meta label="Submitted" value={formatDateTime(idea.submitted_at)} /> : null}
                {idea.reviewed_at ? <Meta label="Reviewed" value={formatDateTime(idea.reviewed_at)} /> : null}
              </dl>
              {idea.review_notes ? (
                <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                  <div className="font-semibold text-slate-900">Reviewer notes</div>
                  {idea.review_notes}
                </div>
              ) : null}
              {idea.supporting_document_ids.length > 0 ? (
                <div className="mt-4 flex items-center gap-2 text-xs text-slate-600">
                  <FileText className="h-4 w-4" /> {idea.supporting_document_ids.length} supporting document(s)
                </div>
              ) : null}
            </Card>

            {canReview ? (
              <Card className="p-5">
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" /> Reviewer decision
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  Approving activates a project workspace with the 10-stage roadmap. Requesting changes returns the idea
                  to the student for edits.
                </p>
                <form onSubmit={reviewIdea} className="mt-4 space-y-4">
                  <Field label="Decision">
                    <Select value={reviewDecision} onChange={(e) => setReviewDecision(e.target.value as "approved" | "changes_requested")}>
                      <option value="approved">Approve and create project</option>
                      <option value="changes_requested">Request changes</option>
                    </Select>
                  </Field>
                  <Field label="Notes for the student" required={reviewDecision === "changes_requested"}>
                    <Textarea
                      rows={4}
                      value={reviewNotes}
                      onChange={(e) => setReviewNotes(e.target.value)}
                      placeholder={reviewDecision === "changes_requested" ? "Explain what needs to be improved…" : "Optional feedback…"}
                    />
                  </Field>
                  <Button type="submit" variant={reviewDecision === "approved" ? "success" : "primary"} className="w-full" loading={busy}>
                    {reviewDecision === "approved" ? <CheckCircle2 className="h-4 w-4" /> : <MessageSquareWarning className="h-4 w-4" />}
                    {reviewDecision === "approved" ? "Approve idea" : "Request changes"}
                  </Button>
                </form>
              </Card>
            ) : null}

            {!editable && !isOwner && !canReview ? (
              <Alert tone="info">You have read-only access to this idea.</Alert>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-700">{value?.trim() || <span className="italic text-slate-400">Not provided</span>}</dd>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-semibold capitalize text-slate-800">{value}</dd>
    </div>
  );
}
