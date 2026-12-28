"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  CalendarDays,
  CheckCircle2,
  FolderTree,
  GraduationCap,
  Layers,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  Unlock,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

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
  Tabs,
  Textarea,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, errorMessage } from "@/lib/api";
import { hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDateTime, titleCase } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import { useAction } from "@/lib/use-action";
import type { AcademicSession, Category, Department, Faculty, Programme, Semester } from "@/lib/types";

type Tab = "faculties" | "departments" | "programmes" | "sessions" | "categories";

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="inline-flex items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
      {label}
    </label>
  );
}

function FacultyModal({
  open,
  faculty,
  onClose,
  onSaved,
}: {
  open: boolean;
  faculty: Faculty | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { busy, run } = useAction();
  const [isActive, setIsActive] = useState(faculty?.is_active ?? true);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const payload = {
      name: String(fd.get("name") || "").trim(),
      code: String(fd.get("code") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      is_active: isActive,
    };
    const ok = await run(async () => {
      if (faculty) await api.patch(`/university/faculties/${faculty.id}`, payload);
      else await api.post("/university/faculties", payload);
      await onSaved();
    }, faculty ? "Faculty updated." : "Faculty created.");
    if (ok) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={faculty ? `Edit faculty — ${faculty.name}` : "New faculty"}
      description="Faculties group departments and academic programmes."
    >
      <form key={faculty?.id ?? "new"} onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="Faculty name" required>
              <Input name="name" defaultValue={faculty?.name ?? ""} required minLength={2} maxLength={160} placeholder="e.g. School of Engineering" />
            </Field>
          </div>
          <Field label="Code" required hint="Upper-cased automatically.">
            <Input name="code" defaultValue={faculty?.code ?? ""} required maxLength={24} placeholder="ENG" className="uppercase" />
          </Field>
        </div>
        <Field label="Description">
          <Textarea name="description" defaultValue={faculty?.description ?? ""} rows={3} />
        </Field>
        <Toggle checked={isActive} onChange={setIsActive} label="Active" />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {faculty ? "Save changes" : "Create faculty"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function DepartmentModal({
  open,
  department,
  faculties,
  onClose,
  onSaved,
}: {
  open: boolean;
  department: Department | null;
  faculties: Faculty[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { busy, run } = useAction();
  const [isActive, setIsActive] = useState(department?.is_active ?? true);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const payload = {
      faculty_id: String(fd.get("faculty_id") || "") || null,
      name: String(fd.get("name") || "").trim(),
      code: String(fd.get("code") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      is_active: isActive,
    };
    const ok = await run(async () => {
      if (department) await api.patch(`/university/departments/${department.id}`, payload);
      else await api.post("/university/departments", payload);
      await onSaved();
    }, department ? "Department updated." : "Department created.");
    if (ok) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={department ? `Edit department — ${department.name}` : "New department"}
      description="Departments belong to a faculty and offer academic programmes."
    >
      <form key={department?.id ?? "new"} onSubmit={submit} className="space-y-4">
        <Field label="Faculty" required>
          <Select name="faculty_id" defaultValue={department?.faculty_id ?? ""} required>
            <option value="" disabled>
              Select faculty
            </option>
            {faculties.map((f) => (
              <option key={f.id} value={f.id}>
                {f.code} · {f.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="Department name" required>
              <Input name="name" defaultValue={department?.name ?? ""} required minLength={2} maxLength={160} placeholder="e.g. Computer Science" />
            </Field>
          </div>
          <Field label="Code" required>
            <Input name="code" defaultValue={department?.code ?? ""} required maxLength={24} placeholder="CSC" className="uppercase" />
          </Field>
        </div>
        <Field label="Description">
          <Textarea name="description" defaultValue={department?.description ?? ""} rows={3} />
        </Field>
        <Toggle checked={isActive} onChange={setIsActive} label="Active" />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {department ? "Save changes" : "Create department"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ProgrammeModal({
  open,
  programme,
  departments,
  onClose,
  onSaved,
}: {
  open: boolean;
  programme: Programme | null;
  departments: Department[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { busy, run } = useAction();
  const [isActive, setIsActive] = useState(programme?.is_active ?? true);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const years = String(fd.get("duration_years") || "").trim();
    const payload = {
      department_id: String(fd.get("department_id") || ""),
      name: String(fd.get("name") || "").trim(),
      code: String(fd.get("code") || "").trim(),
      level: String(fd.get("level") || "undergraduate"),
      duration_years: years ? Number(years) : null,
      is_active: isActive,
    };
    const ok = await run(async () => {
      if (programme) await api.patch(`/university/programmes/${programme.id}`, payload);
      else await api.post("/university/programmes", payload);
      await onSaved();
    }, programme ? "Programme updated." : "Programme created.");
    if (ok) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={programme ? `Edit programme — ${programme.name}` : "New programme"}
      description="Programmes are the academic offerings students are enrolled in."
    >
      <form key={programme?.id ?? "new"} onSubmit={submit} className="space-y-4">
        <Field label="Department" required>
          <Select name="department_id" defaultValue={programme?.department_id ?? ""} required>
            <option value="" disabled>
              Select department
            </option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="Programme name" required>
              <Input name="name" defaultValue={programme?.name ?? ""} required minLength={2} maxLength={200} placeholder="e.g. BSc Computer Science" />
            </Field>
          </div>
          <Field label="Code" required>
            <Input name="code" defaultValue={programme?.code ?? ""} required maxLength={24} placeholder="BSC-CSC" className="uppercase" />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Level" required>
            <Select name="level" defaultValue={programme?.level ?? "undergraduate"}>
              <option value="undergraduate">Undergraduate</option>
              <option value="postgraduate">Postgraduate</option>
              <option value="research">Research</option>
            </Select>
          </Field>
          <Field label="Duration (years)">
            <Input name="duration_years" type="number" min={1} max={10} defaultValue={programme?.duration_years ?? ""} />
          </Field>
        </div>
        <Toggle checked={isActive} onChange={setIsActive} label="Active" />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {programme ? "Save changes" : "Create programme"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function SessionModal({
  open,
  session,
  onClose,
  onSaved,
}: {
  open: boolean;
  session: AcademicSession | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { busy, run } = useAction();
  const [isCurrent, setIsCurrent] = useState(session?.is_current ?? false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const payload = {
      name: String(fd.get("name") || "").trim(),
      start_date: String(fd.get("start_date") || ""),
      end_date: String(fd.get("end_date") || ""),
      is_current: isCurrent,
      status: String(fd.get("status") || "active"),
    };
    const ok = await run(async () => {
      if (session) await api.patch(`/university/sessions/${session.id}`, payload);
      else await api.post("/university/sessions", payload);
      await onSaved();
    }, session ? "Academic session updated." : "Academic session created.");
    if (ok) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={session ? `Edit session — ${session.name}` : "New academic session"}
      description="Academic sessions span a full academic year; semesters are nested inside them."
    >
      <form key={session?.id ?? "new"} onSubmit={submit} className="space-y-4">
        <Field label="Session name" required hint="4–40 characters, e.g. 2026/2027.">
          <Input name="name" defaultValue={session?.name ?? ""} required minLength={4} maxLength={40} placeholder="2026/2027" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Start date" required>
            <Input name="start_date" type="date" defaultValue={session?.start_date ?? ""} required />
          </Field>
          <Field label="End date" required>
            <Input name="end_date" type="date" defaultValue={session?.end_date ?? ""} required />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Status">
            <Select name="status" defaultValue={session?.status ?? "active"}>
              <option value="active">Active</option>
              <option value="planned">Planned</option>
              <option value="closed">Closed</option>
              <option value="archived">Archived</option>
            </Select>
          </Field>
          <div className="flex items-end pb-2.5">
            <Toggle checked={isCurrent} onChange={setIsCurrent} label="Make this the current session" />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {session ? "Save changes" : "Create session"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function SemesterModal({
  open,
  semester,
  sessions,
  onClose,
  onSaved,
}: {
  open: boolean;
  semester: Semester | null;
  sessions: AcademicSession[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { busy, run } = useAction();
  const [isCurrent, setIsCurrent] = useState(semester?.is_current ?? false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const payload: Record<string, unknown> = {
      name: String(fd.get("name") || "").trim(),
      sequence: Number(fd.get("sequence") || 1),
      start_date: String(fd.get("start_date") || ""),
      end_date: String(fd.get("end_date") || ""),
      is_current: isCurrent,
    };
    if (!semester) payload.session_id = String(fd.get("session_id") || "");
    const ok = await run(async () => {
      if (semester) await api.patch(`/university/semesters/${semester.id}`, payload);
      else await api.post("/university/semesters", payload);
      await onSaved();
    }, semester ? "Semester updated." : "Semester created.");
    if (ok) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={semester ? `Edit semester — ${semester.name}` : "New semester"}
      description="Locking a semester freezes published grades for that period."
    >
      <form key={semester?.id ?? "new"} onSubmit={submit} className="space-y-4">
        {!semester ? (
          <Field label="Academic session" required>
            <Select name="session_id" required defaultValue={sessions.find((s) => s.is_current)?.id ?? ""}>
              <option value="" disabled>
                Select session
              </option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="Semester name" required>
              <Input name="name" defaultValue={semester?.name ?? ""} required minLength={2} maxLength={80} placeholder="First Semester" />
            </Field>
          </div>
          <Field label="Sequence" required>
            <Input name="sequence" type="number" min={1} max={4} defaultValue={semester?.sequence ?? 1} required />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Start date" required>
            <Input name="start_date" type="date" defaultValue={semester?.start_date ?? ""} required />
          </Field>
          <Field label="End date" required>
            <Input name="end_date" type="date" defaultValue={semester?.end_date ?? ""} required />
          </Field>
        </div>
        <Toggle checked={isCurrent} onChange={setIsCurrent} label="Make this the current semester" />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {semester ? "Save changes" : "Create semester"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function AdminUniversityPage() {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const canManage = hasPerm(user, "org:manage");

  const [requestedTab, setRequestedTab] = useQueryParam("tab", "");
  const tab: Tab =
    requestedTab === "faculties" || requestedTab === "departments" || requestedTab === "programmes" || requestedTab === "sessions" || requestedTab === "categories"
      ? requestedTab
      : "faculties";
  const setTab = (next: Tab) => setRequestedTab(next === "faculties" ? "" : next);
  const [facultyModal, setFacultyModal] = useState<{ open: boolean; faculty: Faculty | null }>({ open: false, faculty: null });
  const [departmentModal, setDepartmentModal] = useState<{ open: boolean; department: Department | null }>({ open: false, department: null });
  const [programmeModal, setProgrammeModal] = useState<{ open: boolean; programme: Programme | null }>({ open: false, programme: null });
  const [sessionModal, setSessionModal] = useState<{ open: boolean; session: AcademicSession | null }>({ open: false, session: null });
  const [semesterModal, setSemesterModal] = useState<{ open: boolean; semester: Semester | null }>({ open: false, semester: null });
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [newCategoryDesc, setNewCategoryDesc] = useState("");

  const facultiesQuery = useQuery({
    queryKey: ["university", "faculties"],
    queryFn: () => api.get<Faculty[]>("/university/faculties"),
    retry: 0,
  });
  const departmentsQuery = useQuery({
    queryKey: ["university", "departments"],
    queryFn: () => api.get<Department[]>("/university/departments"),
    retry: 0,
  });
  const programmesQuery = useQuery({
    queryKey: ["university", "programmes"],
    queryFn: () => api.get<Programme[]>("/university/programmes"),
    retry: 0,
  });
  const sessionsQuery = useQuery({
    queryKey: ["university", "sessions"],
    queryFn: () => api.get<AcademicSession[]>("/university/sessions"),
    retry: 0,
  });
  const semestersQuery = useQuery({
    queryKey: ["university", "semesters"],
    queryFn: () => api.get<Semester[]>("/university/semesters"),
    retry: 0,
  });
  const categoriesQuery = useQuery({
    queryKey: ["university", "categories"],
    queryFn: () => api.get<Category[]>("/university/categories"),
    retry: 0,
  });

  const faculties = facultiesQuery.data ?? [];
  const departments = departmentsQuery.data ?? [];
  const programmes = programmesQuery.data ?? [];
  const sessions = sessionsQuery.data ?? [];
  const semesters = semestersQuery.data ?? [];
  const categories = categoriesQuery.data ?? [];

  const activeSessionId = selectedSessionId || sessions.find((s) => s.is_current)?.id || sessions[0]?.id || "";
  const visibleSemesters = useMemo(
    () => (activeSessionId ? semesters.filter((s) => s.session_id === activeSessionId) : semesters),
    [semesters, activeSessionId],
  );

  const tabs = [
    { value: "faculties", label: "Faculties" },
    { value: "departments", label: "Departments" },
    { value: "programmes", label: "Programmes" },
    { value: "sessions", label: "Sessions & semesters" },
    { value: "categories", label: "Project categories" },
  ];

  async function invalidate(keys: string[]) {
    await Promise.all(keys.map((k) => queryClient.invalidateQueries({ queryKey: ["university", k] })));
  }

  async function activateSession(session: AcademicSession) {
    await run(async () => {
      await api.post(`/university/sessions/${session.id}/activate`);
      await invalidate(["sessions"]);
    }, `${session.name} is now the current academic session.`);
  }

  async function toggleLock(semester: Semester) {
    await run(async () => {
      if (semester.is_locked) await api.post(`/university/semesters/${semester.id}/unlock`);
      else await api.post(`/university/semesters/${semester.id}/lock`);
      await invalidate(["semesters"]);
    }, semester.is_locked ? "Semester unlocked and grades restored to published." : "Semester locked and published grades frozen.");
  }

  async function createCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (newCategory.trim().length < 2) {
      toast.error("Category name must be at least 2 characters.");
      return;
    }
    const ok = await run(async () => {
      await api.post("/university/categories", { name: newCategory.trim(), description: newCategoryDesc.trim() || null, is_active: true });
      await invalidate(["categories"]);
    }, "Project category created.");
    if (ok) {
      setNewCategory("");
      setNewCategoryDesc("");
    }
  }

  if (!canManage) {
    return (
      <EmptyState
        icon={<ShieldCheck className="h-7 w-7" />}
        title="Organisation management access required"
        description="Your account does not have permission to manage the university structure."
      />
    );
  }

  function renderList<T>({
    query,
    items,
    emptyTitle,
    emptyDescription,
    onAdd,
    addLabel,
    children,
  }: {
    query: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => void };
    items: T[];
    emptyTitle: string;
    emptyDescription: string;
    onAdd: () => void;
    addLabel: string;
    children: React.ReactNode;
  }) {
    if (query.isLoading) {
      return (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      );
    }
    if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={query.refetch} />;
    return (
      <div className="space-y-4">
        <div className="flex justify-end">
          <Button onClick={onAdd}>
            <Plus className="h-4 w-4" /> {addLabel}
          </Button>
        </div>
        {items.length === 0 ? (
          <EmptyState icon={<FolderTree className="h-7 w-7" />} title={emptyTitle} description={emptyDescription} />
        ) : (
          children
        )}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Administration"
        title="University structure"
        description="Faculties, departments, academic programmes, sessions, semesters and project categories — all database-driven and audited."
      />
      <Alert tone="info" className="mb-5">
        Every change here is recorded in the audit log. Academic sessions and semesters drive project codes, grade locking and
        analytics scoping.
      </Alert>
      <Tabs items={tabs} value={tab} onChange={(v) => setTab(v as Tab)} className="mb-5" />

      {tab === "faculties" ? (
        renderList({
          query: facultiesQuery,
          items: faculties,
          emptyTitle: "No faculties yet",
          emptyDescription: "Create the first faculty to start building the university structure.",
          addLabel: "New faculty",
          onAdd: () => setFacultyModal({ open: true, faculty: null }),
          children: (
            <div className="grid gap-4 md:grid-cols-2">
              {faculties.map((f) => (
                <Card key={f.id} className="flex items-start justify-between gap-3 p-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-navy-50 px-1.5 py-0.5 font-mono text-[11px] font-bold text-navy-700">{f.code}</span>
                      <span className="text-sm font-bold text-slate-900">{f.name}</span>
                      <Badge tone={f.is_active ? "success" : "neutral"}>{f.is_active ? "Active" : "Inactive"}</Badge>
                    </div>
                    {f.description ? <p className="mt-1.5 text-xs text-slate-500">{f.description}</p> : null}
                    <div className="mt-2 text-[11px] text-slate-400">
                      {departments.filter((d) => d.faculty_id === f.id).length} department(s)
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setFacultyModal({ open: true, faculty: f })}>
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </Button>
                </Card>
              ))}
            </div>
          ),
        })
      ) : null}

      {tab === "departments" ? (
        renderList({
          query: departmentsQuery,
          items: departments,
          emptyTitle: "No departments yet",
          emptyDescription: "Create departments under your faculties.",
          addLabel: "New department",
          onAdd: () => setDepartmentModal({ open: true, department: null }),
          children: (
            <Card className="overflow-x-auto p-0">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3">Department</th>
                    <th className="px-4 py-3">Faculty</th>
                    <th className="px-4 py-3">Programmes</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {departments.map((d) => (
                    <tr key={d.id} className="border-b border-slate-100">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{d.name}</div>
                        <div className="font-mono text-[11px] text-slate-400">{d.code}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{d.faculty?.name ?? "—"}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{programmes.filter((p) => p.department_id === d.id).length}</td>
                      <td className="px-4 py-3">
                        <Badge tone={d.is_active ? "success" : "neutral"}>{d.is_active ? "Active" : "Inactive"}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button size="sm" variant="ghost" onClick={() => setDepartmentModal({ open: true, department: d })}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ),
        })
      ) : null}

      {tab === "programmes" ? (
        renderList({
          query: programmesQuery,
          items: programmes,
          emptyTitle: "No programmes yet",
          emptyDescription: "Add the academic programmes offered by your departments.",
          addLabel: "New programme",
          onAdd: () => setProgrammeModal({ open: true, programme: null }),
          children: (
            <Card className="overflow-x-auto p-0">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3">Programme</th>
                    <th className="px-4 py-3">Department</th>
                    <th className="px-4 py-3">Level</th>
                    <th className="px-4 py-3">Duration</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {programmes.map((p) => (
                    <tr key={p.id} className="border-b border-slate-100">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{p.name}</div>
                        <div className="font-mono text-[11px] text-slate-400">{p.code}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{p.department?.name ?? "—"}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{titleCase(p.level)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{p.duration_years ? `${p.duration_years} years` : "—"}</td>
                      <td className="px-4 py-3">
                        <Badge tone={p.is_active ? "success" : "neutral"}>{p.is_active ? "Active" : "Inactive"}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button size="sm" variant="ghost" onClick={() => setProgrammeModal({ open: true, programme: p })}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ),
        })
      ) : null}

      {tab === "sessions" ? (
        <div className="space-y-6">
          {sessionsQuery.isLoading || semestersQuery.isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-24" />
              ))}
            </div>
          ) : sessionsQuery.isError ? (
            <ErrorState message={errorMessage(sessionsQuery.error)} onRetry={() => sessionsQuery.refetch()} />
          ) : (
            <>
              <div>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                    <CalendarDays className="h-4 w-4 text-emerald-600" /> Academic sessions
                  </h2>
                  <Button size="sm" onClick={() => setSessionModal({ open: true, session: null })}>
                    <Plus className="h-4 w-4" /> New session
                  </Button>
                </div>
                {sessions.length === 0 ? (
                  <EmptyState icon={<CalendarDays className="h-7 w-7" />} title="No academic sessions yet" description="Create a session to start enrolling students and running assessments." />
                ) : (
                  <div className="space-y-3">
                    {sessions.map((s) => (
                      <Card key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-base font-bold text-slate-900">{s.name}</span>
                            {s.is_current ? (
                              <Badge tone="success">
                                <CheckCircle2 className="mr-1 h-3 w-3" /> Current
                              </Badge>
                            ) : null}
                            <Badge tone={s.status === "active" ? "info" : "neutral"}>{titleCase(s.status)}</Badge>
                          </div>
                          <div className="mt-1 text-xs text-slate-500">
                            {s.start_date ?? "—"} → {s.end_date ?? "—"}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {!s.is_current ? (
                            <Button size="sm" variant="outline" loading={busy} onClick={() => activateSession(s)}>
                              <CheckCircle2 className="h-3.5 w-3.5" /> Set current
                            </Button>
                          ) : null}
                          <Button size="sm" variant="outline" onClick={() => setSessionModal({ open: true, session: s })}>
                            <Pencil className="h-3.5 w-3.5" /> Edit
                          </Button>
                        </div>
                      </Card>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                      <Layers className="h-4 w-4 text-emerald-600" /> Semesters
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Locking a semester freezes published grades; unlocking restores them to published.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    {sessions.length > 0 ? (
                      <Select value={activeSessionId} onChange={(e) => setSelectedSessionId(e.target.value)} className="w-48" aria-label="Filter semesters by session">
                        {sessions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </Select>
                    ) : null}
                    <Button size="sm" disabled={sessions.length === 0} onClick={() => setSemesterModal({ open: true, semester: null })}>
                      <Plus className="h-4 w-4" /> New semester
                    </Button>
                  </div>
                </div>
                {visibleSemesters.length === 0 ? (
                  <EmptyState icon={<Layers className="h-7 w-7" />} title="No semesters yet" description="Add semesters to the selected academic session." />
                ) : (
                  <Card className="overflow-x-auto p-0">
                    <table className="w-full min-w-[820px] text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                          <th className="px-4 py-3">Semester</th>
                          <th className="px-4 py-3">Session</th>
                          <th className="px-4 py-3">Dates</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleSemesters.map((m) => (
                          <tr key={m.id} className="border-b border-slate-100">
                            <td className="px-4 py-3">
                              <div className="font-bold text-slate-900">{m.name}</div>
                              <div className="text-[11px] text-slate-400">Sequence {m.sequence}</div>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600">{m.session ?? "—"}</td>
                            <td className="px-4 py-3 text-xs text-slate-600">
                              {m.start_date ?? "—"} → {m.end_date ?? "—"}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1">
                                {m.is_current ? <Badge tone="success">Current</Badge> : null}
                                <Badge tone={m.is_locked ? "danger" : "neutral"}>{m.is_locked ? "Locked" : "Open"}</Badge>
                              </div>
                              {m.locked_at ? <div className="mt-1 text-[10px] text-slate-400">Locked {formatDateTime(m.locked_at)}</div> : null}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap justify-end gap-1">
                                {!m.is_locked ? (
                                  <Button size="sm" variant="outline" onClick={() => setSemesterModal({ open: true, semester: m })}>
                                    <Pencil className="h-3.5 w-3.5" /> Edit
                                  </Button>
                                ) : null}
                                <Button size="sm" variant={m.is_locked ? "success" : "danger"} loading={busy} onClick={() => toggleLock(m)}>
                                  {m.is_locked ? (
                                    <>
                                      <Unlock className="h-3.5 w-3.5" /> Unlock
                                    </>
                                  ) : (
                                    <>
                                      <Lock className="h-3.5 w-3.5" /> Lock
                                    </>
                                  )}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Card>
                )}
              </div>
            </>
          )}
        </div>
      ) : null}

      {tab === "categories" ? (
        <div className="grid gap-5 lg:grid-cols-3">
          <Card className="p-5 lg:col-span-1">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Plus className="h-4 w-4 text-emerald-600" /> New category
            </h2>
            <form onSubmit={createCategory} className="mt-4 space-y-3">
              <Field label="Category name" required>
                <Input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} required minLength={2} maxLength={160} placeholder="e.g. Agritech" />
              </Field>
              <Field label="Description">
                <Textarea value={newCategoryDesc} onChange={(e) => setNewCategoryDesc(e.target.value)} rows={3} />
              </Field>
              <Button type="submit" loading={busy} className="w-full">
                Create category
              </Button>
            </form>
          </Card>
          <div className="lg:col-span-2">
            {categoriesQuery.isLoading ? (
              <Skeleton className="h-48" />
            ) : categoriesQuery.isError ? (
              <ErrorState message={errorMessage(categoriesQuery.error)} onRetry={() => categoriesQuery.refetch()} />
            ) : categories.length === 0 ? (
              <EmptyState icon={<GraduationCap className="h-7 w-7" />} title="No project categories" description="Create categories students can tag their ideas and projects with." />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {categories.map((c) => (
                  <Card key={c.id} className="p-4">
                    <div className="flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-emerald-600" />
                      <span className="text-sm font-bold text-slate-900">{c.name}</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-400">{c.slug}</div>
                    {c.description ? <p className="mt-1.5 text-xs text-slate-500">{c.description}</p> : null}
                  </Card>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      <FacultyModal
        key={facultyModal.faculty?.id ?? `new-f-${facultyModal.open}`}
        open={facultyModal.open}
        faculty={facultyModal.faculty}
        onClose={() => setFacultyModal({ open: false, faculty: null })}
        onSaved={() => invalidate(["faculties"])}
      />
      <DepartmentModal
        key={departmentModal.department?.id ?? `new-d-${departmentModal.open}`}
        open={departmentModal.open}
        department={departmentModal.department}
        faculties={faculties}
        onClose={() => setDepartmentModal({ open: false, department: null })}
        onSaved={() => invalidate(["departments"])}
      />
      <ProgrammeModal
        key={programmeModal.programme?.id ?? `new-p-${programmeModal.open}`}
        open={programmeModal.open}
        programme={programmeModal.programme}
        departments={departments}
        onClose={() => setProgrammeModal({ open: false, programme: null })}
        onSaved={() => invalidate(["programmes"])}
      />
      <SessionModal
        key={sessionModal.session?.id ?? `new-s-${sessionModal.open}`}
        open={sessionModal.open}
        session={sessionModal.session}
        onClose={() => setSessionModal({ open: false, session: null })}
        onSaved={() => invalidate(["sessions"])}
      />
      <SemesterModal
        key={semesterModal.semester?.id ?? `new-m-${semesterModal.open}`}
        open={semesterModal.open}
        semester={semesterModal.semester}
        sessions={sessions}
        onClose={() => setSemesterModal({ open: false, semester: null })}
        onSaved={() => invalidate(["semesters"])}
      />
    </div>
  );
}
