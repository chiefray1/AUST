// Shared API types mirroring the FastAPI serializers in apps/api/app/api/*.py

export type ISODate = string;

export interface ApiErrorDetail {
  code: string;
  message: string;
  fields?: unknown;
}

export interface UserBrief {
  id: string;
  full_name: string;
  email: string;
  avatar_url?: string | null;
}

export interface RoleRef {
  name: string;
  label: string;
}

export interface StudentScope {
  matric_number: string;
  programme_id: string;
  programme: string | null;
  department_id: string;
  department: string | null;
  faculty_id: string;
  faculty: string | null;
  level: string;
  admission_year: number;
  current_session: string | null;
  status: string;
}

export interface StaffScope {
  staff_number: string;
  title: string | null;
  department_id: string | null;
  department: string | null;
  faculty_id: string | null;
  faculty: string | null;
  specializations: string[];
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  phone?: string | null;
  avatar_url?: string | null;
  is_active: boolean;
  is_verified: boolean;
  mfa_enabled: boolean;
  roles: RoleRef[];
  role: string | null;
  role_names: string[];
  permissions: string[];
  student_profile?: StudentScope | null;
  staff_profile?: StaffScope | null;
  last_login_at?: ISODate | null;
  created_at?: ISODate | null;
  temporary_password?: string;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: User;
  mfa_enrollment_required?: boolean;
}

export interface MfaChallenge {
  mfa_required: true;
  mfa_token: string;
}

export type LoginResponse = TokenResponse | MfaChallenge;

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
}

export interface Faculty {
  id: string;
  name: string;
  code: string;
  description: string | null;
  is_active: boolean;
}

export interface Department {
  id: string;
  name: string;
  code: string;
  description: string | null;
  is_active: boolean;
  faculty_id: string | null;
  faculty?: { id: string; name: string; code: string } | null;
}

export interface Programme {
  id: string;
  department_id: string;
  name: string;
  code: string;
  level: string;
  duration_years: number | null;
  is_active: boolean;
  department?: { id: string; name: string; code: string; faculty?: { id: string; name: string; code: string } | null } | null;
}

export interface AcademicSession {
  id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
  is_current: boolean;
  status: string;
}

export interface Semester {
  id: string;
  session_id: string;
  session?: string | null;
  name: string;
  sequence: number;
  start_date: string | null;
  end_date: string | null;
  is_current: boolean;
  is_locked: boolean;
  locked_at: string | null;
}

export interface DepartmentTreeNode extends Department {
  programmes: Programme[];
}

export interface FacultyTreeNode extends Faculty {
  departments: DepartmentTreeNode[];
}

// ------------------------------------------------------------------ ideas & projects
export interface IdeaProjectRef {
  id: string;
  project_code?: string;
  title: string;
}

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
  status: string;
  submitted_by: UserBrief | null;
  submitted_at: ISODate | null;
  review_notes: string | null;
  reviewed_at: ISODate | null;
  created_at: ISODate;
  updated_at: ISODate;
  project?: { id: string; project_code: string; title: string } | null;
}

export interface ProjectBrief {
  id: string;
  project_code: string;
  title: string;
  status: string;
  current_stage: number;
  stage_status: string;
  progress_percent: number | null;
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
  completed_at: ISODate | null;
  created_at: ISODate;
  updated_at: ISODate;
}

export interface ProjectMember {
  id: string;
  user_id: string;
  user: UserBrief | null;
  role: string;
  is_active: boolean;
  joined_at: ISODate | null;
}

export interface SupervisorAssignment {
  id: string;
  project_id: string;
  supervisor: UserBrief | null;
  role: string;
  is_active: boolean;
  notes: string | null;
  assigned_at: ISODate | null;
}

export interface MentorAssignment {
  id: string;
  project_id: string;
  mentor: UserBrief | null;
  is_active: boolean;
  scope_notes: string | null;
  assigned_at: ISODate | null;
}

export interface Ownership {
  project_id: string;
  owner_type: string;
  student_share: number;
  university_share: number;
  ip_notes: string | null;
  agreement_document_id: string | null;
  recorded_by: string | null;
  updated_at: ISODate | null;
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

export interface StageSummary {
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
}

export interface ProjectDetail extends ProjectBrief {
  summary: string | null;
  stages_summary: { total: number; approved: number };
  current_stage_detail: StageSummary | null;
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
    visibility: string;
    confidentiality_level: string;
    status: string;
  } | null;
  viewer: ProjectViewer;
}

