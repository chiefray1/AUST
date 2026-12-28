"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookMarked,
  BookOpen,
  Bot,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  Database,
  FileClock,
  FolderKanban,
  GraduationCap,
  HeartPulse,
  Layers,
  Lightbulb,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Scale,
  ScrollText,
  Settings2,
  ShieldCheck,
  Trash2,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";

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
  Progress,
  Select,
  Skeleton,
  StatCard,
  Tabs,
  Textarea,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, errorMessage, queryString } from "@/lib/api";
import { hasAnyPerm, hasPerm, useAuthStore } from "@/lib/auth-store";
import {
  formatDateTime,
  formatMoney,
  formatNumber,
  relativeTime,
  statusLabel,
  statusTone,
  titleCase,
  truncate,
  type Tone,
} from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import { useAction } from "@/lib/use-action";
import type { AdminOverview, AIAgent, AIProvider, AIUsageSummary, AuditLog, Paginated, SystemSetting } from "@/lib/types";

type Tab = "overview" | "health" | "settings" | "agents" | "providers" | "stages" | "audit" | "jobs" | "usage";

interface StageTemplate {
  id: string;
  stage_number: number;
  name: string;
  description: string | null;
  learning_objectives: string[];
  completion_criteria: string[];
  is_active: boolean;
}

interface AdminJob {
  id: string;
  job_type: string;
  status: string;
  attempts: number;
  max_attempts: number;
  error: string | null;
  created_at: string | null;
  started_at: string | null;
  finished_at: string | null;
}

interface HealthResponse {
  status: string;
  environment: string;
  time: string;
  database: { dialect: string; users: number; projects: number };
  jobs: { counts: Record<string, number>; recent_failures: { id: string; type: string; error: string | null }[] };
  storage: { backend: string };
  rate_limit: { enabled: boolean; redis_configured: boolean };
  integrations: Record<string, Record<string, unknown>>;
  ai_usage_30d: AIUsageSummary;
}

interface AgentFull extends AIAgent {
  system_prompt?: string;
  temperature?: number | null;
  keywords?: string[];
  is_active?: boolean;
}

// --------------------------------------------------------------------------- command centre
function QueueRow({
  href,
  title,
  meta,
  badge,
  tone = "neutral",
}: {
  href: string;
  title: string;
  meta: string;
  badge?: string;
  tone?: Tone;
}) {
  return (
    <Link href={href} className="flex items-start justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-slate-50">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-slate-800">{title}</span>
        <span className="mt-0.5 block truncate text-[11px] text-slate-500">{meta}</span>
      </span>
      {badge ? (
        <Badge tone={tone} className="shrink-0">
          {badge}
        </Badge>
      ) : null}
    </Link>
  );
}

function QueueCard({
  title,
  icon,
  count,
  href,
  empty,
  children,
}: {
  title: string;
  icon: ReactNode;
  count: number;
  href: string;
  empty: string;
  children: ReactNode;
}) {
  return (
    <Card className="flex flex-col overflow-hidden p-0">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-navy-600">{icon}</span>
          <span className="truncate text-sm font-bold text-slate-900">{title}</span>
          <Badge tone={count > 0 ? "warn" : "neutral"}>{count}</Badge>
        </div>
        <Link
          href={href}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-navy-700 hover:text-navy-900"
        >
          Open <ArrowRight className="h-3 w-3" />
        </Link>
      </div>
      <div className="flex-1 divide-y divide-slate-100">
        {count === 0 ? <div className="px-4 py-5 text-xs text-slate-500">{empty}</div> : children}
      </div>
    </Card>
  );
}

interface ModuleLink {
  href?: string;
  onClick?: () => void;
  title: string;
  description: string;
  icon: ReactNode;
  metric?: string;
}

