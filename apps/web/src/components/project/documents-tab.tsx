"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Trash2, Upload } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, Input, Select, Skeleton, Textarea } from "@/components/ui";
import { useToast } from "@/components/toast";
import type { ProjectTabProps } from "@/components/project/types";
import { api, downloadFile, errorMessage } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { formatBytes, formatDateTime, titleCase } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { DocumentItem } from "@/lib/types";

const CATEGORIES = ["general", "assignment", "evidence", "report", "presentation", "design", "research", "legal", "finance", "other"];
const VISIBILITIES = [
  { value: "private", label: "Private — only me" },
  { value: "team", label: "Team — project members" },
  { value: "supervisors", label: "Supervisors & mentors" },
  { value: "university", label: "University reviewers" },
];

export function DocumentsTab({ project }: ProjectTabProps) {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [category, setCategory] = useState("");
  const canUpload = project.viewer.is_member || project.viewer.is_supervisor || project.viewer.is_mentor || project.viewer.can_review;

  const docsQuery = useQuery({
    queryKey: ["project-documents", project.id],
    queryFn: () => api.get<DocumentItem[]>(`/documents?project_id=${project.id}`),
    retry: 0,
  });
  const docs = docsQuery.data ?? [];

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["project-documents", project.id] });
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const file = fd.get("file");
    if (!(file instanceof File) || file.size === 0) {
      toast.error("Choose a file to upload.");
      return;
    }
    const uploadFd = new FormData();
    uploadFd.append("file", file);
    uploadFd.append("title", String(fd.get("title") || "").trim() || file.name);
    const description = String(fd.get("description") || "").trim();
    if (description) uploadFd.append("description", description);
    uploadFd.append("category", String(fd.get("category") || "general"));
    uploadFd.append("visibility", String(fd.get("visibility") || "team"));
    uploadFd.append("project_id", project.id);
    uploadFd.append("stage_number", String(project.current_stage));
    const ok = await run(async () => {
      await api.upload<DocumentItem>("/documents", uploadFd);
      form.reset();
      await refresh();
    }, "Document uploaded.");
    if (!ok) return;
  }

  async function remove(doc: DocumentItem) {
    if (!window.confirm(`Delete "${doc.title}"?`)) return;
    await run(async () => {
      await api.delete(`/documents/${doc.id}`);
      await refresh();
    }, "Document deleted.");
  }

  async function setVisibility(doc: DocumentItem, visibility: string) {
    await run(async () => {
      await api.patch(`/documents/${doc.id}`, { visibility });
      await refresh();
    }, "Visibility updated.");
  }

  const filtered = category ? docs.filter((d) => d.category === category) : docs;

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Project documents</h2>
            <p className="mt-0.5 text-xs text-slate-500">{docs.length} file{docs.length === 1 ? "" : "s"} stored for this project</p>
          </div>
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-48">
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {titleCase(c)}
              </option>
            ))}
          </Select>
        </div>

        <div className="mt-4 space-y-2.5">
          {docsQuery.isLoading ? (
            <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>
          ) : docsQuery.isError ? (
            <Alert tone="danger">{errorMessage(docsQuery.error)}</Alert>
          ) : filtered.length === 0 ? (
            <EmptyState
              title={category ? "No documents in this category" : "No documents yet"}
              description="Upload evidence, reports, designs and presentations here so they can be referenced by submissions and assessments."
              className="py-8"
            />
          ) : (
            filtered.map((doc) => {
              const mine = doc.owner_id === user?.id || doc.uploaded_by === user?.id;
              return (
                <div key={doc.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-navy-50 text-navy-700">
                      <FileText className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{doc.title}</span>
                        <Badge tone="neutral">{titleCase(doc.category)}</Badge>
                        <Badge tone={doc.visibility === "private" ? "neutral" : doc.visibility === "university" ? "purple" : "info"}>
                          {titleCase(doc.visibility)}
                        </Badge>
                        {doc.stage_number ? <Badge tone="info">Stage {doc.stage_number}</Badge> : null}
                      </div>
                      {doc.description ? <p className="mt-1 text-xs leading-relaxed text-slate-600">{doc.description}</p> : null}
                      <div className="mt-1.5 text-[11px] text-slate-400">
                        {doc.filename} · {formatBytes(doc.size_bytes)} · v{doc.version} · {formatDateTime(doc.created_at)}
                        {doc.uploader ? ` · ${doc.uploader.full_name}` : ""}
                      </div>
                      {mine ? (
                        <div className="mt-2 flex items-center gap-2">
                          <span className="text-[11px] text-slate-500">Visibility:</span>
                          <select
                            value={doc.visibility}
                            onChange={(e) => setVisibility(doc, e.target.value)}
                            className="h-7 rounded-md border border-slate-300 bg-white px-2 text-[11px] text-slate-700"
                          >
                            {VISIBILITIES.map((v) => (
                              <option key={v.value} value={v.value}>
                                {v.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-col gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => downloadFile(`/documents/${doc.id}/download`, doc.filename).catch((err) => toast.error(errorMessage(err)))}
                      >
                        <Download className="h-3.5 w-3.5" /> Download
                      </Button>
                      {mine || project.viewer.can_manage ? (
                        <Button size="sm" variant="ghost" onClick={() => remove(doc)}>
                          <Trash2 className="h-3.5 w-3.5" /> Delete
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

      <Card className="h-fit p-5">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <Upload className="h-4 w-4 text-emerald-600" /> Upload a document
        </h2>
        {canUpload ? (
          <form onSubmit={upload} className="mt-4 space-y-3">
            <Field label="File" required hint="PDF, images, documents, spreadsheets and source archives are validated by the server.">
              <Input name="file" type="file" required />
            </Field>
            <Field label="Title" hint="Defaults to the filename if left blank.">
              <Input name="title" maxLength={300} placeholder="e.g. Customer interview synthesis" />
            </Field>
            <Field label="Description">
              <Textarea name="description" rows={2} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Category">
                <Select name="category" defaultValue="general">
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {titleCase(c)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Visibility">
                <Select name="visibility" defaultValue="team">
                  {VISIBILITIES.map((v) => (
                    <option key={v.value} value={v.value}>
                      {titleCase(v.value)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Button type="submit" className="w-full" loading={busy}>
              <Upload className="h-4 w-4" /> Upload to project
            </Button>
          </form>
        ) : (
          <Alert tone="info" className="mt-4">
            Only project members, supervisors, mentors and reviewers can upload documents to this project.
          </Alert>
        )}
      </Card>
    </div>
  );
}
