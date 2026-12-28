"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  BarChart3,
  BookOpen,
  Building2,
  Download,
  FileSpreadsheet,
  FolderKanban,
  GraduationCap,
  Lightbulb,
  Rocket,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Progress,
  Select,
  Skeleton,
  Tabs,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, downloadFile, errorMessage, queryString } from "@/lib/api";
import { hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDateTime, formatNumber, statusLabel, statusTone, titleCase } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import type { AIUsageSummary, DepartmentsAnalytics, MySummary, OverviewAnalytics } from "@/lib/types";

// The API returns facilities from /university/faculties; alias avoids a hard dependency on the generated types.
type FacultyRow = { id: string; name: string; code: string };

type Tab = "mine" | "overview" | "departments" | "sessions" | "supervisors";

interface SessionsResponse {
  scope: string;
  generated_at: string;
  count: number;
  items: {
    id: string;
    name: string;
    start_date: string | null;
    end_date: string | null;
    is_current: boolean;
    status: string;
    semester_count: number;
    students: number;
    projects_started: number;
    projects_completed: number;
    grades_total: number;
    published_grades: number;
    avg_published_percentage: number | null;
    letter_distribution: Record<string, number>;
    semesters: { id: string; name: string; sequence: number; is_current: boolean; is_locked: boolean }[];
  }[];
}

interface SupervisorsResponse {
  scope: string;
  generated_at: string;
  count: number;
  items: {
    supervisor: { id: string; full_name: string; email: string } | null;
    staff_profile: {
      staff_number: string | null;
      title: string | null;
      department: string | null;
      faculty: string | null;
    };
    supervised_projects: number;
    active_mentees: number;
    pending_reviews: number;
    reviews_completed: number;
    avg_review_turnaround_hours: number | null;
    stages_approved: number;
    mentorship_sessions_total: number;
    mentorship_sessions_completed: number;
  }[];
}

function StatCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: React.ReactNode;
}) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
        {icon ? <span className="text-emerald-600">{icon}</span> : null}
      </div>
      <div className="mt-1.5 text-2xl font-extrabold text-navy-900">{value}</div>
      {hint ? <div className="mt-0.5 text-[11px] text-slate-500">{hint}</div> : null}
    </Card>
  );
}

