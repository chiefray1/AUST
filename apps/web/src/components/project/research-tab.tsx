"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpenCheck, ExternalLink, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Skeleton, Textarea } from "@/components/ui";
import type { ProjectTabProps } from "@/components/project/types";
import { api, errorMessage } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { formatDateTime, statusLabel, statusTone } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { ResearchSource } from "@/lib/types";

const SOURCE_TYPES = [
  "journal_article",
  "conference_paper",
  "book",
  "book_chapter",
  "thesis",
  "report",
  "website",
  "dataset",
  "patent",
  "standard",
  "other",
];

const VERIFICATION = [
  { value: "student_provided", label: "Student provided" },
  { value: "verified_by_supervisor", label: "Verified by supervisor" },
  { value: "needs_verification", label: "Needs verification" },
  { value: "unverifiable", label: "Unverifiable" },
];

export function ResearchTab({ project }: ProjectTabProps) {
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [addOpen, setAddOpen] = useState(false);

  const canAdd = project.viewer.is_member || project.viewer.is_supervisor || project.viewer.is_mentor || project.viewer.can_review;
  const canVerify = project.viewer.is_supervisor || project.viewer.is_mentor || project.viewer.can_review;

  const sourcesQuery = useQuery({
    queryKey: ["project-sources", project.id],
    queryFn: () => api.get<ResearchSource[]>(`/projects/${project.id}/sources`),
    retry: 0,
  });
  const sources = sourcesQuery.data ?? [];

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["project-sources", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["project-timeline", project.id] });
  }

  async function addSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const yearRaw = String(fd.get("year") || "").trim();
    const payload = {
      title: String(fd.get("title") || "").trim(),
      authors: String(fd.get("authors") || "").trim() || null,
      year: yearRaw ? Number(yearRaw) : null,
      source_type: String(fd.get("source_type") || "other"),
      url: String(fd.get("url") || "").trim() || null,
      doi: String(fd.get("doi") || "").trim() || null,
      citation: String(fd.get("citation") || "").trim() || null,
      notes: String(fd.get("notes") || "").trim() || null,
    };
    const ok = await run(async () => {
      await api.post(`/projects/${project.id}/sources`, payload);
      form.reset();
      setAddOpen(false);
      await refresh();
    }, "Research source added.");
    if (!ok) return;
  }

  async function updateStatus(sourceId: string, verification_status: string) {
    await run(async () => {
      await api.patch(`/sources/${sourceId}`, { verification_status });
      await refresh();
    }, "Verification status updated.");
  }

  async function remove(source: ResearchSource) {
    if (!window.confirm(`Remove "${source.title}" from the reference list?`)) return;
    await run(async () => {
      await api.delete(`/sources/${source.id}`);
      await refresh();
    }, "Research source removed.");
  }

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <BookOpenCheck className="h-4 w-4 text-emerald-600" /> Research sources &amp; references
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Keep an evidence-backed reference list for the project. Supervisors and mentors can mark sources as verified.
              Verification supports academic integrity; unverified sources remain student-provided.
            </p>
          </div>
          {canAdd ? (
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Add source
            </Button>
          ) : null}
        </div>

        <div className="mt-5 space-y-3">
          {sourcesQuery.isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-24" />
              ))}
            </div>
          ) : sourcesQuery.isError ? (
            <Alert tone="danger">{errorMessage(sourcesQuery.error)}</Alert>
          ) : sources.length === 0 ? (
            <EmptyState
              title="No research sources yet"
              description="Add papers, reports, datasets and standards that inform your problem validation and solution design."
              className="py-10"
            />
          ) : (
            sources.map((s) => {
              const isOwner = s.added_by === user?.id;
              const canEdit = isOwner || canVerify;
              const canDelete = isOwner || canVerify || project.viewer.can_manage;
              return (
                <div key={s.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{s.title}</span>
                        <Badge tone="neutral">{statusLabel(s.source_type)}</Badge>
                        <Badge tone={statusTone(s.verification_status)}>{statusLabel(s.verification_status)}</Badge>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {s.authors ? `${s.authors}` : "Unknown authors"}
                        {s.year ? ` · ${s.year}` : ""}
                        {s.doi ? ` · DOI ${s.doi}` : ""}
                      </div>
                      {s.citation ? <p className="mt-2 text-xs italic text-slate-600">{s.citation}</p> : null}
                      {s.notes ? <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-700">{s.notes}</p> : null}
                      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                        {s.url ? (
                          <a
                            href={s.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-navy-700 hover:underline"
                          >
                            Open link <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : null}
                        <span className="text-[11px] text-slate-400">Added {formatDateTime(s.created_at)}</span>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-2">
                      {canVerify ? (
                        <Select
                          value={s.verification_status}
                          onChange={(e) => updateStatus(s.id, e.target.value)}
                          className="h-8 w-48 text-xs"
                          aria-label="Verification status"
                        >
                          {VERIFICATION.map((v) => (
                            <option key={v.value} value={v.value}>
                              {v.label}
                            </option>
                          ))}
                        </Select>
                      ) : null}
                      {canEdit && !canVerify ? (
                        <Select
                          value={s.verification_status}
                          onChange={(e) => updateStatus(s.id, e.target.value)}
                          className="h-8 w-48 text-xs"
                          aria-label="Verification status"
                        >
                          <option value="student_provided">Student provided</option>
                          <option value="needs_verification">Needs verification</option>
                        </Select>
                      ) : null}
                      {canDelete ? (
                        <Button size="sm" variant="ghost" onClick={() => remove(s)}>
                          <Trash2 className="h-3.5 w-3.5" /> Remove
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </Card>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add a research source" description="Cite papers, reports, datasets, standards and other evidence." size="lg">
        <form onSubmit={addSource} className="space-y-4">
          <Field label="Title" required>
            <Input name="title" required minLength={3} maxLength={400} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Authors">
              <Input name="authors" maxLength={400} placeholder="e.g. Adeyemi, T.; Okoro, N." />
            </Field>
            <Field label="Year">
              <Input name="year" type="number" min={1900} max={2100} placeholder="2025" />
            </Field>
            <Field label="Source type">
              <Select name="source_type" defaultValue="journal_article">
                {SOURCE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {statusLabel(t)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="DOI">
              <Input name="doi" maxLength={120} placeholder="10.xxxx/xxxxx" />
            </Field>
          </div>
          <Field label="URL">
            <Input name="url" type="url" placeholder="https://…" />
          </Field>
          <Field label="Citation">
            <Textarea name="citation" rows={2} placeholder="Full citation in your preferred style" />
          </Field>
          <Field label="Notes">
            <Textarea name="notes" rows={3} placeholder="Key findings, how it informs the project, limitations…" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              <Plus className="h-4 w-4" /> Add source
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
