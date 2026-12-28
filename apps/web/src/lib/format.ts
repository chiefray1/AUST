export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function parseDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(value?: string | null): string {
  const date = parseDate(value);
  if (!date) return "—";
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export function formatDateTime(value?: string | null): string {
  const date = parseDate(value);
  if (!date) return "—";
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${hh}:${mm}`;
}

export function toDateTimeLocalValue(value?: string | null): string {
  const date = parseDate(value);
  if (!date) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromDateTimeLocalValue(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function relativeTime(value?: string | null): string {
  const date = parseDate(value);
  if (!date) return "";
  const diff = Date.now() - date.getTime();
  if (diff < 0) return formatDateTime(value);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(value);
}

export function titleCase(value?: string | null): string {
  if (!value) return "";
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function truncate(value: string | null | undefined, max = 120): string {
  if (!value) return "";
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

export function initials(name?: string | null): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatBytes(bytes?: number | null): string {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatMoney(amount?: number | null, currency = "NGN"): string {
  if (amount === null || amount === undefined) return "—";
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}

export function formatNumber(value?: number | null): string {
  if (value === null || value === undefined) return "0";
  return value.toLocaleString();
}

export type Tone = "neutral" | "info" | "success" | "warn" | "danger" | "purple";

const STATUS_MAP: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  submitted: { label: "Submitted", tone: "info" },
  under_review: { label: "Under review", tone: "info" },
  active: { label: "Active", tone: "success" },
  in_progress: { label: "In progress", tone: "info" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  changes_requested: { label: "Changes requested", tone: "warn" },
  revision_requested: { label: "Revision requested", tone: "warn" },
  published: { label: "Published", tone: "success" },
  locked: { label: "Locked", tone: "neutral" },
  completed: { label: "Completed", tone: "success" },
  on_hold: { label: "On hold", tone: "warn" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
  archived: { label: "Archived", tone: "neutral" },
  incubating: { label: "Incubating", tone: "purple" },
  recommended: { label: "Recommended", tone: "info" },
  shortlisted: { label: "Shortlisted", tone: "info" },
  waitlisted: { label: "Waitlisted", tone: "warn" },
  accepted: { label: "Accepted", tone: "success" },
  declined: { label: "Declined", tone: "danger" },
  pending: { label: "Pending", tone: "warn" },
  todo: { label: "To do", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  open: { label: "Open", tone: "warn" },
  resolved: { label: "Resolved", tone: "success" },
  verified: { label: "Verified", tone: "success" },
  unverified: { label: "Unverified", tone: "neutral" },
  ai_suggested: { label: "AI suggestion", tone: "purple" },
  queued: { label: "Queued", tone: "info" },
  running: { label: "Running", tone: "info" },
  succeeded: { label: "Succeeded", tone: "success" },
  done: { label: "Done", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  canceled: { label: "Cancelled", tone: "neutral" },
  accepted_for_review: { label: "Accepted for review", tone: "info" },
  needs_changes: { label: "Needs changes", tone: "warn" },
  feedback: { label: "Feedback", tone: "info" },
  revision_request: { label: "Revision request", tone: "warn" },
  supervisor_feedback: { label: "Supervisor feedback", tone: "info" },
  private: { label: "Private", tone: "neutral" },
  link: { label: "Share link", tone: "info" },
  public: { label: "Public", tone: "success" },
  low: { label: "Low", tone: "neutral" },
  medium: { label: "Medium", tone: "info" },
  high: { label: "High", tone: "warn" },
  urgent: { label: "Urgent", tone: "danger" },
  idea: { label: "Idea", tone: "neutral" },
  validation: { label: "Validation", tone: "info" },
  mvp: { label: "MVP", tone: "info" },
  launched: { label: "Launched", tone: "success" },
  growth: { label: "Growth", tone: "purple" },
  registered: { label: "Registered", tone: "success" },
  in_progress_registration: { label: "Registration in progress", tone: "warn" },
  not_registered: { label: "Not registered", tone: "neutral" },
  not_applicable: { label: "Not applicable", tone: "neutral" },
  not_started: { label: "Not started", tone: "neutral" },
  not_submitted: { label: "Not submitted", tone: "neutral" },
  passed: { label: "Passed", tone: "success" },
  ok: { label: "Completed", tone: "success" },
  fallback: { label: "Local fallback", tone: "warn" },
  skipped: { label: "Skipped", tone: "neutral" },
  blocked: { label: "Blocked", tone: "danger" },
  rate_limited: { label: "Rate limited", tone: "warn" },
};

export function statusLabel(status?: string | null): string {
  if (!status) return "Unknown";
  return STATUS_MAP[status.toLowerCase()]?.label ?? titleCase(status);
}

export function statusTone(status?: string | null): Tone {
  if (!status) return "neutral";
  return STATUS_MAP[status.toLowerCase()]?.tone ?? "neutral";
}

export const ROLE_OPTIONS: { value: string; label: string }[] = [
  { value: "student", label: "Student" },
  { value: "departmental_supervisor", label: "Departmental Supervisor" },
  { value: "external_mentor", label: "External Mentor" },
  { value: "assessment_panel", label: "Assessment Panel" },
  { value: "faculty_admin", label: "Faculty Admin" },
  { value: "idea_chancellor", label: "Idea Chancellor" },
  { value: "university_management", label: "University Management" },
  { value: "super_admin", label: "Super Admin" },
];
