"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Download,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Upload,
  UserCheck,
  UserX,
  Users,
} from "lucide-react";
import { useState, type FormEvent } from "react";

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
  Select,
  Skeleton,
  Textarea,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, downloadFile, errorMessage, queryString } from "@/lib/api";
import { formatDateTime, titleCase } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { Paginated, User } from "@/lib/types";

interface RoleOption {
  id: string;
  name: string;
  label: string;
  description: string | null;
  is_system: boolean;
  permissions: string[];
}

interface ProgrammeOption {
  id: string;
  name: string;
  code: string;
  level: string;
  department?: { id: string; name: string } | null;
}

interface DepartmentOption {
  id: string;
  name: string;
  code: string;
}

interface ImportResult {
  kind: string;
  created_count: number;
  error_count: number;
  created: { id: string; email: string; full_name: string; temporary_password?: string }[];
  errors: { row: number; email: string | null; error: string }[];
}

interface PasswordResetResult {
  message: string;
  id: string;
  temporary_password?: string;
}

function ProfileSummary({ user }: { user: User }) {
  if (user.student_profile) {
    return (
      <div className="text-[11px] text-slate-500">
        Student · {user.student_profile.matric_number} · {user.student_profile.programme ?? "—"} ·{" "}
        {titleCase(user.student_profile.level)}
      </div>
    );
  }
  if (user.staff_profile) {
    return (
      <div className="text-[11px] text-slate-500">
        Staff · {user.staff_profile.staff_number}
        {user.staff_profile.title ? ` · ${user.staff_profile.title}` : ""} · {user.staff_profile.department ?? "—"}
      </div>
    );
  }
  return null;
}

