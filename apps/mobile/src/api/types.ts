/** Response/request types mirroring the FastAPI backend (`apps/api/app/api/*.py`). */

// --------------------------------------------------------------------------- auth / users

export interface RoleRef {
  name: string;
  label: string;
}

export interface StudentProfile {
  matric_number: string;
  programme_id: string;
  programme: string | null;
  department_id: string;
  department: string | null;
  faculty_id: string;
  faculty: string | null;
  level: string;
  admission_year: number | null;
  current_session: string | null;
  status: string;
}

export interface StaffProfile {
  staff_number: string | null;
  title: string | null;
  department_id: string | null;
  department: string | null;
  faculty_id: string | null;
  faculty: string | null;
  specializations: string[];
}

export interface SessionUser {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  avatar_url: string | null;
  is_active: boolean;
  is_verified: boolean;
  mfa_enabled: boolean;
  roles: RoleRef[];
  role: string | null;
  role_names: string[];
  permissions: string[];
  student_profile: StudentProfile | null;
  staff_profile: StaffProfile | null;
  last_login_at: string | null;
  created_at: string;
}

export interface AuthTokensResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: SessionUser;
  mfa_enrollment_required?: boolean;
}

export interface MfaChallengeResponse {
  mfa_required: true;
  mfa_token: string;
}

export type LoginResponse = AuthTokensResponse | MfaChallengeResponse;

export function isMfaChallenge(response: LoginResponse): response is MfaChallengeResponse {
  return (response as MfaChallengeResponse).mfa_required === true && typeof (response as MfaChallengeResponse).mfa_token === 'string';
}

export interface UserBrief {
  id: string;
  full_name: string;
  email: string;
  avatar_url: string | null;
}

// --------------------------------------------------------------------------- shared / university

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

// --------------------------------------------------------------------------- ideas

export type IdeaStatus = 'draft' | 'submitted' | 'under_review' | 'approved' | 'changes_requested';

export interface Idea {
  id: string;
  title: string;
  category: Category | null;
  problem_statement: string | null;
  proposed_solution: string | null;
  target_audience: string | null;
  expected_impact: string | null;
  existing_alternatives: string | null;
  differentiation: string | null;
  required_resources: string | null;
  technical_requirements: string | null;
  expected_timeline: string | null;
  is_team: boolean;
  supporting_document_ids: string[];
  visibility: string;
  confidentiality_level: string;
  ip_declaration: boolean;
  status: IdeaStatus | string;
  submitted_by: UserBrief | null;
  submitted_at: string | null;
  review_notes: string | null;
  reviewed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  /** Present on `/ideas/mine` and `/ideas/{id}`. */
  project?: { id: string; project_code: string; title: string } | ProjectBrief | null;
}

export interface IdeaPayload {
  title: string;
  category_id: string;
  problem_statement?: string | null;
  proposed_solution?: string | null;
  target_audience?: string | null;
  expected_impact?: string | null;
  existing_alternatives?: string | null;
  differentiation?: string | null;
  required_resources?: string | null;
  technical_requirements?: string | null;
  expected_timeline?: string | null;
  is_team?: boolean;
  supporting_document_ids?: string[];
  visibility?: string;
  confidentiality_level?: string;
  ip_declaration?: boolean;
}

export interface SubmitIdeaResponse {
  idea: Idea;
  project: ProjectBrief;
  ai_analysis_queued: boolean;
  job_id: string;
}

export interface IdeaReviewPayload {
  decision: 'approved' | 'changes_requested';
  notes?: string | null;
}

// --------------------------------------------------------------------------- projects

