"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckSquare, Clock, Plus, Trash2 } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Skeleton, Textarea } from "@/components/ui";
import type { ProjectTabProps } from "@/components/project/types";
import { api, errorMessage } from "@/lib/api";
import { cn, formatDate, formatDateTime, statusLabel, statusTone } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { Contribution, Task } from "@/lib/types";

const STATUSES = [
  { value: "todo", label: "To do" },
  { value: "in_progress", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

const PRIORITIES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

export function TasksTab({ project }: ProjectTabProps) {
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [statusFilter, setStatusFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [contributionSummary, setContributionSummary] = useState("");
  const [contributionHours, setContributionHours] = useState("");
  const [contributionPercent, setContributionPercent] = useState("");
  const [contributionUser, setContributionUser] = useState("");

  const canAdd = project.viewer.is_member;
  const canManageAny = project.viewer.is_member || project.viewer.can_review || project.viewer.can_approve_milestones;
  const activeMembers = useMemo(() => project.members.filter((m) => m.is_active), [project.members]);

  const tasksQuery = useQuery({
    queryKey: ["project-tasks", project.id],
    queryFn: () => api.get<Task[]>(`/projects/${project.id}/tasks`),
    retry: 0,
  });
  const contributionsQuery = useQuery({
    queryKey: ["project-contributions", project.id],
    queryFn: () => api.get<Contribution[]>(`/projects/${project.id}/contributions`),
    retry: 0,
  });

  const tasks = tasksQuery.data ?? [];
  const contributions = contributionsQuery.data ?? [];
  const filtered = tasks.filter(
    (t) => (!statusFilter || t.status === statusFilter) && (!stageFilter || String(t.stage_number) === stageFilter),
  );

  function memberName(id: string | null): string {
    if (!id) return "Unassigned";
    const m = project.members.find((row) => row.user_id === id);
    return m?.user?.full_name ?? "Member";
  }

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["project-tasks", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["project-contributions", project.id] });
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const due = String(fd.get("due_date") || "");
    const assigned = String(fd.get("assigned_to") || "");
    const payload = {
      title: String(fd.get("title") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      stage_number: Number(fd.get("stage_number") || project.current_stage),
      due_date: due ? new Date(due).toISOString() : null,
      priority: String(fd.get("priority") || "medium"),
      assigned_to: assigned || null,
    };
    const ok = await run(async () => {
      await api.post(`/projects/${project.id}/tasks`, payload);
      form.reset();
      setAddOpen(false);
      await refresh();
    }, "Task added.");
    if (!ok) return;
  }

  async function updateTask(taskId: string, patch: Partial<Pick<Task, "status" | "priority">>) {
    await run(async () => {
      await api.patch(`/tasks/${taskId}`, patch);
      await refresh();
    }, "Task updated.");
  }

  async function deleteTask(taskId: string) {
    if (!window.confirm("Delete this task?")) return;
    await run(async () => {
      await api.delete(`/tasks/${taskId}`);
      await refresh();
    }, "Task deleted.");
  }

  async function addContribution(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = {
      summary: contributionSummary.trim(),
      hours: contributionHours.trim() ? Number(contributionHours) : null,
      contribution_percent: contributionPercent.trim() ? Number(contributionPercent) : null,
      user_id: contributionUser || null,
      stage_number: project.current_stage,
    };
    const ok = await run(async () => {
      await api.post(`/projects/${project.id}/contributions`, payload);
      form.reset();
      setContributionSummary("");
      setContributionHours("");
      setContributionPercent("");
      setContributionUser("");
      await refresh();
    }, "Contribution recorded.");
    if (!ok) return;
  }

  const counts = STATUSES.map((s) => ({ ...s, count: tasks.filter((t) => t.status === s.value).length }));

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-4">
        {counts.map((c) => (
          <button
            key={c.value}
            type="button"
            onClick={() => setStatusFilter(statusFilter === c.value ? "" : c.value)}
            className={cn(
              "rounded-2xl border bg-white px-4 py-3 text-left shadow-sm transition",
              statusFilter === c.value ? "border-navy-700 ring-1 ring-navy-700" : "border-slate-200 hover:border-navy-300",
            )}
          >
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{c.label}</div>
            <div className="mt-1 text-2xl font-extrabold text-slate-900">{c.count}</div>
          </button>
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <CheckSquare className="h-4 w-4 text-emerald-600" /> Project tasks
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">Track stage work, assign owners and keep the team aligned.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} className="h-9 w-32 text-xs">
                <option value="">All stages</option>
                {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    Stage {n}
                  </option>
                ))}
              </Select>
              {canAdd ? (
                <Button size="sm" onClick={() => setAddOpen(true)}>
                  <Plus className="h-3.5 w-3.5" /> Add task
                </Button>
              ) : null}
            </div>
          </div>

          <div className="mt-4 space-y-2.5">
            {tasksQuery.isLoading ? (
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-20" />
                ))}
              </div>
            ) : tasksQuery.isError ? (
              <Alert tone="danger">{errorMessage(tasksQuery.error)}</Alert>
            ) : filtered.length === 0 ? (
              <EmptyState
                title={tasks.length === 0 ? "No tasks yet" : "No tasks match the filters"}
                description={
                  tasks.length === 0
                    ? "Break the current stage into small, actionable tasks with owners and due dates."
                    : "Clear the status or stage filter to see all tasks."
                }
                className="py-8"
              />
            ) : (
              filtered.map((t) => {
                const canEditRow = canManageAny || t.assigned_to === null;
                return (
                  <div key={t.id} className="rounded-xl border border-slate-200 p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cn("text-sm font-semibold", t.status === "completed" ? "text-slate-400 line-through" : "text-slate-900")}>
                            {t.title}
                          </span>
                          <Badge tone={statusTone(t.priority)}>{statusLabel(t.priority)}</Badge>
                          <Badge tone="info">Stage {t.stage_number}</Badge>
                          {t.is_ai_generated ? <Badge tone="purple">AI suggested</Badge> : null}
                        </div>
                        {t.description ? <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-slate-600">{t.description}</p> : null}
                        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                          <span>Assigned to {memberName(t.assigned_to)}</span>
                          {t.due_date ? (
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" /> Due {formatDate(t.due_date)}
                            </span>
                          ) : null}
                          <span>Created {formatDateTime(t.created_at)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {canEditRow ? (
                          <>
                            <Select
                              value={t.status}
                              onChange={(e) => updateTask(t.id, { status: e.target.value })}
                              className="h-8 w-32 text-xs"
                              aria-label="Task status"
                            >
                              {STATUSES.map((s) => (
                                <option key={s.value} value={s.value}>
                                  {s.label}
                                </option>
                              ))}
                            </Select>
                            <Button size="sm" variant="ghost" onClick={() => deleteTask(t.id)} aria-label="Delete task">
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        ) : (
                          <Badge tone={statusTone(t.status)}>{statusLabel(t.status)}</Badge>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </Card>

        <Card className="h-fit p-5">
          <h2 className="text-base font-bold text-slate-900">Team contributions</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Record individual contributions for transparency and fair recognition. Supervisors and mentors can log contributions
            on behalf of any active member.
          </p>

          <form onSubmit={addContribution} className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            {canManageAny ? (
              <Field label="Member">
                <Select value={contributionUser} onChange={(e) => setContributionUser(e.target.value)}>
                  <option value="">Myself</option>
                  {activeMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.user?.full_name ?? "Member"}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label="Summary" required>
              <Textarea
                rows={2}
                value={contributionSummary}
                onChange={(e) => setContributionSummary(e.target.value)}
                placeholder="What was contributed?"
                required
                minLength={3}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Hours">
                <Input
                  type="number"
                  min="0"
                  step="0.5"
                  value={contributionHours}
                  onChange={(e) => setContributionHours(e.target.value)}
                  placeholder="e.g. 6"
                />
              </Field>
              <Field label="Share %">
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={contributionPercent}
                  onChange={(e) => setContributionPercent(e.target.value)}
                  placeholder="e.g. 25"
                />
              </Field>
            </div>
            <Button type="submit" loading={busy} disabled={contributionSummary.trim().length < 3}>
              <Plus className="h-4 w-4" /> Record contribution
            </Button>
          </form>

          <div className="mt-4 space-y-2.5">
            {contributionsQuery.isLoading ? (
              <div className="space-y-2">
                {[0, 1].map((i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : contributionsQuery.isError ? (
              <Alert tone="danger">{errorMessage(contributionsQuery.error)}</Alert>
            ) : contributions.length === 0 ? (
              <p className="text-sm text-slate-500">No contributions have been recorded yet.</p>
            ) : (
              contributions.map((c) => (
                <div key={c.id} className="rounded-xl border border-slate-200 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-800">{c.user?.full_name ?? "Member"}</span>
                    <Badge tone={c.source === "supervisor" ? "info" : "neutral"}>{statusLabel(c.source)}</Badge>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">{c.summary}</p>
                  <div className="mt-1.5 text-[11px] text-slate-400">
                    {c.stage_number ? `Stage ${c.stage_number} · ` : ""}
                    {c.hours != null ? `${c.hours}h · ` : ""}
                    {c.contribution_percent != null ? `${c.contribution_percent}% · ` : ""}
                    {formatDateTime(c.created_at)}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add a task"
        description="Tasks are visible to the project team and reviewers."
      >
        <form onSubmit={createTask} className="space-y-4">
          <Field label="Title" required>
            <Input name="title" required minLength={2} maxLength={300} placeholder="e.g. Draft customer interview guide" />
          </Field>
          <Field label="Description">
            <Textarea name="description" rows={3} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Stage">
              <Select name="stage_number" defaultValue={String(project.current_stage)}>
                {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    Stage {n}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Priority">
              <Select name="priority" defaultValue="medium">
                {PRIORITIES.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Due date">
              <Input name="due_date" type="datetime-local" />
            </Field>
            <Field label="Assign to">
              <Select name="assigned_to" defaultValue="">
                <option value="">Unassigned</option>
                {activeMembers.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.user?.full_name ?? "Member"}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              <Plus className="h-4 w-4" /> Add task
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
