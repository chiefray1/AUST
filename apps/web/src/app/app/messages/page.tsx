"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, MessageSquare, Plus, RefreshCw, Send, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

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
import { api, errorMessage, queryString } from "@/lib/api";
import { hasAnyPerm, hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDateTime, initials, relativeTime, titleCase } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type {
  MessageThread,
  Paginated,
  ProjectDetail,
  ProjectBrief,
  ThreadMessage,
  UserBrief,
} from "@/lib/types";

interface ThreadDetail {
  thread: MessageThread;
  messages: ThreadMessage[];
}

interface DirectoryUser {
  id: string;
  full_name: string;
  email: string;
}

function personKey(user: UserBrief | null | undefined): string {
  return user?.full_name ?? "Unknown user";
}

export default function MessagesPage() {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();

  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>("");
  const [composeOpen, setComposeOpen] = useState(false);
  const [reply, setReply] = useState("");
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const threadsQuery = useQuery({
    queryKey: ["threads", page],
    queryFn: () => api.get<Paginated<MessageThread>>(`/threads${queryString({ page, page_size: 20 })}`),
    retry: 0,
  });
  const threads = threadsQuery.data?.items ?? [];

  const detailQuery = useQuery({
    queryKey: ["thread", selectedId],
    queryFn: () => api.get<ThreadDetail>(`/threads/${selectedId}/messages`),
    enabled: Boolean(selectedId),
    retry: 0,
  });

  useEffect(() => {
    if (!selectedId && threads.length > 0) setSelectedId(threads[0].id);
  }, [selectedId, threads]);

  useEffect(() => {
    if (detailQuery.data) {
      queryClient.invalidateQueries({ queryKey: ["threads"] });
      messagesEndRef.current?.scrollIntoView({ block: "end" });
    }
  }, [detailQuery.data, queryClient]);

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!selectedId || reply.trim().length === 0) return;
    const body = reply.trim();
    const ok = await run(async () => {
      await api.post(`/threads/${selectedId}/messages`, { body });
      setReply("");
      await queryClient.invalidateQueries({ queryKey: ["thread", selectedId] });
      await queryClient.invalidateQueries({ queryKey: ["threads"] });
    }, undefined);
    if (!ok) return;
  }

  return (
    <div>
      <PageHeader
        eyebrow="Collaboration"
        title="Messages"
        description="Direct, project-scoped conversations with supervisors, mentors and teammates. Unread messages are marked as read when you open a thread."
        actions={
          <Button onClick={() => setComposeOpen(true)}>
            <Plus className="h-4 w-4" /> New thread
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="flex flex-col p-0 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Threads {threadsQuery.data ? `(${threadsQuery.data.total})` : ""}
            </span>
            <Button size="sm" variant="ghost" onClick={() => threadsQuery.refetch()} aria-label="Refresh threads">
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="max-h-[560px] flex-1 overflow-y-auto">
            {threadsQuery.isLoading ? (
              <div className="space-y-2 p-4">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : threadsQuery.isError ? (
              <div className="p-4">
                <Alert tone="danger">{errorMessage(threadsQuery.error)}</Alert>
              </div>
            ) : threads.length === 0 ? (
              <EmptyState
                className="py-10"
                icon={<MessageSquare className="h-6 w-6" />}
                title="No conversations yet"
                description="Start a thread with a supervisor, mentor or project teammate."
                action={
                  <Button size="sm" onClick={() => setComposeOpen(true)}>
                    <Plus className="h-3.5 w-3.5" /> New thread
                  </Button>
                }
              />
            ) : (
              <ul className="divide-y divide-slate-100">
                {threads.map((t) => {
                  const active = t.id === selectedId;
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(t.id)}
                        className={`block w-full px-4 py-3 text-left transition ${active ? "bg-navy-50" : "hover:bg-slate-50"}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-1 text-sm font-bold text-slate-900">{t.subject}</span>
                          {t.unread_count > 0 ? <Badge tone="danger">{t.unread_count}</Badge> : null}
                        </div>
                        {t.last_message ? (
                          <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">
                            {t.last_message.sender?.full_name ?? "Someone"}: {t.last_message.excerpt}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-xs italic text-slate-400">No messages yet</p>
                        )}
                        <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                          <span>{t.project ? t.project.project_code : `${t.participants.length} participants`}</span>
                          <span>{relativeTime(t.last_message?.created_at ?? t.last_message_at ?? t.created_at)}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {(threadsQuery.data?.pages ?? 0) > 1 ? (
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
              <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span>
                Page {page} of {threadsQuery.data?.pages}
              </span>
              <Button size="sm" variant="ghost" disabled={page >= (threadsQuery.data?.pages ?? 1)} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          ) : null}
        </Card>

        <Card className="flex min-h-[560px] flex-col p-0 lg:col-span-3">
          {!selectedId ? (
            <div className="flex flex-1 items-center justify-center p-8 text-sm text-slate-500">Select a thread to read messages.</div>
          ) : detailQuery.isLoading ? (
            <div className="space-y-2 p-5">
              <Skeleton className="h-12" />
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
          ) : detailQuery.isError ? (
            <div className="p-5">
              <ErrorState message={errorMessage(detailQuery.error)} onRetry={() => detailQuery.refetch()} />
            </div>
          ) : detailQuery.data ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-slate-900">{detailQuery.data.thread.subject}</h2>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    {detailQuery.data.thread.project ? (
                      <Badge tone="info">
                        {detailQuery.data.thread.project.project_code} · {detailQuery.data.thread.project.title}
                      </Badge>
                    ) : null}
                    {detailQuery.data.thread.participants.map((p) =>
                      p.user ? (
                        <span key={p.user.id} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                          {p.user.full_name}
                          {p.user.id === user?.id ? " (you)" : ""}
                        </span>
                      ) : null,
                    )}
                  </div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => detailQuery.refetch()} aria-label="Refresh thread">
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4" style={{ maxHeight: 430 }}>
                {detailQuery.data.messages.length === 0 ? (
                  <p className="py-10 text-center text-sm text-slate-500">No messages in this thread yet. Write the first one below.</p>
                ) : (
                  detailQuery.data.messages.map((m) => {
                    const mine = m.sender_id === user?.id;
                    return (
                      <div key={m.id} className={`flex gap-2.5 ${mine ? "flex-row-reverse" : ""}`}>
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-navy-100 text-[11px] font-bold text-navy-800">
                          {initials(personKey(m.sender))}
                        </div>
                        <div className={`max-w-[78%] ${mine ? "text-right" : ""}`}>
                          <div className="text-[11px] text-slate-400">
                            {mine ? "You" : personKey(m.sender)} · {formatDateTime(m.created_at)}
                          </div>
                          <div
                            className={`mt-0.5 inline-block whitespace-pre-line rounded-2xl px-3.5 py-2 text-left text-sm leading-relaxed ${
                              mine ? "bg-navy-900 text-white" : "bg-slate-100 text-slate-800"
                            }`}
                          >
                            {m.body}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              <form onSubmit={sendMessage} className="flex items-end gap-2 border-t border-slate-100 px-4 py-3">
                <Textarea
                  rows={2}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder="Write a message… (Enter to send, Shift+Enter for a new line)"
                  className="flex-1 resize-none"
                  maxLength={8000}
                />
                <Button type="submit" loading={busy} disabled={reply.trim().length === 0}>
                  <Send className="h-4 w-4" /> Send
                </Button>
              </form>
            </>
          ) : null}
        </Card>
      </div>

      <NewThreadModal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        onCreated={async (threadId) => {
          setComposeOpen(false);
          await queryClient.invalidateQueries({ queryKey: ["threads"] });
          setSelectedId(threadId);
        }}
      />
    </div>
  );
}

function NewThreadModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (threadId: string) => void | Promise<void>;
}) {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const { busy, run } = useAction();
  const canBrowseDirectory = hasAnyPerm(user, [
    "users:manage",
    "projects:review",
    "projects:manage_assignments",
    "passport:issue",
    "incubation:review",
  ]);

  const [projectId, setProjectId] = useState("");
  const [selected, setSelected] = useState<Record<string, UserBrief>>({});
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [search, setSearch] = useState("");

  const projectsQuery = useQuery({
    queryKey: ["projects", "message-picker"],
    queryFn: () => api.get<Paginated<ProjectBrief>>("/projects?page=1&page_size=100"),
    enabled: open,
    retry: 0,
  });
  const projectQuery = useQuery({
    queryKey: ["project", projectId, "message-participants"],
    queryFn: () => api.get<ProjectDetail>(`/projects/${projectId}`),
    enabled: open && Boolean(projectId),
    retry: 0,
  });
  const directoryQuery = useQuery({
    queryKey: ["directory-users", "messages", search],
    queryFn: () => api.get<DirectoryUser[] | { items: DirectoryUser[] }>(`/directory/users${queryString({ q: search || undefined, limit: 50 })}`),
    enabled: open && canBrowseDirectory,
    retry: 0,
  });

  const candidates = useMemo(() => {
    const map = new Map<string, UserBrief>();
    const detail = projectQuery.data;
    if (detail) {
      detail.members.forEach((m) => {
        if (m.is_active && m.user) map.set(m.user.id, m.user);
      });
      detail.supervisors.forEach((s) => {
        if (s.is_active && s.supervisor) map.set(s.supervisor.id, s.supervisor);
      });
      detail.mentors.forEach((m) => {
        if (m.is_active && m.mentor) map.set(m.mentor.id, m.mentor);
      });
    }
    const dir = directoryQuery.data;
    const items = Array.isArray(dir) ? dir : dir?.items ?? [];
    items.forEach((u) => {
      if (!map.has(u.id)) map.set(u.id, { id: u.id, full_name: u.full_name, email: u.email });
    });
    map.delete(user?.id ?? "");
    return Array.from(map.values());
  }, [projectQuery.data, directoryQuery.data, user?.id]);

  function toggle(u: UserBrief) {
    setSelected((prev) => {
      const next = { ...prev };
      if (next[u.id]) delete next[u.id];
      else next[u.id] = u;
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const participants = Object.keys(selected);
    if (participants.length === 0) {
      toast.error("Add at least one participant.");
      return;
    }
    if (subject.trim().length < 3) {
      toast.error("Enter a subject of at least 3 characters.");
      return;
    }
    const payload: Record<string, unknown> = {
      subject: subject.trim(),
      participant_ids: participants,
      body: body.trim() || null,
    };
    if (projectId) payload.project_id = projectId;
    const ok = await run(async () => {
      const thread = await api.post<MessageThread>("/threads", payload);
      setSubject("");
      setBody("");
      setSelected({});
      setProjectId("");
      await onCreated(thread.id);
    }, "Thread created.");
    if (!ok) return;
  }

  return (
    <Modal open={open} onClose={onClose} title="New message thread" description="Start a conversation with a supervisor, mentor or teammate." size="lg">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Project" hint="Students must attach a project. Staff may also start threads without a project.">
          <Select
            value={projectId}
            onChange={(e) => {
              setProjectId(e.target.value);
              setSelected({});
            }}
          >
            <option value="">{canBrowseDirectory ? "No project (staff only)" : "Select a project…"}</option>
            {(projectsQuery.data?.items ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.project_code} · {p.title}
              </option>
            ))}
          </Select>
        </Field>

        {!projectId && !canBrowseDirectory ? (
          <Alert tone="warn">Select a project to see the supervisors, mentors and team members you can message.</Alert>
        ) : (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Participants</span>
              <span className="text-[11px] text-slate-400">{Object.keys(selected).length} selected</span>
            </div>
            {canBrowseDirectory ? (
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search staff or students by name or email…"
                className="mb-2"
              />
            ) : null}
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
              {projectQuery.isLoading || directoryQuery.isLoading ? (
                <Skeleton className="h-10" />
              ) : candidates.length === 0 ? (
                <p className="p-3 text-center text-xs text-slate-500">
                  {projectId ? "No other members, supervisors or mentors found on this project." : "No users found."}
                </p>
              ) : (
                candidates.map((c) => {
                  const active = Boolean(selected[c.id]);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggle(c)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition ${
                        active ? "border-navy-500 bg-navy-50" : "border-transparent hover:bg-slate-50"
                      }`}
                    >
                      <span>
                        <span className="font-semibold text-slate-800">{c.full_name}</span>
                        <span className="ml-2 text-xs text-slate-500">{c.email}</span>
                      </span>
                      {active ? <Badge tone="info">Selected</Badge> : null}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {Object.keys(selected).length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {Object.values(selected).map((u) => (
              <Badge key={u.id} tone="neutral">
                <Users className="h-3 w-3" /> {u.full_name}
              </Badge>
            ))}
          </div>
        ) : null}

        <Field label="Subject" required>
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} required minLength={3} maxLength={200} placeholder="e.g. Feedback on Stage 3 prototype" />
        </Field>
        <Field label="First message (optional)">
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={8000} placeholder="Write your opening message…" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={Object.keys(selected).length === 0}>
            <Send className="h-4 w-4" /> Start thread
          </Button>
        </div>
      </form>
    </Modal>
  );
}