function ModuleCard({ item }: { item: ModuleLink }) {
  const body = (
    <>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-navy-50 text-navy-700">{item.icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-slate-900 group-hover:text-navy-800">{item.title}</span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300 group-hover:text-navy-600" />
        </span>
        <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">{item.description}</span>
        {item.metric ? (
          <span className="mt-1.5 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
            {item.metric}
          </span>
        ) : null}
      </span>
    </>
  );
  const className =
    "group flex w-full items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-navy-300 hover:shadow-sm";
  if (item.href) {
    return (
      <Link href={item.href} className={className}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" onClick={item.onClick} className={className}>
      {body}
    </button>
  );
}

function OverviewTab({ onOpenTab }: { onOpenTab: (tab: Tab) => void }) {
  const query = useQuery({
    queryKey: ["admin", "overview"],
    queryFn: () => api.get<AdminOverview>("/admin/overview"),
    retry: 0,
    refetchInterval: 60_000,
  });

  if (query.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-52" />
          ))}
        </div>
      </div>
    );
  }
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  const data = query.data;
  if (!data) return null;

  const { kpis, queues, capabilities: caps, current_term: term, viewer } = data;
  const approvals = kpis.stages_pending + kpis.assessments_pending + kpis.grades_draft + kpis.grades_approved;
  const oversight =
    kpis.appeals_open + kpis.incubation_open + kpis.funding_open + kpis.startups_pending_verification + kpis.projects_at_risk;

  const modules: ModuleLink[] = [];
  if (caps.users) {
    modules.push({
      href: "/app/admin/users",
      title: "Users & roles",
      description: "Create accounts, assign role-based permissions, import CSV rosters and reset passwords.",
      icon: <Users className="h-4 w-4" />,
      metric: `${formatNumber(kpis.users_total)} accounts · ${formatNumber(kpis.users_active)} active`,
    });
  }
  if (caps.org) {
    modules.push({
      href: "/app/admin/university?tab=sessions",
      title: "University setup",
      description: "Faculties, departments, programmes, sessions, semesters and project categories.",
      icon: <Building2 className="h-4 w-4" />,
      metric:
        term.semester_locked === null || term.semester_locked === undefined
          ? "No current semester"
          : term.semester_locked
            ? "Current semester locked"
            : "Current semester open",
    });
  }
  if (caps.rubrics) {
    modules.push({
      href: "/app/admin/curriculum",
      title: "Rubrics & grading scale",
      description: "Manage assessment rubric criteria, weights and the letter-grade scale.",
      icon: <GraduationCap className="h-4 w-4" />,
    });
  }
  if (caps.ideas_review) {
    modules.push({
      href: "/app/ideas?tab=review",
      title: "Ideas review",
      description: "Review submitted student ideas. Confidential ideas stay visible only to authorised staff.",
      icon: <Lightbulb className="h-4 w-4" />,
      metric: `${kpis.ideas_pending} pending`,
    });
  }
  if (caps.projects) {
    modules.push({
      href: "/app/projects",
      title: "Projects & stages",
      description: "Monitor the ten-stage journey, assignments, milestones and at-risk projects.",
      icon: <FolderKanban className="h-4 w-4" />,
      metric: `${kpis.projects_active} active · ${kpis.projects_at_risk} at risk`,
    });
  }
  if (caps.grades) {
    modules.push({
      href: "/app/grades?tab=grades",
      title: "Grades & moderation",
      description: "Compute grades from approved assessments, approve, publish and moderate marks.",
      icon: <ClipboardCheck className="h-4 w-4" />,
      metric: `${kpis.grades_draft + kpis.grades_approved} awaiting action`,
    });
  }
  if (caps.appeals) {
    modules.push({
      href: "/app/grades?tab=appeals",
      title: "Grade appeals",
      description: "Review and resolve student grade appeals with a recorded decision.",
      icon: <Scale className="h-4 w-4" />,
      metric: `${kpis.appeals_open} open`,
    });
  }
  if (caps.incubation) {
    modules.push({
      href: "/app/incubation?tab=applications",
      title: "Incubation pipeline",
      description: "Assess readiness, recommend applications and record incubation decisions.",
      icon: <Rocket className="h-4 w-4" />,
      metric: `${kpis.incubation_open} open · ${kpis.incubation_awaiting_decision} awaiting decision`,
    });
  }
  if (caps.funding) {
    modules.push({
      href: "/app/incubation?tab=funding",
      title: "Funding & opportunities",
      description: "Publish funding opportunities and decide student funding applications.",
      icon: <Wallet className="h-4 w-4" />,
      metric: `${kpis.funding_open} pending`,
    });
  }
  if (caps.startups) {
    modules.push({
      href: "/app/projects",
      title: "Startup verification",
      description: "Verify registration evidence from each project's Venture & Incubation tab.",
      icon: <ShieldCheck className="h-4 w-4" />,
      metric: `${kpis.startups_pending_verification} pending · ${kpis.startups_verified} verified`,
    });
  }
  if (caps.library) {
    modules.push({
      href: "/app/library",
      title: "Knowledge library",
      description: caps.library_manage
        ? "Publish and curate research papers, templates and learning resources."
        : "Browse research and learning resources.",
      icon: <BookOpen className="h-4 w-4" />,
      metric: `${kpis.library_published} published${caps.library_manage ? ` · ${kpis.library_drafts} drafts` : ""}`,
    });
  }
  if (caps.passport) {
    modules.push({
      href: "/app/passport",
      title: "Innovation passports",
      description: "Issue verified entries, certificates and awards; verify university credentials.",
      icon: <BookMarked className="h-4 w-4" />,
    });
  }
  if (caps.analytics) {
    modules.push({
      href: "/app/analytics",
      title: "Analytics & exports",
      description: "University and departmental insights, supervisor activity and downloadable reports.",
      icon: <BarChart3 className="h-4 w-4" />,
    });
  }

  const platformModules: ModuleLink[] = [
    {
      onClick: () => onOpenTab("settings"),
      title: "System settings",
      description: "Registration, MFA, stage duration, incubation threshold and AI defaults.",
      icon: <Settings2 className="h-4 w-4" />,
    },
    {
      onClick: () => onOpenTab("agents"),
      title: "AI agents",
      description: "Configure advisory mentor agents, prompts, keywords and stage routing.",
      icon: <Bot className="h-4 w-4" />,
    },
    {
      onClick: () => onOpenTab("providers"),
      title: "AI providers",
      description: "Default provider, models, credentials, budgets and fallbacks.",
      icon: <Cpu className="h-4 w-4" />,
    },
    {
      onClick: () => onOpenTab("stages"),
      title: "Stage templates",
      description: "Edit the DB-driven ten-stage journey objectives and criteria.",
      icon: <Layers className="h-4 w-4" />,
    },
    {
      onClick: () => onOpenTab("audit"),
      title: "Audit log",
      description: "Search significant actions with actor, entity, metadata and IP details.",
      icon: <ScrollText className="h-4 w-4" />,
    },
    {
      onClick: () => onOpenTab("jobs"),
      title: "Background jobs",
      description: "Inspect queued, running, completed and failed background jobs.",
      icon: <FileClock className="h-4 w-4" />,
    },
    {
      onClick: () => onOpenTab("usage"),
      title: "AI usage",
      description: "Token consumption and estimated cost by feature, provider and day.",
      icon: <Activity className="h-4 w-4" />,
    },
    {
      onClick: () => onOpenTab("health"),
      title: "Health & integrations",
      description: "Service status, storage, rate limits and honest integration configuration state.",
      icon: <HeartPulse className="h-4 w-4" />,
    },
  ].filter((item) => {
    const key = item.title;
    if (key === "System settings" || key === "Stage templates") return caps.settings;
    if (key === "AI agents" || key === "AI providers") return caps.ai_configure;
    if (key === "Audit log") return caps.audit;
    if (key === "Background jobs" || key === "Health & integrations") return caps.health;
    if (key === "AI usage") return caps.health || caps.ai_configure;
    return false;
  });

  return (
    <div className="space-y-6">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={viewer.is_super_admin ? "purple" : "info"}>
                {viewer.role_label ?? titleCase(viewer.role)}
              </Badge>
              {term.session ? (
                <span className="text-xs font-semibold text-slate-600">
                  {term.session}
                  {term.semester ? ` · ${term.semester}` : ""}
                </span>
              ) : null}
              {term.semester_locked !== null && term.semester_locked !== undefined ? (
                <Badge tone={term.semester_locked ? "warn" : "success"}>
                  {term.semester_locked ? "Semester locked" : "Semester open"}
                </Badge>
              ) : null}
            </div>
            <h2 className="mt-2 text-lg font-extrabold text-slate-900">Welcome, {viewer.full_name}</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500">
              {viewer.is_super_admin
                ? "Institution-wide oversight plus platform configuration. Queues are computed live from the database; open any module to act."
                : "Institution-wide oversight of ideas, assessments, incubation and startup verification. Platform configuration remains with the super administrator."}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right text-[11px] text-slate-400">Generated {formatDateTime(data.generated_at)}</div>
            <Button size="sm" variant="outline" onClick={() => query.refetch()}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Active users"
          value={formatNumber(kpis.users_active)}
          hint={`${formatNumber(kpis.students_total)} students · ${formatNumber(kpis.staff_total)} staff · ${formatNumber(kpis.users_total)} total`}
          icon={<Users className="h-4 w-4" />}
          tone="info"
        />
        <StatCard
          label="Live projects"
          value={formatNumber(kpis.projects_active)}
          hint={`${formatNumber(kpis.projects_incubating)} incubating · ${formatNumber(kpis.projects_at_risk)} at risk · ${formatNumber(kpis.projects_total)} total`}
          icon={<FolderKanban className="h-4 w-4" />}
          tone={kpis.projects_at_risk > 0 ? "warn" : "success"}
        />
        <StatCard
          label="Pending approvals"
          value={formatNumber(approvals)}
          hint={`${kpis.stages_pending} stages · ${kpis.assessments_pending} assessments · ${kpis.grades_draft} draft grades · ${kpis.grades_approved} to publish`}
          icon={<ClipboardCheck className="h-4 w-4" />}
          tone={approvals > 0 ? "warn" : "success"}
        />
        <StatCard
          label="Open oversight"
          value={formatNumber(oversight)}
          hint={`${kpis.appeals_open} appeals · ${kpis.incubation_open} incubation · ${kpis.funding_open} funding · ${kpis.startups_pending_verification} startups`}
          icon={<AlertTriangle className="h-4 w-4" />}
          tone={oversight > 0 ? "danger" : "success"}
        />
      </div>

      <section>
        <div className="mb-3">
          <h2 className="text-base font-extrabold text-slate-900">Oversight queues</h2>
          <p className="text-xs text-slate-500">
            Items waiting for a decision or action across the institution, oldest first. Open a queue to work through it.
          </p>
        </div>
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {(caps.ideas_review || caps.projects) && (
            <QueueCard
              title="Ideas awaiting review"
              icon={<Lightbulb className="h-4 w-4" />}
              count={queues.ideas.count}
              href="/app/ideas?tab=review&status=submitted"
              empty="No ideas are waiting for review."
            >
              {queues.ideas.items.map((i) => (
                <QueueRow
                  key={i.id}
                  href={`/app/ideas?tab=review&status=${encodeURIComponent(i.status)}`}
                  title={i.title}
                  meta={`${i.category ?? "Uncategorised"} · ${i.submitted_by?.full_name ?? "Unknown"} · ${formatDateTime(i.submitted_at)}`}
                  badge={statusLabel(i.status)}
                  tone={statusTone(i.status)}
                />
              ))}
            </QueueCard>
          )}
          {(caps.projects || caps.ideas_review) && (
            <QueueCard
              title="Stages awaiting approval"
              icon={<CheckCircle2 className="h-4 w-4" />}
              count={queues.stages.count}
              href="/app/projects"
              empty="No stage submissions are awaiting approval."
            >
              {queues.stages.items.map((i) => (
                <QueueRow
                  key={i.id}
                  href={`/app/projects/${i.project_id}`}
                  title={`${i.project_code} · ${i.project_title}`}
                  meta={`Stage ${i.stage_number}: ${i.stage_name} · ${i.owner?.full_name ?? "No owner"} · ${formatDateTime(i.submitted_at ?? i.due_date)}`}
                  badge="Submitted"
                  tone="info"
                />
              ))}
            </QueueCard>
          )}
          {caps.grades && (
            <QueueCard
              title="Assessments awaiting approval"
              icon={<ClipboardCheck className="h-4 w-4" />}
              count={queues.assessments.count}
              href="/app/grades?tab=grades"
              empty="No assessor submissions are waiting for approval."
            >
              {queues.assessments.items.map((i) => (
                <QueueRow
                  key={i.id}
                  href={`/app/projects/${i.project_id}?tab=assessments`}
                  title={`${i.project_code} · ${i.project_title}`}
                  meta={`Stage ${i.stage_number} · ${i.assessor?.full_name ?? titleCase(i.assessor_type)} · ${i.percentage != null ? `${i.percentage.toFixed(1)}%` : "Awaiting score"}`}
                  badge={statusLabel(i.status)}
                  tone={statusTone(i.status)}
                />
              ))}
            </QueueCard>
          )}
          {caps.grades && (
            <QueueCard
              title="Grades awaiting action"
              icon={<GraduationCap className="h-4 w-4" />}
              count={queues.grades.count}
              href="/app/grades?tab=grades"
              empty="No draft or approved grades are waiting."
            >
              {queues.grades.items.map((i) => (
                <QueueRow
                  key={i.id}
                  href="/app/grades?tab=grades"
                  title={`${i.student?.full_name ?? "Student"} · ${i.project_title}`}
                  meta={`${i.project_code} · ${i.percentage != null ? `${i.percentage.toFixed(1)}%` : "No mark"}${i.letter_grade ? ` (${i.letter_grade})` : ""}${i.completeness != null ? ` · ${Math.round(i.completeness)}% complete` : ""}`}
                  badge={statusLabel(i.status)}
                  tone={statusTone(i.status)}
                />
              ))}
            </QueueCard>
          )}
          {caps.appeals && (
            <QueueCard
              title="Open grade appeals"
              icon={<Scale className="h-4 w-4" />}
              count={queues.appeals.count}
              href="/app/grades?tab=appeals"
              empty="No student appeals are open."
            >
              {queues.appeals.items.map((i) => (
                <QueueRow
                  key={i.id}
                  href="/app/grades?tab=appeals"
                  title={`${i.student?.full_name ?? "Student"} · ${i.project_title}`}
                  meta={`${i.project_code} · ${truncate(i.reason, 90)} · ${relativeTime(i.created_at)}`}
                  badge={statusLabel(i.status)}
                  tone={statusTone(i.status)}
                />
              ))}
            </QueueCard>
          )}
          {caps.incubation && (
            <QueueCard
              title="Incubation applications"
              icon={<Rocket className="h-4 w-4" />}
              count={queues.incubation.count}
              href="/app/incubation?tab=applications"
              empty="No incubation applications are open."
            >
              {queues.incubation.items.map((i) => (
                <QueueRow
                  key={i.id}
                  href="/app/incubation?tab=applications"
                  title={`${i.project_code} · ${i.project_title}`}
                  meta={`${i.submitted_by?.full_name ?? "Unknown"}${i.readiness_score != null ? ` · readiness ${i.readiness_score.toFixed(0)}%` : ""}${i.cohort ? ` · ${i.cohort}` : ""} · ${formatDateTime(i.updated_at)}`}
                  badge={statusLabel(i.status)}
                  tone={statusTone(i.status)}
                />
              ))}
            </QueueCard>
          )}
          {caps.funding && (
            <QueueCard
              title="Funding applications"
              icon={<Wallet className="h-4 w-4" />}
              count={queues.funding.count}
              href="/app/incubation?tab=funding"
              empty="No funding applications are awaiting a decision."
            >
              {queues.funding.items.map((i) => (
                <QueueRow
                  key={i.id}
                  href="/app/incubation?tab=funding"
                  title={i.opportunity_title}
                  meta={`${i.project_code} · ${formatMoney(i.amount_requested, i.currency)} · ${i.submitted_by?.full_name ?? "Unknown"} · ${relativeTime(i.created_at)}`}
                  badge={statusLabel(i.status)}
                  tone={statusTone(i.status)}
                />
              ))}
            </QueueCard>
          )}
          {caps.startups && (
            <QueueCard
              title="Startup verification"
              icon={<ShieldCheck className="h-4 w-4" />}
              count={queues.startups.count}
              href="/app/projects?incubation_status=incubating"
              empty="No startup registrations are awaiting verification."
            >
              {queues.startups.items.map((i) => (
                <QueueRow
                  key={i.id}
                  href={`/app/projects/${i.project_id}?tab=venture`}
                  title={i.startup_name}
                  meta={`${i.project_code} · ${titleCase(i.registration_status)} · evidence ${i.evidence_attached ? "attached" : "missing"} · stage ${titleCase(i.stage)}`}
                  badge="Needs verification"
                  tone="warn"
                />
              ))}
            </QueueCard>
          )}
          {caps.projects && (
            <QueueCard
              title="At-risk projects"
              icon={<AlertTriangle className="h-4 w-4" />}
              count={queues.at_risk_projects.count}
              href="/app/projects?status=active"
              empty="No active projects have overdue stages or milestones."
            >
              {queues.at_risk_projects.items.map((i) => (
                <QueueRow
                  key={i.project_id}
                  href={`/app/projects/${i.project_id}`}
                  title={`${i.project_code} · ${i.title}`}
                  meta={[
                    i.overdue_stages ? `${i.overdue_stages} overdue stage${i.overdue_stages > 1 ? "s" : ""}` : null,
                    i.overdue_milestones ? `${i.overdue_milestones} overdue milestone${i.overdue_milestones > 1 ? "s" : ""}` : null,
                    i.earliest_due_at ? `oldest due ${formatDateTime(i.earliest_due_at)}` : null,
                    i.owner?.full_name,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  badge="At risk"
                  tone="danger"
                />
              ))}
            </QueueCard>
          )}
        </div>
      </section>

      <section>
        <div className="mb-3">
          <h2 className="text-base font-extrabold text-slate-900">Manage the system</h2>
          <p className="text-xs text-slate-500">Every module your role can access, with live workload indicators.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {modules.map((item) => (
            <ModuleCard key={item.title} item={item} />
          ))}
        </div>
      </section>

      {platformModules.length > 0 ? (
        <section>
          <div className="mb-3">
            <h2 className="text-base font-extrabold text-slate-900">Platform administration</h2>
            <p className="text-xs text-slate-500">Super administrator configuration and operations, kept separate from academic oversight.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {platformModules.map((item) => (
              <ModuleCard key={item.title} item={item} />
            ))}
          </div>
        </section>
      ) : null}

      {caps.audit ? (
        <Card className="overflow-hidden p-0">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ScrollText className="h-4 w-4 text-navy-600" /> Recent activity
            </div>
            <button
              type="button"
              onClick={() => onOpenTab("audit")}
              className="inline-flex items-center gap-1 text-xs font-semibold text-navy-700 hover:text-navy-900"
            >
              Open audit log <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          {data.recent_activity.length === 0 ? (
            <div className="px-4 py-5 text-xs text-slate-500">No audited actions yet.</div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.recent_activity.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800">{a.action.replace(/\./g, " · ").replace(/_/g, " ")}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {a.actor?.full_name ?? "System"}
                      {a.actor_role ? ` (${titleCase(a.actor_role)})` : ""}
                      {a.entity_type ? ` · ${titleCase(a.entity_type)}` : ""}
                    </div>
                  </div>
                  <div className="shrink-0 text-[11px] text-slate-400">{formatDateTime(a.created_at)}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}
    </div>
  );
}

function HealthTab() {
  const query = useQuery({
    queryKey: ["admin", "health"],
    queryFn: () => api.get<HealthResponse>("/admin/health"),
    retry: 0,
  });

  if (query.isLoading) {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-40" />
        ))}
      </div>
    );
  }
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  const h = query.data;
  if (!h) return null;
  const usage = h.ai_usage_30d;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Service status <HeartPulse className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <Badge tone={h.status === "ok" ? "success" : "danger"}>{h.status === "ok" ? "Healthy" : h.status}</Badge>
            <span className="text-xs text-slate-500">{titleCase(h.environment)}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-400">{formatDateTime(h.time)}</div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Database <Database className="h-4 w-4 text-navy-600" />
          </div>
          <div className="mt-2 text-lg font-extrabold text-navy-900">{titleCase(h.database.dialect)}</div>
          <div className="text-xs text-slate-500">
            {formatNumber(h.database.users)} users · {formatNumber(h.database.projects)} projects
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Storage & rate limiting <Layers className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-sm font-bold text-slate-800">Storage: {titleCase(h.storage.backend)}</div>
          <div className="text-xs text-slate-500">
            Rate limit {h.rate_limit.enabled ? "enabled" : "disabled"} · Redis {h.rate_limit.redis_configured ? "configured" : "not configured"}
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-slate-500">
            AI usage (30 days) <Activity className="h-4 w-4 text-violet-600" />
          </div>
          <div className="mt-2 text-lg font-extrabold text-navy-900">{formatNumber(usage.total_tokens)} tokens</div>
          <div className="text-xs text-slate-500">
            {formatNumber(usage.total_calls)} calls · est. ${usage.total_cost_estimate.toFixed(2)}
          </div>
          <Progress
            value={usage.institution_monthly_budget ? (usage.total_tokens / usage.institution_monthly_budget) * 100 : 0}
            className="mt-2 h-1.5"
          />
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Cpu className="h-4 w-4 text-emerald-600" /> Integrations
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Status reflects environment configuration only. Real external services are never claimed unless credentials are configured.
          </p>
          <div className="mt-4 space-y-2">
            {Object.entries(h.integrations).map(([key, info]) => {
              const configured = Boolean(info.configured);
              return (
                <div key={key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  <span className="font-semibold text-slate-700">{titleCase(key)}</span>
                  <div className="flex flex-wrap items-center gap-2 text-slate-500">
                    {Object.entries(info)
                      .filter(([k]) => k !== "configured")
                      .map(([k, v]) => (
                        <span key={k} className={typeof v === "boolean" ? "" : "font-mono"}>
                          {titleCase(k)}: {typeof v === "boolean" ? (v ? "yes" : "no") : String(v)}
                        </span>
                      ))}
                    <Badge tone={configured ? "success" : "neutral"}>{configured ? "Configured" : "Not configured"}</Badge>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <FileClock className="h-4 w-4 text-emerald-600" /> Background jobs
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {Object.entries(h.jobs.counts).length === 0 ? (
              <span className="text-xs text-slate-500">No jobs recorded yet.</span>
            ) : (
              Object.entries(h.jobs.counts).map(([status, count]) => (
                <Badge key={status} tone={statusTone(status)}>
                  {statusLabel(status)}: {count}
                </Badge>
              ))
            )}
          </div>
          <h3 className="mt-4 text-sm font-bold text-slate-800">Recent failures</h3>
          {h.jobs.recent_failures.length === 0 ? (
            <p className="mt-1 text-xs text-slate-500">No recent job failures.</p>
          ) : (
            <div className="mt-2 space-y-2">
              {h.jobs.recent_failures.map((f) => (
                <div key={f.id} className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs">
                  <div className="font-bold text-rose-800">{titleCase(f.type)}</div>
                  <div className="mt-0.5 break-words text-rose-700">{f.error ?? "Unknown error"}</div>
                </div>
              ))}
            </div>
          )}
          <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Tokens today</div>
              <div className="text-base font-extrabold text-navy-900">{formatNumber(usage.tokens_used_today ?? 0)}</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Monthly budget</div>
              <div className="text-base font-extrabold text-navy-900">{formatNumber(usage.institution_monthly_budget)}</div>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

function SettingsTab() {
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const query = useQuery({
    queryKey: ["admin", "settings"],
    queryFn: () => api.get<{ settings: SystemSetting[] }>("/admin/settings"),
    retry: 0,
  });
  const settings = query.data?.settings ?? [];

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const payload: Record<string, unknown> = {};
    for (const s of settings) {
      const el = form.elements.namedItem(`setting:${s.key}`);
      if (!el) continue;
      const raw = (el as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
      if (typeof s.value === "boolean") payload[s.key] = raw === "true";
      else if (typeof s.value === "number") {
        const n = Number(raw);
        payload[s.key] = Number.isFinite(n) ? n : s.value;
      } else if (typeof s.value === "string") payload[s.key] = raw;
      else {
        try {
          payload[s.key] = JSON.parse(raw);
        } catch {
          payload[s.key] = raw;
        }
      }
    }
    await run(async () => {
      await api.put("/admin/settings", { settings: payload });
      await queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
    }, "System settings saved. Changes are recorded in the audit log.");
  }

  if (query.isLoading) {
    return (
      <div className="space-y-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
    );
  }
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;

  return (
    <form onSubmit={save} key={query.dataUpdatedAt} className="space-y-4">
      <Alert tone="info" title="Configuration is database-driven">
        These values control platform behaviour (registration, MFA enforcement, incubation thresholds, AI budgets). Changes are validated
        and audited.
      </Alert>
      <Card className="divide-y divide-slate-100 p-0">
        {settings.map((s) => {
          const type = typeof s.value;
          return (
            <div key={s.key} className="grid gap-3 px-4 py-4 sm:grid-cols-5 sm:items-center sm:px-5">
              <div className="sm:col-span-3">
                <div className="font-mono text-xs font-bold text-navy-800">{s.key}</div>
                {s.description ? <div className="mt-0.5 text-xs text-slate-500">{s.description}</div> : null}
                {s.updated_at ? <div className="mt-0.5 text-[10px] text-slate-400">Updated {formatDateTime(s.updated_at)}</div> : null}
              </div>
              <div className="sm:col-span-2">
                {type === "boolean" ? (
                  <Select name={`setting:${s.key}`} defaultValue={String(Boolean(s.value))} aria-label={s.key}>
                    <option value="true">Enabled (true)</option>
                    <option value="false">Disabled (false)</option>
                  </Select>
                ) : type === "number" ? (
                  <Input name={`setting:${s.key}`} type="number" step="any" defaultValue={String(s.value)} aria-label={s.key} />
                ) : type === "string" ? (
                  <Input name={`setting:${s.key}`} defaultValue={String(s.value)} aria-label={s.key} />
                ) : (
                  <Textarea name={`setting:${s.key}`} rows={3} defaultValue={JSON.stringify(s.value, null, 2)} className="font-mono text-xs" aria-label={s.key} />
                )}
              </div>
            </div>
          );
        })}
      </Card>
      <div className="flex justify-end">
        <Button type="submit" loading={busy}>
          <CheckCircle2 className="h-4 w-4" /> Save settings
        </Button>
      </div>
    </form>
  );
}

function AgentFormModal({
  open,
  agent,
  onClose,
  onSaved,
}: {
  open: boolean;
  agent: AgentFull | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { busy, run } = useAction();
  const [stages, setStages] = useState<number[]>(agent?.allowed_stages ?? Array.from({ length: 10 }, (_, i) => i + 1));

  useEffect(() => {
    setStages(agent?.allowed_stages ?? Array.from({ length: 10 }, (_, i) => i + 1));
  }, [agent, open]);

  function toggleStage(n: number) {
    setStages((prev) => (prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n].sort((a, b) => a - b)));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const temp = String(fd.get("temperature") || "").trim();
    const keywords = String(fd.get("keywords") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const payload: Record<string, unknown> = {
      name: String(fd.get("name") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      system_prompt: String(fd.get("system_prompt") || "").trim(),
      temperature: temp ? Number(temp) : null,
      allowed_stages: stages,
      keywords,
      order_index: Number(fd.get("order_index") || 10),
      is_active: fd.get("is_active") === "on",
    };
    if (!agent) {
      payload.key = String(fd.get("key") || "").trim();
    }
    const ok = await run(async () => {
      if (agent) await api.patch(`/admin/ai-agents/${agent.id}`, payload);
      else await api.post("/admin/ai-agents", payload);
      await onSaved();
    }, agent ? "AI agent updated." : "AI agent created.");
    if (ok) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={agent ? `Edit agent — ${agent.name}` : "New AI agent"}
      description="Agents are routed by the AI mentor based on the student's stage and message keywords."
      size="lg"
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Agent key" required hint="Lowercase letters, digits and underscores only.">
            <Input
              name="key"
              defaultValue={agent?.key ?? ""}
              required
              pattern="[a-z0-9_]+"
              minLength={2}
              maxLength={60}
              disabled={Boolean(agent)}
              placeholder="e.g. market_analyst"
            />
          </Field>
          <Field label="Display name" required>
            <Input name="name" defaultValue={agent?.name ?? ""} required minLength={2} maxLength={120} />
          </Field>
        </div>
        <Field label="Description">
          <Input name="description" defaultValue={agent?.description ?? ""} maxLength={300} />
        </Field>
        <Field label="System prompt" required hint="Minimum 20 characters. Describe the agent's role, tone and constraints.">
          <Textarea name="system_prompt" defaultValue={agent?.system_prompt ?? ""} rows={5} required minLength={20} />
        </Field>
        <div>
          <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">Allowed stages</div>
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
              const active = stages.includes(n);
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => toggleStage(n)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                    active ? "bg-navy-900 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                  }`}
                >
                  S{n}
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Temperature" hint="0–2, optional">
            <Input name="temperature" type="number" min="0" max="2" step="0.05" defaultValue={agent?.temperature ?? ""} />
          </Field>
          <Field label="Order index">
            <Input name="order_index" type="number" defaultValue={agent?.order_index ?? 10} />
          </Field>
          <label className="mt-6 inline-flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="is_active" defaultChecked={agent?.is_active ?? true} className="h-4 w-4 rounded border-slate-300" />
            Active
          </label>
        </div>
        <Field label="Routing keywords" hint="Comma-separated keywords that help route messages to this agent.">
          <Input name="keywords" defaultValue={(agent?.keywords ?? []).join(", ")} placeholder="market, customer, competitor" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {agent ? "Save changes" : "Create agent"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function AgentsTab() {
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AgentFull | null>(null);
  const query = useQuery({
    queryKey: ["admin", "ai-agents"],
    queryFn: () => api.get<AgentFull[]>("/admin/ai-agents"),
    retry: 0,
  });

  async function toggleActive(agent: AgentFull) {
    await run(async () => {
      await api.patch(`/admin/ai-agents/${agent.id}`, { is_active: !agent.is_active });
      await queryClient.invalidateQueries({ queryKey: ["admin", "ai-agents"] });
    }, agent.is_active ? "Agent deactivated." : "Agent activated.");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          AI agents are specialised mentors (idea coach, research assistant, business strategist, etc.) routed per stage and keyword.
        </p>
        <Button
          onClick={() => {
            setEditing(null);
            setModalOpen(true);
          }}
        >
          <Plus className="h-4 w-4" /> New agent
        </Button>
      </div>
      {query.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (query.data ?? []).length === 0 ? (
        <EmptyState icon={<Bot className="h-7 w-7" />} title="No AI agents yet" description="Create specialised agents to guide students through each stage." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {(query.data ?? []).map((a) => (
            <Card key={a.id} className={`p-5 ${a.is_active ? "" : "opacity-70"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-slate-900">{a.name}</span>
                    <Badge tone={a.is_active ? "success" : "neutral"}>{a.is_active ? "Active" : "Inactive"}</Badge>
                    <Badge tone="purple">{a.key}</Badge>
                  </div>
                  {a.description ? <p className="mt-1 text-xs text-slate-600">{a.description}</p> : null}
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditing(a);
                      setModalOpen(true);
                    }}
                    aria-label="Edit agent"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" loading={busy} onClick={() => toggleActive(a)}>
                    {a.is_active ? "Disable" : "Enable"}
                  </Button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1">
                {(a.allowed_stages ?? []).map((n) => (
                  <span key={n} className="rounded bg-navy-50 px-1.5 py-0.5 text-[10px] font-bold text-navy-700">
                    Stage {n}
                  </span>
                ))}
              </div>
              {(a.keywords ?? []).length > 0 ? (
                <div className="mt-2 text-[11px] text-slate-400">Keywords: {(a.keywords ?? []).join(", ")}</div>
              ) : null}
              {a.system_prompt ? (
                <p className="mt-2 line-clamp-3 rounded-lg bg-slate-50 p-2.5 text-[11px] leading-relaxed text-slate-500">{a.system_prompt}</p>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-400">
                <span>Order: {a.order_index}</span>
                {a.temperature != null ? <span>Temperature: {a.temperature}</span> : null}
              </div>
            </Card>
          ))}
        </div>
      )}
      <AgentFormModal
        open={modalOpen}
        agent={editing}
        onClose={() => setModalOpen(false)}
        onSaved={async () => {
          await queryClient.invalidateQueries({ queryKey: ["admin", "ai-agents"] });
        }}
      />
    </div>
  );
}

interface ProviderDraft {
  name: string;
  provider_type: string;
  base_url: string;
  default_model: string;
  fallback_model: string;
  api_key: string;
  has_api_key?: boolean;
  clear_api_key: boolean;
  is_default: boolean;
  is_active: boolean;
  max_output_tokens: string;
  temperature: string;
  monthly_token_budget: string;
  input_cost_per_million: string;
  output_cost_per_million: string;
  is_new?: boolean;
}

function toDraft(p: AIProvider): ProviderDraft {
  return {
    name: p.name,
    provider_type: p.provider_type,
    base_url: p.base_url ?? "",
    default_model: p.default_model ?? "",
    fallback_model: p.fallback_model ?? "",
    api_key: "",
    has_api_key: p.has_api_key ?? p.configured,
    clear_api_key: false,
    is_default: p.is_default,
    is_active: p.is_active,
    max_output_tokens: p.max_output_tokens != null ? String(p.max_output_tokens) : "1200",
    temperature: String(p.temperature ?? 0.3),
    monthly_token_budget: p.monthly_token_budget != null ? String(p.monthly_token_budget) : "",
    input_cost_per_million: String(p.input_cost_per_million ?? 0),
    output_cost_per_million: String(p.output_cost_per_million ?? 0),
  };
}

function blankProvider(): ProviderDraft {
  return {
    name: "",
    provider_type: "openrouter",
    base_url: "",
    default_model: "",
    fallback_model: "",
    api_key: "",
    clear_api_key: false,
    is_default: false,
    is_active: true,
    max_output_tokens: "1200",
    temperature: "0.3",
    monthly_token_budget: "",
    input_cost_per_million: "0",
    output_cost_per_million: "0",
    is_new: true,
  };
}

function ProvidersTab() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const query = useQuery({
    queryKey: ["admin", "ai-providers"],
    queryFn: () => api.get<{ providers: AIProvider[]; default_provider: string | null }>("/admin/ai-providers"),
    retry: 0,
  });
  const [drafts, setDrafts] = useState<ProviderDraft[]>([]);

  useEffect(() => {
    if (query.data) setDrafts(query.data.providers.map(toDraft));
  }, [query.data]);

  function update(index: number, patch: Partial<ProviderDraft>) {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  }

  function setDefault(index: number) {
    setDrafts((prev) => prev.map((d, i) => ({ ...d, is_default: i === index })));
  }

  async function save() {
    if (drafts.length === 0) {
      toast.error("At least one provider is required.");
      return;
    }
    if (drafts.some((d) => !/^[a-z0-9_-]{2,60}$/.test(d.name))) {
      toast.error("Provider names must be 2–60 characters: lowercase letters, digits, hyphens or underscores.");
      return;
    }
    if (drafts.filter((d) => d.is_default).length > 1) {
      toast.error("Only one provider can be the default.");
      return;
    }
    const payload = drafts.map((d) => {
      const item: Record<string, unknown> = {
        name: d.name,
        provider_type: d.provider_type,
        base_url: d.base_url.trim() || null,
        default_model: d.default_model.trim() || null,
        fallback_model: d.fallback_model.trim() || null,
        is_default: d.is_default,
        is_active: d.is_active,
        max_output_tokens: d.max_output_tokens ? Number(d.max_output_tokens) : 1200,
        temperature: d.temperature ? Number(d.temperature) : 0.3,
        monthly_token_budget: d.monthly_token_budget ? Number(d.monthly_token_budget) : null,
        input_cost_per_million: d.input_cost_per_million ? Number(d.input_cost_per_million) : 0,
        output_cost_per_million: d.output_cost_per_million ? Number(d.output_cost_per_million) : 0,
        clear_api_key: d.clear_api_key,
      };
      if (d.api_key.trim()) item.api_key = d.api_key.trim();
      return item;
    });
    await run(async () => {
      await api.put("/admin/ai-providers", { providers: payload });
      await queryClient.invalidateQueries({ queryKey: ["admin", "ai-providers"] });
      await queryClient.invalidateQueries({ queryKey: ["admin", "health"] });
    }, "AI provider settings saved.");
  }

  if (query.isLoading) {
    return (
      <div className="space-y-3">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-64" />
        ))}
      </div>
    );
  }
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;

  return (
    <div className="space-y-4">
      <Alert tone="info" title="Provider configuration">
        API keys are encrypted at rest with the platform encryption key and never returned by the API. The seeded{" "}
        <span className="font-mono">local</span> provider produces deterministic mentor responses without external calls; configure
        OpenRouter or an OpenAI-compatible provider and set it as default to enable remote LLM responses.
      </Alert>
      {drafts.map((d, i) => (
        <Card key={`${d.name}-${i}`} className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={d.name}
                onChange={(e) => update(i, { name: e.target.value })}
                placeholder="provider-name"
                className="w-48 font-mono"
                disabled={!d.is_new}
                aria-label="Provider name"
              />
              {d.is_default ? <Badge tone="success">Default</Badge> : null}
              {d.has_api_key ? <Badge tone="info">API key stored</Badge> : null}
              {d.is_new ? <Badge tone="purple">New</Badge> : null}
            </div>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <input type="radio" name="default-provider" checked={d.is_default} onChange={() => setDefault(i)} className="h-3.5 w-3.5" />
                Default
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <input type="checkbox" checked={d.is_active} onChange={(e) => update(i, { is_active: e.target.checked })} className="h-3.5 w-3.5" />
                Active
              </label>
              {d.is_new ? (
                <Button size="sm" variant="ghost" onClick={() => setDrafts((prev) => prev.filter((_, idx) => idx !== i))} aria-label="Remove provider">
                  <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                </Button>
              ) : null}
            </div>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Provider type" required>
              <Select value={d.provider_type} onChange={(e) => update(i, { provider_type: e.target.value })}>
                <option value="local_deterministic">Local deterministic (offline)</option>
                <option value="openrouter">OpenRouter</option>
                <option value="openai_compatible">OpenAI-compatible</option>
              </Select>
            </Field>
            <Field label="Base URL">
              <Input value={d.base_url} onChange={(e) => update(i, { base_url: e.target.value })} placeholder="https://openrouter.ai/api/v1" />
            </Field>
            <Field label="Default model">
              <Input value={d.default_model} onChange={(e) => update(i, { default_model: e.target.value })} placeholder="e.g. openai/gpt-4o-mini" />
            </Field>
            <Field label="Fallback model">
              <Input value={d.fallback_model} onChange={(e) => update(i, { fallback_model: e.target.value })} />
            </Field>
            <Field label="API key" hint={d.has_api_key ? "Leave blank to keep the stored key." : "Required for remote providers."}>
              <Input
                type="password"
                value={d.api_key}
                onChange={(e) => update(i, { api_key: e.target.value })}
                placeholder={d.has_api_key ? "•••••••• (stored)" : "sk-…"}
                autoComplete="new-password"
              />
            </Field>
            <div className="flex flex-col gap-1.5 pt-1">
              {d.has_api_key ? (
                <label className="inline-flex items-center gap-2 text-xs text-rose-700">
                  <input type="checkbox" checked={d.clear_api_key} onChange={(e) => update(i, { clear_api_key: e.target.checked })} className="h-3.5 w-3.5" />
                  Clear stored API key
                </label>
              ) : null}
            </div>
            <Field label="Max output tokens">
              <Input type="number" min="64" max="32000" value={d.max_output_tokens} onChange={(e) => update(i, { max_output_tokens: e.target.value })} />
            </Field>
            <Field label="Temperature">
              <Input type="number" min="0" max="2" step="0.05" value={d.temperature} onChange={(e) => update(i, { temperature: e.target.value })} />
            </Field>
            <Field label="Monthly token budget">
              <Input type="number" min="0" value={d.monthly_token_budget} onChange={(e) => update(i, { monthly_token_budget: e.target.value })} placeholder="Unlimited" />
            </Field>
            <Field label="Input cost / million tokens ($)">
              <Input type="number" min="0" step="0.01" value={d.input_cost_per_million} onChange={(e) => update(i, { input_cost_per_million: e.target.value })} />
            </Field>
            <Field label="Output cost / million tokens ($)">
              <Input type="number" min="0" step="0.01" value={d.output_cost_per_million} onChange={(e) => update(i, { output_cost_per_million: e.target.value })} />
            </Field>
          </div>
        </Card>
      ))}
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="outline" onClick={() => setDrafts((prev) => [...prev, blankProvider()])}>
          <Plus className="h-4 w-4" /> Add provider
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => query.refetch()}>
            <RefreshCw className="h-4 w-4" /> Reset
          </Button>
          <Button loading={busy} onClick={save}>
            <CheckCircle2 className="h-4 w-4" /> Save providers
          </Button>
        </div>
      </div>
    </div>
  );
}

function StagesTab() {
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [editing, setEditing] = useState<StageTemplate | null>(null);
  const query = useQuery({
    queryKey: ["admin", "stage-templates"],
    queryFn: () => api.get<StageTemplate[]>("/admin/stage-templates"),
    retry: 0,
  });

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const fd = new FormData(event.currentTarget);
    const lines = (value: FormDataEntryValue | null) =>
      String(value || "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
    const payload = {
      name: String(fd.get("name") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      learning_objectives: lines(fd.get("learning_objectives")),
      completion_criteria: lines(fd.get("completion_criteria")),
      is_active: fd.get("is_active") === "on",
    };
    const ok = await run(async () => {
      await api.patch(`/admin/stage-templates/${editing.stage_number}`, payload);
      await queryClient.invalidateQueries({ queryKey: ["admin", "stage-templates"] });
    }, `Stage ${editing.stage_number} template updated. New projects pick up the updated template; existing projects keep their snapshot.`);
    if (ok) setEditing(null);
  }

  if (query.isLoading) {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-40" />
        ))}
      </div>
    );
  }
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;

  return (
    <div className="space-y-4">
      <Alert tone="info">
        Stage templates define the default learning objectives, completion criteria and seed assignments/milestones for new projects.
        Editing a template does not rewrite existing project roadmaps.
      </Alert>
      <div className="grid gap-4 md:grid-cols-2">
        {(query.data ?? []).map((t) => (
          <Card key={t.id} className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="info">Stage {t.stage_number}</Badge>
                  <Badge tone={t.is_active ? "success" : "neutral"}>{t.is_active ? "Active" : "Inactive"}</Badge>
                </div>
                <h3 className="mt-1.5 text-base font-bold text-slate-900">{t.name}</h3>
              </div>
              <Button size="sm" variant="outline" loading={busy} onClick={() => setEditing(t)}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Button>
            </div>
            {t.description ? <p className="mt-2 text-xs leading-relaxed text-slate-600">{t.description}</p> : null}
            {t.learning_objectives.length > 0 ? (
              <div className="mt-3">
                <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Learning objectives</div>
                <ul className="mt-1 list-inside list-disc text-[11px] text-slate-600">
                  {t.learning_objectives.map((o, i) => (
                    <li key={i}>{o}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {t.completion_criteria.length > 0 ? (
              <div className="mt-2">
                <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Completion criteria</div>
                <ul className="mt-1 list-inside list-disc text-[11px] text-slate-600">
                  {t.completion_criteria.map((o, i) => (
                    <li key={i}>{o}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Card>
        ))}
      </div>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `Edit stage ${editing.stage_number}` : "Edit stage"}
        description="One item per line for objectives and criteria."
        size="lg"
      >
        {editing ? (
          <form onSubmit={save} className="space-y-4">
            <Field label="Stage name" required>
              <Input name="name" defaultValue={editing.name} required minLength={2} />
            </Field>
            <Field label="Description">
              <Textarea name="description" defaultValue={editing.description ?? ""} rows={3} />
            </Field>
            <Field label="Learning objectives" hint="One per line.">
              <Textarea name="learning_objectives" defaultValue={editing.learning_objectives.join("\n")} rows={4} />
            </Field>
            <Field label="Completion criteria" hint="One per line.">
              <Textarea name="completion_criteria" defaultValue={editing.completion_criteria.join("\n")} rows={4} />
            </Field>
            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" name="is_active" defaultChecked={editing.is_active} className="h-4 w-4 rounded border-slate-300" />
              Active (included in new projects)
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Save template
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}

function AuditTab() {
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["admin", "audit-logs", action, entityType, page],
    queryFn: () =>
      api.get<Paginated<AuditLog>>(
        `/admin/audit-logs${queryString({ action: action || undefined, entity_type: entityType || undefined, page, page_size: 25 })}`,
      ),
    retry: 0,
  });
  const items = query.data?.items ?? [];

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <Input
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
          placeholder="Filter by action (e.g. grade, auth.login)…"
          className="w-full sm:w-72"
        />
        <Select
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value);
            setPage(1);
          }}
          className="w-full sm:w-52"
          aria-label="Entity type"
        >
          <option value="">All entity types</option>
          {["user", "idea", "project", "assignment", "submission", "assessment", "grade", "grade_appeal", "document", "incubation_application", "funding_application", "startup_profile", "passport_entry", "system_setting", "ai_agent", "ai_provider", "faculty", "department", "programme", "academic_session", "semester"].map((t) => (
            <option key={t} value={t}>
              {titleCase(t)}
            </option>
          ))}
        </Select>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => query.refetch()}>
          <RefreshCw className="h-4 w-4" /> Refresh
        </Button>
      </Card>

      <Card className="overflow-x-auto p-0">
        {query.isLoading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : query.isError ? (
          <div className="p-4">
            <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={<ScrollText className="h-7 w-7" />} title="No audit events found" description="Significant actions are recorded here automatically." className="py-12" />
        ) : (
          <table className="w-full min-w-[900px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">Details</th>
                <th className="px-4 py-3">IP</th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id} className="border-b border-slate-100 align-top text-slate-700">
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{formatDateTime(a.created_at)}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-mono text-[11px]">{a.actor_id ? a.actor_id.slice(0, 8) : "system"}</div>
                    {a.actor_role ? <Badge tone="neutral">{titleCase(a.actor_role)}</Badge> : null}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="font-mono font-semibold text-navy-800">{a.action}</span>
                  </td>
                  <td className="px-4 py-2.5">
                    {a.entity_type ?? "—"}
                    {a.entity_id ? <div className="font-mono text-[10px] text-slate-400">{a.entity_id.slice(0, 12)}</div> : null}
                  </td>
                  <td className="max-w-[320px] px-4 py-2.5">
                    <code className="line-clamp-3 break-all text-[10px] text-slate-500">{JSON.stringify(a.meta)}</code>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-[11px] text-slate-500">{a.ip_address ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {(query.data?.pages ?? 0) > 1 ? (
        <div className="flex items-center justify-between text-sm text-slate-600">
          <span>
            Page {page} of {query.data?.pages} · {query.data?.total ?? 0} events
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Button size="sm" variant="outline" disabled={page >= (query.data?.pages ?? 1)} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function JobsTab() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["admin", "jobs", status, page],
    queryFn: () => api.get<Paginated<AdminJob>>(`/admin/jobs${queryString({ status: status || undefined, page, page_size: 25 })}`),
    retry: 0,
  });
  const items = query.data?.items ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="w-full sm:w-48"
          aria-label="Job status"
        >
          <option value="">All statuses</option>
          <option value="queued">Queued</option>
          <option value="running">Running</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
          <option value="retrying">Retrying</option>
        </Select>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => query.refetch()}>
          <RefreshCw className="h-4 w-4" /> Refresh
        </Button>
      </div>
      <Card className="overflow-x-auto p-0">
        {query.isLoading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : query.isError ? (
          <div className="p-4">
            <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={<FileClock className="h-7 w-7" />} title="No background jobs" description="AI analyses, notifications and indexing run as tracked background jobs." className="py-12" />
        ) : (
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Job type</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Attempts</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3">Started</th>
                <th className="px-4 py-3">Finished</th>
                <th className="px-4 py-3">Error</th>
              </tr>
            </thead>
            <tbody>
              {items.map((j) => (
                <tr key={j.id} className="border-b border-slate-100 align-top text-slate-700">
                  <td className="px-4 py-2.5">
                    <div className="font-mono font-semibold text-navy-800">{j.job_type}</div>
                    <div className="font-mono text-[10px] text-slate-400">{j.id.slice(0, 8)}</div>
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge tone={statusTone(j.status)}>{statusLabel(j.status)}</Badge>
                  </td>
                  <td className="px-4 py-2.5">
                    {j.attempts}/{j.max_attempts}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{formatDateTime(j.created_at)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{j.started_at ? formatDateTime(j.started_at) : "—"}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{j.finished_at ? formatDateTime(j.finished_at) : "—"}</td>
                  <td className="max-w-[260px] px-4 py-2.5 text-[11px] text-rose-700">{j.error ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {(query.data?.pages ?? 0) > 1 ? (
        <div className="flex items-center justify-between text-sm text-slate-600">
          <span>
            Page {page} of {query.data?.pages} · {query.data?.total ?? 0} jobs
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Button size="sm" variant="outline" disabled={page >= (query.data?.pages ?? 1)} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function UsageTab() {
  const [days, setDays] = useState(30);
  const query = useQuery({
    queryKey: ["admin", "ai-usage", days],
    queryFn: () => api.get<AIUsageSummary>(`/admin/ai-usage/summary?days=${days}`),
    retry: 0,
  });
  const usage = query.data;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <label className="text-xs font-bold uppercase tracking-wide text-slate-500" htmlFor="usage-days">
          Period
        </label>
        <Select id="usage-days" value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-40">
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
          <option value={365}>Last 365 days</option>
        </Select>
      </div>
      {query.isLoading ? (
        <Skeleton className="h-64" />
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : usage ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">Total calls</div>
              <div className="mt-1 text-2xl font-extrabold text-navy-900">{formatNumber(usage.total_calls)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">Total tokens</div>
              <div className="mt-1 text-2xl font-extrabold text-navy-900">{formatNumber(usage.total_tokens)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">Estimated cost</div>
              <div className="mt-1 text-2xl font-extrabold text-navy-900">${usage.total_cost_estimate.toFixed(2)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">Tokens today</div>
              <div className="mt-1 text-2xl font-extrabold text-navy-900">{formatNumber(usage.tokens_used_today ?? 0)}</div>
              <div className="text-[11px] text-slate-500">Daily limit/user: {formatNumber(usage.daily_token_limit_per_user)}</div>
            </Card>
          </div>
          <Card className="p-5">
            <h2 className="text-base font-bold text-slate-900">Monthly budget consumption</h2>
            <Progress
              value={usage.institution_monthly_budget ? (usage.total_tokens / usage.institution_monthly_budget) * 100 : 0}
              className="mt-2"
            />
            <div className="mt-1 text-xs text-slate-500">
              {formatNumber(usage.total_tokens)} of {formatNumber(usage.institution_monthly_budget)} monthly tokens used.
            </div>
          </Card>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="p-5">
              <h2 className="text-base font-bold text-slate-900">By feature</h2>
              {usage.by_feature.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">No AI calls in this period.</p>
              ) : (
                <div className="mt-3 space-y-1.5">
                  {usage.by_feature.map((f) => (
                    <div key={f.feature} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs">
                      <span className="font-semibold text-slate-700">{titleCase(f.feature)}</span>
                      <span className="text-slate-500">
                        {formatNumber(f.calls)} calls · {formatNumber(f.tokens)} tokens · ${f.cost.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
            <Card className="p-5">
              <h2 className="text-base font-bold text-slate-900">By provider</h2>
              {usage.by_provider.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">No AI calls in this period.</p>
              ) : (
                <div className="mt-3 space-y-1.5">
                  {usage.by_provider.map((p) => (
                    <div key={p.provider} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs">
                      <span className="font-semibold text-slate-700">{p.provider}</span>
                      <span className="text-slate-500">
                        {formatNumber(p.calls)} calls · {formatNumber(p.tokens)} tokens · ${p.cost.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
          {usage.by_day.length > 0 ? (
            <Card className="p-5">
              <h2 className="text-base font-bold text-slate-900">Daily usage</h2>
              <div className="mt-3 space-y-1.5">
                {usage.by_day.slice(-14).map((d) => {
                  const max = Math.max(...usage.by_day.map((x) => x.tokens), 1);
                  return (
                    <div key={d.day} className="flex items-center gap-3 text-xs">
                      <span className="w-24 shrink-0 font-mono text-slate-500">{d.day}</span>
                      <Progress value={(d.tokens / max) * 100} className="h-1.5 flex-1" />
                      <span className="w-36 shrink-0 text-right text-slate-500">
                        {formatNumber(d.tokens)} tok · {d.calls} calls
                      </span>
                    </div>
                  );
                })}
              </div>
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export default function AdminPage() {
  const user = useAuthStore((s) => s.user);
  const canOverview = hasPerm(user, "admin:dashboard");
  const canHealth = hasPerm(user, "admin:health");
  const canSettings = hasPerm(user, "settings:manage");
  const canAi = hasPerm(user, "ai:configure");
  const canAudit = hasPerm(user, "audit:view");
  const [requestedTab, setRequestedTab] = useQueryParam("tab", "");

  const tabs = useMemo(
    () => [
      { value: "overview", label: "Overview", hidden: !canOverview },
      { value: "health", label: "Health & integrations", hidden: !canHealth },
      { value: "settings", label: "System settings", hidden: !canSettings },
      { value: "agents", label: "AI agents", hidden: !canAi },
      { value: "providers", label: "AI providers", hidden: !canAi },
      { value: "stages", label: "Stage templates", hidden: !canSettings },
      { value: "audit", label: "Audit log", hidden: !canAudit },
      { value: "jobs", label: "Jobs", hidden: !canHealth },
      { value: "usage", label: "AI usage", hidden: !(canHealth || canAi) },
    ],
    [canOverview, canHealth, canSettings, canAi, canAudit],
  );
  const firstVisible = (tabs.find((t) => !t.hidden)?.value ?? "health") as Tab;
  const tab = useMemo<Tab>(() => {
    if (requestedTab && tabs.some((t) => t.value === requestedTab && !t.hidden)) return requestedTab as Tab;
    return firstVisible;
  }, [requestedTab, tabs, firstVisible]);
  const setTab = (next: Tab) => setRequestedTab(next === firstVisible ? "" : next);
  const activeTab = tabs.find((t) => t.value === tab && !t.hidden) ? tab : firstVisible;
  const isSuperAdmin = user?.role_names?.includes("super_admin") ?? false;

  if (!hasAnyPerm(user, ["admin:dashboard", "admin:health", "settings:manage", "ai:configure", "audit:view"])) {
    return (
      <EmptyState
        icon={<ShieldCheck className="h-7 w-7" />}
        title="Administration access required"
        description="Your account does not have administrative permissions."
      />
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow={canOverview ? "Command centre" : "Administration"}
        title={canOverview ? (isSuperAdmin ? "Admin dashboard" : "Idea Chancellor dashboard") : "Admin console"}
        description={
          canOverview
            ? isSuperAdmin
              ? "Institution-wide oversight and platform administration: live queues, academic workflows, user management, configuration, AI operations and audit trail."
              : "Institution-wide oversight of ideas, projects, assessments, grades, appeals, incubation, funding, startups and passports, with direct links to each workflow."
            : "Platform health, configuration, AI agents and providers, stage templates, audit trail and background jobs."
        }
      />
      <Tabs items={tabs} value={activeTab} onChange={(v) => setTab(v as Tab)} className="mb-5" />
      {activeTab === "overview" && canOverview ? <OverviewTab onOpenTab={(next) => setTab(next)} /> : null}
      {activeTab === "health" && canHealth ? <HealthTab /> : null}
      {activeTab === "settings" && canSettings ? <SettingsTab /> : null}
      {activeTab === "agents" && canAi ? <AgentsTab /> : null}
      {activeTab === "providers" && canAi ? <ProvidersTab /> : null}
      {activeTab === "stages" && canSettings ? <StagesTab /> : null}
      {activeTab === "audit" && canAudit ? <AuditTab /> : null}
      {activeTab === "jobs" && canHealth ? <JobsTab /> : null}
      {activeTab === "usage" && (canHealth || canAi) ? <UsageTab /> : null}
    </div>
  );
}
