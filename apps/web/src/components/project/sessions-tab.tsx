"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, ExternalLink, MapPin, Plus, Video } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Skeleton, Textarea } from "@/components/ui";
import type { ProjectTabProps } from "@/components/project/types";
import { api, errorMessage } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { formatDateTime, statusLabel, statusTone } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { MentorshipSession } from "@/lib/types";

const SESSION_STATUSES = ["requested", "scheduled", "rescheduled", "completed", "cancelled"];

export function SessionsTab({ project }: ProjectTabProps) {
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [addOpen, setAddOpen] = useState(false);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [statusFilter, setStatusFilter] = useState("");

  const canSchedule = project.viewer.is_member || project.viewer.is_supervisor || project.viewer.is_mentor || project.viewer.can_review;

  const mentorCandidates = useMemo(() => {
    const rows: { id: string; name: string; label: string }[] = [];
    const seen = new Set<string>();
    for (const m of project.mentors) {
      if (m.mentor && m.is_active && !seen.has(m.mentor.id)) {
        seen.add(m.mentor.id);
        rows.push({ id: m.mentor.id, name: m.mentor.full_name, label: "Mentor" });
      }
    }
    for (const s of project.supervisors) {
      if (s.supervisor && s.is_active && !seen.has(s.supervisor.id)) {
        seen.add(s.supervisor.id);
        rows.push({ id: s.supervisor.id, name: s.supervisor.full_name, label: s.role === "co_supervisor" ? "Co-supervisor" : "Supervisor" });
      }
    }
    return rows;
  }, [project.mentors, project.supervisors]);

  const sessionsQuery = useQuery({
    queryKey: ["project-sessions", project.id],
    queryFn: () => api.get<MentorshipSession[]>(`/mentorship-sessions?project_id=${project.id}`),
    retry: 0,
  });
  const sessions = sessionsQuery.data ?? [];
  const filtered = statusFilter ? sessions.filter((s) => s.status === statusFilter) : sessions;

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["project-sessions", project.id] });
  }

  function isParty(session: MentorshipSession): boolean {
    return (
      session.mentor?.id === user?.id ||
      session.requested_by?.id === user?.id ||
      project.viewer.is_supervisor ||
      project.viewer.is_mentor ||
      hasReview(project)
    );
  }

  async function createSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const when = String(fd.get("scheduled_at") || "");
    const payload = {
      project_id: project.id,
      mentor_id: String(fd.get("mentor_id") || ""),
      title: String(fd.get("title") || "").trim(),
      agenda: String(fd.get("agenda") || "").trim() || null,
      scheduled_at: when ? new Date(when).toISOString() : "",
      duration_minutes: Number(fd.get("duration_minutes") || 30),
      meeting_link: String(fd.get("meeting_link") || "").trim() || null,
      location: String(fd.get("location") || "").trim() || null,
    };
    const ok = await run(async () => {
      await api.post("/mentorship-sessions", payload);
      form.reset();
      setAddOpen(false);
      await refresh();
    }, "Mentorship session requested.");
    if (!ok) return;
  }

  async function updateSession(sessionId: string, patch: Record<string, unknown>) {
    await run(async () => {
      await api.patch(`/mentorship-sessions/${sessionId}`, patch);
      await refresh();
    }, "Session updated.");
  }

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <CalendarClock className="h-4 w-4 text-emerald-600" /> Mentorship sessions
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Schedule check-ins with your assigned supervisor or mentor. Sessions are visible to the project team and staff.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 w-40 text-xs">
              <option value="">All statuses</option>
              {SESSION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {statusLabel(s)}
                </option>
              ))}
            </Select>
            {canSchedule ? (
              <Button size="sm" onClick={() => setAddOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> Request session
              </Button>
            ) : null}
          </div>
        </div>

        <div className="mt-5 space-y-3">
          {sessionsQuery.isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-28" />
              ))}
            </div>
          ) : sessionsQuery.isError ? (
            <Alert tone="danger">{errorMessage(sessionsQuery.error)}</Alert>
          ) : filtered.length === 0 ? (
            <EmptyState
              title={sessions.length === 0 ? "No mentorship sessions yet" : "No sessions match this status"}
              description={
                sessions.length === 0
                  ? "Request a session with a supervisor or mentor to review progress, unblock challenges and plan the next stage."
                  : "Try a different status filter."
              }
              className="py-10"
            />
          ) : (
            filtered.map((s) => (
              <div key={s.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{s.title}</span>
                      <Badge tone={statusTone(s.status)}>{statusLabel(s.status)}</Badge>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                      <span>
                        {formatDateTime(s.scheduled_at)} · {s.duration_minutes} min
                      </span>
                      <span>Mentor: {s.mentor?.full_name ?? "Unassigned"}</span>
                      <span>Requested by: {s.requested_by?.full_name ?? "—"}</span>
                    </div>
                    {s.agenda ? <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-700">{s.agenda}</p> : null}
                    <div className="mt-2 flex flex-wrap gap-3 text-xs">
                      {s.meeting_link ? (
                        <a
                          href={s.meeting_link}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-navy-700 hover:underline"
                        >
                          <Video className="h-3.5 w-3.5" /> Join meeting <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : null}
                      {s.location ? (
                        <span className="inline-flex items-center gap-1 text-slate-600">
                          <MapPin className="h-3.5 w-3.5" /> {s.location}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {isParty(s) ? (
                    <div className="w-full max-w-xs space-y-2">
                      <Select
                        value={s.status}
                        onChange={(e) => updateSession(s.id, { status: e.target.value })}
                        className="h-8 text-xs"
                        aria-label="Session status"
                      >
                        {SESSION_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {statusLabel(st)}
                          </option>
                        ))}
                      </Select>
                    </div>
                  ) : null}
                </div>
                {s.notes ? (
                  <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                    <span className="font-bold uppercase tracking-wide text-slate-400">Session notes: </span>
                    <span className="whitespace-pre-line">{s.notes}</span>
                  </div>
                ) : null}
                {isParty(s) ? (
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <Textarea
                      rows={1}
                      value={notesDraft[s.id] ?? ""}
                      onChange={(e) => setNotesDraft({ ...notesDraft, [s.id]: e.target.value })}
                      placeholder="Add or update session notes / outcomes…"
                      className="min-h-[38px] flex-1"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busy}
                      disabled={!notesDraft[s.id]?.trim()}
                      onClick={async () => {
                        await updateSession(s.id, { notes: notesDraft[s.id].trim() });
                        setNotesDraft({ ...notesDraft, [s.id]: "" });
                      }}
                    >
                      Save notes
                    </Button>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </Card>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Request a mentorship session"
        description="Choose an assigned mentor or supervisor and propose a time."
      >
        {mentorCandidates.length === 0 ? (
          <Alert tone="warn">
            No mentor or supervisor is assigned to this project yet. Ask your project owner or the innovation office to assign one
            before requesting a session.
          </Alert>
        ) : (
          <form onSubmit={createSession} className="space-y-4">
            <Field label="Mentor or supervisor" required>
              <Select name="mentor_id" required defaultValue="">
                <option value="" disabled>
                  Select a mentor…
                </option>
                {mentorCandidates.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.label})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Title" required>
              <Input name="title" required minLength={3} maxLength={300} placeholder="e.g. Stage 2 evidence review" />
            </Field>
            <Field label="Agenda">
              <Textarea name="agenda" rows={3} placeholder="What do you want to cover in this session?" />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Date & time" required>
                <Input name="scheduled_at" type="datetime-local" required />
              </Field>
              <Field label="Duration (minutes)">
                <Input name="duration_minutes" type="number" min={15} max={240} defaultValue="30" />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Meeting link">
                <Input name="meeting_link" type="url" placeholder="https://…" />
              </Field>
              <Field label="Location">
                <Input name="location" placeholder="e.g. Innovation Hub Room 2" />
              </Field>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                <Plus className="h-4 w-4" /> Request session
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

function hasReview(project: ProjectTabProps["project"]): boolean {
  return project.viewer.can_review;
}
