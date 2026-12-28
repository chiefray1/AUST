"use client";

import type { ProjectDetail } from "@/lib/types";

export interface ProjectTabProps {
  project: ProjectDetail;
}

export type RefreshProject = () => Promise<void> | void;
