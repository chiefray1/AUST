"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";

import { Alert, Button, Card, Field, Input, Select } from "@/components/ui";
import { useToast } from "@/components/toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import type { PublicConfig, TokenResponse } from "@/lib/types";

interface PublicProgramme {
  id: string;
  name: string;
  code: string;
  level: string;
  department: string | null;
  faculty: string | null;
}

export default function RegisterPage() {
  const router = useRouter();
  const toast = useToast();
  const setSession = useAuthStore((s) => s.setSession);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<string[]>([]);

  const configQuery = useQuery({
    queryKey: ["public-config"],
    queryFn: () => api.get<PublicConfig>("/public/config", { auth: false }),
    retry: 0,
  });
  const programmesQuery = useQuery({
    queryKey: ["public-programmes"],
    queryFn: () => api.get<PublicProgramme[]>("/public/programmes", { auth: false }),
    retry: 0,
  });
  const config = configQuery.data;
  const programmes = programmesQuery.data ?? [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors([]);
    const form = event.currentTarget;
    const fd = new FormData(form);
    const payload = {
      full_name: String(fd.get("full_name") || "").trim(),
      email: String(fd.get("email") || "").trim(),
      password: String(fd.get("password") || ""),
      phone: String(fd.get("phone") || "").trim() || null,
      matric_number: String(fd.get("matric_number") || "").trim(),
      programme_id: String(fd.get("programme_id") || ""),
      level: String(fd.get("level") || "undergraduate"),
      admission_year: fd.get("admission_year") ? Number(fd.get("admission_year")) : null,
    };
    setBusy(true);
    try {
      const data = await api.post<TokenResponse>("/auth/register", payload, { auth: false });
      setSession(data);
      toast.success("Account created. Welcome to the AUST Innovation Ecosystem!");
      router.replace("/app");
    } catch (err) {
      if (err instanceof ApiError && Array.isArray(err.fields)) {
        setFieldErrors(
          (err.fields as { loc?: unknown[]; msg?: string }[]).map((f) => {
            const loc = Array.isArray(f.loc) ? f.loc.filter((p) => p !== "body").join(".") : "";
            return loc ? `${loc}: ${f.msg ?? "invalid value"}` : f.msg ?? "Invalid value";
          }),
        );
      } else if (err instanceof ApiError && err.fields && typeof err.fields === "object") {
        const f = err.fields as { missing?: string[] };
        if (Array.isArray(f.missing)) setFieldErrors(f.missing);
      }
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const disabled = config && !config.self_registration_enabled;

  return (
    <div className="flex min-h-screen items-center justify-center bg-navy-950 px-4 py-10">
      <div className="w-full max-w-2xl">
        <Link href="/" className="mb-6 flex items-center justify-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-xs font-black text-navy-950">AUST</span>
          <span className="text-lg font-extrabold tracking-tight text-white">Innovation Ecosystem</span>
        </Link>
        <Card className="p-6 sm:p-8">
          <div className="flex items-center gap-2 text-navy-900">
            <UserPlus className="h-5 w-5 text-emerald-600" />
            <h1 className="text-xl font-extrabold tracking-tight">Create your student account</h1>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Register with your academic details. Your Innovation Passport is created automatically.
          </p>

          {disabled ? (
            <Alert tone="warn" className="mt-5" title="Self-registration is currently disabled">
              Contact the university administrator to have your student account created.
            </Alert>
          ) : null}

          {error ? (
            <Alert tone="danger" className="mt-5">
              {error}
              {fieldErrors.length > 0 ? (
                <ul className="mt-1 list-inside list-disc text-xs">
                  {fieldErrors.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              ) : null}
            </Alert>
          ) : null}

          <form onSubmit={submit} className="mt-6 grid gap-4 sm:grid-cols-2">
            <Field label="Full name" required className="sm:col-span-2">
              <Input name="full_name" required minLength={2} autoComplete="name" placeholder="Ada Obi" />
            </Field>
            <Field label="University email" required>
              <Input name="email" type="email" required autoComplete="email" placeholder="ada.obi@aust.edu.ng" />
            </Field>
            <Field label="Phone (optional)">
              <Input name="phone" type="tel" autoComplete="tel" placeholder="+234..." />
            </Field>
            <Field label="Matriculation number" required>
              <Input name="matric_number" required minLength={3} placeholder="AUST/2026/0001" />
            </Field>
            <Field label="Academic level" required>
              <Select name="level" defaultValue="undergraduate">
                <option value="undergraduate">Undergraduate</option>
                <option value="postgraduate">Postgraduate</option>
                <option value="research">Research</option>
              </Select>
            </Field>
            <Field label="Programme" required className="sm:col-span-2">
              <Select name="programme_id" required defaultValue="">
                <option value="" disabled>
                  {programmesQuery.isLoading ? "Loading programmes…" : "Select your programme"}
                </option>
                {programmes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.code}){p.department ? ` — ${p.department}` : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Admission year (optional)">
              <Input name="admission_year" type="number" min={1990} max={2100} placeholder="2026" />
            </Field>
            <Field label="Password" required hint="At least 8 characters with upper, lower and a number.">
              <Input name="password" type="password" required minLength={8} autoComplete="new-password" />
            </Field>
            {programmesQuery.isError ? (
              <p className="text-xs text-rose-600 sm:col-span-2">
                Could not load academic programmes. Make sure the backend API is running and seeded.
              </p>
            ) : null}
            <div className="sm:col-span-2">
              <Button type="submit" size="lg" className="w-full" loading={busy} disabled={Boolean(disabled)}>
                Create account and enter workspace
              </Button>
            </div>
          </form>

          <p className="mt-5 text-center text-sm text-slate-600">
            Already registered?{" "}
            <Link href="/login" className="font-semibold text-navy-800 hover:underline">
              Sign in
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}
