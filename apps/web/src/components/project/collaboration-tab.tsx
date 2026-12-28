"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CornerDownRight, MessageCircle, MessagesSquare, Send, Trash2 } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, Select, Skeleton, Textarea } from "@/components/ui";
import type { ProjectTabProps } from "@/components/project/types";
import { api, errorMessage } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { formatDateTime, statusLabel, statusTone } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { Discussion, Feedback } from "@/lib/types";

const FEEDBACK_TYPES = [
  { value: "comment", label: "Comment" },
  { value: "recommendation", label: "Recommendation" },
  { value: "correction", label: "Correction" },
  { value: "approval", label: "Approval" },
  { value: "revision_request", label: "Revision request" },
];

export function CollaborationTab({ project }: ProjectTabProps) {
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<Discussion | null>(null);
  const [feedbackType, setFeedbackType] = useState("comment");
  const [feedback, setFeedback] = useState("");

  const discussionsQuery = useQuery({
    queryKey: ["project-discussions", project.id],
    queryFn: () => api.get<Discussion[]>(`/projects/${project.id}/discussions`),
    retry: 0,
  });
  const feedbackQuery = useQuery({
    queryKey: ["project-feedback", project.id],
    queryFn: () => api.get<Feedback[]>(`/projects/${project.id}/feedback`),
    retry: 0,
  });

  const discussions = discussionsQuery.data ?? [];
  const feedbackItems = feedbackQuery.data ?? [];
  const roots = useMemo(() => discussions.filter((d) => !d.parent_id), [discussions]);
  const childrenOf = (id: string) => discussions.filter((d) => d.parent_id === id);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["project-discussions", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["project-feedback", project.id] });
  }

  async function postDiscussion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim()) return;
    const ok = await run(async () => {
      await api.post(`/projects/${project.id}/discussions`, {
        body: body.trim(),
        parent_id: replyTo?.id ?? null,
      });
      await refresh();
    }, replyTo ? "Reply posted." : "Discussion posted.");
    if (ok) {
      setBody("");
      setReplyTo(null);
    }
  }

  async function deleteDiscussion(id: string) {
    if (!window.confirm("Delete this post?")) return;
    await run(async () => {
      await api.delete(`/discussions/${id}`);
      await refresh();
    }, "Post deleted.");
  }

  async function postFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (feedback.trim().length < 3) return;
    const ok = await run(async () => {
      await api.post(`/projects/${project.id}/feedback`, {
        comment: feedback.trim(),
        feedback_type: feedbackType,
        stage_number: project.current_stage,
      });
      await refresh();
    }, "Feedback recorded.");
    if (ok) setFeedback("");
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
      <Card className="p-5">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <MessagesSquare className="h-4 w-4 text-emerald-600" /> Team discussion
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Project members, supervisors, mentors and reviewers can discuss progress, decisions and blockers.
        </p>

        {replyTo ? (
          <div className="mt-4 flex items-start justify-between gap-2 rounded-lg border border-navy-200 bg-navy-50 px-3 py-2 text-xs text-navy-900">
            <span className="min-w-0">
              <span className="font-semibold">Replying to {replyTo.author?.full_name ?? "post"}:</span>{" "}
              <span className="line-clamp-1">{replyTo.body}</span>
            </span>
            <button type="button" className="font-semibold underline" onClick={() => setReplyTo(null)}>
              Cancel
            </button>
          </div>
        ) : null}

        {project.viewer.is_member || project.viewer.is_supervisor || project.viewer.is_mentor || project.viewer.can_review ? (
          <form onSubmit={postDiscussion} className="mt-4 space-y-3">
            <Textarea
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Share an update, question or decision with the project team…"
              required
            />
            <Button type="submit" loading={busy} disabled={!body.trim()}>
              <Send className="h-4 w-4" /> {replyTo ? "Post reply" : "Post discussion"}
            </Button>
          </form>
        ) : (
          <Alert tone="info" className="mt-4">
            You have read-only access to this discussion.
          </Alert>
        )}

        <div className="mt-6 space-y-4">
          {discussionsQuery.isLoading ? (
            <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>
          ) : discussionsQuery.isError ? (
            <Alert tone="danger">{errorMessage(discussionsQuery.error)}</Alert>
          ) : roots.length === 0 ? (
            <EmptyState title="No discussions yet" description="Start the conversation with your team." className="py-8" />
          ) : (
            roots.map((d) => (
              <DiscussionNode
                key={d.id}
                discussion={d}
                childrenOf={childrenOf}
                currentUserId={user?.id ?? null}
                onReply={() => setReplyTo(d)}
                onDelete={deleteDiscussion}
              />
            ))
          )}
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <MessageCircle className="h-4 w-4 text-emerald-600" /> Feedback &amp; corrections
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Structured feedback from supervisors, mentors and team members. Every entry is attributed and timestamped.
        </p>

        <form onSubmit={postFeedback} className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <Field label="Feedback type">
            <Select value={feedbackType} onChange={(e) => setFeedbackType(e.target.value)}>
              {FEEDBACK_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Comment" required>
            <Textarea
              rows={3}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="Provide specific, actionable feedback…"
              required
              minLength={3}
            />
          </Field>
          <Button type="submit" loading={busy} disabled={feedback.trim().length < 3}>
            <Send className="h-4 w-4" /> Add feedback
          </Button>
        </form>

        <div className="mt-5 space-y-3">
          {feedbackQuery.isLoading ? (
            <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-20" />)}</div>
          ) : feedbackQuery.isError ? (
            <Alert tone="danger">{errorMessage(feedbackQuery.error)}</Alert>
          ) : feedbackItems.length === 0 ? (
            <p className="text-sm text-slate-500">No feedback has been recorded yet.</p>
          ) : (
            feedbackItems.map((f) => (
              <div key={f.id} className="rounded-xl border border-slate-200 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-800">{f.author?.full_name ?? "Unknown"}</span>
                  <Badge tone={statusTone(f.feedback_type)}>{statusLabel(f.feedback_type)}</Badge>
                </div>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-700">{f.comment}</p>
                <div className="mt-2 text-[11px] text-slate-400">
                  {formatDateTime(f.created_at)}
                  {f.stage_number ? ` · Stage ${f.stage_number}` : ""}
                  {f.author_role ? ` · ${statusLabel(f.author_role)}` : ""}
                </div>
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}

function DiscussionNode({
  discussion,
  childrenOf,
  currentUserId,
  onReply,
  onDelete,
  depth = 0,
}: {
  discussion: Discussion;
  childrenOf: (id: string) => Discussion[];
  currentUserId: string | null;
  onReply: (d: Discussion) => void;
  onDelete: (id: string) => void;
  depth?: number;
}) {
  const kids = childrenOf(discussion.id);
  return (
    <div className={depth > 0 ? "ml-4 border-l-2 border-slate-100 pl-4" : ""}>
      <div className="rounded-xl border border-slate-200 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-sm font-semibold text-slate-800">{discussion.author?.full_name ?? "Unknown"}</span>
            <span className="ml-2 text-[11px] text-slate-400">{formatDateTime(discussion.created_at)}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onReply(discussion)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-navy-700 hover:bg-navy-50"
            >
              <CornerDownRight className="h-3.5 w-3.5" /> Reply
            </button>
            {discussion.author?.id === currentUserId ? (
              <button
                type="button"
                aria-label="Delete post"
                onClick={() => onDelete(discussion.id)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>
        <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-700">{discussion.body}</p>
      </div>
      {kids.length > 0 ? (
        <div className="mt-3 space-y-3">
          {kids.map((k) => (
            <DiscussionNode
              key={k.id}
              discussion={k}
              childrenOf={childrenOf}
              currentUserId={currentUserId}
              onReply={onReply}
              onDelete={onDelete}
              depth={depth + 1}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
