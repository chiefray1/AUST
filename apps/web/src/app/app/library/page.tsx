"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useState, type FormEvent } from "react";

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
  Textarea,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, downloadFile, errorMessage, queryString } from "@/lib/api";
import { hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDateTime, titleCase } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { LibraryCategory, LibraryResource, LibrarySearchHit } from "@/lib/types";

interface SearchResponse {
  query: string;
  count: number;
  results: LibrarySearchHit[];
}

export default function LibraryPage() {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const canManage = hasPerm(user, "library:manage");

  const [category, setCategory] = useState("");
  const [stage, setStage] = useState("");
  const [showUnpublished, setShowUnpublished] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [searchHits, setSearchHits] = useState<LibrarySearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);

  const categoriesQuery = useQuery({
    queryKey: ["library-categories"],
    queryFn: () => api.get<LibraryCategory[]>("/library/categories"),
    retry: 0,
  });
  const resourcesQuery = useQuery({
    queryKey: ["library-resources", category, stage, showUnpublished, canManage],
    queryFn: () =>
      api.get<LibraryResource[]>(
        `/library/resources${queryString({
          category: category || undefined,
          stage_number: stage || undefined,
          published_only: canManage && showUnpublished ? undefined : true,
        })}`,
      ),
    retry: 0,
  });

  const categories = categoriesQuery.data ?? [];
  const resources = resourcesQuery.data ?? [];

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["library-resources"] });
  }

  async function runSearch() {
    const q = searchText.trim();
    if (q.length < 2) {
      toast.error("Enter at least 2 characters to search.");
      return;
    }
    setSearching(true);
    setAppliedQuery(q);
    try {
      const res = await api.post<SearchResponse>("/ai/library/search", {
        query: q,
        limit: 10,
        stage_number: stage ? Number(stage) : null,
      });
      setSearchHits(res.results ?? []);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSearching(false);
    }
  }

  function clearSearch() {
    setSearchText("");
    setAppliedQuery("");
    setSearchHits(null);
  }

  async function createResource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const file = fd.get("file");
    const tags = String(fd.get("tags") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const stages = String(fd.get("stage_numbers") || "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 10);
    const roles = String(fd.get("allowed_roles") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const payload = {
      title: String(fd.get("title") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      category: String(fd.get("category") || "guides"),
      external_url: String(fd.get("external_url") || "").trim() || null,
      tags,
      allowed_roles: roles,
      stage_numbers: stages,
      is_published: fd.get("is_published") === "on",
    };
    if (!payload.description && !payload.external_url && !(file instanceof File && file.size > 0)) {
      toast.error("Provide a file, an external link or a description.");
      return;
    }
    const ok = await run(async () => {
      if (file instanceof File && file.size > 0) {
        const upload = new FormData();
        upload.append("file", file);
        upload.append("title", payload.title);
        if (payload.description) upload.append("description", payload.description);
        upload.append("category", payload.category);
        if (payload.external_url) upload.append("external_url", payload.external_url);
        upload.append("tags", tags.join(","));
        upload.append("allowed_roles", roles.join(","));
        upload.append("stage_numbers", stages.join(","));
        upload.append("is_published", String(payload.is_published));
        await api.upload<LibraryResource>("/library/resources", upload);
      } else {
        await api.post<LibraryResource>("/library/resources", payload);
      }
      form.reset();
      setAddOpen(false);
      await refresh();
    }, "Resource added to the knowledge library.");
    if (!ok) return;
  }

  async function togglePublished(resource: LibraryResource) {
    await run(async () => {
      await api.patch(`/library/resources/${resource.id}`, { is_published: !resource.is_published });
      await refresh();
    }, resource.is_published ? "Resource unpublished." : "Resource published.");
  }

  async function reindex(resource: LibraryResource) {
    await run(async () => {
      await api.post(`/library/resources/${resource.id}/reindex`);
      await refresh();
    }, "Resource re-indexed for search.");
  }

  async function remove(resource: LibraryResource) {
    if (!window.confirm(`Delete "${resource.title}" from the library?`)) return;
    await run(async () => {
      await api.delete(`/library/resources/${resource.id}`);
      await refresh();
    }, "Resource deleted.");
  }

  return (
    <div>
      <PageHeader
        eyebrow="Knowledge"
        title="Knowledge library"
        description="Curated guides, templates, policies, research and learning resources — searchable semantically and routed to AI mentors as grounded context."
        actions={
          canManage ? (
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" /> Add resource
            </Button>
          ) : undefined
        }
      />

      <Card className="p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="flex-1">
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500" htmlFor="library-search">
              Semantic search
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                id="library-search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    runSearch();
                  }
                }}
                placeholder="e.g. how to size a market for my startup idea"
                className="pl-9"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <Button loading={searching} onClick={runSearch}>
              <Sparkles className="h-4 w-4" /> Search
            </Button>
            {searchHits !== null ? (
              <Button variant="ghost" onClick={clearSearch}>
                Clear
              </Button>
            ) : null}
          </div>
        </div>

        {searchHits !== null ? (
          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Results for “{appliedQuery}” <span className="font-normal text-slate-500">({searchHits.length})</span>
              </h3>
            </div>
            {searchHits.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 p-5 text-center text-sm text-slate-500">
                No matching resources. Try different wording or browse the library below.
              </p>
            ) : (
              <div className="space-y-2.5">
                {searchHits.map((hit) => (
                  <div key={`${hit.resource_id}-${hit.score}`} className="rounded-xl border border-navy-100 bg-navy-50/40 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{hit.title}</span>
                        <Badge tone="info">{titleCase(hit.category)}</Badge>
                        <Badge tone="purple">Score {hit.score.toFixed(2)}</Badge>
                      </div>
                      <div className="flex gap-2">
                        {hit.external_url ? (
                          <a href={hit.external_url} target="_blank" rel="noreferrer">
                            <Button size="sm" variant="outline">
                              <ExternalLink className="h-3.5 w-3.5" /> Open
                            </Button>
                          </a>
                        ) : null}
                        {hit.document_id ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              downloadFile(`/library/resources/${hit.resource_id}/download`, `${hit.title}.pdf`).catch((err) =>
                                toast.error(errorMessage(err)),
                              )
                            }
                          >
                            <Download className="h-3.5 w-3.5" /> Download
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    {hit.excerpt ? <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-700">{hit.excerpt}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </Card>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="w-full sm:w-56"
          aria-label="Filter by category"
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </Select>
        <Select value={stage} onChange={(e) => setStage(e.target.value)} className="w-full sm:w-40" aria-label="Filter by stage">
          <option value="">All stages</option>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              Stage {n}
            </option>
          ))}
        </Select>
        {canManage ? (
          <label className="inline-flex items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={showUnpublished}
              onChange={(e) => setShowUnpublished(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Show unpublished drafts
          </label>
        ) : null}
        <span className="ml-auto text-xs text-slate-500">{resources.length} resource(s)</span>
      </div>

      <div className="mt-4">
        {resourcesQuery.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-56" />
            ))}
          </div>
        ) : resourcesQuery.isError ? (
          <ErrorState message={errorMessage(resourcesQuery.error)} onRetry={() => resourcesQuery.refetch()} />
        ) : resources.length === 0 ? (
          <EmptyState
            title="No resources found"
            description={
              category || stage
                ? "Try clearing the category or stage filters."
                : canManage
                  ? "Add guides, templates and policies so teams have a shared, searchable knowledge base."
                  : "The knowledge library is being curated. Check back soon."
            }
            action={
              canManage ? (
                <Button onClick={() => setAddOpen(true)}>
                  <Plus className="h-4 w-4" /> Add resource
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {resources.map((r) => (
              <Card key={r.id} className="flex flex-col p-5">
                <div className="flex items-start justify-between gap-2">
                  <Badge tone="info">{r.category_label || titleCase(r.category)}</Badge>
                  <Badge tone={r.is_published ? "success" : "neutral"}>{r.is_published ? "Published" : "Draft"}</Badge>
                </div>
                <h3 className="mt-2.5 text-base font-bold leading-snug text-slate-900">{r.title}</h3>
                {r.description ? <p className="mt-1.5 line-clamp-4 text-sm leading-relaxed text-slate-600">{r.description}</p> : null}
                {r.stage_numbers.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1">
                    {r.stage_numbers.map((n) => (
                      <span key={n} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        Stage {n}
                      </span>
                    ))}
                  </div>
                ) : null}
                {r.tags.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {r.tags.slice(0, 5).map((t) => (
                      <span key={t} className="text-[11px] text-slate-400">
                        #{t}
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="mt-3 text-[11px] text-slate-400">
                  {r.uploaded_by ? `${r.uploaded_by.full_name} · ` : ""}
                  {r.chunk_count} search chunk{r.chunk_count === 1 ? "" : "s"}
                  {r.created_at ? ` · ${formatDateTime(r.created_at)}` : ""}
                </div>
                <div className="mt-4 flex flex-1 flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
                  {r.external_url ? (
                    <a href={r.external_url} target="_blank" rel="noreferrer">
                      <Button size="sm" variant="outline">
                        <ExternalLink className="h-3.5 w-3.5" /> Open link
                      </Button>
                    </a>
                  ) : null}
                  {r.document_id ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        downloadFile(`/library/resources/${r.id}/download`, r.title).catch((err) => toast.error(errorMessage(err)))
                      }
                    >
                      <Download className="h-3.5 w-3.5" /> Download
                    </Button>
                  ) : null}
                  {canManage ? (
                    <>
                      <Button size="sm" variant="ghost" loading={busy} onClick={() => reindex(r)} title="Re-index search chunks">
                        <RefreshCw className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="sm" variant="ghost" loading={busy} onClick={() => togglePublished(r)}>
                        {r.is_published ? "Unpublish" : "Publish"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => remove(r)} aria-label="Delete resource">
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add a library resource" description="Upload a file, link an external resource, or add guidance text." size="lg">
        <form onSubmit={createResource} className="space-y-4">
          <Field label="Title" required>
            <Input name="title" required minLength={3} maxLength={300} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Category" required>
              <Select name="category" required defaultValue={categories[0]?.key ?? "guides"}>
                {categories.length === 0 ? <option value="guides">Guides</option> : null}
                {categories.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Stages" hint="Comma-separated stage numbers 1–10, or leave blank for all stages.">
              <Input name="stage_numbers" placeholder="e.g. 1, 2, 3" />
            </Field>
          </div>
          <Field label="Description">
            <Textarea name="description" rows={3} placeholder="What does this resource cover and how should teams use it?" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="External URL" hint="Link to an external article, video or tool.">
              <Input name="external_url" type="url" placeholder="https://…" />
            </Field>
            <Field label="Upload file" hint="Optional: PDF, DOCX, PPTX, XLSX, TXT, MD.">
              <Input name="file" type="file" />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tags" hint="Comma-separated">
              <Input name="tags" placeholder="validation, lean, surveys" />
            </Field>
            <Field label="Allowed roles" hint="Comma-separated role keys (leave blank for all).">
              <Input name="allowed_roles" placeholder="student, supervisor, external_mentor" />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="is_published" defaultChecked className="h-4 w-4 rounded border-slate-300" />
            Publish immediately (visible to all permitted roles)
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              <Upload className="h-4 w-4" /> Add resource
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
