"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, CalendarDays, FolderKanban, RefreshCw, Users } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";

import { AiTab } from "@/components/project/ai-tab";
import { AssignmentsTab } from "@/components/project/assignments-tab";
import { CollaborationTab } from "@/components/project/collaboration-tab";
import { DocumentsTab } from "@/components/project/documents-tab";
import { GradesTab } from "@/components/project/grades-tab";
import { OverviewTab } from "@/components/project/overview-tab";
import { ResearchTab } from "@/components/project/research-tab";
import { RoadmapTab } from "@/components/project/roadmap-tab";
import { SessionsTab } from "@/components/project/sessions-tab";
import { TasksTab } from "@/components/project/tasks-tab";
import { VentureTab } from "@/components/project/venture-tab";
import { Badge, Button, ErrorState, PageLoader, Progress, Tabs } from "@/components/ui";
import { ApiError, api, errorMessage } from "@/lib/api";
import { hasAnyPerm, useAuthStore } from "@/lib/auth-store";
import { formatDate, statusLabel, statusTone } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import type { ProjectDetail } from "@/lib/types";

export default function ProjectWorkspacePage() {
  const params = useParams<{ id: string }>();
  const projectId = params?.id ?? "";
  const user = useAuthStore((s) => s.user);
  const [tab, setTab] = useQueryParam("tab", "overview");

  const projectQuery = useQuery({
    queryKey: ["project", projectId],
    queryFn: () => api.get<ProjectDetail>(`/projects/${projectId}`),
    enabled: Boolean(projectId),
    retry: (count, err) => !(err instanceof ApiError && (err.status === 404 || err.status === 403)) && count < 1,
  });

  if (projectQuery.isLoading) return <PageLoader label="Loading project workspace…" />;
  if (projectQuery.isError) {
    const err = projectQuery.error;
    const notFound = err instanceof ApiError && (err.status === 404 || err.status === 403);
    return (
      <div className="mx-auto max-w-xl py-10">
        <ErrorState
          message={notFound ? "This project does not exist or you do not have access to it." : errorMessage(err)}
          onRetry={() => projectQuery.refetch()}
        />
        <div className="mt-4 text-center">
          <Link href="/app/projects">
            <Button variant="outline">
              <ArrowLeft className="h-4 w-4" /> Back to projects
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  const project = projectQuery.data;
  if (!project) return null;

  const v = project.viewer;
  const canSeeAssessments =
    hasAnyPerm(user, ["assessments:view_all", "assessments:approve", "assessments:grade_supervisor", "assessments:grade_panel"]) ||
    v.can_review;
  const canSeeAi = v.is_member || v.is_supervisor || v.is_mentor || v.can_review;
  const canSeeTasks = v.is_member || v.is_supervisor || v.is_mentor || v.can_review;
  const isArchived = project.status === "archived";

  const tabs = [
    { value: "overview", label: "Overview" },
    { value: "roadmap", label: "Roadmap" },
    { value: "assignments", label: "Assignments" },
    { value: "tasks", label: "Tasks", hidden: !canSeeTasks },
    { value: "sessions", label: "Mentorship" },
    { value: "collaboration", label: "Discussion" },
    { value: "documents", label: "Documents" },
    { value: "research", label: "Research" },
    { value: "ai", label: "AI Mentor", hidden: !canSeeAi },
    { value: "venture", label: "Venture & Incubation" },
    { value: "assessments", label: "Assessment & Grades", hidden: !canSeeAssessments },
  ];

  const activeTab = tabs.some((t) => t.value === tab && !t.hidden) ? tab : "overview";

  return (
    <div>
      <div className="mb-4">
        <Link href="/app/projects" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-navy-700">
          <ArrowLeft className="h-3.5 w-3.5" /> All projects
        </Link>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-navy-50 px-2 py-0.5 font-mono text-[11px] font-bold text-navy-700">
                {project.project_code}
              </span>
              <Badge tone={statusTone(project.status)}>{statusLabel(project.status)}</Badge>
              <Badge tone={statusTone(project.stage_status)}>
                Stage {project.current_stage} · {statusLabel(project.stage_status)}
              </Badge>
              {project.incubation_status !== "not_applied" ? (
                <Badge tone={project.incubation_status === "incubating" ? "purple" : "info"}>
                  Incubation: {statusLabel(project.incubation_status)}
                </Badge>
              ) : null}
              {project.is_startup ? <Badge tone="info">Startup</Badge> : null}
              {project.visibility === "public" ? <Badge tone="success">Public</Badge> : null}
              {isArchived ? <Badge tone="danger">Archived</Badge> : null}
            </div>
            <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">{project.title}</h1>
            {project.summary ? <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">{project.summary}</p> : null}
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <FolderKanban className="h-3.5 w-3.5" /> {project.category?.name ?? "Uncategorised"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" /> Owner: {project.owner?.full_name ?? "—"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5" /> Started {formatDate(project.start_date)}
                {project.target_end_date ? ` · Target ${formatDate(project.target_end_date)}` : ""}
              </span>
              <span>
                {project.stages_summary.approved} of {project.stages_summary.total} stages approved
              </span>
            </div>
          </div>
          <div className="w-full max-w-xs">
            <div className="mb-1.5 flex items-center justify-between text-xs text-slate-500">
              <span>Overall progress</span>
              <span className="font-bold text-slate-800">{Math.round(project.progress_percent ?? 0)}%</span>
            </div>
            <Progress value={project.progress_percent} />
            {project.current_stage_detail ? (
              <div className="mt-2 text-xs text-slate-500">
                Current: <span className="font-semibold text-slate-700">{project.current_stage_detail.name}</span>
              </div>
            ) : null}
            <div className="mt-3 flex justify-end">
              <Button size="sm" variant="ghost" onClick={() => projectQuery.refetch()}>
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </Button>
            </div>
          </div>
        </div>
      </div>

      {isArchived ? (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" /> This project is archived and read-only. Contact the innovation office if it needs
            to be restored.
          </span>
        </div>
      ) : null}

      <Tabs items={tabs} value={activeTab} onChange={setTab} className="mt-5" />

      <div className="mt-5">
        {activeTab === "overview" ? <OverviewTab project={project} /> : null}
        {activeTab === "roadmap" ? <RoadmapTab project={project} /> : null}
        {activeTab === "assignments" ? <AssignmentsTab project={project} /> : null}
        {activeTab === "tasks" ? <TasksTab project={project} /> : null}
        {activeTab === "sessions" ? <SessionsTab project={project} /> : null}
        {activeTab === "collaboration" ? <CollaborationTab project={project} /> : null}
        {activeTab === "documents" ? <DocumentsTab project={project} /> : null}
        {activeTab === "research" ? <ResearchTab project={project} /> : null}
        {activeTab === "ai" ? <AiTab project={project} /> : null}
        {activeTab === "venture" ? <VentureTab project={project} /> : null}
        {activeTab === "assessments" ? <GradesTab project={project} /> : null}
      </div>
    </div>
  );
}