export interface ProjectBrief {
  id: string;
  project_code: string;
  title: string;
  status: string;
  current_stage: number;
  stage_status: string;
  progress_percent: number;
  category: Category | null;
  owner: UserBrief | null;
  department: { id: string; name: string } | null;
  faculty: { id: string; name: string } | null;
  incubation_status: string;
  is_startup: boolean;
  visibility: string;
  confidentiality_level: string;
  start_date: string | null;
  target_end_date: string | null;
  completed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface ProjectMember {
  id: string;
  user_id: string;
  user: UserBrief | null;
  role: string;
  is_active: boolean;
  joined_at: string | null;
}

export interface SupervisorAssignment {
  id: string;
  project_id: string;
  supervisor: UserBrief | null;
  role: string;
  is_active: boolean;
  notes: string | null;
  assigned_at: string | null;
}

export interface MentorAssignment {
  id: string;
  project_id: string;
  mentor: UserBrief | null;
  is_active: boolean;
  scope_notes: string | null;
  assigned_at: string | null;
}

export interface Ownership {
  project_id: string;
  owner_type: string;
  student_share: number | null;
  university_share: number | null;
  ip_notes: string | null;
  agreement_document_id: string | null;
  recorded_by: string | null;
  updated_at: string | null;
}

export interface ProjectViewer {
  is_member: boolean;
  is_supervisor: boolean;
  is_mentor: boolean;
  can_review: boolean;
  can_approve_milestones: boolean;
  can_manage: boolean;
  can_grade: boolean;
}

export interface ProjectDetail extends ProjectBrief {
  summary: string | null;
  stages_summary: { total: number; approved: number };
  current_stage_detail: {
    id: string;
    stage_number: number;
    name: string;
    description: string | null;
    status: string;
    due_date: string | null;
    started_at: string | null;
    submitted_at: string | null;
    revision_notes: string | null;
    learning_objectives: string[];
    completion_criteria: string[];
  } | null;
  members: ProjectMember[];
  supervisors: SupervisorAssignment[];
  mentors: MentorAssignment[];
  ownership: Ownership | null;
  idea: {
    id: string;
    title: string;
    problem_statement: string | null;
    proposed_solution: string | null;
    target_audience: string | null;
    is_team: boolean;
  } | null;
  viewer: ProjectViewer;
}

// --------------------------------------------------------------------------- development engine

export interface SubmissionBrief {
  id: string;
  assignment_id: string;
  version: number;
  status: string;
  submitted_by: string;
  submitted_at: string | null;
  is_late: boolean;
  reviewed_at: string | null;
  reviewed_by: string | null;
  review_notes: string | null;
}

export interface DocumentOut {
  id: string;
  project_id: string | null;
  owner_id: string;
  uploaded_by: string;
  uploader: UserBrief | null;
  title: string;
  description: string | null;
  category: string;
  stage_number: number | null;
  filename: string;
  mime_type: string | null;
  size_bytes: number | null;
  visibility: string;
  version: number;
  download_url: string;
  created_at: string | null;
}

export interface Assignment {
  id: string;
  project_id: string;
  stage_number: number;
  template_key: string | null;
  title: string;
  description: string | null;
  instructions: string | null;
  required_documents: string[];
  criterion_keys: string[];
  due_date: string | null;
  max_score: number | null;
  weight: number;
  is_required: boolean;
  is_active: boolean;
  latest_submission: SubmissionBrief | null;
  created_at: string | null;
}

export interface AssignmentDetail extends Assignment {
  submissions: SubmissionBrief[];
}

export interface AiEvaluation {
  assessment_id?: string;
  summary?: string;
  integrity_flags?: string[];
  mode?: string;
  provider?: string;
  model?: string;
  percentage?: number | null;
  total_score?: number | null;
  evaluated_at?: string;
}

export interface Submission {
  id: string;
  assignment_id: string;
  project_id: string;
  version: number;
  status: string;
  submitted_by: string;
  submitted_at: string | null;
  is_late: boolean;
  reviewed_at: string | null;
  reviewed_by: string | null;
  review_notes: string | null;
  content: string | null;
  repo_url: string | null;
  demo_url: string | null;
  assignment: {
    id: string;
    title: string;
    stage_number: number;
    criterion_keys: string[];
    due_date: string | null;
  } | null;
  submitter: UserBrief | null;
  reviewer: UserBrief | null;
  documents: DocumentOut[];
  ai_evaluation: AiEvaluation | null;
  created_at: string | null;
  ai_evaluation_queued?: boolean;
}

export interface Milestone {
  id: string;
  project_id: string;
  stage_number: number;
  title: string;
  description: string | null;
  due_date: string | null;
  status: string;
  is_custom: boolean;
  order_index: number;
  submitted_at: string | null;
  submission_note: string | null;
  approved_by: string | null;
  approved_at: string | null;
  revision_notes: string | null;
}

export interface Stage {
  id: string;
  project_id: string;
  stage_number: number;
  name: string;
  description: string | null;
  status: string;
  learning_objectives: string[];
  completion_criteria: string[];
  custom_requirements: string[];
  due_date: string | null;
  started_at: string | null;
  submitted_at: string | null;
  approved_at: string | null;
  approved_by: string | null;
  revision_notes: string | null;
  decision_notes: string | null;
  is_current?: boolean;
  is_locked?: boolean;
  assignment_count?: number;
  milestone_count?: number;
  missing_assignment_count?: number;
  pending_milestone_count?: number;
  approved_milestone_count?: number;
  ready_to_submit?: boolean;
  requirements?: {
    missing_assignments: string[];
    pending_milestones: { id: string; title: string; status: string }[];
  };
  assignments?: Assignment[];
  milestones?: Milestone[];
}

export interface StagesResponse {
  project: ProjectBrief;
  stages: Stage[];
}

export type SubmissionDecision = 'approved' | 'revision_requested' | 'rejected';

export interface ReviewSubmissionPayload {
  decision: SubmissionDecision;
  notes?: string | null;
}

// --------------------------------------------------------------------------- AI mentorship

export interface AIAgent {
  id: string;
  key: string;
  name: string;
  description: string | null;
  allowed_stages: number[];
  order_index: number;
}

export interface Conversation {
  id: string;
  project_id: string;
  user_id: string;
  agent: AIAgent | null;
  title: string | null;
  stage_number: number | null;
  is_archived?: boolean;
  message_count?: number;
  last_message?: { role: string; excerpt: string; created_at: string | null } | null;
  last_message_at: string | null;
  created_at: string | null;
}

export interface AIMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  agent_key: string | null;
  provider: string | null;
  model: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  cost_estimate: number | null;
  latency_ms: number | null;
  citations: unknown[];
  meta: Record<string, unknown>;
  created_at: string | null;
}

