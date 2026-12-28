"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileText,
  Lightbulb,
  Mail,
  Plus,
  Scale,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, SectionTitle, Select, Skeleton, Textarea } from "@/components/ui";
import { useToast } from "@/components/toast";
import type { ProjectTabProps } from "@/components/project/types";
import { api, errorMessage } from "@/lib/api";
import { hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDate, formatDateTime, relativeTime, statusLabel, statusTone, titleCase } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { TimelineResponse } from "@/lib/types";

interface DirectoryUser {
  id: string;
  full_name: string;
  email: string;
  role: string | null;
  role_names: string[];
  department: string | null;
  faculty: string | null;
}

export function OverviewTab({ project }: ProjectTabProps) {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const canManage = project.viewer.can_manage;
  const canArchive = hasPerm(user, "projects:archive") || canManage;
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [assignOpen, setAssignOpen] = useState<"supervisor" | "mentor" | null>(null);
  const [personSearch, setPersonSearch] = useState("");
  const [assignRole, setAssignRole] = useState("academic");
  const [assignNotes, setAssignNotes] = useState("");
  const [archiveReason, setArchiveReason] = useState("");
  const [editOwnership, setEditOwnership] = useState(false);
  const [ownershipForm, setOwnershipForm] = useState({
    owner_type: project.ownership?.owner_type ?? "student",
    student_share: project.ownership?.student_share ?? 100,
    university_share: project.ownership?.university_share ?? 0,
    ip_notes: project.ownership?.ip_notes ?? "",
  });

  const timelineQuery = useQuery({
    queryKey: ["project-timeline", project.id],
    queryFn: () => api.get<TimelineResponse>(`/projects/${project.id}/timeline`),
    retry: 0,
  });

  const directoryQuery = useQuery({
    queryKey: ["directory", assignOpen, personSearch],
    queryFn: () =>
      api.get<DirectoryUser[]>(
        `/directory/users?role=${assignOpen === "supervisor" ? "departmental_supervisor" : "external_mentor"}&q=${encodeURIComponent(personSearch)}&limit=25`,
      ),
    enabled: Boolean(assignOpen) && hasPerm(user, "projects:manage_assignments"),
    retry: 0,
  });

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["project", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["project-timeline", project.id] });
  }

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInviteLink(null);
    const ok = await run(async () => {
      const res = await api.post<{ token?: string; invitation?: { token?: string; id: string }; message?: string; id?: string }>(
        `/projects/${project.id}/members/invitations`,
        { email: inviteEmail.trim(), role: inviteRole },
      );
      const token = res.token ?? res.invitation?.token;
      if (token) setInviteLink(`${window.location.origin}/invitations/${token}`);
      setInviteEmail("");
      await refresh();
    }, "Invitation sent.");
    if (ok) setInviteOpen(false);
  }

  async function removeMember(userId: string) {
    if (!window.confirm("Remove this member from the project?")) return;
    await run(async () => {
      await api.delete(`/projects/${project.id}/members/${userId}`);
      await refresh();
    }, "Member removed.");
  }

  async function assignPerson(person: DirectoryUser) {
    if (!assignOpen) return;
    const ok = await run(async () => {
      if (assignOpen === "supervisor") {
        await api.post(`/projects/${project.id}/supervisors`, {
          supervisor_id: person.id,
          role: assignRole,
          notes: assignNotes.trim() || null,
        });
      } else {
        await api.post(`/projects/${project.id}/mentors`, {
          mentor_id: person.id,
          scope_notes: assignNotes.trim() || null,
        });
      }
      await refresh();
      setAssignOpen(null);
      setPersonSearch("");
      setAssignNotes("");
    }, `${assignOpen === "supervisor" ? "Supervisor" : "Mentor"} assigned.`);
    if (ok) toast.success("Assignment saved.");
  }

  async function removeAssignment(kind: "supervisors" | "mentors", assignmentId: string) {
    if (!window.confirm(`Remove this ${kind === "supervisors" ? "supervisor" : "mentor"} from the project?`)) return;
    await run(async () => {
      await api.delete(`/projects/${project.id}/${kind}/${assignmentId}`);
      await refresh();
    }, "Assignment removed.");
  }

  async function saveOwnership(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const student = Number(ownershipForm.student_share);
    const university = Number(ownershipForm.university_share);
    if (Math.abs(student + university - 100) > 0.01) {
      toast.error("Student and university shares must add up to 100%.");
      return;
    }
    const ok = await run(async () => {
      await api.put(`/projects/${project.id}/ownership`, {
        owner_type: ownershipForm.owner_type,
        student_share: student,
        university_share: university,
        ip_notes: ownershipForm.ip_notes.trim() || null,
      });
      await refresh();
      setEditOwnership(false);
    }, "Ownership record updated.");
    if (!ok) return;
  }

  async function archiveProject() {
    if (archiveReason.trim().length < 3) {
      toast.error("Provide a short reason for archiving.");
      return;
    }
    if (!window.confirm("Archive this project? This is recorded in the audit log.")) return;
    await run(async () => {
      await api.post(`/projects/${project.id}/archive`, { reason: archiveReason.trim() });
      await refresh();
      setArchiveReason("");
    }, "Project archived.");
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1.55fr_1fr]">
      <div className="space-y-6">
        <Card className="p-5">
          <SectionTitle title="Project overview" description={`Started ${formatDate(project.start_date)}${project.target_end_date ? ` · Target end ${formatDate(project.target_end_date)}` : ""}`} />
          <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">
            {project.summary?.trim() || "No project summary has been added yet."}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Current stage</div>
              <div className="mt-0.5 text-sm font-bold text-slate-900">
                {project.current_stage}/10 · {project.current_stage_detail?.name ?? "Stage"}
              </div>
              <div className="mt-1"><Badge tone={statusTone(project.stage_status)}>{statusLabel(project.stage_status)}</Badge></div>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Stages approved</div>
              <div className="mt-0.5 text-sm font-bold text-slate-900">{project.stages_summary.approved} of {project.stages_summary.total}</div>
              <div className="mt-1 text-xs text-slate-500">Progress {Math.round(project.progress_percent ?? 0)}%</div>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Incubation</div>
              <div className="mt-0.5"><Badge tone={statusTone(project.incubation_status)}>{statusLabel(project.incubation_status)}</Badge></div>
              <div className="mt-1 text-xs text-slate-500">{project.is_startup ? "Startup profile active" : "No startup profile"}</div>
            </div>
          </div>
          {project.current_stage_detail?.revision_notes ? (
            <Alert tone="warn" className="mt-4" title="Revision requested by reviewer">
              {project.current_stage_detail.revision_notes}
            </Alert>
          ) : null}
          {canArchive && project.status !== "archived" ? (
            <details className="mt-5 rounded-xl border border-slate-200 p-3 text-sm">
              <summary className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
                <Archive className="h-4 w-4" /> Archive project
              </summary>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Input value={archiveReason} onChange={(e) => setArchiveReason(e.target.value)} placeholder="Reason for archiving (audited)…" />
                <Button variant="danger" loading={busy} onClick={archiveProject}>Archive</Button>
              </div>
            </details>
          ) : null}
        </Card>

        {project.idea ? (
          <Card className="p-5">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Lightbulb className="h-4 w-4 text-emerald-600" /> Origin idea
                </h2>
                <p className="mt-0.5 text-sm font-semibold text-slate-700">{project.idea.title}</p>
              </div>
              <Badge tone="neutral">{project.idea.is_team ? "Team" : "Individual"}</Badge>
            </div>
            <div className="grid gap-4">
              <TextBlock label="Problem statement" value={project.idea.problem_statement} />
              <TextBlock label="Proposed solution" value={project.idea.proposed_solution} />
              <TextBlock label="Target audience" value={project.idea.target_audience} />
            </div>
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
              <span>Idea visibility: {titleCase(project.idea.visibility)}</span>
              <span>Confidentiality: {titleCase(project.idea.confidentiality_level)}</span>
              <span>Idea status: {statusLabel(project.idea.status)}</span>
            </div>
          </Card>
        ) : null}

        <Card className="p-5">
          <SectionTitle title="Activity timeline" description="Key events recorded on this project." />
          {timelineQuery.isLoading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}
            </div>
          ) : timelineQuery.isError ? (
            <p className="text-sm text-rose-600">{errorMessage(timelineQuery.error)}</p>
          ) : (
            <ol className="relative space-y-4 border-l border-slate-200 pl-5">
              {(timelineQuery.data?.events ?? []).slice(0, 20).map((event, index) => {
                const when = (event.at ?? event.created_at ?? event.timestamp ?? null) as string | null;
                const label = (event.title ?? event.label ?? event.kind ?? event.type ?? "Event") as string;
                return (
                  <li key={`${label}-${index}`} className="relative">
                    <span className="absolute -left-[26px] top-1 flex h-3 w-3 items-center justify-center rounded-full border-2 border-white bg-emerald-500" />
                    <div className="text-sm font-semibold text-slate-800">{titleCase(label)}</div>
                    <div className="text-xs text-slate-500">
                      {when ? `${formatDateTime(when)} · ${relativeTime(when)}` : ""}
                      {typeof event.actor === "string" ? ` · ${event.actor}` : ""}
                    </div>
                    {typeof event.description === "string" && event.description ? (
                      <div className="mt-0.5 text-xs text-slate-600">{event.description}</div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          )}
          {timelineQuery.data && timelineQuery.data.events.length === 0 ? (
            <p className="text-sm text-slate-500">No timeline events recorded yet.</p>
          ) : null}
        </Card>
      </div>

      <div className="space-y-6">
        <Card className="p-5">
          <SectionTitle
            title={`Team (${project.members.length})`}
            action={
              canManage ? (
                <Button size="sm" variant="outline" onClick={() => setInviteOpen(true)}>
                  <UserPlus className="h-3.5 w-3.5" /> Invite
                </Button>
              ) : undefined
            }
          />
          <ul className="space-y-3">
            {project.members.map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-slate-800">{m.user?.full_name ?? "Member"}</div>
                  <div className="truncate text-xs text-slate-500">{m.user?.email}</div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <Badge tone={m.role === "owner" ? "purple" : "neutral"}>{titleCase(m.role)}</Badge>
                    {m.joined_at ? <span className="text-[11px] text-slate-400">joined {formatDate(m.joined_at)}</span> : null}
                  </div>
                </div>
                {canManage && m.role !== "owner" && m.user_id !== user?.id ? (
                  <button
                    type="button"
                    aria-label="Remove member"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    onClick={() => removeMember(m.user_id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {project.members.length === 0 ? <EmptyState title="No active members" className="py-6" /> : null}
        </Card>

        <Card className="p-5">
          <SectionTitle
            title="Supervision"
            description="Assigned supervisors review and approve project work."
            action={
              hasPerm(user, "projects:manage_assignments") ? (
                <Button size="sm" variant="outline" onClick={() => { setAssignOpen("supervisor"); setAssignRole("academic"); }}>
                  <Plus className="h-3.5 w-3.5" /> Assign
                </Button>
              ) : undefined
            }
          />
          {project.supervisors.length === 0 ? (
            <p className="text-sm text-slate-500">No supervisor assigned yet.</p>
          ) : (
            <ul className="space-y-3">
              {project.supervisors.map((s) => (
                <li key={s.id} className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-800">{s.supervisor?.full_name ?? "Supervisor"}</div>
                    <div className="truncate text-xs text-slate-500">{s.supervisor?.email}</div>
                    <Badge tone="info" className="mt-1">{titleCase(s.role)}</Badge>
                    {s.notes ? <p className="mt-1 text-xs text-slate-600">{s.notes}</p> : null}
                  </div>
                  {hasPerm(user, "projects:manage_assignments") ? (
                    <button
                      type="button"
                      aria-label="Remove supervisor"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      onClick={() => removeAssignment("supervisors", s.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <SectionTitle
            title="Mentorship"
            description="External mentors provide venture and domain guidance."
            action={
              hasPerm(user, "projects:manage_assignments") ? (
                <Button size="sm" variant="outline" onClick={() => setAssignOpen("mentor")}>
                  <Plus className="h-3.5 w-3.5" /> Assign
                </Button>
              ) : undefined
            }
          />
          {project.mentors.length === 0 ? (
            <p className="text-sm text-slate-500">No mentor assigned yet.</p>
          ) : (
            <ul className="space-y-3">
              {project.mentors.map((m) => (
                <li key={m.id} className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-800">{m.mentor?.full_name ?? "Mentor"}</div>
                    <div className="truncate text-xs text-slate-500">{m.mentor?.email}</div>
                    {m.scope_notes ? <p className="mt-1 text-xs text-slate-600">{m.scope_notes}</p> : null}
                  </div>
                  {hasPerm(user, "projects:manage_assignments") ? (
                    <button
                      type="button"
                      aria-label="Remove mentor"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      onClick={() => removeAssignment("mentors", m.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <SectionTitle
            title="IP & ownership"
            description="Recorded innovation ownership agreement."
            action={
              canManage && !editOwnership ? (
                <Button size="sm" variant="outline" onClick={() => setEditOwnership(true)}>
                  <Scale className="h-3.5 w-3.5" /> Edit
                </Button>
              ) : undefined
            }
          />
          {editOwnership ? (
            <form onSubmit={saveOwnership} className="space-y-3">
              <Field label="Owner type">
                <Select value={ownershipForm.owner_type} onChange={(e) => setOwnershipForm({ ...ownershipForm, owner_type: e.target.value })}>
                  <option value="student">Student-owned</option>
                  <option value="university">University-owned</option>
                  <option value="joint">Joint ownership</option>
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Student share (%)">
                  <Input type="number" min={0} max={100} step="0.5" value={ownershipForm.student_share} onChange={(e) => setOwnershipForm({ ...ownershipForm, student_share: Number(e.target.value), university_share: Math.max(0, 100 - Number(e.target.value)) })} />
                </Field>
                <Field label="University share (%)">
                  <Input type="number" min={0} max={100} step="0.5" value={ownershipForm.university_share} onChange={(e) => setOwnershipForm({ ...ownershipForm, university_share: Number(e.target.value), student_share: Math.max(0, 100 - Number(e.target.value)) })} />
                </Field>
              </div>
              <Field label="IP notes">
                <Textarea rows={3} value={ownershipForm.ip_notes} onChange={(e) => setOwnershipForm({ ...ownershipForm, ip_notes: e.target.value })} placeholder="Background IP, licence terms, revenue sharing notes…" />
              </Field>
              <div className="flex gap-2">
                <Button type="submit" size="sm" loading={busy}>Save ownership</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditOwnership(false)}>Cancel</Button>
              </div>
            </form>
          ) : project.ownership ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between"><span className="text-slate-500">Owner type</span><span className="font-semibold text-slate-800">{titleCase(project.ownership.owner_type)}</span></div>
              <div className="flex items-center justify-between"><span className="text-slate-500">Student share</span><span className="font-semibold text-slate-800">{project.ownership.student_share}%</span></div>
              <div className="flex items-center justify-between"><span className="text-slate-500">University share</span><span className="font-semibold text-slate-800">{project.ownership.university_share}%</span></div>
              {project.ownership.ip_notes ? <p className="rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">{project.ownership.ip_notes}</p> : null}
              {project.ownership.updated_at ? <p className="text-[11px] text-slate-400">Updated {formatDate(project.ownership.updated_at)}</p> : null}
            </div>
          ) : (
            <p className="text-sm text-slate-500">No ownership agreement has been recorded yet.</p>
          )}
        </Card>
      </div>

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite a team member"
        description="They receive an invitation to join this project with the chosen role."
      >
        <form onSubmit={invite} className="space-y-4">
          <Field label="Email address" required>
            <Input type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="student@aust.edu.ng" />
          </Field>
          <Field label="Project role">
            <Select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
              <option value="member">Member</option>
              <option value="leader">Co-leader</option>
            </Select>
          </Field>
          {inviteLink ? (
            <Alert tone="info" title="Invitation link">
              <span className="break-all font-mono text-xs">{inviteLink}</span>
            </Alert>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setInviteOpen(false)}>Cancel</Button>
            <Button type="submit" loading={busy}><Mail className="h-4 w-4" /> Send invitation</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(assignOpen)}
        onClose={() => setAssignOpen(null)}
        title={assignOpen === "supervisor" ? "Assign a supervisor" : "Assign a mentor"}
        description="Search active staff by name or email."
        size="lg"
      >
        <div className="space-y-4">
          <Input value={personSearch} onChange={(e) => setPersonSearch(e.target.value)} placeholder="Search staff…" autoFocus />
          {assignOpen === "supervisor" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Supervision role">
                <Select value={assignRole} onChange={(e) => setAssignRole(e.target.value)}>
                  <option value="academic">Academic supervisor</option>
                  <option value="industry">Industry supervisor</option>
                  <option value="co_supervisor">Co-supervisor</option>
                </Select>
              </Field>
              <Field label="Notes (optional)">
                <Input value={assignNotes} onChange={(e) => setAssignNotes(e.target.value)} placeholder="Scope or expectations…" />
              </Field>
            </div>
          ) : (
            <Field label="Scope notes (optional)">
              <Input value={assignNotes} onChange={(e) => setAssignNotes(e.target.value)} placeholder="Mentoring focus…" />
            </Field>
          )}
          {directoryQuery.isLoading ? (
            <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
          ) : directoryQuery.isError ? (
            <Alert tone="danger">{errorMessage(directoryQuery.error)}</Alert>
          ) : (directoryQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No matching staff found for this role.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {(directoryQuery.data ?? []).map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-800">{p.full_name}</div>
                    <div className="truncate text-xs text-slate-500">{p.email}{p.department ? ` · ${p.department}` : ""}</div>
                  </div>
                  <Button size="sm" loading={busy} onClick={() => assignPerson(p)}>Assign</Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
    </div>
  );
}

function TextBlock({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <div className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</div>
      <p className="mt-0.5 whitespace-pre-line text-sm leading-relaxed text-slate-700">{value?.trim() || <span className="italic text-slate-400">Not provided</span>}</p>
    </div>
  );
}

export const _overviewIcons = { BookOpen, CalendarClock, CheckCircle2, Clock, FileText, Users };
