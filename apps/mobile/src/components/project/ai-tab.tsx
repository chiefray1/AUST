import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AI_TIMEOUT_MS, apiFetch, errorMessage } from '../../api/client';
import type {
  AIAgent,
  AIMessage,
  AssessmentSummary,
  ChatResponse,
  Conversation,
  ConversationMessagesResponse,
  ProjectDetail,
} from '../../api/types';
import { formatDateTime, titleCase } from '../../lib/format';
import { useToast } from '../../providers/toast-provider';
import { colors, radius, spacing, text } from '../../theme';
import { Alert, Badge, Button, Card, ErrorState, Field, Loader, SelectField, TextArea } from '../ui';

function citationLine(c: unknown): string {
  if (c && typeof c === 'object') {
    const r = c as Record<string, unknown>;
    const title = typeof r.title === 'string' && r.title ? r.title : typeof r.source === 'string' && r.source ? r.source : 'Library resource';
    const excerpt = typeof r.excerpt === 'string' && r.excerpt ? ` — ${r.excerpt}` : '';
    return `${title}${excerpt}`;
  }
  return String(c);
}

export function AiTab({ project }: { project: ProjectDetail }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [agentKey, setAgentKey] = useState('');
  const [sending, setSending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<AssessmentSummary | null>(null);

  const agentsQuery = useQuery({
    queryKey: ['ai-agents'],
    queryFn: () => apiFetch<AIAgent[]>('/ai/agents'),
    retry: 0,
  });
  const conversationsQuery = useQuery({
    queryKey: ['ai-conversations', project.id],
    queryFn: () => apiFetch<Conversation[]>('/ai/conversations', { query: { project_id: project.id } }),
    retry: 0,
  });

  const agents = useMemo(() => agentsQuery.data ?? [], [agentsQuery.data]);
  const conversations = useMemo(() => conversationsQuery.data ?? [], [conversationsQuery.data]);

  useEffect(() => {
    if (!conversationId && conversations.length > 0) {
      setConversationId(conversations[0]!.id);
    }
  }, [conversations, conversationId]);

  const messagesQuery = useQuery({
    queryKey: ['ai-messages', conversationId],
    queryFn: () => apiFetch<ConversationMessagesResponse>(`/ai/conversations/${conversationId}/messages`),
    enabled: Boolean(conversationId),
    retry: 0,
  });

  const messages: AIMessage[] = messagesQuery.data?.messages ?? [];
  const activeConversation = messagesQuery.data?.conversation ?? conversations.find((c) => c.id === conversationId) ?? null;
  const activeAgentDescription = agents.find((a) => a.key === agentKey)?.description ?? null;

  async function createConversation(): Promise<string | null> {
    setCreating(true);
    try {
      const created = await apiFetch<Conversation>('/ai/conversations', {
        method: 'POST',
        body: { project_id: project.id, agent_key: agentKey || null },
      });
      await queryClient.invalidateQueries({ queryKey: ['ai-conversations', project.id] });
      setConversationId(created.id);
      setAnalysis(null);
      return created.id;
    } catch (err) {
      toast.error(errorMessage(err));
      return null;
    } finally {
      setCreating(false);
    }
  }

  async function newConversation() {
    if (creating || sending) return;
    const cid = await createConversation();
    if (cid) toast.success('New conversation started.');
  }

  async function sendMessage() {
    const trimmed = message.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      let cid = conversationId;
      if (!cid) cid = await createConversation();
      if (!cid) return;
      const res = await apiFetch<ChatResponse>(`/ai/conversations/${cid}/messages`, {
        method: 'POST',
        body: { message: trimmed, agent_key: agentKey || null },
        timeoutMs: AI_TIMEOUT_MS,
      });
      setMessage('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ai-messages', cid] }),
        queryClient.invalidateQueries({ queryKey: ['ai-conversations', project.id] }),
        queryClient.invalidateQueries({ queryKey: ['ai-usage'] }),
      ]);
      await messagesQuery.refetch();
      if (res.status === 'fallback') {
        toast.info(
          res.fallback_reason
            ? `Local fallback guidance used: ${res.fallback_reason}`
            : 'Local fallback guidance used because the external AI provider is unavailable.',
        );
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  async function runAnalysis() {
    if (analyzing) return;
    setAnalyzing(true);
    try {
      const res = await apiFetch<AssessmentSummary>(`/ai/projects/${project.id}/analyze`, { method: 'POST', timeoutMs: AI_TIMEOUT_MS });
      setAnalysis(res);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ai-conversations', project.id] }),
        queryClient.invalidateQueries({ queryKey: ['ai-messages'] }),
      ]);
      toast.success('AI idea analysis completed. It is advisory only.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setAnalyzing(false);
    }
  }

  const agentOptions = [
    { value: '', label: 'Auto-route to best mentor', description: 'The system chooses a specialist based on your current stage.' },
    ...agents.map((a) => ({ value: a.key, label: a.name, description: a.description ?? undefined })),
  ];

  return (
    <View>
      <Alert tone="info" title="AI guidance is advisory only">
        AI mentors use project context and the university knowledge library. They never publish official grades or make
        academic decisions. Verify important claims and consult your supervisor.
      </Alert>

      <Card style={{ marginTop: spacing.md }}>
        <Text style={styles.cardTitle}>Mentor routing</Text>
        <Text style={[text.small, { marginTop: 2 }]}>
          Choose a specialist agent or let the system route your question automatically based on the current stage.
        </Text>
        <View style={{ marginTop: spacing.sm }}>
          <SelectField
            label="Preferred agent"
            value={agentKey}
            onChange={setAgentKey}
            options={agentOptions}
            placeholder="Auto-route to best mentor"
            modalTitle="Select an AI mentor"
          />
        </View>
        {activeAgentDescription ? <Text style={[text.small, { marginTop: -4 }]}>{activeAgentDescription}</Text> : null}
        {agentsQuery.isError ? (
          <Text style={[text.small, { color: colors.danger }]}>{errorMessage(agentsQuery.error)}</Text>
        ) : null}
      </Card>

      <Card style={{ marginTop: spacing.md }}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Conversations</Text>
            <Text style={[text.small, { marginTop: 2 }]}>
              {conversations.length === 0 ? 'No conversations yet.' : `${conversations.length} conversation${conversations.length === 1 ? '' : 's'} on this project`}
            </Text>
          </View>
          <Button
            title={creating ? 'Starting…' : 'New chat'}
            icon="add"
            variant="outline"
            size="sm"
            loading={creating}
            disabled={sending || creating}
            onPress={newConversation}
          />
        </View>
        {conversationsQuery.isLoading ? (
          <Loader style={{ paddingVertical: spacing.md }} />
        ) : conversationsQuery.isError ? (
          <Text style={[text.small, { color: colors.danger, marginTop: spacing.sm }]}>{errorMessage(conversationsQuery.error)}</Text>
        ) : conversations.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.convStrip}>
            {conversations.map((c) => {
              const active = c.id === conversationId;
              return (
                <Pressable
                  key={c.id}
                  onPress={() => setConversationId(c.id)}
                  style={[styles.convPill, active && styles.convPillActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Text style={[styles.convTitle, active && { color: colors.white }]} numberOfLines={1}>
                    {c.title || 'Untitled conversation'}
                  </Text>
                  <Text style={[styles.convSub, active && { color: '#BFD3EC' }]} numberOfLines={1}>
                    {c.agent?.name ?? 'AI Mentor'} · {c.message_count ?? 0} message{(c.message_count ?? 0) === 1 ? '' : 's'}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
      </Card>

      <Card style={{ marginTop: spacing.md, padding: 0 }} padded={false}>
        <View style={styles.chatHeader}>
          <View style={styles.botAvatar}>
            <Ionicons name="sparkles" size={15} color={colors.emeraldLight} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>AI Mentor</Text>
            <Text style={[text.small, { marginTop: 1 }]}>Context-aware · advisory only</Text>
          </View>
          {activeConversation?.agent ? <Badge label={activeConversation.agent.name} tone="purple" /> : null}
        </View>

        <View style={styles.messagesArea}>
          {!conversationId ? (
            <View style={styles.emptyChat}>
              <Ionicons name="chatbubbles-outline" size={28} color={colors.navyMid} />
              <Text style={styles.emptyTitle}>Ask your AI mentor anything</Text>
              <Text style={styles.emptyText}>
                Examples: How do I validate my problem statement? What evidence should I collect next? Help me prepare for the
                stage review.
              </Text>
            </View>
          ) : messagesQuery.isLoading ? (
            <Loader label="Loading conversation…" />
          ) : messagesQuery.isError ? (
            <ErrorState message={errorMessage(messagesQuery.error)} onRetry={() => messagesQuery.refetch()} />
          ) : messages.length === 0 ? (
            <Text style={[text.small, { textAlign: 'center', paddingVertical: spacing.xl }]}>
              No messages yet. Start the conversation below.
            </Text>
          ) : (
            <View style={{ gap: spacing.md }}>
              {messages.map((m) => {
                const isUser = m.role === 'user';
                const citations = Array.isArray(m.citations) ? m.citations : [];
                return (
                  <View key={m.id} style={[styles.messageRow, isUser && { justifyContent: 'flex-end' }]}>
                    {!isUser ? (
                      <View style={styles.botAvatarSmall}>
                        <Ionicons name="sparkles" size={13} color={colors.emeraldLight} />
                      </View>
                    ) : null}
                    <View style={{ maxWidth: '86%', alignItems: isUser ? 'flex-end' : 'flex-start' }}>
                      <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleAssistant]}>
                        <Text style={[styles.bubbleText, isUser && { color: colors.white }]}>{m.content}</Text>
                        {!isUser && citations.length > 0 ? (
                          <View style={styles.citations}>
                            <Text style={styles.citationHeader}>Sources</Text>
                            {citations.map((c, i) => (
                              <Text key={i} style={styles.citationItem}>
                                • {citationLine(c)}
                              </Text>
                            ))}
                          </View>
                        ) : null}
                      </View>
                      <Text style={[styles.messageMeta, isUser && { textAlign: 'right' }]}>
                        {formatDateTime(m.created_at)}
                        {!isUser && m.agent_key ? ` · ${titleCase(m.agent_key)}` : ''}
                        {!isUser && m.provider ? ` · ${m.provider}` : ''}
                        {!isUser && m.model ? ` · ${m.model}` : ''}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
          {sending ? (
            <View style={styles.thinkingRow}>
              <Ionicons name="ellipsis-horizontal-circle-outline" size={16} color={colors.muted} />
              <Text style={text.small}>Mentor is thinking… this can take a few seconds.</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.composer}>
          <Field label="Your message" style={{ marginBottom: spacing.sm }}>
            <TextArea
              value={message}
              onChangeText={setMessage}
              placeholder="Ask for guidance on your current stage, evidence, business model or presentation…"
              minHeight={92}
              maxLength={6000}
              editable={!sending}
            />
          </Field>
          <Button
            title={sending ? 'Mentor is thinking…' : 'Send message'}
            icon="send-outline"
            fullWidth
            loading={sending}
            disabled={!message.trim() || sending}
            onPress={sendMessage}
          />
        </View>
      </Card>

      <Card style={{ marginTop: spacing.md }}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Idea analysis</Text>
            <Text style={[text.small, { marginTop: 2 }]}>
              Run a structured advisory analysis of the project idea against the assessment rubric. It produces an AI
              suggestion only — never an official grade.
            </Text>
          </View>
        </View>
        <Button
          title={analyzing ? 'Analysing idea…' : 'Analyse project idea'}
          icon="sparkles-outline"
          variant="outline"
          loading={analyzing}
          disabled={analyzing || sending}
          style={{ marginTop: spacing.md }}
          onPress={runAnalysis}
        />
        {analysis ? (
          <View style={styles.analysisBox}>
            <View style={styles.chipRow}>
              <Badge label="AI suggestion" tone="purple" />
              {analysis.percentage !== null && analysis.percentage !== undefined ? (
                <Text style={styles.analysisScore}>{Number(analysis.percentage).toFixed(1)}%</Text>
              ) : null}
              {analysis.mode ? <Text style={styles.analysisMode}>Mode: {analysis.mode}</Text> : null}
            </View>
            {analysis.comments ? <Text style={styles.analysisText}>{analysis.comments}</Text> : null}
            {analysis.strengths ? (
              <Text style={styles.analysisText}>
                <Text style={styles.analysisBold}>Strengths: </Text>
                {analysis.strengths}
              </Text>
            ) : null}
            {analysis.weaknesses ? (
              <Text style={styles.analysisText}>
                <Text style={styles.analysisBold}>Weaknesses: </Text>
                {analysis.weaknesses}
              </Text>
            ) : null}
            {analysis.recommendations ? (
              <Text style={styles.analysisText}>
                <Text style={styles.analysisBold}>Recommendations: </Text>
                {analysis.recommendations}
              </Text>
            ) : null}
            <Text style={styles.analysisDisclaimer}>
              {analysis.disclaimer ??
                'AI analysis is advisory only. It is never an official grade and requires human academic judgement.'}
            </Text>
          </View>
        ) : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  cardTitle: { fontSize: 15.5, fontWeight: '800', color: colors.ink },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  convStrip: { gap: 8, paddingTop: spacing.md, paddingRight: spacing.lg },
  convPill: {
    maxWidth: 200,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  convPillActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  convTitle: { fontSize: 12.5, fontWeight: '700', color: colors.ink },
  convSub: { fontSize: 10.5, color: colors.muted, marginTop: 2 },
  chatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  botAvatar: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  botAvatarSmall: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  messagesArea: { padding: spacing.md, minHeight: 200, backgroundColor: colors.inputBg },
  emptyChat: { alignItems: 'center', paddingVertical: spacing.xl, paddingHorizontal: spacing.md },
  emptyTitle: { fontSize: 14.5, fontWeight: '800', color: colors.ink, marginTop: spacing.sm, textAlign: 'center' },
  emptyText: { fontSize: 12.5, lineHeight: 18, color: colors.muted, marginTop: 5, textAlign: 'center' },
  messageRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 7 },
  bubble: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10 },
  bubbleUser: { backgroundColor: colors.navy, borderBottomRightRadius: 5 },
  bubbleAssistant: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 5 },
  bubbleText: { fontSize: 14, lineHeight: 20.5, color: colors.text },
  messageMeta: { fontSize: 10, color: colors.faint, marginTop: 3 },
  citations: { marginTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 6 },
  citationHeader: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', color: colors.faint, marginBottom: 3 },
  citationItem: { fontSize: 11.5, lineHeight: 16, color: colors.muted },
  thinkingRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.md },
  composer: {
    padding: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    backgroundColor: colors.card,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  analysisBox: {
    marginTop: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    backgroundColor: colors.purpleSoft,
    padding: spacing.md,
    gap: 6,
  },
  analysisScore: { fontSize: 13, fontWeight: '800', color: colors.purple },
  analysisMode: { fontSize: 11.5, color: colors.purple },
  analysisText: { fontSize: 12.5, lineHeight: 18.5, color: colors.ink },
  analysisBold: { fontWeight: '800' },
  analysisDisclaimer: { fontSize: 11, lineHeight: 15.5, fontStyle: 'italic', color: colors.purple, marginTop: 2 },
});