export interface StageRequirementCounts {
  missing_assignments: { id?: string; title: string; due_date?: string | null; [k: string]: unknown }[];
  pending_milestones: { id: string; title: string; status: string }[];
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
  assignment_count: number;
  milestone_count: number;
  missing_assignment_count: number;
  pending_milestone_count: number;
  approved_milestone_count: number;
  ready_to_submit: boolean;
  requirements: StageRequirementCounts;
  is_current: boolean;
  is_locked: boolean;
  assignments?: Assignment[];
  milestones?: Milestone[];
}

export interface StagesResponse {
  project: ProjectBrief;
  stages: Stage[];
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

export interface Task {
  id: string;
  project_id: string;
  stage_number: number;
  milestone_id: string | null;
  assignment_id: string | null;
  title: string;
  description: string | null;
  due_date: string | null;
  status: string;
  priority: string;
  assigned_to: string | null;
  is_ai_generated: boolean;
  completed_at: string | null;
  created_at: string;
}

export interface SubmissionBrief {
  id: string;
  assignment_id: string;
  version: number;
  status: string;
  submitted_by: string;
  submitted_at: ISODate | null;
  is_late: boolean;
  reviewed_at: ISODate | null;
  reviewed_by: string | null;
  review_notes: string | null;
}

export interface Submission extends SubmissionBrief {
  project_id: string;
  content: string | null;
  repo_url: string | null;
  demo_url: string | null;
  assignment?: { id: string; title: string; stage_number: number; criterion_keys: string[]; due_date: ISODate | null } | null;
  submitter?: UserBrief | null;
  reviewer?: UserBrief | null;
  documents: DocumentItem[];
  ai_evaluation?: Record<string, unknown> | null;
  created_at: ISODate;
  ai_evaluation_queued?: boolean;
  ai_assessments?: { id: string; status: string; percentage: number | null; letter_grade: string | null; comments: string | null }[];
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
  due_date: ISODate | null;
  max_score: number | null;
  weight: number;
  is_required: boolean;
  is_active: boolean;
  latest_submission: SubmissionBrief | null;
  created_at: ISODate;
  submissions?: SubmissionBrief[];
}

export interface DocumentItem {
  id: string;
  project_id: string | null;
  owner_id: string;
  uploaded_by: string;
  uploader?: UserBrief | null;
  title: string;
  description: string | null;
  category: string;
  stage_number: number | null;
  filename: string;
  mime_type: string;
  size_bytes: number;
  visibility: string;
  version: number;
  download_url: string;
  created_at: ISODate;
}

export interface Feedback {
  id: string;
  project_id: string;
  stage_number: number | null;
  submission_id: string | null;
  author: UserBrief | null;
  author_role: string | null;
  feedback_type: string;
  comment: string;
  visibility: string;
  created_at: ISODate;
}

export interface ResearchSource {
  id: string;
  project_id: string;
  title: string;
  authors: string | null;
  year: number | null;
  source_type: string;
  url: string | null;
  doi: string | null;
  citation: string | null;
  notes: string | null;
  verification_status: string;
  added_by: string;
  created_at: ISODate;
}

export interface TimelineEvent {
  type?: string;
  kind?: string;
  title?: string;
  label?: string;
  at?: string | null;
  [key: string]: unknown;
}

export interface TimelineResponse {
  project_id: string;
  events: TimelineEvent[];
}

// ------------------------------------------------------------------ AI mentorship
export interface AIAgent {
  id: string;
  key: string;
  name: string;
  description: string | null;
  allowed_stages: number[];
  order_index: number;
  system_prompt?: string;
  temperature?: number | null;
  keywords?: string[];
  is_active?: boolean;
}

export interface AIConversation {
  id: string;
  project_id: string;
  user_id: string;
  agent: AIAgent | null;
  title: string | null;
  stage_number: number | null;
  is_archived: boolean;
  message_count: number;
  last_message: { role: string; excerpt: string; created_at: string | null } | null;
  last_message_at: string | null;
  created_at: string;
}

export interface AIMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system" | string;
  content: string;
  agent_key: string | null;
  provider?: string | null;
  model?: string | null;
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  total_tokens?: number | null;
  cost_estimate?: number | null;
  latency_ms?: number | null;
  citations?: Citation[];
  meta?: Record<string, unknown>;
  created_at: string;
}