export interface ConversationMessagesResponse {
  conversation: Conversation;
  messages: AIMessage[];
}

export interface Citation {
  title?: string;
  source?: string;
  url?: string;
  [key: string]: unknown;
}

export interface ChatResponse {
  conversation: Conversation;
  user_message: AIMessage;
  message: AIMessage;
  agent: AIAgent;
  routing: string;
  mode: string;
  provider: string;
  model: string;
  status: string;
  fallback_reason: string | null;
  citations: Citation[];
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    cost_estimate: number;
    latency_ms: number;
  };
  created_conversation: boolean;
  context_summary: {
    pending_assignments: unknown[];
    pending_milestones: unknown[];
    library_sources: string[];
  };
}

// --------------------------------------------------------------------------- notifications / calendar

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  data: Record<string, unknown>;
  is_read: boolean;
  read_at: string | null;
  created_at: string | null;
}

export interface NotificationsPage {
  items: NotificationItem[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
  unread_count: number;
}

export interface NotificationPreferences {
  email_enabled: boolean;
  push_enabled: boolean;
  in_app_enabled: boolean;
  muted_types: string[];
  delivery_channels?: { in_app: boolean; email: boolean; push: boolean };
  notes?: { email?: string; push?: string };
}

export interface CalendarItem {
  id: string;
  kind: 'assignment' | 'milestone' | 'stage_deadline' | 'task' | 'mentorship_session' | 'funding_deadline' | string;
  title: string;
  due_at: string;
  status: string | null;
  project_id: string | null;
  project_title: string | null;
  project_code: string | null;
  link: string | null;
  meta: Record<string, unknown>;
}

export interface CalendarResponse {
  range: { start: string | null; end: string | null };
  generated_at: string;
  count: number;
  counts: Record<string, number>;
  items: CalendarItem[];
}

// --------------------------------------------------------------------------- passport

export interface PassportEntry {
  id: string;
  entry_type: string;
  title: string;
  description: string | null;
  project_id: string | null;
  stage_number: number | null;
  verified: boolean;
  verification_code: string | null;
  evidence_document_id: string | null;
  meta: Record<string, unknown>;
  occurred_on: string | null;
  is_public: boolean;
}

export interface PassportStats {
  verified_credentials: number;
  total_entries: number;
  [entryType: string]: number;
}

export interface Passport {
  id: string;
  passport_number: string;
  headline: string | null;
  bio: string | null;
  visibility: 'private' | 'link' | 'public' | string;
  share_token: string | null;
  issued_at: string | null;
  holder: {
    full_name: string;
    matric_number?: string | null;
    programme?: string | null;
    department?: string | null;
    faculty?: string | null;
    level?: string | null;
    email?: string;
  };
  entries: PassportEntry[];
  stats: PassportStats;
  share_url?: string;
  verify_base_url?: string;
  projects?: {
    id: string;
    project_code: string;
    title: string;
    status: string;
    current_stage: number;
    progress_percent: number;
    incubation_status: string;
  }[];
  grades?: {
    id: string;
    project_id: string;
    project_title: string | null;
    percentage: number | null;
    letter_grade: string | null;
    grade_point: number | null;
    status: string;
    published_at: string | null;
  }[];
}

export interface PassportEntryInput {
  entry_type: string;
  title: string;
  description?: string | null;
  occurred_on?: string | null;
  project_id?: string | null;
  evidence_document_id?: string | null;
  meta?: Record<string, unknown>;
  is_public?: boolean;
}

// --------------------------------------------------------------------------- analytics

export interface MySummaryProject {
  project: ProjectBrief;
  role: string;
  joined_at: string | null;
  current_stage_name: string | null;
  stages_approved: number;
  stages_total: number;
  pending_required_assignments: number;
  pending_milestones: number;
}

export interface AssessmentSummary {
  id: string;
  project_id?: string;
  submission_id?: string | null;
  rubric_id?: string;
  stage_number?: number | null;
  assessor_type?: string;
  total_score?: number | null;
  percentage?: number | null;
  letter_grade?: string | null;
  strengths?: string | null;
  weaknesses?: string | null;
  missing_requirements?: string[] | null;
  recommendations?: string | null;
  comments?: string | null;
  status?: string;
  mode?: string;
  provider?: string;
  advisory_only?: boolean;
  disclaimer?: string;
  created_at?: string | null;
}

export interface Device {
  id: string;
  token: string;
  platform: string;
  device_name: string | null;
  is_active: boolean;
  created_at: string | null;
  updated_at: string | null;
}

export interface DevicesResponse {
  devices: Device[];
  push_configured?: boolean;
}

export interface DirectoryUser {
  id: string;
  full_name: string;
  email: string;
  role: string | null;
  role_names: string[];
  department: string | null;
  faculty: string | null;
}

export interface MySummary {
  generated_at: string;
  user: UserBrief;
  student: StudentProfile | null;
  projects_count: number;
  projects: MySummaryProject[];
  published_grades_count: number;
  average_published_percentage: number | null;
  grades: {
    id: string;
    project_id: string;
    total_score: number | null;
    percentage: number | null;
    letter_grade: string | null;
    grade_point: number | null;
    status: string;
    published_at: string | null;
  }[];
  passport: {
    passport_number: string;
    visibility: string;
    entries_total: number;
    verified_entries: number;
    share_token: string;
  } | null;
  ai_usage?: {
    calls?: number;
    total_tokens?: number;
    [key: string]: unknown;
  };
}
