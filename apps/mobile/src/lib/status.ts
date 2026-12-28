import type { SessionUser } from '../api/types';
import type { Tone } from '../theme';
import { titleCase } from './format';

export interface StatusDisplay {
  label: string;
  tone: Tone;
}

const STATUS_MAP: Record<string, StatusDisplay> = {
  // Project lifecycle
  active: { label: 'Active', tone: 'success' },
  on_hold: { label: 'On hold', tone: 'warn' },
  completed: { label: 'Completed', tone: 'info' },
  incubating: { label: 'Incubating', tone: 'purple' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
  archived: { label: 'Archived', tone: 'neutral' },
  // Stage / milestone / task / submission generic
  locked: { label: 'Locked', tone: 'neutral' },
  submitted: { label: 'Submitted', tone: 'info' },
  under_review: { label: 'Under review', tone: 'info' },
  revision_requested: { label: 'Revision requested', tone: 'warn' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  changes_requested: { label: 'Changes requested', tone: 'warn' },
  pending: { label: 'Pending', tone: 'warn' },
  todo: { label: 'To do', tone: 'neutral' },
  in_progress: { label: 'In progress', tone: 'info' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  // Ideas
  draft: { label: 'Draft', tone: 'neutral' },
  // Passport / incubation-ish
  recommended: { label: 'Recommended', tone: 'info' },
  none: { label: 'None', tone: 'neutral' },
  // Queue statuses
  syncing: { label: 'Syncing…', tone: 'info' },
  synced: { label: 'Synced', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  // AI chat outcomes
  ok: { label: 'Completed', tone: 'success' },
  fallback: { label: 'Local fallback', tone: 'warn' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  blocked: { label: 'Blocked', tone: 'danger' },
  rate_limited: { label: 'Rate limited', tone: 'warn' },
};

export function statusDisplay(status: string | null | undefined): StatusDisplay {
  if (!status) return { label: 'Unknown', tone: 'neutral' };
  const known = STATUS_MAP[status.toLowerCase()];
  if (known) {
    if (status.toLowerCase() === 'active') return { label: 'In progress', tone: 'success' };
    return known;
  }
  return { label: titleCase(status), tone: 'neutral' };
}

/** Project-level "active" reads better as "Active" than "In progress". */
export function projectStatusDisplay(status: string | null | undefined): StatusDisplay {
  if (status && status.toLowerCase() === 'active') return { label: 'Active', tone: 'success' };
  return statusDisplay(status);
}

const ENTRY_TYPE_LABELS: Record<string, string> = {
  competition: 'Competition',
  publication: 'Publication',
  award: 'Award',
  certification: 'Certification',
  certificate: 'Certificate',
  course: 'Course',
  event: 'Event',
  project: 'Project',
  completion: 'Programme Completion',
  leadership: 'Leadership',
  recognition: 'Recognition',
  other: 'Other',
};

export const SELF_ENTRY_TYPES = [
  'competition',
  'publication',
  'award',
  'certification',
  'course',
  'event',
  'project',
  'other',
] as const;

export function entryTypeLabel(type: string | null | undefined): string {
  if (!type) return 'Other';
  return ENTRY_TYPE_LABELS[type.toLowerCase()] ?? titleCase(type);
}

export function hasPermission(user: SessionUser | null | undefined, permission: string): boolean {
  if (!user) return false;
  return user.permissions.includes('*') || user.permissions.includes(permission);
}

export function isStudent(user: SessionUser | null | undefined): boolean {
  return Boolean(user && user.student_profile);
}

/** Maps backend notification links (web paths like /app/projects/<id>?tab=assignments) to mobile routes. */
export function mapNotificationLink(link: string | null | undefined): string | null {
  if (!link) return null;
  const projectMatch = link.match(/\/app\/projects\/([0-9a-fA-F-]{36})/);
  if (projectMatch) {
    const tabMatch = link.match(/[?&]tab=([a-z]+)/);
    const tab = tabMatch && ['overview', 'roadmap', 'assignments', 'ai'].includes(tabMatch[1]!) ? tabMatch[1]! : null;
    return `/project/${projectMatch[1]}${tab ? `?tab=${tab}` : ''}`;
  }
  if (link.startsWith('/app/ideas')) return '/ideas';
  if (link.startsWith('/app/passport')) return '/passport';
  if (link.startsWith('/app/dashboard')) return '/(tabs)';
  if (link.startsWith('/app/projects')) return '/(tabs)/projects';
  if (link.startsWith('/app/notifications')) return '/notifications';
  if (link.startsWith('/app/mentorship') || link.startsWith('/app/incubation')) return '/(tabs)/projects';
  return null;
}
