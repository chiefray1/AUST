"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock,
  FolderKanban,
  GraduationCap,
  Lightbulb,
  Plus,
  Rocket,
  Sparkles,
  Users,
} from "lucide-react";
import Link from "next/link";

import { Alert, Badge, Button, Card, EmptyState, PageHeader, Progress, Skeleton, StatCard } from "@/components/ui";
import { api, errorMessage, queryString } from "@/lib/api";
import { hasAnyPerm, hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDate, formatDateTime, relativeTime, statusLabel, statusTone } from "@/lib/format";
import type { CalendarResponse, Idea, MySummary, NotificationsPage, Paginated, ProjectBrief } from "@/lib/types";

const NOW = () => new Date();
const DAY = 86_400_000;

export default function DashboardPage() {
  const user = useAuthStore((s) => s.user);
  const canOwn = hasPerm(user, "analytics:view_own");
  const canViewProjects = hasPerm(user, "projects:view_all") || hasPerm(user, "projects:view_faculty") || hasPerm(user, "projects:view_assigned") || hasPerm(user, "projects:view_panel");
  const canReviewIdeas = hasPerm(user, "projects:review");

  const summaryQuery = useQuery({
    queryKey: ["my-summary"],
    queryFn: () => api.get<MySummary>("/analytics/my-summary"),
    enabled: canOwn,
    retry: 0,
  });
  const notificationsQuery = useQuery({
    queryKey: ["notifications", "dashboard"],
    queryFn: () => api.get<NotificationsPage>("/notifications?page_size=5"),
    retry: 0,
  });
  const calendarQuery = useQuery({
    queryKey: ["calendar", "dashboard"],
    queryFn: () => {
      const now = NOW();
      return api.get<CalendarResponse>(
        `/me/calendar${queryString({ start: new Date(now.getTime() - DAY).toISOString(), end: new Date(now.getTime() + 45 * DAY).toISOString() })}`,
      );
    },
    retry: 0,
  });
  const projectsQuery = useQuery({
    queryKey: ["projects", "dashboard", canOwn],
    queryFn: () => api.get<Paginated<ProjectBrief>>("/projects?page_size=6"),
    enabled: !canOwn,
    retry: 0,
  });
  const pendingIdeasQuery = useQuery({
    queryKey: ["ideas", "pending", "dashboard"],
    queryFn: () => api.get<Paginated<Idea>>("/ideas?status=submitted&page_size=5"),
    enabled: canReviewIdeas,
    retry: 0,
  });

  const summary = summaryQuery.data;
  const notifications = notificationsQuery.data;
  const calendar = calendarQuery.data;
  const recentProjects = projectsQuery.data?.items ?? [];
  const pendingIdeas = pendingIdeasQuery.data?.items ?? [];

  const upcoming = (calendar?.items ?? []).slice(0, 6);
  const firstName = (user?.full_name || "Innovator").split(" ")[0];

  return (
    <div>
      <PageHeader
        eyebrow="Workspace"
        title={`Welcome back, ${firstName}`}
        description="Here is what needs your attention across ideas, projects, assessments and deadlines."
        actions={
          <>
            {(user?.student_profile || hasAnyPerm(user, ["projects:review"])) && (
              <Link href="/app/ideas/new">
                <Button>
                  <Plus className="h-4 w-4" /> New idea
                </Button>
              </Link>
            )}
            <Link href="/app/notifications">
              <Button variant="outline">
                <Bell className="h-4 w-4" /> Notifications
                {notifications && notifications.unread_count > 0 ? (
                  <span className="ml-1 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">{notifications.unread_count}</span>
                ) : null}
              </Button>
            </Link>
          </>
        }
      />

      {summaryQuery.isError ? (
        <Alert tone="danger" className="mb-5">
          {errorMessage(summaryQuery.error)}
        </Alert>
      ) : null}

      {canOwn ? (
        summaryQuery.isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-28" />
            ))}
          </div>
        ) : summary ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Active projects"
                value={summary.projects_count}
                hint={summary.projects[0]?.current_stage_name ? `Current: ${summary.projects[0].current_stage_name}` : "Submit an approved idea to start"}
                icon={<FolderKanban className="h-5 w-5" />}
                tone="info"
              />
              <StatCard
                label="Pending tasks"
                value={summary.projects.reduce((acc, p) => acc + p.pending_required_assignments + p.pending_milestones, 0)}
                hint="Required assignments & milestones awaiting submission"
                icon={<Clock className="h-5 w-5" />}
                tone={summary.projects.some((p) => p.pending_required_assignments + p.pending_milestones > 0) ? "warn" : "success"}
              />
              <StatCard
                label="Published grades"
                value={summary.published_grades_count}
                hint={summary.average_published_percentage !== null ? `Average ${summary.average_published_percentage.toFixed(1)}%` : "No grades published yet"}
                icon={<GraduationCap className="h-5 w-5" />}
                tone="purple"
              />
              <StatCard
                label="Passport credentials"
                value={summary.passport?.verified_entries ?? 0}
                hint={summary.passport ? `${summary.passport.entries_total} entries · ${summary.passport.visibility}` : "Passport not yet created"}
                icon={<Award className="h-5 w-5" />}
                tone="success"
              />
            </div>

            <div className="mt-6 grid gap-6 xl:grid-cols-[1.5fr_1fr]">
              <Card className="overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Your innovation projects</h2>
                    <p className="text-xs text-slate-500">Track stage progress, pending work and submissions.</p>
                  </div>
                  <Link href="/app/projects" className="text-xs font-semibold text-navy-700 hover:underline">
                    All projects
                  </Link>
                </div>
                {summary.projects.length === 0 ? (
                  <div className="p-5">
                    <EmptyState
                      title="You have no active project yet"
                      description="Create an idea, complete the core fields and submit it. Once approved, a 10-stage project workspace is created for you."
                      action={
                        <Link href="/app/ideas/new">
                          <Button>
                            <Lightbulb className="h-4 w-4" /> Create your first idea
                          </Button>
                        </Link>
                      }
                    />
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {summary.projects.map((item) => {
                      const p = item.project;
                      return (
                        <li key={p.id} className="px-5 py-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="rounded bg-navy-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-navy-700">{p.project_code}</span>
                                <Badge tone={statusTone(p.status)}>{statusLabel(p.status)}</Badge>
                              </div>
                              <Link href={`/app/projects/${p.id}`} className="mt-1 block truncate text-sm font-bold text-slate-900 hover:text-navy-700">
                                {p.title}
                              </Link>
                              <div className="mt-1 text-xs text-slate-500">
                                Stage {p.current_stage} of 10 · {item.current_stage_name ?? "In progress"} · {item.stages_approved}/{item.stages_total} stages approved
                              </div>
                            </div>
                            <Link href={`/app/projects/${p.id}`}>
                              <Button size="sm" variant="outline">
                                Open workspace <ArrowRight className="h-3.5 w-3.5" />
                              </Button>
                            </Link>
                          </div>
                          <div className="mt-3 flex items-center gap-3">
                            <Progress value={p.progress_percent} className="flex-1" />
                            <span className="w-10 text-right text-xs font-bold text-slate-700">{Math.round(p.progress_percent ?? 0)}%</span>
                          </div>
                          {item.pending_required_assignments + item.pending_milestones > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                              {item.pending_required_assignments > 0 ? (
                                <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">
                                  {item.pending_required_assignments} required assignment{item.pending_required_assignments > 1 ? "s" : ""} pending
                                </span>
                              ) : null}
                              {item.pending_milestones > 0 ? (
                                <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">
                                  {item.pending_milestones} milestone{item.pending_milestones > 1 ? "s" : ""} pending
                                </span>
                              ) : null}
                            </div>
                          ) : (
                            <div className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" /> All current requirements submitted
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>

              <div className="space-y-6">
                <Card className="overflow-hidden">
                  <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                    <div className="flex items-center gap-2">
                      <CalendarDays className="h-4 w-4 text-emerald-600" />
                      <h2 className="text-base font-bold text-slate-900">Upcoming deadlines</h2>
                    </div>
                    <Link href="/app/calendar" className="text-xs font-semibold text-navy-700 hover:underline">
                      Calendar
                    </Link>
                  </div>
                  {calendarQuery.isLoading ? (
                    <div className="space-y-3 p-5">
                      {[0, 1, 2].map((i) => (
                        <Skeleton key={i} className="h-10" />
                      ))}
                    </div>
                  ) : upcoming.length === 0 ? (
                    <p className="px-5 py-6 text-sm text-slate-500">Nothing scheduled in the next 45 days.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {upcoming.map((item) => (
                        <li key={`${item.kind}-${item.id}`} className="flex items-start gap-3 px-5 py-3">
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-navy-50 text-navy-700">
                            {item.kind === "assignment" ? <FolderKanban className="h-4 w-4" /> : item.kind === "funding_deadline" ? <Rocket className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-slate-800">{item.title}</div>
                            <div className="text-xs text-slate-500">
                              {item.kind.replace(/_/g, " ")} · {formatDate(item.due_at)}
                              {item.project_code ? ` · ${item.project_code}` : ""}
                            </div>
                          </div>
                          {item.project_id ? (
                            <Link href={item.link && item.link.startsWith("/app") ? item.link : `/app/projects/${item.project_id}`} className="text-xs font-semibold text-navy-700 hover:underline">
                              View
                            </Link>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                <Card className="p-5">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-emerald-600" />
                    <h2 className="text-sm font-bold text-slate-900">Quick actions</h2>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {[
                      { href: "/app/ideas", label: "My ideas", icon: <Lightbulb className="h-4 w-4" /> },
                      { href: "/app/library", label: "Knowledge library", icon: <BookOpen className="h-4 w-4" /> },
                      { href: "/app/passport", label: "Innovation Passport", icon: <Award className="h-4 w-4" /> },
                      { href: "/app/incubation", label: "Incubation & funding", icon: <Rocket className="h-4 w-4" /> },
                    ].map((a) => (
                      <Link
                        key={a.href}
                        href={a.href}
                        className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 transition hover:border-navy-300 hover:bg-navy-50"
                      >
                        <span className="text-navy-700">{a.icon}</span>
                        {a.label}
                      </Link>
                    ))}
                  </div>
                </Card>
              </div>
            </div>
          </>
        ) : null
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Accessible projects"
              value={projectsQuery.data?.total ?? "—"}
              hint={summary ? undefined : "Scoped to your role and assignments"}
              icon={<FolderKanban className="h-5 w-5" />}
              tone="info"
            />
            <StatCard
              label="Ideas awaiting review"
              value={canReviewIdeas ? pendingIdeasQuery.data?.total ?? "—" : "—"}
              hint={canReviewIdeas ? "Submitted ideas in your scope" : "Not available for your role"}
              icon={<Lightbulb className="h-5 w-5" />}
              tone="warn"
            />
            <StatCard
              label="Upcoming deadlines"
              value={calendar?.count ?? 0}
              hint="Across your accessible projects in the next 45 days"
              icon={<Clock className="h-5 w-5" />}
              tone="success"
            />
            <StatCard
              label="Unread notifications"
              value={notifications?.unread_count ?? 0}
              hint="Review items needing your action"
              icon={<Bell className="h-5 w-5" />}
              tone="purple"
            />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-[1.5fr_1fr]">
            <div className="space-y-6">
              {canReviewIdeas ? (
                <Card className="overflow-hidden">
                  <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">Ideas awaiting review</h2>
                      <p className="text-xs text-slate-500">Submitted ideas within your permission scope.</p>
                    </div>
                    <Link href="/app/ideas?status=submitted" className="text-xs font-semibold text-navy-700 hover:underline">
                      Review all
                    </Link>
                  </div>
                  {pendingIdeasQuery.isLoading ? (
                    <div className="space-y-3 p-5">
                      {[0, 1, 2].map((i) => (
                        <Skeleton key={i} className="h-12" />
                      ))}
                    </div>
                  ) : pendingIdeas.length === 0 ? (
                    <p className="px-5 py-6 text-sm text-slate-500">No ideas are waiting for review.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {pendingIdeas.map((idea) => (
                        <li key={idea.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                          <div className="min-w-0">
                            <Link href={`/app/ideas/${idea.id}`} className="block truncate text-sm font-semibold text-slate-800 hover:text-navy-700">
                              {idea.title}
                            </Link>
                            <div className="text-xs text-slate-500">
                              {idea.submitted_by?.full_name ?? "Unknown"} · {idea.category?.name ?? "Uncategorised"} · {relativeTime(idea.submitted_at)}
                            </div>
                          </div>
                          <Link href={`/app/ideas/${idea.id}`}>
                            <Button size="sm" variant="outline">Review</Button>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              ) : null}

              <Card className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-emerald-600" />
                    <h2 className="text-base font-bold text-slate-900">Recent projects</h2>
                  </div>
                  <Link href="/app/projects" className="text-xs font-semibold text-navy-700 hover:underline">
                    All projects
                  </Link>
                </div>
                {projectsQuery.isLoading || !canViewProjects ? (
                  <div className="space-y-3 p-5">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-12" />
                    ))}
                  </div>
                ) : recentProjects.length === 0 ? (
                  <p className="px-5 py-6 text-sm text-slate-500">No projects are accessible to your account yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {recentProjects.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] font-bold text-navy-700">{p.project_code}</span>
                            <Badge tone={statusTone(p.status)}>{statusLabel(p.status)}</Badge>
                          </div>
                          <Link href={`/app/projects/${p.id}`} className="mt-0.5 block truncate text-sm font-semibold text-slate-800 hover:text-navy-700">
                            {p.title}
                          </Link>
                          <div className="text-xs text-slate-500">
                            {p.owner?.full_name ?? "Unassigned"} · Stage {p.current_stage} · {p.department?.name ?? "—"}
                          </div>
                        </div>
                        <Link href={`/app/projects/${p.id}`}>
                          <Button size="sm" variant="outline">Open</Button>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>

            <div className="space-y-6">
              <Card className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                  <div className="flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-emerald-600" />
                    <h2 className="text-base font-bold text-slate-900">Upcoming deadlines</h2>
                  </div>
                  <Link href="/app/calendar" className="text-xs font-semibold text-navy-700 hover:underline">
                    Calendar
                  </Link>
                </div>
                {upcoming.length === 0 ? (
                  <p className="px-5 py-6 text-sm text-slate-500">Nothing scheduled in the next 45 days.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {upcoming.map((item) => (
                      <li key={`${item.kind}-${item.id}`} className="px-5 py-3">
                        <div className="text-sm font-semibold text-slate-800">{item.title}</div>
                        <div className="text-xs text-slate-500">
                          {item.kind.replace(/_/g, " ")} · {formatDate(item.due_at)} {item.project_code ? `· ${item.project_code}` : ""}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                  <h2 className="text-base font-bold text-slate-900">Recent notifications</h2>
                  <Link href="/app/notifications" className="text-xs font-semibold text-navy-700 hover:underline">
                    View all
                  </Link>
                </div>
                {notifications && notifications.items.length > 0 ? (
                  <ul className="divide-y divide-slate-100">
                    {notifications.items.slice(0, 5).map((n) => (
                      <li key={n.id} className="px-5 py-3">
                        <div className="flex items-start gap-2">
                          {!n.is_read ? <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" /> : <span className="mt-1.5 h-2 w-2 shrink-0" />}
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-slate-800">{n.title}</div>
                            <div className="line-clamp-2 text-xs text-slate-500">{n.body}</div>
                            <div className="mt-0.5 text-[11px] text-slate-400">{formatDateTime(n.created_at)}</div>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-5 py-6 text-sm text-slate-500">You have no notifications.</p>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