function UsageBlock({ usage }: { usage: AIUsageSummary }) {
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Activity className="h-4 w-4 text-violet-600" /> AI usage — last {usage.period_days} days
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Every AI call is logged with provider, feature, tokens and estimated cost.
          </p>
        </div>
        <Badge tone="purple">{formatNumber(usage.total_tokens)} tokens</Badge>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Calls" value={formatNumber(usage.total_calls)} />
        <StatCard label="Tokens" value={formatNumber(usage.total_tokens)} />
        <StatCard label="Est. cost" value={`$${usage.total_cost_estimate.toFixed(2)}`} />
        <StatCard
          label="Institution budget"
          value={formatNumber(usage.institution_monthly_budget)}
          hint={usage.tokens_used_today != null ? `${formatNumber(usage.tokens_used_today)} tokens today` : undefined}
        />
      </div>
      {(usage.by_feature.length > 0 || usage.by_provider.length > 0) && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">By feature</div>
            {usage.by_feature.length === 0 ? (
              <p className="text-xs text-slate-500">No usage recorded.</p>
            ) : (
              <div className="space-y-1.5">
                {usage.by_feature.map((f) => (
                  <div key={f.feature} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-xs">
                    <span className="font-semibold text-slate-700">{titleCase(f.feature)}</span>
                    <span className="text-slate-500">
                      {formatNumber(f.calls)} calls · {formatNumber(f.tokens)} tokens · ${f.cost.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">By provider</div>
            {usage.by_provider.length === 0 ? (
              <p className="text-xs text-slate-500">No usage recorded.</p>
            ) : (
              <div className="space-y-1.5">
                {usage.by_provider.map((p) => (
                  <div key={p.provider} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-xs">
                    <span className="font-semibold text-slate-700">{p.provider}</span>
                    <span className="text-slate-500">
                      {formatNumber(p.calls)} calls · {formatNumber(p.tokens)} tokens · ${p.cost.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

export default function AnalyticsPage() {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();

  const canOwn = hasPerm(user, "analytics:view_own");
  const canUniversity = hasPerm(user, "analytics:view_university");
  const canDept = canUniversity || hasPerm(user, "analytics:view_department");
  const canExport = hasPerm(user, "analytics:export");

  const tabs = useMemo(
    () => [
      { value: "mine", label: "My progress", hidden: !canOwn },
      { value: "overview", label: "University overview", hidden: !canUniversity },
      { value: "departments", label: "Departments", hidden: !canDept },
      { value: "sessions", label: "Academic sessions", hidden: !canDept },
      { value: "supervisors", label: "Supervision load", hidden: !canDept },
    ],
    [canOwn, canUniversity, canDept],
  );
  const firstVisible = (tabs.find((t) => !t.hidden)?.value ?? "mine") as Tab;
  const [requestedTab, setRequestedTab] = useQueryParam("tab", "");
  const tab = tabs.some((t) => t.value === requestedTab && !t.hidden) ? (requestedTab as Tab) : firstVisible;
  const setTab = (next: Tab) => setRequestedTab(next === firstVisible ? "" : next);
  const activeTab = tab;

  const [facultyId, setFacultyId] = useState("");
  const [supervisorDeptId, setSupervisorDeptId] = useState("");
  const [exporting, setExporting] = useState("");

  const summaryQuery = useQuery({
    queryKey: ["analytics", "my-summary"],
    queryFn: () => api.get<MySummary>("/analytics/my-summary"),
    enabled: canOwn && activeTab === "mine",
    retry: 0,
  });
  const overviewQuery = useQuery({
    queryKey: ["analytics", "overview"],
    queryFn: () => api.get<OverviewAnalytics>("/analytics/overview"),
    enabled: canUniversity && activeTab === "overview",
    retry: 0,
  });
  const departmentsQuery = useQuery({
    queryKey: ["analytics", "departments", facultyId],
    queryFn: () => api.get<DepartmentsAnalytics>(`/analytics/departments${queryString({ faculty_id: facultyId || undefined })}`),
    enabled: canDept && (activeTab === "departments" || activeTab === "supervisors"),
    retry: 0,
  });
  const facultiesQuery = useQuery({
    queryKey: ["faculties"],
    queryFn: () => api.get<FacultyRow[]>("/university/faculties"),
    enabled: canDept && (activeTab === "departments" || activeTab === "supervisors"),
    retry: 0,
  });
  const sessionsQuery = useQuery({
    queryKey: ["analytics", "sessions"],
    queryFn: () => api.get<SessionsResponse>("/analytics/sessions"),
    enabled: canDept && activeTab === "sessions",
    retry: 0,
  });
  const supervisorsQuery = useQuery({
    queryKey: ["analytics", "supervisors", supervisorDeptId],
    queryFn: () => api.get<SupervisorsResponse>(`/analytics/supervisors${queryString({ department_id: supervisorDeptId || undefined })}`),
    enabled: canDept && activeTab === "supervisors",
    retry: 0,
  });

  async function exportReport(report: "overview" | "departments" | "grades", format: "csv" | "xlsx" | "pdf") {
    const key = `${report}-${format}`;
    setExporting(key);
    try {
      await downloadFile(
        `/analytics/export${queryString({
          report,
          format,
          faculty_id: report === "departments" && facultyId ? facultyId : undefined,
        })}`,
        `aust-${report}.${format}`,
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExporting("");
    }
  }

  const overview = overviewQuery.data;
  const deptList = departmentsQuery.data?.items ?? [];
  const facilityList = facultiesQuery.data ?? [];
  const visibleTabs = tabs.filter((t) => !t.hidden);

  return (
    <div>
      <PageHeader
        eyebrow="Insights"
        title="Analytics"
        description="Evidence-based insight into innovation activity, progression, assessment and mentorship — scoped to your permissions."
        actions={
          canExport ? (
            <div className="flex flex-wrap gap-2">
              {(["csv", "xlsx", "pdf"] as const).map((fmt) => (
                <Button
                  key={fmt}
                  size="sm"
                  variant="outline"
                  loading={exporting === `departments-${fmt}`}
                  onClick={() => exportReport("departments", fmt)}
                >
                  <Download className="h-3.5 w-3.5" /> Departments .{fmt}
                </Button>
              ))}
            </div>
          ) : undefined
        }
      />

      {visibleTabs.length === 0 ? (
        <EmptyState
          title="Analytics are not available for your role"
          description="Your roles do not include permission to view analytics."
        />
      ) : (
        <>
          {visibleTabs.length > 1 ? (
            <Tabs items={tabs} value={activeTab} onChange={(v) => setTab(v as Tab)} className="mb-5" />
          ) : null}

          {activeTab === "mine" ? (
            summaryQuery.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-24" />
                <Skeleton className="h-48" />
              </div>
            ) : summaryQuery.isError ? (
              <ErrorState message={errorMessage(summaryQuery.error)} onRetry={() => summaryQuery.refetch()} />
            ) : summaryQuery.data ? (
              <MyProgress data={summaryQuery.data} />
            ) : null
          ) : null}

          {activeTab === "overview" && canUniversity ? (
            overviewQuery.isLoading ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                  <Skeleton key={i} className="h-24" />
                ))}
              </div>
            ) : overviewQuery.isError ? (
              <ErrorState message={errorMessage(overviewQuery.error)} onRetry={() => overviewQuery.refetch()} />
            ) : overview ? (
              <div className="space-y-5">
                <div className="flex flex-wrap gap-2">
                  {(["overview", "grades"] as const).flatMap((report) =>
                    (["csv", "xlsx", "pdf"] as const).map((fmt) => (
                      <Button
                        key={`${report}-${fmt}`}
                        size="sm"
                        variant="outline"
                        loading={exporting === `${report}-${fmt}`}
                        onClick={() => exportReport(report, fmt)}
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" /> {titleCase(report)} .{fmt}
                      </Button>
                    )),
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard label="Active users" value={formatNumber(overview.users.active)} hint={`${formatNumber(overview.users.total)} total · ${formatNumber(overview.users.new_last_30_days)} new in 30 days`} icon={<Users className="h-4 w-4" />} />
                  <StatCard label="Students" value={formatNumber(overview.users.students)} hint={`${formatNumber(overview.users.staff)} staff`} icon={<GraduationCap className="h-4 w-4" />} />
                  <StatCard label="Ideas" value={formatNumber(overview.ideas.total)} hint={Object.entries(overview.ideas.by_status).map(([k, v]) => `${statusLabel(k)}: ${v}`).join(" · ")} icon={<Lightbulb className="h-4 w-4" />} />
                  <StatCard label="Projects" value={formatNumber(overview.projects.total)} hint={`Avg progress ${overview.projects.avg_progress != null ? `${overview.projects.avg_progress.toFixed(0)}%` : "—"}`} icon={<FolderKanban className="h-4 w-4" />} />
                  <StatCard label="Startups" value={formatNumber(overview.projects.startups)} hint={`${overview.projects.verified_startups} verified · ${overview.projects.incubating} incubating`} icon={<Rocket className="h-4 w-4" />} />
                  <StatCard label="Published grades" value={formatNumber(overview.grades.published)} hint={`Avg ${overview.grades.avg_published_percentage != null ? `${overview.grades.avg_published_percentage.toFixed(1)}%` : "—"} · ${overview.appeals.open} open appeal(s)`} icon={<GraduationCap className="h-4 w-4" />} />
                  <StatCard label="Mentorship sessions" value={formatNumber(overview.mentorship.sessions_total)} hint={`${overview.mentorship.upcoming} upcoming`} icon={<Users className="h-4 w-4" />} />
                  <StatCard label="Library resources" value={formatNumber(overview.library.resources)} hint={`${overview.library.published} published · ${overview.library.chunks} chunks`} icon={<BookOpen className="h-4 w-4" />} />
                  <StatCard label="Passports" value={formatNumber(overview.passport.passports)} hint={`${overview.passport.entries} entries · ${overview.passport.verified_entries} verified`} icon={<BarChart3 className="h-4 w-4" />} />
                </div>

                <div className="grid gap-5 lg:grid-cols-2">
                  <Card className="p-5">
                    <h2 className="text-base font-bold text-slate-900">Assessment & grading pipeline</h2>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                      {Object.entries(overview.grades.by_status).map(([k, v]) => (
                        <div key={k} className="rounded-lg bg-slate-50 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-slate-400">{statusLabel(k)}</div>
                          <div className="text-lg font-extrabold text-navy-900">{v}</div>
                        </div>
                      ))}
                    </div>
                    <h3 className="mt-4 text-sm font-bold text-slate-800">Letter distribution</h3>
                    {Object.keys(overview.grades.letter_distribution).length === 0 ? (
                      <p className="mt-1 text-xs text-slate-500">No published grades yet.</p>
                    ) : (
                      <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                        {Object.entries(overview.grades.letter_distribution).map(([letter, count]) => (
                          <div key={letter} className="flex items-center justify-between rounded-lg bg-emerald-50 px-3 py-1.5">
                            <span className="font-bold text-emerald-800">{letter}</span>
                            <span className="font-semibold text-emerald-700">{count}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-4 text-xs text-slate-600">
                      Assessments: <span className="font-bold">{overview.assessments.total}</span> · AI suggestions:{" "}
                      <span className="font-bold">{overview.assessments.ai_suggestions}</span> (never official)
                    </div>
                  </Card>

                  <Card className="p-5">
                    <h2 className="text-base font-bold text-slate-900">Stage pipeline</h2>
                    <div className="mt-3 space-y-2">
                      {overview.stages.pipeline.map((s) => {
                        const total = Math.max(s.approved + s.active + s.submitted + s.revision_requested + s.locked, 1);
                        return (
                          <div key={s.stage_number}>
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-slate-700">
                                Stage {s.stage_number} · {s.name}
                              </span>
                              <span className="text-slate-500">
                                {s.approved} approved · {s.active + s.submitted} in progress
                              </span>
                            </div>
                            <Progress value={(s.approved / total) * 100} className="mt-1 h-1.5" />
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                </div>

                <div className="grid gap-5 lg:grid-cols-2">
                  <Card className="p-5">
                    <h2 className="text-base font-bold text-slate-900">Projects by department</h2>
                    {overview.projects.by_department.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">No project data yet.</p>
                    ) : (
                      <div className="mt-3 space-y-2">
                        {overview.projects.by_department.slice(0, 12).map((d) => {
                          const max = Math.max(...overview.projects.by_department.map((x) => x.count), 1);
                          return (
                            <div key={d.department_id}>
                              <div className="flex justify-between text-xs">
                                <span className="text-slate-700">{d.name}</span>
                                <span className="font-semibold text-slate-800">{d.count}</span>
                              </div>
                              <Progress value={(d.count / max) * 100} className="mt-0.5 h-1.5" />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </Card>
                  <Card className="p-5">
                    <h2 className="text-base font-bold text-slate-900">Incubation & funding</h2>
                    <div className="mt-3 space-y-3 text-xs">
                      <div>
                        <div className="font-bold uppercase tracking-wide text-slate-400">Incubation applications</div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {Object.entries(overview.incubation.applications_by_status).length === 0 ? (
                            <span className="text-slate-500">None yet</span>
                          ) : (
                            Object.entries(overview.incubation.applications_by_status).map(([k, v]) => (
                              <Badge key={k} tone={statusTone(k)}>
                                {statusLabel(k)}: {v}
                              </Badge>
                            ))
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="font-bold uppercase tracking-wide text-slate-400">Funding applications</div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {Object.entries(overview.incubation.funding_applications_by_status).length === 0 ? (
                            <span className="text-slate-500">None yet</span>
                          ) : (
                            Object.entries(overview.incubation.funding_applications_by_status).map(([k, v]) => (
                              <Badge key={k} tone={statusTone(k)}>
                                {statusLabel(k)}: {v}
                              </Badge>
                            ))
                          )}
                        </div>
                      </div>
                      <div className="text-slate-600">
                        Active funding opportunities: <span className="font-bold">{overview.incubation.funding_opportunities_active}</span>
                      </div>
                    </div>
                  </Card>
                </div>

                <UsageBlock usage={overview.ai_usage} />

                {overview.trends.length > 0 ? (
                  <Card className="p-5">
                    <h2 className="text-base font-bold text-slate-900">Monthly trends</h2>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[480px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-400">
                            <th className="py-2 pr-4">Month</th>
                            <th className="py-2 pr-4">Projects created</th>
                            <th className="py-2 pr-4">Ideas submitted</th>
                            <th className="py-2 pr-4">Stages approved</th>
                            <th className="py-2">Grades published</th>
                          </tr>
                        </thead>
                        <tbody>
                          {overview.trends.map((t) => (
                            <tr key={t.month} className="border-b border-slate-100 text-slate-700">
                              <td className="py-2 pr-4 font-semibold">{t.month}</td>
                              <td className="py-2 pr-4">{t.projects_created}</td>
                              <td className="py-2 pr-4">{t.ideas_submitted}</td>
                              <td className="py-2 pr-4">{t.stages_approved}</td>
                              <td className="py-2">{t.grades_published}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                ) : null}
              </div>
            ) : null
          ) : null}

          {activeTab === "departments" && canDept ? (
            <div className="space-y-4">
              <Card className="flex flex-wrap items-end gap-3 p-4">
                <div>
                  <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500" htmlFor="analytics-faculty">
                    Filter by faculty
                  </label>
                  <Select id="analytics-faculty" value={facultyId} onChange={(e) => setFacultyId(e.target.value)} className="w-full sm:w-72">
                    <option value="">All faculties in my scope</option>
                    {facilityList.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </Select>
                </div>
                {departmentsQuery.data ? (
                  <div className="ml-auto text-xs text-slate-500">
                    Scope: <span className="font-semibold text-slate-700">{titleCase(departmentsQuery.data.scope)}</span> ·{" "}
                    {departmentsQuery.data.count} department(s)
                  </div>
                ) : null}
              </Card>

              {departmentsQuery.isLoading ? (
                <div className="grid gap-4 md:grid-cols-2">
                  {[0, 1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-64" />
                  ))}
                </div>
              ) : departmentsQuery.isError ? (
                <ErrorState message={errorMessage(departmentsQuery.error)} onRetry={() => departmentsQuery.refetch()} />
              ) : deptList.length === 0 ? (
                <EmptyState
                  icon={<Building2 className="h-7 w-7" />}
                  title="No departments in scope"
                  description="No departments match the current filter or your analytics scope."
                />
              ) : (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {deptList.map((d) => (
                    <Card key={d.id} className="p-5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{d.faculty?.name ?? "Faculty"}</div>
                          <h3 className="mt-0.5 text-base font-bold text-slate-900">{d.name}</h3>
                          <div className="text-[11px] text-slate-400">{d.code}</div>
                        </div>
                        <Badge tone="info">{d.students} students</Badge>
                      </div>
                      <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                        <div className="rounded-lg bg-slate-50 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Projects</div>
                          <div className="text-lg font-extrabold text-navy-900">{d.projects_total}</div>
                          <div className="text-[10px] text-slate-500">
                            {d.projects_active} active · {d.projects_completed} completed
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-50 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Startups</div>
                          <div className="text-lg font-extrabold text-navy-900">{d.startups}</div>
                          <div className="text-[10px] text-slate-500">{d.startups_verified} verified · {d.projects_incubating} incubating</div>
                        </div>
                        <div className="rounded-lg bg-slate-50 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Ideas submitted</div>
                          <div className="text-lg font-extrabold text-navy-900">{d.ideas_submitted}</div>
                          <div className="text-[10px] text-slate-500">{d.stage_approvals} stage approvals</div>
                        </div>
                        <div className="rounded-lg bg-slate-50 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Published grades</div>
                          <div className="text-lg font-extrabold text-navy-900">{d.published_grades}</div>
                          <div className="text-[10px] text-slate-500">
                            Avg {d.avg_published_percentage != null ? `${d.avg_published_percentage.toFixed(1)}%` : "—"}
                          </div>
                        </div>
                      </div>
                      <div className="mt-3">
                        <div className="flex justify-between text-[11px] text-slate-500">
                          <span>Average project progress</span>
                          <span className="font-semibold text-slate-700">{d.avg_progress != null ? `${d.avg_progress.toFixed(0)}%` : "—"}</span>
                        </div>
                        <Progress value={d.avg_progress ?? 0} className="mt-1 h-1.5" />
                      </div>
                      {Object.keys(d.letter_distribution).length > 0 ? (
                        <div className="mt-3 flex flex-wrap gap-1">
                          {Object.entries(d.letter_distribution).map(([letter, count]) => (
                            <span key={letter} className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                              {letter}: {count}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </Card>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {activeTab === "sessions" && canDept ? (
            sessionsQuery.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-40" />
                <Skeleton className="h-40" />
              </div>
            ) : sessionsQuery.isError ? (
              <ErrorState message={errorMessage(sessionsQuery.error)} onRetry={() => sessionsQuery.refetch()} />
            ) : (sessionsQuery.data?.items ?? []).length === 0 ? (
              <EmptyState title="No academic sessions yet" description="Create academic sessions in University Setup to see session analytics." />
            ) : (
              <div className="space-y-4">
                {(sessionsQuery.data?.items ?? []).map((s) => (
                  <Card key={s.id} className="p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-bold text-slate-900">{s.name}</h3>
                          {s.is_current ? <Badge tone="success">Current</Badge> : null}
                          <Badge tone={statusTone(s.status)}>{statusLabel(s.status)}</Badge>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {s.start_date ?? "—"} to {s.end_date ?? "—"} · {s.semester_count} semester(s) · {s.students} students
                        </div>
                        {s.semesters.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {s.semesters.map((sem) => (
                              <Badge key={sem.id} tone={sem.is_locked ? "danger" : sem.is_current ? "info" : "neutral"}>
                                {sem.name}
                                {sem.is_locked ? " · locked" : sem.is_current ? " · current" : ""}
                              </Badge>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                        <div className="rounded-lg bg-slate-50 px-3 py-2">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Started</div>
                          <div className="text-lg font-extrabold text-navy-900">{s.projects_started}</div>
                        </div>
                        <div className="rounded-lg bg-slate-50 px-3 py-2">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Completed</div>
                          <div className="text-lg font-extrabold text-navy-900">{s.projects_completed}</div>
                        </div>
                        <div className="rounded-lg bg-slate-50 px-3 py-2">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Grades</div>
                          <div className="text-lg font-extrabold text-navy-900">{s.published_grades}</div>
                        </div>
                        <div className="rounded-lg bg-slate-50 px-3 py-2">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Avg %</div>
                          <div className="text-lg font-extrabold text-navy-900">
                            {s.avg_published_percentage != null ? `${s.avg_published_percentage.toFixed(1)}%` : "—"}
                          </div>
                        </div>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )
          ) : null}

          {activeTab === "supervisors" && canDept ? (
            <div className="space-y-4">
              <Card className="flex flex-wrap items-end gap-3 p-4">
                <div>
                  <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500" htmlFor="supervisor-dept">
                    Department
                  </label>
                  <Select id="supervisor-dept" value={supervisorDeptId} onChange={(e) => setSupervisorDeptId(e.target.value)} className="w-full sm:w-72">
                    <option value="">All departments in scope</option>
                    {deptList.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                </div>
                {supervisorsQuery.data ? (
                  <div className="ml-auto text-xs text-slate-500">{supervisorsQuery.data.count} supervisor(s) with active assignments</div>
                ) : null}
              </Card>
              {supervisorsQuery.isLoading ? (
                <div className="space-y-2">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-24" />
                  ))}
                </div>
              ) : supervisorsQuery.isError ? (
                <ErrorState message={errorMessage(supervisorsQuery.error)} onRetry={() => supervisorsQuery.refetch()} />
              ) : (supervisorsQuery.data?.items ?? []).length === 0 ? (
                <EmptyState title="No supervisors found" description="No active supervision assignments exist in this scope." />
              ) : (
                <Card className="overflow-x-auto p-0">
                  <table className="w-full min-w-[820px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                        <th className="px-4 py-3">Supervisor</th>
                        <th className="px-4 py-3">Department</th>
                        <th className="px-4 py-3">Projects</th>
                        <th className="px-4 py-3">Mentees</th>
                        <th className="px-4 py-3">Pending reviews</th>
                        <th className="px-4 py-3">Completed</th>
                        <th className="px-4 py-3">Avg turnaround</th>
                        <th className="px-4 py-3">Sessions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(supervisorsQuery.data?.items ?? []).map((row) => (
                        <tr key={row.supervisor?.id ?? row.staff_profile.staff_number ?? Math.random()} className="border-b border-slate-100 text-slate-700">
                          <td className="px-4 py-3">
                            <div className="font-bold text-slate-900">{row.supervisor?.full_name ?? "—"}</div>
                            <div className="text-[11px] text-slate-400">{row.staff_profile.title ?? ""} {row.staff_profile.staff_number ?? ""}</div>
                          </td>
                          <td className="px-4 py-3">{row.staff_profile.department ?? "—"}</td>
                          <td className="px-4 py-3 font-semibold">{row.supervised_projects}</td>
                          <td className="px-4 py-3">{row.active_mentees}</td>
                          <td className="px-4 py-3">
                            <Badge tone={row.pending_reviews > 0 ? "warn" : "neutral"}>{row.pending_reviews}</Badge>
                          </td>
                          <td className="px-4 py-3">{row.reviews_completed}</td>
                          <td className="px-4 py-3">
                            {row.avg_review_turnaround_hours != null ? `${row.avg_review_turnaround_hours.toFixed(1)}h` : "—"}
                          </td>
                          <td className="px-4 py-3">
                            {row.mentorship_sessions_completed}/{row.mentorship_sessions_total} completed
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              )}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function MyProgress({ data }: { data: MySummary }) {
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Projects" value={data.projects_count} icon={<FolderKanban className="h-4 w-4" />} />
        <StatCard
          label="Published grades"
          value={data.published_grades_count}
          hint={data.average_published_percentage != null ? `Average ${data.average_published_percentage.toFixed(1)}%` : "No published grades yet"}
          icon={<GraduationCap className="h-4 w-4" />}
        />
        <StatCard
          label="Passport entries"
          value={data.passport?.entries_total ?? 0}
          hint={data.passport ? `${data.passport.verified_entries} verified · ${data.passport.passport_number}` : "No passport yet"}
          icon={<BookOpen className="h-4 w-4" />}
        />
        <StatCard
          label="AI tokens used"
          value={formatNumber(data.ai_usage.total_tokens)}
          hint={`${formatNumber(data.ai_usage.total_calls)} calls in ${data.ai_usage.period_days} days`}
          icon={<Activity className="h-4 w-4" />}
        />
      </div>

      <Card className="p-5">
        <h2 className="text-base font-bold text-slate-900">My projects</h2>
        {data.projects.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">You have not joined any projects yet. Submit an idea to start your innovation journey.</p>
        ) : (
          <div className="mt-3 space-y-3">
            {data.projects.map((row) => (
              <div key={row.project.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-bold text-navy-700">{row.project.project_code}</span>
                      <span className="text-sm font-bold text-slate-900">{row.project.title}</span>
                      <Badge tone={statusTone(row.project.status)}>{statusLabel(row.project.status)}</Badge>
                      <Badge tone="info">{titleCase(row.role)}</Badge>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      Stage {row.project.current_stage}
                      {row.current_stage_name ? ` · ${row.current_stage_name}` : ""} · {row.stages_approved}/{row.stages_total} stages approved
                    </div>
                  </div>
                  <div className="text-right text-xs">
                    <div className="font-bold text-slate-800">{Math.round(row.project.progress_percent ?? 0)}%</div>
                    <div className="text-slate-500">overall progress</div>
                  </div>
                </div>
                <Progress value={row.project.progress_percent ?? 0} className="mt-3 h-1.5" />
                <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-500">
                  <span>{row.pending_required_assignments} pending assignment(s)</span>
                  <span>{row.pending_milestones} pending milestone(s)</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {data.grades.length > 0 ? (
        <Card className="p-5">
          <h2 className="text-base font-bold text-slate-900">My published grades</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {data.grades.map((g) => (
              <div key={g.id} className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3">
                <div>
                  <div className="text-sm font-bold text-slate-800">{g.project?.title ?? "Project"}</div>
                  <div className="text-[11px] text-slate-500">{formatDateTime(g.published_at)}</div>
                </div>
                <div className="text-right">
                  <div className="text-lg font-extrabold text-navy-900">{g.letter_grade ?? "—"}</div>
                  <div className="text-[11px] text-slate-500">{g.percentage != null ? `${g.percentage.toFixed(1)}%` : ""}</div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <UsageBlock usage={data.ai_usage} />
    </div>
  );
}
