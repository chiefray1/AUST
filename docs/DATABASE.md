# Database Design

PostgreSQL 16 is the production database. SQLAlchemy 2.0 models are the single source of
truth; Alembic manages migrations. SQLite (via `aiosqlite`-free synchronous driver) is
supported for development/testing with the same schema (`Uuid`, `JSON`, timezone-aware
timestamps, explicit foreign keys with `PRAGMA foreign_keys=ON`).

## Conventions

- Primary keys: UUID v4 (`uuid` type, native on PostgreSQL).
- Human-friendly identifiers: `project_code` (`AUST-YYYY-NNNN`), `passport_number`
  (`AUST-IP-YYYY-NNNNNN`), `verification_code` (`AUST-VC-XXXXXXXXXX`).
- All timestamps stored in UTC (`TIMESTAMPTZ` on PostgreSQL).
- Enumerations stored as validated strings (avoids migration-heavy native enums).
- History is append-only where it matters: submissions are versioned, grades store
  `computed_from`, moderation/appeals/audit logs are never overwritten.
- JSONB (`JSON` on SQLite) for flexible snapshots: rubric score sheets, AI evaluations,
  readiness assessments, provider metadata.
- Indexes on all foreign keys plus hot query paths (project status, user email,
  notification `(user_id, is_read)`, knowledge `(project_id, chunk_index)`).

## Entity groups

### Identity & governance
| Table | Key fields |
|---|---|
| `users` | email (unique), password_hash, full_name, is_active, is_verified, mfa_enabled, mfa_secret_enc, last_login_at, timestamps, deleted_at |
| `roles` / `permissions` | name/code unique, description |
| `role_permissions` | role_id, permission_id |
| `user_roles` | user_id, role_id, assigned_by, assigned_at |
| `refresh_tokens` | user_id, jti, token_hash, expires_at, revoked_at, replaced_by |
| `password_reset_tokens` | user_id, token_hash, expires_at, used_at |
| `audit_logs` | actor_id, action, entity_type, entity_id, metadata, ip_address, user_agent, created_at |
| `system_settings` | key PK, value JSON, description, updated_by, updated_at |

### University structure
| Table | Key fields |
|---|---|
| `faculties` | name, code unique, is_active |
| `departments` | faculty_id, name, code unique, is_active |
| `academic_programmes` | department_id, name, code unique, level (undergraduate/postgraduate/research), duration_years |
| `academic_sessions` | name unique, start_date, end_date, is_current, status |
| `semesters` | session_id, name, sequence, start_date, end_date, is_current, is_locked, locked_at, locked_by |
| `student_profiles` | user_id unique, matric_number unique, programme_id, department_id, faculty_id, level, admission_year, current_session_id, status |
| `staff_profiles` | user_id unique, staff_number unique, department_id, faculty_id, title, specializations |
| `supervisor_assignments` | project_id, supervisor_id, role (academic/technical/industry), assigned_by, is_active |
| `mentor_assignments` | project_id, mentor_id, assigned_by, scope_notes, is_active |

### Innovation projects
| Table | Key fields |
|---|---|
| `project_categories` | name, slug unique, description, is_active |
| `ideas` | title, category_id, problem_statement, proposed_solution, target_audience, expected_impact, existing_alternatives, differentiation, required_resources, technical_requirements, expected_timeline, is_team, visibility, confidentiality_level, ip_declaration, status, submitted_by, submitted_at |
| `projects` | project_code unique, idea_id, title, category_id, owner_id, department_id, faculty_id, status, current_stage, stage_status, progress_percent, visibility, confidentiality_level, incubation_status, is_startup, start_date, target_end_date, completed_at |
| `project_members` | project_id, user_id, role (owner/leader/member), is_active, joined_at, unique(project_id,user_id) |
| `project_ownership` | project_id unique, owner_type (student/university/joint), student_share, university_share, ip_notes, agreement_document_id, recorded_by |
| `stage_templates` | stage_number unique, name, description, learning_objectives, default_assignments, default_milestones, completion_criteria, is_active |
| `project_stages` | project_id, stage_number, name, status (locked/active/submitted/revision_requested/approved), learning_objectives, completion_criteria, custom_requirements, due_date, started_at, submitted_at, approved_by, approved_at, unique(project_id, stage_number) |

### Development engine
| Table | Key fields |
|---|---|
| `assignments` | project_id, stage_number, template_key, title, description, instructions, required_documents, criterion_keys, due_date, max_score, weight, is_required, created_by |
| `milestones` | project_id, stage_number, title, description, due_date, status (pending/submitted/approved/revision_requested), is_custom, order, approved_by, approved_at |
| `tasks` | project_id, stage_number, milestone_id, assignment_id, title, description, due_date, status, priority, assigned_to, is_ai_generated, created_by |
| `submissions` | assignment_id, project_id, submitted_by, version, content, repo_url, demo_url, status (submitted/under_review/approved/revision_requested/rejected), is_late, reviewed_by, reviewed_at, review_notes, ai_evaluation |
| `submission_documents` | submission_id, document_id |
| `feedback` | project_id, stage_number, submission_id, author_id, author_role, feedback_type, comment, visibility |
| `documents` | project_id, owner_id, uploaded_by, title, category, stage_number, filename, storage_key, mime_type, size_bytes, checksum, visibility, version |
| `research_sources` | project_id, title, authors, year, source_type, url, doi, citation, notes, verification_status, added_by |

