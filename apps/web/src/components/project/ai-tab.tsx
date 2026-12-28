"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Loader2, Plus, Send, Sparkles, User as UserIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, Select, Skeleton, Textarea } from "@/components/ui";
import { useToast } from "@/components/toast";
import type { ProjectTabProps } from "@/components/project/types";
import { api, errorMessage } from "@/lib/api";
import { formatDateTime, titleCase } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { AIAgent, AIConversation, AIMessage, Assessment, ChatResponse } from "@/lib/types";

interface MessagesResponse {
  conversation: AIConversation;
  messages: AIMessage[];
}

interface AnalysisResponse extends Assessment {
  mode?: string;
  provider?: string;
  advisory_only?: boolean;
  disclaimer?: string;
}

export function AiTab({ project }: ProjectTabProps) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [agentKey, setAgentKey] = useState("");
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const agentsQuery = useQuery({
    queryKey: ["ai-agents"],
    queryFn: () => api.get<AIAgent[]>("/ai/agents"),
    retry: 0,
  });
  const conversationsQuery = useQuery({
    queryKey: ["ai-conversations", project.id],
    queryFn: () => api.get<AIConversation[]>(`/ai/conversations?project_id=${project.id}`),
    retry: 0,
  });
  const agents = useMemo(() => agentsQuery.data ?? [], [agentsQuery.data]);
  const conversations = useMemo(() => conversationsQuery.data ?? [], [conversationsQuery.data]);

  useEffect(() => {
    if (!conversationId && conversations.length > 0) setConversationId(conversations[0].id);
  }, [conversations, conversationId]);

  const messagesQuery = useQuery({
    queryKey: ["ai-messages", conversationId],
    queryFn: () => api.get<MessagesResponse>(`/ai/conversations/${conversationId}/messages`),
    enabled: Boolean(conversationId),
    retry: 0,
  });
  const messages = messagesQuery.data?.messages ?? [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const activeAgent = agents.find((a) => a.key === agentKey) ?? null;

  async function createConversation(): Promise<string | null> {
    const created = await api.post<AIConversation>("/ai/conversations", {
      project_id: project.id,
      agent_key: agentKey || null,
    });
    await queryClient.invalidateQueries({ queryKey: ["ai-conversations", project.id] });
    setConversationId(created.id);
    return created.id;
  }

  async function newConversation() {
    await run(async () => {
      await createConversation();
      setAnalysis(null);
    }, "New conversation started.");
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim();
    if (!text) return;
    await run(async () => {
      let cid = conversationId;
      if (!cid) cid = await createConversation();
      if (!cid) return;
      await api.post<ChatResponse>(`/ai/conversations/${cid}/messages`, {
        message: text,
        agent_key: agentKey || null,
      });
      setMessage("");
      await queryClient.invalidateQueries({ queryKey: ["ai-messages", cid] });
      await queryClient.invalidateQueries({ queryKey: ["ai-conversations", project.id] });
      await messagesQuery.refetch();
    });
  }

  async function runAnalysis() {
    const ok = await run(async () => {
      const res = await api.post<AnalysisResponse>(`/ai/projects/${project.id}/analyze`);
      setAnalysis(res);
      await queryClient.invalidateQueries({ queryKey: ["ai-conversations", project.id] });
      await queryClient.invalidateQueries({ queryKey: ["project-assessments", project.id] });
    }, "AI idea analysis completed.");
    if (!ok) toast.error("Analysis failed.");
  }

  return (
    <div className="space-y-4">
      <Alert tone="info" title="AI guidance is advisory only">
        AI mentors use project context and the university knowledge library. They never publish official grades or make
        academic decisions. Verify important claims and consult your supervisor.
      </Alert>

      <div className="grid gap-4 xl:grid-cols-[300px_1fr]">
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">Conversations</h3>
              <Button size="sm" variant="outline" loading={busy} onClick={newConversation}>
                <Plus className="h-3.5 w-3.5" /> New
              </Button>
            </div>
            <div className="mt-3">
              {conversationsQuery.isLoading ? (
                <div className="space-y-2">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-14" />
                  ))}
                </div>
              ) : conversations.length === 0 ? (
                <p className="text-sm text-slate-500">No conversations yet. Send a message to start one.</p>
              ) : (
                <ul className="space-y-1.5">
                  {conversations.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => setConversationId(c.id)}
                        className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                          conversationId === c.id
                            ? "border-navy-700 bg-navy-900 text-white"
                            : "border-slate-200 hover:border-navy-300 hover:bg-slate-50"
                        }`}
                      >
                        <div className="truncate text-sm font-semibold">{c.title || "Untitled conversation"}</div>
                        <div className={`mt-0.5 truncate text-[11px] ${conversationId === c.id ? "text-navy-200" : "text-slate-500"}`}>
                          {c.agent?.name ?? "AI Mentor"} · {c.message_count} messages
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-bold text-slate-900">Mentor routing</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Choose a specialist agent or let the system route your question automatically based on the current stage.
            </p>
            <div className="mt-3">
              <Field label="Preferred agent">
                <Select value={agentKey} onChange={(e) => setAgentKey(e.target.value)}>
                  <option value="">Auto-route to best mentor</option>
                  {agents.map((a) => (
                    <option key={a.key} value={a.key}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {activeAgent?.description ? <p className="mt-2 text-xs text-slate-500">{activeAgent.description}</p> : null}
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Sparkles className="h-4 w-4 text-violet-600" /> Idea analysis
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Run a structured advisory analysis of the project idea against the assessment rubric. It produces an AI
              suggestion only — never an official grade.
            </p>
            <Button className="mt-3 w-full" variant="outline" loading={busy} onClick={runAnalysis}>
              <Sparkles className="h-4 w-4" /> Analyse project idea
            </Button>
            {analysis ? (
              <div className="mt-3 space-y-2 rounded-xl border border-violet-200 bg-violet-50 p-3 text-xs text-violet-950">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="purple">AI suggestion</Badge>
                  {analysis.percentage !== null && analysis.percentage !== undefined ? (
                    <span className="font-bold">{analysis.percentage.toFixed(1)}%</span>
                  ) : null}
                  {analysis.mode ? <span className="text-violet-700">Mode: {analysis.mode}</span> : null}
                </div>
                {analysis.comments ? <p className="whitespace-pre-line leading-relaxed">{analysis.comments}</p> : null}
                {analysis.strengths ? (
                  <div>
                    <span className="font-bold">Strengths: </span>
                    {analysis.strengths}
                  </div>
                ) : null}
                {analysis.weaknesses ? (
                  <div>
                    <span className="font-bold">Weaknesses: </span>
                    {analysis.weaknesses}
                  </div>
                ) : null}
                {analysis.recommendations ? (
                  <div>
                    <span className="font-bold">Recommendations: </span>
                    {analysis.recommendations}
                  </div>
                ) : null}
                <p className="text-[11px] italic text-violet-700">{analysis.disclaimer}</p>
              </div>
            ) : null}
          </Card>
        </div>

        <Card className="flex min-h-[560px] flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy-900 text-emerald-400">
                <Bot className="h-4 w-4" />
              </span>
              <div>
                <div className="text-sm font-bold text-slate-900">AI Mentor</div>
                <div className="text-[11px] text-slate-500">Context-aware · advisory only</div>
              </div>
            </div>
            {messagesQuery.data?.conversation.agent ? (
              <Badge tone="purple">{messagesQuery.data.conversation.agent.name}</Badge>
            ) : null}
          </div>

          <div className="scrollbar-thin flex-1 space-y-4 overflow-y-auto bg-slate-50/60 px-4 py-5 sm:px-5">
            {!conversationId && messages.length === 0 ? (
              <div className="flex h-full items-center justify-center">
                <EmptyState
                  title="Ask your AI mentor anything"
                  description="Examples: How do I validate my problem statement? What evidence should I collect next? Help me prepare for the stage review."
                  className="border-0 bg-transparent"
                />
              </div>
            ) : messagesQuery.isLoading ? (
              <div className="space-y-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-20" />
                ))}
              </div>
            ) : messagesQuery.isError ? (
              <Alert tone="danger">{errorMessage(messagesQuery.error)}</Alert>
            ) : messages.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">No messages yet. Start the conversation below.</p>
            ) : (
              messages.map((m) => {
                const isUser = m.role === "user";
                return (
                  <div key={m.id} className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}>
                    {!isUser ? (
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-navy-900 text-emerald-400">
                        <Bot className="h-4 w-4" />
                      </span>
                    ) : null}
                    <div className={`max-w-[85%] ${isUser ? "order-first" : ""}`}>
                      <div
                        className={`rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm ${
                          isUser ? "bg-navy-900 text-white" : "border border-slate-200 bg-white text-slate-700"
                        }`}
                      >
                        <p className="whitespace-pre-line">{m.content}</p>
                        {!isUser && m.citations && m.citations.length > 0 ? (
                          <div className="mt-3 border-t border-slate-100 pt-2">
                            <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Sources</div>
                            <ul className="mt-1 space-y-1 text-xs text-slate-600">
                              {m.citations.map((c, i) => (
                                <li key={i}>• {c.title ?? "Library resource"}{c.excerpt ? ` — ${c.excerpt}` : ""}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                      <div className={`mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate-400 ${isUser ? "justify-end" : ""}`}>
                        <span>{formatDateTime(m.created_at)}</span>
                        {!isUser && m.agent_key ? <span>· {titleCase(m.agent_key)}</span> : null}
                        {!isUser && m.provider ? <span>· {m.provider}</span> : null}
                        {!isUser && m.model ? <span>· {m.model}</span> : null}
                      </div>
                    </div>
                    {isUser ? (
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-200 text-slate-600">
                        <UserIcon className="h-4 w-4" />
                      </span>
                    ) : null}
                  </div>
                );
              })
            )}
            {busy ? (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Mentor is thinking…
              </div>
            ) : null}
            <div ref={bottomRef} />
          </div>

          <form onSubmit={send} className="border-t border-slate-100 bg-white p-4">
            <Textarea
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Ask for guidance on your current stage, evidence, business model or presentation…"
              maxLength={6000}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  const form = e.currentTarget.form;
                  if (form && message.trim() && !busy) form.requestSubmit();
                }
              }}
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">Enter to send · Shift+Enter for a new line</span>
              <Button type="submit" loading={busy} disabled={!message.trim()}>
                <Send className="h-4 w-4" /> Send
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
