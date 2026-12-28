"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Award,
  BookMarked,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Plus,
  Share2,
  Trash2,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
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
  Tabs,
  Textarea,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, downloadFile, errorMessage, queryString } from "@/lib/api";
import { hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDate, formatDateTime, statusLabel, titleCase } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import { useAction } from "@/lib/use-action";
import type { Passport, PassportEntry } from "@/lib/types";

const SELF_ENTRY_TYPES = ["competition", "publication", "award", "certification", "course", "event", "project", "other"];
const STAFF_ENTRY_TYPES = ["award", "certificate", "completion", "leadership", "recognition", "project", "other"];

interface DirectoryUser {
  id: string;
  full_name: string;
  email: string;
  role?: string | null;
  role_label?: string | null;
}

function visibilityTone(v: string) {
  if (v === "public") return "success" as const;
  if (v === "link") return "info" as const;
  return "neutral" as const;
}

export default function PassportPage() {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const canIssue = hasPerm(user, "passport:issue");

  const [requestedTab, setRequestedTab] = useQueryParam("tab", "");
  const tab: "passport" | "issue" = requestedTab === "issue" && canIssue ? "issue" : "passport";
  const setTab = (next: "passport" | "issue") => setRequestedTab(next === "passport" ? "" : next);
  const [editOpen, setEditOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const [studentSearch, setStudentSearch] = useState("");
  const [studentId, setStudentId] = useState("");
  const directoryQuery = useQuery({
    queryKey: ["directory-students", studentSearch],
    queryFn: () =>
      api.get<DirectoryUser[] | { items: DirectoryUser[] }>(
        `/directory/users${queryString({ role: "student", q: studentSearch || undefined, limit: 50 })}`,
      ),
    enabled: canIssue && tab === "issue",
    retry: 0,
  });
  const directoryStudents: DirectoryUser[] = Array.isArray(directoryQuery.data)
    ? directoryQuery.data
    : directoryQuery.data?.items ?? [];

  const passportQuery = useQuery({
    queryKey: ["passport", "me"],
    queryFn: () => api.get<Passport>("/passport/me"),
    retry: 0,
  });
  const passport = passportQuery.data;

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["passport", "me"] });
  }

  function shareUrl(p: Passport): string {
    if (!p.share_token) return "";
    if (p.share_url) return p.share_url;
    if (typeof window === "undefined") return `/p/${p.share_token}`;
    return `${window.location.origin}/p/${p.share_token}`;
  }

  async function copyShare() {
    if (!passport) return;
    const url = shareUrl(passport);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Share link copied to clipboard.");
    } catch {
      toast.info(url);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const payload = {
      headline: String(fd.get("headline") || "").trim() || null,
      bio: String(fd.get("bio") || "").trim() || null,
      visibility: String(fd.get("visibility") || "private"),
    };
    const ok = await run(async () => {
      await api.put("/passport/me", payload);
      await refresh();
    }, "Passport updated.");
    if (ok) setEditOpen(false);
  }

  async function addEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const occurred = String(fd.get("occurred_on") || "").trim();
    const payload: Record<string, unknown> = {
      entry_type: String(fd.get("entry_type") || "other"),
      title: String(fd.get("title") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      occurred_on: occurred ? new Date(occurred).toISOString() : null,
      is_public: fd.get("is_public") === "on",
      meta: {},
    };
    const ok = await run(async () => {
      await api.post("/passport/me/entries", payload);
      form.reset();
      setAddOpen(false);
      await refresh();
    }, "Entry added to your passport.");
    if (!ok) return;
  }

  async function togglePublic(entry: PassportEntry) {
    await run(async () => {
      await api.post(`/passport/me/entries/${entry.id}/visibility`, { is_public: !entry.is_public });
      await refresh();
    }, entry.is_public ? "Entry hidden from the shared passport." : "Entry is now visible on the shared passport.");
  }

  async function removeEntry(entry: PassportEntry) {
    if (!window.confirm(`Delete "${entry.title}" from your passport?`)) return;
    await run(async () => {
      await api.delete(`/passport/entries/${entry.id}`);
      await refresh();
    }, "Entry deleted.");
  }

  async function issueEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!studentId) {
      toast.error("Select a student first.");
      return;
    }
    const form = event.currentTarget;
    const fd = new FormData(form);
    const occurred = String(fd.get("occurred_on") || "").trim();
    const stage = String(fd.get("stage_number") || "").trim();
    const payload: Record<string, unknown> = {
      entry_type: String(fd.get("entry_type") || "award"),
      title: String(fd.get("title") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      is_public: fd.get("is_public") === "on",
      meta: {},
    };
    if (occurred) payload.occurred_on = new Date(occurred).toISOString();
    if (stage) payload.stage_number = Number(stage);
    const ok = await run(async () => {
      await api.post(`/passport/students/${studentId}/entries`, payload);
      form.reset();
    }, "Verified entry issued to the student passport.");
    if (!ok) return;
  }

  const tabs = [
    { value: "passport", label: "My passport" },
    { value: "issue", label: "Issue to student", hidden: !canIssue },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="Innovation Passport"
        title="Your verified innovation record"
        description="A portable, verifiable record of your innovation journey — competitions, awards, projects, certifications and verified stage completions."
        actions={
          passport ? (
            <Button
              variant="outline"
              onClick={() =>
                downloadFile("/passport/me/pdf", `innovation-passport-${passport.passport_number}.pdf`).catch((err) =>
                  toast.error(errorMessage(err)),
                )
              }
            >
              <Download className="h-4 w-4" /> Download PDF
            </Button>
          ) : undefined
        }
      />

      {tabs.filter((t) => !t.hidden).length > 1 ? (
        <Tabs items={tabs} value={tab} onChange={(v) => setTab(v as typeof tab)} className="mb-5" />
      ) : null}

      {tab === "passport" ? (
        passportQuery.isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-44" />
            <Skeleton className="h-72" />
          </div>
        ) : passportQuery.isError ? (
          <ErrorState message={errorMessage(passportQuery.error)} onRetry={() => passportQuery.refetch()} />
        ) : !passport ? null : (
          <div className="space-y-5">
            <Card className="overflow-hidden p-0">
              <div className="bg-gradient-to-r from-navy-900 via-navy-800 to-emerald-900 px-5 py-6 text-white sm:px-7">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="neutral" className="bg-white/15 text-white ring-white/20">
                        <BookMarked className="h-3 w-3" /> Innovation Passport
                      </Badge>
                      <span className="font-mono text-xs text-white/70">{passport.passport_number}</span>
                      <Badge tone={visibilityTone(passport.visibility)}>
                        {passport.visibility === "private" ? "Private" : passport.visibility === "link" ? "Share link" : "Public"}
                      </Badge>
                    </div>
                    <h2 className="mt-3 text-2xl font-extrabold tracking-tight">{passport.holder.full_name}</h2>
                    <p className="mt-0.5 text-sm text-white/80">
                      {[passport.holder.matric_number, passport.holder.programme, passport.holder.department, passport.holder.faculty]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {passport.headline ? <p className="mt-3 max-w-2xl text-sm font-semibold text-emerald-200">{passport.headline}</p> : null}
                    {passport.bio ? <p className="mt-1.5 max-w-2xl whitespace-pre-line text-sm leading-relaxed text-white/80">{passport.bio}</p> : null}
                  </div>
                  <div className="flex flex-col gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setEditOpen(true)}>
                      Edit passport
                    </Button>
                    <Button size="sm" variant="ghost" className="text-white hover:bg-white/10" onClick={() => setAddOpen(true)}>
                      <Plus className="h-4 w-4" /> Add entry
                    </Button>
                  </div>
                </div>
                {Object.keys(passport.stats ?? {}).length > 0 ? (
                  <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {Object.entries(passport.stats).map(([key, value]) => (
                      <div key={key} className="rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/15">
                        <div className="text-xl font-extrabold">{value}</div>
                        <div className="text-[11px] uppercase tracking-wide text-white/70">{titleCase(key)}</div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-7">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                    {passport.visibility === "private" ? (
                      <>
                        <Lock className="h-4 w-4 text-slate-400" /> Sharing is off
                      </>
                    ) : (
                      <>
                        <Globe className="h-4 w-4 text-emerald-600" /> Shareable link
                      </>
                    )}
                  </div>
                  {passport.visibility === "private" ? (
                    <p className="mt-0.5 text-xs text-slate-500">
                      Set visibility to <span className="font-semibold">Share link</span> or <span className="font-semibold">Public</span> from
                      Edit passport to generate a shareable link. Entries marked private are never shown on the shared view.
                    </p>
                  ) : passport.share_token ? (
                    <p className="mt-0.5 truncate font-mono text-xs text-slate-500">{shareUrl(passport)}</p>
                  ) : null}
                </div>
                {passport.visibility !== "private" && passport.share_token ? (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={copyShare}>
                      <Copy className="h-3.5 w-3.5" /> Copy link
                    </Button>
                    <Link href={`/p/${passport.share_token}`} target="_blank">
                      <Button size="sm" variant="outline">
                        <ExternalLink className="h-3.5 w-3.5" /> Open
                      </Button>
                    </Link>
                  </div>
                ) : (
                  <Share2 className="h-5 w-5 text-slate-300" />
                )}
              </div>
            </Card>

            <div className="grid gap-5 lg:grid-cols-3">
              <div className="space-y-4 lg:col-span-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">Entries ({passport.entries.length})</h2>
                  <Button size="sm" onClick={() => setAddOpen(true)}>
                    <Plus className="h-3.5 w-3.5" /> Add entry
                  </Button>
                </div>
                {passport.entries.length === 0 ? (
                  <EmptyState
                    icon={<Award className="h-7 w-7" />}
                    title="Your passport is empty"
                    description="Add competitions, publications, awards, certifications and projects. Entry completions and awards issued by university staff appear here automatically as verified records."
                    action={
                      <Button onClick={() => setAddOpen(true)}>
                        <Plus className="h-4 w-4" /> Add your first entry
                      </Button>
                    }
                  />
                ) : (
                  <div className="space-y-3">
                    {passport.entries.map((entry) => (
                      <Card key={entry.id} className="p-4 sm:p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge tone="info">{titleCase(entry.entry_type)}</Badge>
                              {entry.verified ? (
                                <Badge tone="success">
                                  <CheckCircle2 className="h-3 w-3" /> Verified
                                </Badge>
                              ) : (
                                <Badge tone="neutral">Self-reported</Badge>
                              )}
                              {entry.is_public ? (
                                <Badge tone="purple">
                                  <Eye className="h-3 w-3" /> Public
                                </Badge>
                              ) : (
                                <Badge tone="neutral">
                                  <EyeOff className="h-3 w-3" /> Hidden
                                </Badge>
                              )}
                            </div>
                            <h3 className="mt-2 text-sm font-bold text-slate-900">{entry.title}</h3>
                            {entry.description ? (
                              <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-600">{entry.description}</p>
                            ) : null}
                            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                              {entry.occurred_on ? <span>{formatDate(entry.occurred_on)}</span> : null}
                              {entry.stage_number ? <span>Stage {entry.stage_number}</span> : null}
                              {entry.verification_code ? <span className="font-mono">Code: {entry.verification_code}</span> : null}
                            </div>
                            {entry.verification_code ? (
                              <Link href={`/verify/${entry.verification_code}`} className="mt-1 inline-block text-xs font-semibold text-navy-700 underline">
                                Verify this entry
                              </Link>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button size="sm" variant="ghost" loading={busy} onClick={() => togglePublic(entry)} title="Toggle public visibility">
                              {entry.is_public ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => removeEntry(entry)} title="Delete entry" aria-label="Delete entry">
                              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                            </Button>
                          </div>
                        </div>
                      </Card>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-4">
                {passport.projects && passport.projects.length > 0 ? (
                  <Card className="p-5">
                    <h2 className="text-sm font-bold text-slate-900">Innovation projects</h2>
                    <div className="mt-3 space-y-2.5">
                      {passport.projects.map((p) => (
                        <Link key={p.id} href={`/app/projects/${p.id}`} className="block rounded-lg border border-slate-200 p-3 transition hover:border-navy-300 hover:bg-slate-50">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[10px] font-bold text-navy-700">{p.project_code}</span>
                            <Badge tone="neutral">Stage {p.current_stage}</Badge>
                          </div>
                          <div className="mt-1 text-sm font-semibold text-slate-800">{p.title}</div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {titleCase(p.status)} · {Math.round(p.progress_percent ?? 0)}% progress
                          </div>
                        </Link>
                      ))}
                    </div>
                  </Card>
                ) : null}

                {passport.grades && passport.grades.length > 0 ? (
                  <Card className="p-5">
                    <h2 className="text-sm font-bold text-slate-900">Published grades</h2>
                    <div className="mt-3 space-y-2">
                      {passport.grades.map((g) => (
                        <div key={g.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-slate-800">{g.project_title ?? "Project"}</div>
                            <div className="text-[11px] text-slate-500">{g.published_at ? formatDate(g.published_at) : ""}</div>
                          </div>
                          <div className="text-right">
                            <div className="text-sm font-extrabold text-navy-900">{g.letter_grade ?? "—"}</div>
                            <div className="text-[11px] text-slate-500">{g.percentage != null ? `${g.percentage.toFixed(1)}%` : ""}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </Card>
                ) : null}

                <Card className="p-5">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <BookMarked className="h-4 w-4 text-emerald-600" /> How verification works
                  </h2>
                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-600">
                    <li>• Entries issued by university staff carry a verification code and can be checked by employers.</li>
                    <li>• Each entry has a unique verification link at <span className="font-mono">/verify/&lt;code&gt;</span>.</li>
                    <li>• Hidden entries never appear on the public share link, but remain on your private passport.</li>
                    <li>• Finalised stage completions are added to your passport automatically when approved.</li>
                  </ul>
                </Card>
              </div>
            </div>
          </div>
        )
      ) : null}

      {tab === "issue" && canIssue ? (
        <div className="grid gap-5 lg:grid-cols-5">
          <Card className="p-5 lg:col-span-2">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <UserPlus className="h-4 w-4 text-emerald-600" /> Choose a student
            </h2>
            <p className="mt-1 text-xs text-slate-500">Search by name or email. Only active student accounts are listed.</p>
            <Field label="Search students" className="mt-4">
              <Input value={studentSearch} onChange={(e) => setStudentSearch(e.target.value)} placeholder="Name or email…" />
            </Field>
            <div className="mt-3 max-h-80 space-y-1.5 overflow-y-auto">
              {directoryQuery.isLoading ? (
                <Skeleton className="h-12" />
              ) : directoryStudents.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">No students found.</p>
              ) : (
                directoryStudents.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStudentId(s.id)}
                    className={`block w-full rounded-lg border px-3 py-2 text-left transition ${
                      studentId === s.id ? "border-navy-500 bg-navy-50" : "border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="text-sm font-semibold text-slate-800">{s.full_name}</div>
                    <div className="text-[11px] text-slate-500">{s.email}</div>
                  </button>
                ))
              )}
            </div>
          </Card>

          <Card className="p-5 lg:col-span-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Award className="h-4 w-4 text-emerald-600" /> Issue a verified entry
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Staff-issued entries are marked verified and receive a verification code. Issue awards, certificates, stage completions and
              leadership recognition.
            </p>
            {!studentId ? (
              <Alert tone="info" className="mt-4" title="Select a student">
                Pick a student from the list to enable issuance.
              </Alert>
            ) : (
              <form onSubmit={issueEntry} className="mt-4 space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Entry type" required>
                    <Select name="entry_type" defaultValue="award">
                      {STAFF_ENTRY_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {titleCase(t)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Occurred on">
                    <Input name="occurred_on" type="datetime-local" />
                  </Field>
                </div>
                <Field label="Title" required>
                  <Input name="title" required minLength={3} maxLength={300} placeholder="e.g. Winner — AUST Innovation Challenge 2026" />
                </Field>
                <Field label="Description">
                  <Textarea name="description" rows={3} maxLength={5000} placeholder="What was awarded or recognised?" />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Stage number (optional)" hint="1–10, links the entry to a development stage.">
                    <Select name="stage_number" defaultValue="">
                      <option value="">Not stage-specific</option>
                      {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>
                          Stage {n}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <label className="mt-6 inline-flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" name="is_public" defaultChecked className="h-4 w-4 rounded border-slate-300" />
                    Visible on shared passport
                  </label>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" loading={busy}>
                    <Award className="h-4 w-4" /> Issue verified entry
                  </Button>
                </div>
              </form>
            )}
          </Card>
        </div>
      ) : null}

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit passport" description="Update your headline, bio and sharing visibility.">
        {passport ? (
          <form onSubmit={saveProfile} className="space-y-4">
            <Field label="Headline" hint="A short professional headline shown at the top of your passport.">
              <Input name="headline" defaultValue={passport.headline ?? ""} maxLength={300} placeholder="e.g. Health-tech innovator building affordable diagnostics" />
            </Field>
            <Field label="Bio">
              <Textarea name="bio" rows={4} defaultValue={passport.bio ?? ""} maxLength={5000} />
            </Field>
            <Field label="Visibility" required hint="Private: only you. Share link: anyone with the link. Public: discoverable on the public showcase.">
              <Select name="visibility" defaultValue={passport.visibility}>
                <option value="private">Private</option>
                <option value="link">Share link</option>
                <option value="public">Public</option>
              </Select>
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Save changes
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add passport entry" description="Record a competition, publication, award, certification, course, event or project.">
        <form onSubmit={addEntry} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Entry type" required>
              <Select name="entry_type" defaultValue="competition">
                {SELF_ENTRY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {titleCase(t)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date">
              <Input name="occurred_on" type="datetime-local" />
            </Field>
          </div>
          <Field label="Title" required>
            <Input name="title" required minLength={3} maxLength={300} placeholder="e.g. Finalist — National Innovation Prize" />
          </Field>
          <Field label="Description">
            <Textarea name="description" rows={4} maxLength={5000} placeholder="Describe your role, outcome and evidence." />
          </Field>
          <label className="inline-flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="is_public" defaultChecked className="h-4 w-4 rounded border-slate-300" />
            Show on shared passport
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              <Plus className="h-4 w-4" /> Add entry
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