### AI mentorship
| Table | Key fields |
|---|---|
| `ai_providers` | name, provider_type (openrouter/openai_compatible/local_deterministic), base_url, api_key_encrypted, default_model, fallback_model, is_default, is_active, max_output_tokens, monthly_token_budget |
| `ai_agents` | key unique, name, description, system_prompt, temperature, allowed_stages, keywords, is_active |
| `ai_conversations` | project_id, user_id, agent_id, title, stage_number, is_archived |
| `ai_messages` | conversation_id, role, content, agent_key, provider, model, prompt_tokens, completion_tokens, total_tokens, cost_estimate, latency_ms, citations, meta |
| `project_knowledge` | project_id, source_type, source_id, title, content, chunk_index, embedding, token_count |
| `ai_usage_records` | user_id, project_id, provider, model, agent_key, feature, prompt_tokens, completion_tokens, total_tokens, cost_estimate, latency_ms, status |
| `jobs` | job_type, payload, status, attempts, max_attempts, run_after, started_at, finished_at, error |

### Assessment
| Table | Key fields |
|---|---|
| `assessment_rubrics` | name, description, total_points, version, is_active, academic_session_id, created_by |
| `rubric_criteria` | rubric_id, key, name, description, weight, max_score, stage_numbers, order |
| `assessments` | project_id, submission_id, rubric_id, stage_number, assessor_id, assessor_type (ai/supervisor/panel), scores JSON, total_score, percentage, letter_grade, strengths, weaknesses, missing_requirements, recommendations, comments, status (ai_suggested/submitted/approved/rejected), is_final |
| `grades` | project_id, student_id, academic_session_id, semester_id, rubric_id, total_score, percentage, letter_grade, grade_point, completeness, status (draft/approved/published/locked/appealed), computed_from, approved_by, published_by, published_at, locked_at |
| `grade_moderations` | grade_id, moderator_id, previous_score, new_score, previous_grade, new_grade, reason |
| `grade_appeals` | grade_id, student_id, reason, evidence, status, resolution, resolved_by, resolved_at |
| `grade_scale_bands` | name, min_percentage, max_percentage, letter, grade_point, is_active |

### Collaboration & knowledge
| Table | Key fields |
|---|---|
| `team_invitations` | project_id, invited_email, invited_user_id, role, token_hash, status, invited_by, expires_at |
| `project_discussions` | project_id, author_id, body, parent_id |
| `message_threads` / `message_thread_participants` / `messages` | secure direct messaging |
| `mentorship_sessions` | project_id, requested_by, mentor_id, title, agenda, scheduled_at, duration_minutes, meeting_link, location, status, notes |
| `contribution_records` | project_id, user_id, stage_number, summary, hours, contribution_percent, source, recorded_by |
| `library_resources` | title, description, category, external_url, document_id, tags, allowed_roles, stage_numbers, is_published, uploaded_by |
| `library_chunks` | resource_id, chunk_index, content, embedding |

### Incubation & passport
| Table | Key fields |
|---|---|
| `incubation_applications` | project_id, submitted_by, status, motivation, readiness_summary, readiness_score, readiness_assessment, document_ids, recommended_by, recommended_at, decision_by, decision_at, decision_notes, cohort |
| `funding_opportunities` | title, provider, description, eligibility, amount_min, amount_max, currency, deadline, application_url, is_active, created_by |
| `funding_applications` | opportunity_id, project_id, submitted_by, status, amount_requested, summary, document_ids, decision_notes |
| `startup_profiles` | project_id unique, startup_name, tagline, description, sector, stage, registration_status, registration_evidence_document_id, registration_verified, verified_by, verified_at, website, contact_email, traction, funding_raised, team_size, is_public |
| `investor_interests` | project_id, organization_name, contact_name, contact_email, interest_type, message, status, created_by |
| `innovation_passports` | student_id unique, passport_number unique, headline, bio, visibility (private/link/public), share_token unique, issued_at |
| `passport_entries` | passport_id, entry_type, title, description, project_id, stage_number, evidence_document_id, verified, verification_code unique, issued_by, metadata, occurred_on, is_public |
| `notifications` | user_id, type, title, body, link, data, is_read, read_at |
| `notification_preferences` | user_id unique, email_enabled, push_enabled, in_app_enabled, muted_types |
| `push_tokens` | user_id, token unique, platform, device_name, is_active |
| `email_outbox` | to_email, subject, body_text, body_html, template, status, provider, error, sent_at |

## Migration & seeding strategy

- The baseline migration is `apps/api/alembic/versions/652c86b1df2c_initial_schema.py`
  (revision `652c86b1df2c`), generated from the ORM metadata. It covers all 67
  application tables and was verified on a fresh SQLite database plus offline
  PostgreSQL SQL generation; live PostgreSQL execution remains an environment check.
- `python -m app.seed --core` is idempotent and required in every environment: permissions,
  roles, system settings, project categories, grade-scale bands, default rubric, 10 stage
  templates, 10 AI agents, local AI provider.
- `python -m app.seed --demo` creates a development-only demonstration dataset (one
  university structure, sample users, sample project) — never executed automatically in
  production.
- `python -m app.seed --admin` creates the first super administrator from
  `FIRST_ADMIN_EMAIL` / `FIRST_ADMIN_PASSWORD`.

## Retention & integrity

- Soft-delete (`deleted_at`) for users/documents; academic records are never hard-deleted.
- Submissions are versioned; older versions remain queryable.
- Grade moderation and appeals store full previous/new values.
- Semester locking freezes grade and assessment mutations for that semester.
- Backup/restore procedure: `scripts/backup.py` and `scripts/restore.py` (database plus
  local storage; PostgreSQL uses `pg_dump`/`pg_restore`; documented in
  `docs/DEPLOYMENT.md`). S3/MinIO storage must be backed up separately.