export default function AdminUsersPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();

  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState("");
  const [page, setPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [resetting, setResetting] = useState<User | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetResult, setResetResult] = useState<PasswordResetResult | null>(null);
  const [createdResult, setCreatedResult] = useState<User | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  const rolesQuery = useQuery({
    queryKey: ["roles"],
    queryFn: () => api.get<RoleOption[]>("/roles"),
    retry: 0,
  });
  const programmesQuery = useQuery({
    queryKey: ["admin", "programmes"],
    queryFn: () => api.get<ProgrammeOption[]>("/university/programmes?active_only=true"),
    retry: 0,
  });
  const departmentsQuery = useQuery({
    queryKey: ["admin", "departments"],
    queryFn: () => api.get<DepartmentOption[]>("/university/departments"),
    retry: 0,
  });

  const usersQuery = useQuery({
    queryKey: ["admin", "users", appliedSearch, roleFilter, activeFilter, page],
    queryFn: () =>
      api.get<Paginated<User>>(
        `/users${queryString({
          search: appliedSearch || undefined,
          role: roleFilter || undefined,
          is_active: activeFilter === "" ? undefined : activeFilter === "true",
          page,
          page_size: 15,
        })}`,
      ),
    retry: 0,
  });

  const roles = rolesQuery.data ?? [];
  const users = usersQuery.data?.items ?? [];

  async function refreshUsers() {
    await queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    setAppliedSearch(search.trim());
    setPage(1);
  }

  async function deleteUser(target: User) {
    if (!window.confirm(`Deactivate ${target.full_name} (${target.email})? They will no longer be able to sign in.`)) return;
    await run(async () => {
      await api.delete(`/users/${target.id}`);
      await refreshUsers();
    }, "User deactivated.");
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetting) return;
    const payload: Record<string, unknown> = {};
    if (resetPassword.trim()) payload.new_password = resetPassword.trim();
    const ok = await run(async () => {
      const res = await api.post<PasswordResetResult>(`/users/${resetting.id}/reset-password`, payload);
      setResetResult(res);
      setResetPassword("");
    }, "Password reset.");
    if (!ok) return;
  }

  async function importCsv(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const file = fd.get("file");
    if (!(file instanceof File) || file.size === 0) {
      toast.error("Choose a CSV file to import.");
      return;
    }
    const upload = new FormData();
    upload.append("kind", String(fd.get("kind") || "student"));
    upload.append("file", file);
    const ok = await run(async () => {
      const res = await api.upload<ImportResult>("/users/import", upload);
      setImportResult(res);
      form.reset();
      await refreshUsers();
    }, "Import complete.");
    if (!ok) return;
  }

  return (
    <div>
      <PageHeader
        eyebrow="Administration"
        title="Users & roles"
        description="Create accounts, assign role-based permissions, reset passwords and bulk-import students and staff from CSV."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4" /> Import CSV
            </Button>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> New user
            </Button>
          </div>
        }
      />

      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        <form onSubmit={submitSearch} className="flex flex-1 flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500" htmlFor="user-search">
              Search
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                id="user-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name or email…"
                className="pl-9"
              />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500" htmlFor="user-role-filter">
              Role
            </label>
            <Select
              id="user-role-filter"
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              className="w-48"
            >
              <option value="">All roles</option>
              {roles.map((r) => (
                <option key={r.name} value={r.name}>
                  {r.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500" htmlFor="user-active-filter">
              Status
            </label>
            <Select
              id="user-active-filter"
              value={activeFilter}
              onChange={(e) => {
                setActiveFilter(e.target.value);
                setPage(1);
              }}
              className="w-36"
            >
              <option value="">All</option>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </Select>
          </div>
          <Button type="submit" variant="outline">
            <Search className="h-4 w-4" /> Apply
          </Button>
        </form>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setSearch("");
            setAppliedSearch("");
            setRoleFilter("");
            setActiveFilter("");
            setPage(1);
          }}
        >
          Clear filters
        </Button>
        <Button size="sm" variant="ghost" onClick={() => usersQuery.refetch()} aria-label="Refresh users">
          <RefreshCw className="h-4 w-4" />
        </Button>
      </Card>

      {createdResult?.temporary_password ? (
        <Alert tone="success" className="mb-4" title={`Account created for ${createdResult.email}`}>
          Share this temporary password securely — it is shown only once:
          <span className="ml-2 rounded bg-white px-2 py-0.5 font-mono text-sm font-bold text-slate-900 ring-1 ring-emerald-200">
            {createdResult.temporary_password}
          </span>
          <button type="button" className="ml-3 text-xs underline" onClick={() => setCreatedResult(null)}>
            Dismiss
          </button>
        </Alert>
      ) : null}

      <Card className="overflow-x-auto p-0">
        {usersQuery.isLoading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : usersQuery.isError ? (
          <div className="p-4">
            <ErrorState message={errorMessage(usersQuery.error)} onRetry={() => usersQuery.refetch()} />
          </div>
        ) : users.length === 0 ? (
          <EmptyState
            icon={<Users className="h-7 w-7" />}
            title="No users found"
            description={appliedSearch || roleFilter || activeFilter ? "Try adjusting your filters." : "Create the first user or import a CSV roster."}
            className="py-12"
          />
        ) : (
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Roles</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Last login</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-900">{u.full_name}</div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                    {ProfileSummary({ user: u })}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {u.roles.map((r) => (
                        <Badge key={r.name} tone="info">
                          {r.label}
                        </Badge>
                      ))}
                      {u.roles.length === 0 && u.role ? <Badge tone="info">{titleCase(u.role)}</Badge> : null}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col gap-1">
                      <Badge tone={u.is_active ? "success" : "danger"}>{u.is_active ? "Active" : "Inactive"}</Badge>
                      {u.mfa_enabled ? <Badge tone="purple">MFA</Badge> : null}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                    {u.last_login_at ? formatDateTime(u.last_login_at) : "Never"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(u)} aria-label={`Edit ${u.full_name}`}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setResetting(u);
                          setResetResult(null);
                          setResetPassword("");
                        }}
                        aria-label={`Reset password for ${u.full_name}`}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                      </Button>
                      {u.is_active ? (
                        <Button size="sm" variant="ghost" loading={busy} onClick={() => deleteUser(u)} aria-label={`Deactivate ${u.full_name}`}>
                          <UserX className="h-3.5 w-3.5 text-rose-600" />
                        </Button>
                      ) : (
                        <span className="inline-flex items-center px-2 text-[11px] text-slate-400">
                          <UserCheck className="mr-1 h-3.5 w-3.5" /> Inactive
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {(usersQuery.data?.pages ?? 0) > 1 ? (
        <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
          <span>
            Page {page} of {usersQuery.data?.pages} · {usersQuery.data?.total ?? 0} users
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Button size="sm" variant="outline" disabled={page >= (usersQuery.data?.pages ?? 1)} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </div>
        </div>
      ) : null}

      <CreateUserModal
        open={createOpen}
        roles={roles}
        programmes={programmesQuery.data ?? []}
        departments={departmentsQuery.data ?? []}
        onClose={() => setCreateOpen(false)}
        onCreated={async (created) => {
          setCreateOpen(false);
          setCreatedResult(created);
          await refreshUsers();
        }}
      />

      <EditUserModal
        user={editing}
        roles={roles}
        programmes={programmesQuery.data ?? []}
        departments={departmentsQuery.data ?? []}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await refreshUsers();
        }}
      />

      <Modal
        open={Boolean(resetting)}
        onClose={() => {
          setResetting(null);
          setResetResult(null);
        }}
        title="Reset password"
        description={resetting ? `${resetting.full_name} · ${resetting.email}` : undefined}
      >
        {resetResult ? (
          <div className="space-y-4">
            <Alert tone="success" title={resetResult.message}>
              {resetResult.temporary_password ? (
                <span>
                  Temporary password:{" "}
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-sm font-bold text-slate-900 ring-1 ring-emerald-200">
                    {resetResult.temporary_password}
                  </span>{" "}
                  — share it securely; it is shown only once.
                </span>
              ) : (
                "The user can now sign in with the new password. Existing sessions were revoked."
              )}
            </Alert>
            <div className="flex justify-end">
              <Button
                onClick={() => {
                  setResetting(null);
                  setResetResult(null);
                }}
              >
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={submitReset} className="space-y-4">
            <Alert tone="info">
              Leave the new password blank to generate a random temporary password. All active sessions for this user will be revoked.
            </Alert>
            <Field label="New password (optional)" hint="At least 8 characters with upper-case, lower-case and a number.">
              <Input
                type="password"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                minLength={8}
                autoComplete="new-password"
                placeholder="Leave blank to auto-generate"
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setResetting(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                <KeyRound className="h-4 w-4" /> Reset password
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
        }}
        title="Import users from CSV"
        description="Bulk-create student or staff accounts using the documented CSV template."
        size="lg"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
            <span>
              Required columns: <span className="font-mono">email, full_name, matric_or_staff_number, programme_or_department_code</span>.
              Optional: <span className="font-mono">level, title, roles, phone</span>.
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => downloadFile("/users/import/template", "aust_user_import_template.csv").catch((e) => toast.error(errorMessage(e)))}
            >
              <Download className="h-3.5 w-3.5" /> Template
            </Button>
          </div>
          <form onSubmit={importCsv} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Import kind" required>
                <Select name="kind" defaultValue="student">
                  <option value="student">Students (match programme codes)</option>
                  <option value="staff">Staff (match department codes)</option>
                </Select>
              </Field>
              <Field label="CSV file" required hint="UTF-8 CSV, max 5 MB.">
                <Input name="file" type="file" accept=".csv,text/csv" required />
              </Field>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setImportOpen(false)}>
                Close
              </Button>
              <Button type="submit" loading={busy}>
                <Upload className="h-4 w-4" /> Import
              </Button>
            </div>
          </form>

          {importResult ? (
            <div className="space-y-3">
              <Alert
                tone={importResult.error_count > 0 ? "warn" : "success"}
                title={`${importResult.created_count} account(s) created${importResult.error_count ? `, ${importResult.error_count} row(s) failed` : ""}`}
              >
                {importResult.created.length > 0 ? (
                  <div className="mt-2 max-h-40 overflow-y-auto rounded-lg bg-white p-2 ring-1 ring-slate-200">
                    <table className="w-full text-left text-[11px]">
                      <thead>
                        <tr className="text-slate-400">
                          <th className="py-1 pr-2">Email</th>
                          <th className="py-1">Temporary password</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importResult.created.map((c) => (
                          <tr key={c.id} className="text-slate-700">
                            <td className="py-0.5 pr-2">{c.email}</td>
                            <td className="py-0.5 font-mono font-bold">{c.temporary_password ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                {importResult.errors.length > 0 ? (
                  <ul className="mt-2 list-inside list-disc text-xs">
                    {importResult.errors.map((e, i) => (
                      <li key={i}>
                        Row {e.row}
                        {e.email ? ` (${e.email})` : ""}: {e.error}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </Alert>
            </div>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}

function RoleCheckboxes({ roles, selected, onChange }: { roles: RoleOption[]; selected: string[]; onChange: (next: string[]) => void }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-2">
      {roles.map((r) => {
        const checked = selected.includes(r.name);
        return (
          <label
            key={r.name}
            className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-xs transition ${
              checked ? "border-navy-400 bg-navy-50" : "border-slate-200 hover:bg-slate-50"
            }`}
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() => onChange(checked ? selected.filter((x) => x !== r.name) : [...selected, r.name])}
              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300"
            />
            <span>
              <span className="block font-semibold text-slate-800">{r.label}</span>
              {r.description ? <span className="block text-[11px] text-slate-500">{r.description}</span> : null}
            </span>
          </label>
        );
      })}
    </div>
  );
}

function CreateUserModal({
  open,
  roles,
  programmes,
  departments,
  onClose,
  onCreated,
}: {
  open: boolean;
  roles: RoleOption[];
  programmes: ProgrammeOption[];
  departments: DepartmentOption[];
  onClose: () => void;
  onCreated: (user: User) => void | Promise<void>;
}) {
  const toast = useToast();
  const { busy, run } = useAction();
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);

  useEffectReset(open, () => setSelectedRoles([]));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const payload: Record<string, unknown> = {
      email: String(fd.get("email") || "").trim(),
      full_name: String(fd.get("full_name") || "").trim(),
      roles: selectedRoles,
      is_active: fd.get("is_active") === "on",
    };
    const password = String(fd.get("password") || "").trim();
    if (password) payload.password = password;
    const phone = String(fd.get("phone") || "").trim();
    if (phone) payload.phone = phone;
    const matric = String(fd.get("matric_number") || "").trim();
    if (matric) payload.matric_number = matric;
    const programmeId = String(fd.get("programme_id") || "").trim();
    if (programmeId) payload.programme_id = programmeId;
    const level = String(fd.get("level") || "").trim();
    if (level) payload.level = level;
    const admissionYear = String(fd.get("admission_year") || "").trim();
    if (admissionYear) payload.admission_year = Number(admissionYear);
    const staffNumber = String(fd.get("staff_number") || "").trim();
    if (staffNumber) payload.staff_number = staffNumber;
    const departmentId = String(fd.get("department_id") || "").trim();
    if (departmentId) payload.department_id = departmentId;
    const title = String(fd.get("title") || "").trim();
    if (title) payload.title = title;
    const specs = String(fd.get("specializations") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (specs.length > 0) payload.specializations = specs;

    if (selectedRoles.length === 0) {
      toast.error("Assign at least one role.");
      return;
    }
    const ok = await run(async () => {
      const created = await api.post<User>("/users", payload);
      await onCreated(created);
    }, "User created.");
    if (ok) form.reset();
  }

  return (
    <Modal open={open} onClose={onClose} title="Create user" description="Create an account and assign initial roles. Leave password blank to generate a temporary one." size="lg">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name" required>
            <Input name="full_name" required minLength={2} maxLength={200} />
          </Field>
          <Field label="Email address" required>
            <Input name="email" type="email" required />
          </Field>
          <Field label="Phone">
            <Input name="phone" maxLength={40} />
          </Field>
          <Field label="Password (optional)" hint="Blank = generate a secure temporary password.">
            <Input name="password" type="password" minLength={8} autoComplete="new-password" />
          </Field>
        </div>

        <div>
          <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">Roles</div>
          <RoleCheckboxes roles={roles} selected={selectedRoles} onChange={setSelectedRoles} />
        </div>

        <div className="rounded-xl border border-slate-200 p-4">
          <div className="text-xs font-bold uppercase tracking-wide text-slate-500">Student record (optional)</div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Matriculation number">
              <Input name="matric_number" maxLength={40} placeholder="e.g. AUST/2026/0001" />
            </Field>
            <Field label="Programme">
              <Select name="programme_id" defaultValue="">
                <option value="">None</option>
                {programmes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name} ({titleCase(p.level)})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Level">
              <Select name="level" defaultValue="">
                <option value="">Not set</option>
                <option value="undergraduate">Undergraduate</option>
                <option value="postgraduate">Postgraduate</option>
                <option value="research">Research</option>
              </Select>
            </Field>
            <Field label="Admission year">
              <Input name="admission_year" type="number" min="1980" max="2100" placeholder="e.g. 2026" />
            </Field>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 p-4">
          <div className="text-xs font-bold uppercase tracking-wide text-slate-500">Staff record (optional)</div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Staff number">
              <Input name="staff_number" maxLength={40} placeholder="e.g. AUST-STF-001" />
            </Field>
            <Field label="Department">
              <Select name="department_id" defaultValue="">
                <option value="">None</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} · {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Title">
              <Input name="title" maxLength={80} placeholder="e.g. Lecturer I" />
            </Field>
            <Field label="Specializations" hint="Comma-separated">
              <Input name="specializations" placeholder="AI, robotics, agritech" />
            </Field>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="is_active" defaultChecked className="h-4 w-4 rounded border-slate-300" />
          Account active
        </label>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={selectedRoles.length === 0}>
            <Plus className="h-4 w-4" /> Create user
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Resets local state whenever a modal opens (keeps forms fresh without remounting the page). */
function useEffectReset(open: boolean, reset: () => void) {
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) reset();
  }
}

function EditUserModal({
  user,
  roles,
  programmes,
  departments,
  onClose,
  onSaved,
}: {
  user: User | null;
  roles: RoleOption[];
  programmes: ProgrammeOption[];
  departments: DepartmentOption[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { busy, run } = useAction();
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [wasOpen, setWasOpen] = useState(false);

  if (Boolean(user) !== wasOpen) {
    setWasOpen(Boolean(user));
    if (user) setSelectedRoles(user.roles.map((r) => r.name));
  }

  if (!user) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    const fd = new FormData(event.currentTarget);
    const payload: Record<string, unknown> = {
      full_name: String(fd.get("full_name") || "").trim(),
      email: String(fd.get("email") || "").trim(),
      phone: String(fd.get("phone") || "").trim() || null,
      is_active: fd.get("is_active") === "on",
      is_verified: fd.get("is_verified") === "on",
    };
    const title = String(fd.get("title") || "").trim();
    const specs = String(fd.get("specializations") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (user.staff_profile || title) payload.title = title || null;
    if (user.staff_profile) {
      payload.specializations = specs;
      const departmentId = String(fd.get("department_id") || "").trim();
      if (departmentId) payload.department_id = departmentId;
    }
    if (user.student_profile) {
      const level = String(fd.get("level") || "").trim();
      if (level) payload.level = level;
      const year = String(fd.get("admission_year") || "").trim();
      if (year) payload.admission_year = Number(year);
      const programmeId = String(fd.get("programme_id") || "").trim();
      if (programmeId) payload.programme_id = programmeId;
    }
    const originalRoles = user.roles.map((r) => r.name).sort().join(",");
    const nextRoles = [...selectedRoles].sort().join(",");
    await run(async () => {
      await api.patch(`/users/${user.id}`, payload);
      if (originalRoles !== nextRoles) {
        await api.post(`/users/${user.id}/roles`, { roles: selectedRoles });
      }
      await onSaved();
    }, "User updated.");
  }

  return (
    <Modal open onClose={onClose} title={`Edit — ${user.full_name}`} description={user.email} size="lg">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name" required>
            <Input name="full_name" defaultValue={user.full_name} required minLength={2} maxLength={200} />
          </Field>
          <Field label="Email address" required>
            <Input name="email" type="email" defaultValue={user.email} required />
          </Field>
          <Field label="Phone">
            <Input name="phone" defaultValue={user.phone ?? ""} maxLength={40} />
          </Field>
          <div className="flex items-end gap-4 pb-2">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" name="is_active" defaultChecked={user.is_active} className="h-4 w-4 rounded border-slate-300" />
              Active
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" name="is_verified" defaultChecked={user.is_verified} className="h-4 w-4 rounded border-slate-300" />
              Email verified
            </label>
          </div>
        </div>

        {user.staff_profile ? (
          <div className="rounded-xl border border-slate-200 p-4">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">Staff record · {user.staff_profile.staff_number}</div>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Field label="Title">
                <Input name="title" defaultValue={user.staff_profile.title ?? ""} maxLength={80} />
              </Field>
              <Field label="Department">
                <Select name="department_id" defaultValue={user.staff_profile.department_id ?? ""}>
                  <option value="">Unchanged</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} · {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Specializations" hint="Comma-separated">
                <Input name="specializations" defaultValue={(user.staff_profile.specializations ?? []).join(", ")} />
              </Field>
            </div>
          </div>
        ) : null}

        {user.student_profile ? (
          <div className="rounded-xl border border-slate-200 p-4">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">Student record · {user.student_profile.matric_number}</div>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Field label="Programme">
                <Select name="programme_id" defaultValue={user.student_profile.programme_id ?? ""}>
                  <option value="">Unchanged</option>
                  {programmes.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Level">
                <Select name="level" defaultValue={user.student_profile.level}>
                  <option value="undergraduate">Undergraduate</option>
                  <option value="postgraduate">Postgraduate</option>
                  <option value="research">Research</option>
                </Select>
              </Field>
              <Field label="Admission year">
                <Input name="admission_year" type="number" min="1980" max="2100" defaultValue={user.student_profile.admission_year} />
              </Field>
            </div>
          </div>
        ) : null}

        <div>
          <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">Roles</div>
          <RoleCheckboxes roles={roles} selected={selectedRoles} onChange={setSelectedRoles} />
        </div>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={selectedRoles.length === 0}>
            <CheckCircle2 className="h-4 w-4" /> Save changes
          </Button>
        </div>
      </form>
    </Modal>
  );
}