export interface Citation {
  resource_id?: string;
  title?: string;
  excerpt?: string;
  category?: string;
  score?: number;
  [k: string]: unknown;
}

export interface ChatResponse {
  conversation: Partial<AIConversation> & { id: string };
  user_message: AIMessage;
  message: AIMessage;
  agent: AIAgent;
  routing: string;
  mode: string;
  provider: string;
  model: string;
  status: string;
  fallback_reason?: string | null;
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

export interface AIUsageSummary {
  period_days: number;
  total_calls: number;
  total_tokens: number;
  total_cost_estimate: number;
  daily_token_limit_per_user: number;
  institution_monthly_budget: number;
  tokens_used_today: number | null;
  by_feature: { feature: string; calls: number; tokens: number; cost: number }[];
  by_provider: { provider: string; calls: number; tokens: number; cost: number }[];
  by_day: { day: string; calls: number; tokens: number; cost: number }[];
}

// ------------------------------------------------------------------ assessment & grades
export interface RubricCriterion {
  id?: string;
  key: string;
  name: string;
  description: string | null;
  weight: number;
  max_score: number;
  stage_numbers: number[];
  order_index?: number;
}

export interface Rubric {
  id: string;
  name: string;
  description: string | null;
  total_points: number;
  version: number;
  is_active: boolean;
  academic_session_id: string | null;
  created_at: string | null;
  criteria: RubricCriterion[];
}

export interface AssessmentScore {
  criterion_key: string;
  score: number;
  max_score?: number;
  weight?: number;
  comment?: string | null;
  [k: string]: unknown;
}

export interface Assessment {
  id: string;
  project_id: string;
  submission_id: string | null;
  rubric_id: string;
  stage_number: number;
  assessor_id: string | null;
  assessor: UserBrief | null;
  assessor_type: string;
  scores: AssessmentScore[];
  total_score: number | null;
  percentage: number | null;
  letter_grade: string | null;
  strengths: string | null;
  weaknesses: string | null;
  missing_requirements: string | null;
  recommendations: string | null;
  comments: string | null;
  status: string;
  submitted_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface Grade {
  id: string;
  project_id: string;
  project?: { id: string; title: string; project_code: string } | null;
  student_id: string;
  student: UserBrief | null;
  academic_session_id: string | null;
  semester_id: string | null;
  semester: string | null;
  rubric_id: string | null;
  total_score: number | null;
  percentage: number | null;
  letter_grade: string | null;
  grade_point: number | null;
  completeness: number | null;
  status: string;
  computed_from: {
    rubric_id?: string;
    rubric_version?: number;
    criteria?: Record<string, unknown>;
    covered_weight?: number;
    total_weight?: number;
    missing_criteria?: string[];
    auto_progress?: unknown;
    assessments_used?: Record<string, string[]>;
    [k: string]: unknown;
  };
  computed_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  published_by: string | null;
  published_at: string | null;
  locked_at: string | null;
  created_at: string | null;
  moderations?: {
    id: string;
    moderator: UserBrief | null;
    previous_percentage: number | null;
    new_percentage: number | null;
    previous_letter: string | null;
    new_letter: string | null;
    reason: string;
    created_at: string | null;
  }[];
}

export interface GradeAppeal {
  id: string;
  grade_id: string;
  student_id: string;
  reason: string;
  evidence: string[];
  status: string;
  resolution: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  submitted_at: string | null;
  updated_at: string | null;
  grade?: { id: string; project_id: string; project_title: string | null; percentage: number | null; letter_grade: string | null; status: string } | null;
  student?: UserBrief | null;
}

export interface GradeScaleBand {
  id?: string;
  name?: string | null;
  letter: string;
  min_percentage: number;
  max_percentage: number;
  grade_point: number;
}

// ------------------------------------------------------------------ incubation & startups
export interface IncubationReadinessComponent {
  key: string;
  label: string;
  weight: number;
  score: number;
  detail: string;
}

export interface IncubationReadiness {
  score?: number;
  level?: string;
  method?: string;
  components?: IncubationReadinessComponent[];
  recommendations?: string[];
  approved_stages?: number;
  total_stages?: number;
  milestones_approved?: number;
  milestones_total?: number;
  documents?: number;
  registration_verified?: boolean;
  generated_at?: string;
}

export interface IncubationApplication {
  id: string;
  project_id: string;
  project: ProjectBrief | null;
  submitted_by: UserBrief | null;
  submitted_by_id: string;
  status: string;
  motivation: string | null;
  readiness_summary: string | null;
  readiness_score: number | null;
  readiness_assessment: IncubationReadiness;
  document_ids: string[];
  recommended_by: UserBrief | null;
  recommended_at: string | null;
  recommendation_notes: string | null;
  decision_by: UserBrief | null;
  decision_at: string | null;
  decision_notes: string | null;
  cohort: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface FundingOpportunity {
  id: string;
  title: string;
  provider: string;
  description: string | null;
  eligibility: string | null;
  amount_min: number | null;
  amount_max: number | null;
  currency: string;
  deadline: string | null;
  application_url: string | null;
  is_active: boolean;
  is_open: boolean;
  created_at: string | null;
  updated_at: string | null;
}

export interface FundingApplication {
  id: string;
  opportunity_id: string;
  opportunity: FundingOpportunity | null;
  project_id: string;
  project: ProjectBrief | null;
  submitted_by: UserBrief | null;
  status: string;
  amount_requested: number | null;
  summary: string;
  document_ids: string[];
  decision_notes: string | null;
  decided_by: UserBrief | null;
  decided_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  amount_approved?: number | null;
}

export interface StartupProfile {
  id: string;
  project_id: string;
  startup_name: string;
  tagline: string | null;
  description: string | null;
  sector: string | null;
  stage: string;
  registration_status: string;
  registration_verified: boolean;
  registration_evidence_document_id: string | null;
  verified_by: string | null;
  verified_at: string | null;
  website: string | null;
  contact_email: string | null;
  traction: Record<string, unknown>;
  funding_raised: number;
  team_size: number;
  is_public: boolean;
  created_at: string | null;
  updated_at: string | null;
  public_listing?: StartupPublic;
}

export interface StartupPublic {
  id: string;
  startup_name: string;
  tagline: string | null;
  description: string | null;
  sector: string | null;
  stage: string;
  website: string | null;
  team_size: number;
  traction: Record<string, unknown>;
  funding_raised: number;
  registration_verified: boolean;
  registration: { verified: boolean; status: string; label: string };
  project_id: string;
  project: {
    project_code: string;
    title: string;
    department: string | null;
    faculty: string | null;
    incubation_status: string;
  } | null;
  created_at: string | null;
}

export interface InvestorInterest {
  id: string;
  project_id: string;
  organization_name: string;
  contact_name: string | null;
  contact_email: string;
  interest_type: string;
  message: string | null;
  status: string;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
}

// ------------------------------------------------------------------ library
export interface LibraryCategory {
  key: string;
  label: string;
}

export interface LibraryResource {
  id: string;
  title: string;
  description: string | null;
  category: string;
  category_label: string;
  external_url: string | null;
  document_id: string | null;
  tags: string[];
  allowed_roles: string[];
  stage_numbers: number[];
  is_published: boolean;
  uploaded_by: UserBrief | null;
  chunk_count: number;
  download_url: string;
  created_at: string | null;
  updated_at: string | null;
  chunks_indexed?: number;
}

export interface LibrarySearchHit {
  resource_id: string;
  title: string;
  category: string;
  score: number;
  excerpt: string;
  document_id: string | null;
  external_url: string | null;
}

// ------------------------------------------------------------------ passport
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

export interface Passport {
  id: string;
  passport_number: string;
  headline: string | null;
  bio: string | null;
  visibility: string;
  share_token: string | null;
  issued_at: string | null;
  holder: {
    full_name: string;
    matric_number?: string | null;
    programme?: string | null;
    department: string | null;
    faculty: string | null;
    level?: string | null;
    email?: string;
  };
  entries: PassportEntry[];
  stats: Record<string, number>;
  projects?: { id: string; project_code: string; title: string; status: string; current_stage: number; progress_percent: number | null; incubation_status: string }[];
  grades?: { id: string; project_id: string; project_title: string | null; percentage: number | null; letter_grade: string | null; grade_point: number | null; status: string; published_at: string | null }[];
  share_url?: string;
  verify_base_url?: string;
}

export interface VerifyResult {
  valid: boolean;
  verified: boolean;
  verification_code: string;
  verification_url: string;
  credential: {
    entry_type: string;
    title: string;
    description: string | null;
    occurred_on: string | null;
    stage_number: number | null;
    issued_at: string | null;
    issued_by: UserBrief | null;
  };
  holder: { full_name: string | null; department: string | null; faculty: string | null };
  issuer: { institution: string; system: string };
  verified_at: string;
}

// ------------------------------------------------------------------ notifications
export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  data: Record<string, unknown>;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface NotificationsPage extends Paginated<NotificationItem> {
  unread_count: number;
}

export interface NotificationPreferences {
  email_enabled: boolean;
  push_enabled: boolean;
  in_app_enabled: boolean;
  muted_types: string[];
  delivery_channels?: { in_app: boolean; email: boolean; push: boolean };
  notes?: Record<string, string>;
}

export interface CalendarItem {
  id: string;
  kind: string;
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

// ------------------------------------------------------------------ collaboration
export interface Discussion {
  id: string;
  project_id: string;
  author: UserBrief | null;
  body: string;
  parent_id: string | null;
  created_at: string;
}

export interface MessageThread {
  id: string;
  subject: string;
  project_id: string | null;
  project: ProjectBrief | null;
  created_by: UserBrief | null;
  participants: { user: UserBrief | null; last_read_at: string | null }[];
  last_message: { id: string; sender: UserBrief | null; excerpt: string; created_at: string } | null;
  message_count: number;
  unread_count: number;
  last_message_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface ThreadMessage {
  id: string;
  thread_id: string;
  sender: UserBrief | null;
  sender_id: string;
  body: string;
  document_id: string | null;
  created_at: string;
}

export interface MentorshipSession {
  id: string;
  project_id: string;
  project: ProjectBrief | null;
  requested_by: UserBrief | null;
  mentor: UserBrief | null;
  title: string;
  agenda: string | null;
  scheduled_at: string | null;
  duration_minutes: number;
  meeting_link: string | null;
  location: string | null;
  status: string;
  notes: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface Contribution {
  id: string;
  project_id: string;
  user_id: string;
  user: UserBrief | null;
  stage_number: number | null;
  summary: string;
  hours: number | null;
  contribution_percent: number | null;
  source: string;
  recorded_by: string;
  created_at: string | null;
}

// ------------------------------------------------------------------ analytics
export interface OverviewAnalytics {
  generated_at: string;
  users: {
    total: number;
    active: number;
    new_last_30_days: number;
    students: number;
    staff: number;
    by_role: { role: string; label: string; count: number }[];
  };
  ideas: { total: number; by_status: Record<string, number> };
  projects: {
    total: number;
    by_status: Record<string, number>;
    by_stage: Record<string, number>;
    by_department: { department_id: string; name: string; count: number }[];
    by_faculty: { faculty_id: string; name: string; count: number }[];
    avg_progress: number | null;
    startups: number;
    verified_startups: number;
    incubating: number;
  };
  stages: {
    approved: number;
    revision_requested: number;
    pipeline: { stage_number: number; name: string; approved: number; active: number; submitted: number; revision_requested: number; locked: number }[];
  };
  assessments: { total: number; by_status: Record<string, number>; ai_suggestions: number };
  grades: { total: number; by_status: Record<string, number>; published: number; avg_published_percentage: number | null; letter_distribution: Record<string, number> };
  incubation: { applications_by_status: Record<string, number>; funding_opportunities_active: number; funding_applications_by_status: Record<string, number> };
  mentorship: { sessions_total: number; by_status: Record<string, number>; upcoming: number };
  collaboration: { discussions: number; threads: number; messages: number };
  library: { resources: number; published: number; chunks: number };
  passport: { passports: number; entries: number; verified_entries: number };
  appeals: { open: number };
  ai_usage: AIUsageSummary;
  trends: { month: string; projects_created: number; stages_approved: number; grades_published: number; ideas_submitted: number }[];
}

export interface DepartmentMetrics {
  id: string;
  name: string;
  code: string;
  faculty: { id: string; name: string; code: string } | null;
  students: number;
  staff: number;
  projects_total: number;
  projects_active: number;
  projects_completed: number;
  projects_incubating: number;
  startups: number;
  startups_verified: number;
  avg_progress: number | null;
  stage_approvals: number;
  ideas_submitted: number;
  published_grades: number;
  avg_published_percentage: number | null;
  letter_distribution: Record<string, number>;
  programmes?: { id: string; name: string; code: string; level: string; is_active: boolean }[];
}

export interface DepartmentsAnalytics {
  scope: string;
  department_count: number | null;
  generated_at: string;
  count: number;
  items: DepartmentMetrics[];
}

export interface MySummary {
  generated_at: string;
  user: UserBrief;
  student: StudentScope | null;
  projects_count: number;
  projects: {
    project: ProjectBrief;
    role: string;
    joined_at: string | null;
    current_stage_name: string | null;
    stages_approved: number;
    stages_total: number;
    pending_required_assignments: number;
    pending_milestones: number;
  }[];
  published_grades_count: number;
  average_published_percentage: number | null;
  grades: Grade[];
  passport: { passport_number: string; visibility: string; entries_total: number; verified_entries: number; share_token: string } | null;
  ai_usage: AIUsageSummary;
}

// ------------------------------------------------------------------ admin
export interface AuditLog {
  id: string;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  meta: Record<string, unknown>;
  ip_address: string | null;
  created_at: string | null;
}

export interface SystemSetting {
  key: string;
  value: unknown;
  description: string | null;
  updated_at: string | null;
}

export interface AIProvider {
  id?: string;
  name: string;
  provider_type: string;
  base_url: string | null;
  default_model: string | null;
  fallback_model: string | null;
  is_default: boolean;
  is_active: boolean;
  max_output_tokens: number | null;
  temperature: number;
  monthly_token_budget: number | null;
  monthly_tokens_used?: number;
  input_cost_per_million: number | null;
  output_cost_per_million: number | null;
  has_api_key?: boolean;
  configured?: boolean;
  config: Record<string, unknown>;
  api_key?: string;
  clear_api_key?: boolean;
}

export interface AdminHealth {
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

export interface AdminOverviewViewer {
  id: string;
  full_name: string;
  email: string;
  role: string | null;
  role_label: string | null;
  is_super_admin: boolean;
}

export interface AdminOverviewCurrentTerm {
  session: string | null;
  session_status: string | null;
  semester: string | null;
  semester_locked: boolean | null;
}

export interface AdminOverviewKpis {
  users_total: number;
  users_active: number;
  students_total: number;
  staff_total: number;
  ideas_total: number;
  ideas_pending: number;
  projects_total: number;
  projects_active: number;
  projects_at_risk: number;
  projects_incubating: number;
  stages_pending: number;
  assessments_pending: number;
  grades_draft: number;
  grades_approved: number;
  grades_published: number;
  appeals_open: number;
  incubation_open: number;
  incubation_awaiting_decision: number;
  funding_open: number;
  startups_total: number;
  startups_verified: number;
  startups_pending_verification: number;
  library_published: number;
  library_drafts: number;
}

export interface AdminOverviewQueue<T> {
  count: number;
  items: T[];
}

export interface AdminIdeaQueueItem {
  id: string;
  title: string;
  status: string;
  category: string | null;
  confidentiality_level: string | null;
  submitted_by: UserBrief | null;
  submitted_at: string | null;
}

export interface AdminStageQueueItem {
  id: string;
  project_id: string;
  project_code: string;
  project_title: string;
  stage_number: number;
  stage_name: string;
  due_date: string | null;
  submitted_at: string | null;
  owner: UserBrief | null;
}

export interface AdminAssessmentQueueItem {
  id: string;
  project_id: string;
  project_code: string;
  project_title: string;
  stage_number: number;
  assessor_type: string;
  assessor: UserBrief | null;
  total_score: number | null;
  percentage: number | null;
  status: string;
  submitted_at: string | null;
}

export interface AdminGradeQueueItem {
  id: string;
  project_id: string;
  project_code: string;
  project_title: string;
  student: UserBrief | null;
  percentage: number | null;
  letter_grade: string | null;
  completeness: number | null;
  status: string;
  updated_at: string | null;
}

export interface AdminAppealQueueItem {
  id: string;
  grade_id: string;
  project_id: string;
  project_code: string;
  project_title: string;
  student: UserBrief | null;
  reason: string;
  status: string;
  created_at: string | null;
}

export interface AdminIncubationQueueItem {
  id: string;
  project_id: string;
  project_code: string;
  project_title: string;
  status: string;
  readiness_score: number | null;
  cohort: string | null;
  submitted_by: UserBrief | null;
  updated_at: string | null;
}

export interface AdminFundingQueueItem {
  id: string;
  opportunity_id: string;
  opportunity_title: string;
  project_id: string;
  project_code: string;
  project_title: string;
  status: string;
  amount_requested: number | null;
  currency: string;
  submitted_by: UserBrief | null;
  created_at: string | null;
}

export interface AdminStartupQueueItem {
  id: string;
  project_id: string;
  project_code: string;
  project_title: string;
  startup_name: string;
  registration_status: string;
  evidence_attached: boolean;
  stage: string;
  updated_at: string | null;
}

export interface AdminAtRiskQueueItem {
  project_id: string;
  project_code: string;
  title: string;
  current_stage: number;
  stage_status: string;
  owner: UserBrief | null;
  overdue_stages: number;
  overdue_milestones: number;
  earliest_due_at: string | null;
}

export interface AdminOverviewQueues {
  ideas: AdminOverviewQueue<AdminIdeaQueueItem>;
  stages: AdminOverviewQueue<AdminStageQueueItem>;
  assessments: AdminOverviewQueue<AdminAssessmentQueueItem>;
  grades: AdminOverviewQueue<AdminGradeQueueItem>;
  appeals: AdminOverviewQueue<AdminAppealQueueItem>;
  incubation: AdminOverviewQueue<AdminIncubationQueueItem>;
  funding: AdminOverviewQueue<AdminFundingQueueItem>;
  startups: AdminOverviewQueue<AdminStartupQueueItem>;
  at_risk_projects: AdminOverviewQueue<AdminAtRiskQueueItem>;
}

export interface AdminOverviewActivity {
  id: string;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  actor: UserBrief | null;
  actor_role: string | null;
  created_at: string | null;
}

export interface AdminOverviewCapabilities {
  overview: boolean;
  settings: boolean;
  users: boolean;
  roles: boolean;
  org: boolean;
  audit: boolean;
  ai_configure: boolean;
  health: boolean;
  rubrics: boolean;
  ideas_review: boolean;
  projects: boolean;
  assignments: boolean;
  grades: boolean;
  appeals: boolean;
  incubation: boolean;
  funding: boolean;
  startups: boolean;
  library: boolean;
  library_manage: boolean;
  passport: boolean;
  analytics: boolean;
  export: boolean;
}

export interface AdminOverview {
  generated_at: string;
  viewer: AdminOverviewViewer;
  current_term: AdminOverviewCurrentTerm;
  kpis: AdminOverviewKpis;
  queues: AdminOverviewQueues;
  recent_activity: AdminOverviewActivity[];
  capabilities: AdminOverviewCapabilities;
}

export interface Job {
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

export interface StageTemplate {
  id: string;
  stage_number: number;
  name: string;
  description: string | null;
  learning_objectives: string[];
  completion_criteria: string[];
  default_assignments: unknown[];
  default_milestones: unknown[];
  is_active: boolean;
}

export interface PermissionInfo {
  code: string;
  description: string;
}

// ------------------------------------------------------------------ public
export interface PublicConfig {
  app_name: string;
  institution: string;
  self_registration_enabled: boolean;
  roles: Record<string, string>;
  privileged_roles: string[];
  require_mfa_for_privileged: boolean;
  stage_count: number;
  min_incubation_score: number;
  api_version?: string;
  app_version?: string;
  web_url?: string;
  features?: Record<string, unknown>;
}

export interface Showcase {
  generated_at: string;
  institution: string;
  stats: {
    public_startups: number;
    verified_startups: number;
    incubating_projects: number;
    completed_projects: number;
    published_library_resources: number;
    departments: number;
  };
  startups: StartupPublic[];
  innovations: {
    project_code: string;
    title: string;
    summary: string | null;
    category: string | null;
    department: string | null;
    faculty: string | null;
    status: string;
    incubation_status: string;
    stages_completed: number;
    team_size: number;
    completed_at: string | null;
  }[];
  notes: string[];
}
