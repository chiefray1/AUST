"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, CheckCheck, Mail, RefreshCw, Smartphone, Trash2 } from "lucide-react";
import Link from "next/link";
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
  PageHeader,
  Select,
  Skeleton,
  Tabs,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, errorMessage, queryString } from "@/lib/api";
import { formatDateTime, titleCase } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { NotificationItem, NotificationPreferences, NotificationsPage } from "@/lib/types";

interface Device {
  id: string;
  token: string;
  platform: string;
  device_name: string | null;
  is_active: boolean;
  created_at: string | null;
  updated_at: string | null;
}

interface DevicesResponse {
  devices: Device[];
  push_configured: boolean;
}

type Tab = "inbox" | "preferences" | "devices";

export default function NotificationsPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();

  const [tab, setTab] = useState<Tab>("inbox");
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState("");

  const listQuery = useQuery({
    queryKey: ["notifications", page, unreadOnly, typeFilter],
    queryFn: () =>
      api.get<NotificationsPage>(
        `/notifications${queryString({
          page,
          page_size: 20,
          unread_only: unreadOnly || undefined,
          type: typeFilter || undefined,
        })}`,
      ),
    retry: 0,
  });
  const prefsQuery = useQuery({
    queryKey: ["notification-preferences"],
    queryFn: () => api.get<NotificationPreferences>("/notifications/preferences"),
    enabled: tab === "preferences",
    retry: 0,
  });
  const devicesQuery = useQuery({
    queryKey: ["devices"],
    queryFn: () => api.get<DevicesResponse>("/devices"),
    enabled: tab === "devices",
    retry: 0,
  });
  const devices = devicesQuery.data?.devices ?? [];
  const pushConfigured = Boolean(devicesQuery.data?.push_configured);

  async function refreshInbox() {
    await queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }

  async function markRead(n: NotificationItem) {
    if (n.is_read) return;
    await run(async () => {
      await api.post(`/notifications/${n.id}/read`);
      await refreshInbox();
    }, undefined);
  }

  async function markAllRead() {
    await run(async () => {
      await api.post("/notifications/read-all");
      await refreshInbox();
    }, "All notifications marked as read.");
  }

  async function savePreferences(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const muted = String(fd.get("muted_types") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const payload = {
      in_app_enabled: fd.get("in_app_enabled") === "on",
      email_enabled: fd.get("email_enabled") === "on",
      push_enabled: fd.get("push_enabled") === "on",
      muted_types: muted,
    };
    const ok = await run(async () => {
      await api.put("/notifications/preferences", payload);
      await queryClient.invalidateQueries({ queryKey: ["notification-preferences"] });
    }, "Notification preferences saved.");
    if (!ok) return;
  }

  async function registerDevice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const payload = {
      token: String(fd.get("token") || "").trim(),
      platform: String(fd.get("platform") || "android"),
      device_name: String(fd.get("device_name") || "").trim() || null,
    };
    const ok = await run(async () => {
      await api.post("/devices", payload);
      form.reset();
      await queryClient.invalidateQueries({ queryKey: ["devices"] });
    }, "Device registered for push notifications.");
    if (!ok) return;
  }

  async function removeDevice(device: Device) {
    if (!window.confirm(`Remove device "${device.device_name || device.platform}"?`)) return;
    await run(async () => {
      await api.delete(`/devices/${encodeURIComponent(device.token)}`);
      await queryClient.invalidateQueries({ queryKey: ["devices"] });
    }, "Device removed.");
  }

  const prefs = prefsQuery.data;
  const items = listQuery.data?.items ?? [];
  const tabs = [
    { value: "inbox", label: "Inbox", count: listQuery.data?.unread_count },
    { value: "preferences", label: "Preferences" },
    { value: "devices", label: "Devices" },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="Stay informed"
        title="Notifications"
        description="Review platform activity, choose how you want to be notified, and manage devices registered for push delivery."
        actions={
          tab === "inbox" ? (
            <Button variant="outline" loading={busy} disabled={(listQuery.data?.unread_count ?? 0) === 0} onClick={markAllRead}>
              <CheckCheck className="h-4 w-4" /> Mark all read
            </Button>
          ) : undefined
        }
      />

      <Tabs items={tabs} value={tab} onChange={(v) => setTab(v as Tab)} className="mb-5" />

      {tab === "inbox" ? (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-center gap-3 p-4">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => {
                  setUnreadOnly(e.target.checked);
                  setPage(1);
                }}
                className="h-4 w-4 rounded border-slate-300"
              />
              Unread only
            </label>
            <Select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(1);
              }}
              className="w-full sm:w-52"
              aria-label="Filter by type"
            >
              <option value="">All notification types</option>
              <option value="idea_reviewed">Idea reviewed</option>
              <option value="stage_approved">Stage approved</option>
              <option value="stage_revision_requested">Stage revision requested</option>
              <option value="assignment_submitted">Assignment submitted</option>
              <option value="submission_reviewed">Submission reviewed</option>
              <option value="mentorship_session">Mentorship session</option>
              <option value="grade_published">Grade published</option>
              <option value="incubation_decision">Incubation decision</option>
              <option value="funding_decision">Funding decision</option>
              <option value="message">Message</option>
              <option value="passport_entry_issued">Passport entry issued</option>
              <option value="announcement">Announcement</option>
            </Select>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => listQuery.refetch()} aria-label="Refresh notifications">
              <RefreshCw className="h-4 w-4" />
            </Button>
          </Card>

          {listQuery.isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-24" />
              ))}
            </div>
          ) : listQuery.isError ? (
            <ErrorState message={errorMessage(listQuery.error)} onRetry={() => listQuery.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Bell className="h-7 w-7" />}
              title={unreadOnly ? "No unread notifications" : "No notifications yet"}
              description="Updates about your ideas, projects, reviews, grades and funding applications will appear here."
            />
          ) : (
            <Card className="divide-y divide-slate-100 p-0">
              {items.map((n) => (
                <div key={n.id} className={`flex flex-wrap items-start gap-3 px-4 py-3.5 sm:px-5 ${n.is_read ? "" : "bg-emerald-50/40"}`}>
                  <span className={`mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${n.is_read ? "bg-slate-100 text-slate-500" : "bg-emerald-100 text-emerald-700"}`}>
                    {n.type === "message" ? <Mail className="h-4 w-4" /> : <BellRing className="h-4 w-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-sm ${n.is_read ? "font-semibold text-slate-700" : "font-bold text-slate-900"}`}>{n.title}</span>
                      {!n.is_read ? <Badge tone="success">New</Badge> : null}
                      <Badge tone="neutral">{titleCase(n.type)}</Badge>
                    </div>
                    <p className="mt-0.5 whitespace-pre-line text-sm leading-relaxed text-slate-600">{n.body}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                      <span>{formatDateTime(n.created_at)}</span>
                      {n.link ? (
                        <Link href={n.link} className="font-semibold text-navy-700 underline" onClick={() => markRead(n)}>
                          View details
                        </Link>
                      ) : null}
                    </div>
                  </div>
                  {!n.is_read ? (
                    <Button size="sm" variant="ghost" loading={busy} onClick={() => markRead(n)}>
                      Mark read
                    </Button>
                  ) : null}
                </div>
              ))}
            </Card>
          )}

          {(listQuery.data?.pages ?? 0) > 1 ? (
            <div className="flex items-center justify-between text-sm text-slate-600">
              <span>
                Page {page} of {listQuery.data?.pages} · {listQuery.data?.total ?? 0} total
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <Button size="sm" variant="outline" disabled={page >= (listQuery.data?.pages ?? 1)} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "preferences" ? (
        <div className="max-w-2xl">
          <Card className="p-5">
            <h2 className="text-base font-bold text-slate-900">Delivery preferences</h2>
            <p className="mt-1 text-xs text-slate-500">
              In-app notifications are always recorded. Email and push delivery require the institution to have configured SMTP or a
              push provider; unavailable channels are skipped gracefully.
            </p>
            {prefsQuery.isLoading ? (
              <div className="mt-4 space-y-2">
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
              </div>
            ) : prefsQuery.isError ? (
              <div className="mt-4">
                <ErrorState message={errorMessage(prefsQuery.error)} onRetry={() => prefsQuery.refetch()} />
              </div>
            ) : prefs ? (
              <form onSubmit={savePreferences} className="mt-4 space-y-4">
                {prefs.notes ? (
                  <Alert tone="info">
                    <ul className="space-y-1 text-xs">
                      {Object.entries(prefs.notes).map(([k, v]) => (
                        <li key={k}>
                          <span className="font-semibold capitalize">{k.replace(/_/g, " ")}:</span> {v}
                        </li>
                      ))}
                    </ul>
                  </Alert>
                ) : null}
                <label className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 p-4">
                  <span>
                    <span className="block text-sm font-semibold text-slate-800">In-app notifications</span>
                    <span className="block text-xs text-slate-500">Show notifications in the bell menu and inbox.</span>
                  </span>
                  <input type="checkbox" name="in_app_enabled" defaultChecked={prefs.in_app_enabled} className="mt-1 h-4 w-4 rounded border-slate-300" />
                </label>
                <label className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 p-4">
                  <span>
                    <span className="block text-sm font-semibold text-slate-800">Email notifications</span>
                    <span className="block text-xs text-slate-500">Receive important updates by email.</span>
                  </span>
                  <input type="checkbox" name="email_enabled" defaultChecked={prefs.email_enabled} className="mt-1 h-4 w-4 rounded border-slate-300" />
                </label>
                <label className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 p-4">
                  <span>
                    <span className="block text-sm font-semibold text-slate-800">Push notifications</span>
                    <span className="block text-xs text-slate-500">Send alerts to the AUST mobile app on registered devices.</span>
                  </span>
                  <input type="checkbox" name="push_enabled" defaultChecked={prefs.push_enabled} className="mt-1 h-4 w-4 rounded border-slate-300" />
                </label>
                <Field label="Muted notification types" hint="Comma-separated type keys to mute, e.g. message, mentorship_session">
                  <Input name="muted_types" defaultValue={(prefs.muted_types ?? []).join(", ")} placeholder="message, announcement" />
                </Field>
                <div className="flex justify-end">
                  <Button type="submit" loading={busy}>
                    Save preferences
                  </Button>
                </div>
              </form>
            ) : null}
          </Card>
        </div>
      ) : null}

      {tab === "devices" ? (
        <div className="space-y-4">
          {!devicesQuery.isLoading && !devicesQuery.isError ? (
            <Alert tone={pushConfigured ? "success" : "warn"}>
              {pushConfigured
                ? "Push delivery is configured on the server. Active devices below receive push notifications when their notification preference is enabled."
                : "Push delivery is not configured on the server (PUSH_PROVIDER=none). Devices can be registered now, but pushes will only be delivered once a push provider is configured."}
            </Alert>
          ) : null}
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">Registered devices</h2>
            {devicesQuery.isLoading ? (
              <Skeleton className="h-24" />
            ) : devicesQuery.isError ? (
              <ErrorState message={errorMessage(devicesQuery.error)} onRetry={() => devicesQuery.refetch()} />
            ) : devices.length === 0 ? (
              <EmptyState
                icon={<Smartphone className="h-6 w-6" />}
                title="No devices registered"
                description="Register a device in the AUST mobile app (More → Notifications → Devices). You can also register an Expo push token manually below."
              />
            ) : (
              devices.map((d) => (
                <Card key={d.id} className="flex items-start justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{d.device_name || titleCase(d.platform)}</span>
                      <Badge tone={d.is_active ? "success" : "neutral"}>{d.is_active ? "Active" : "Inactive"}</Badge>
                      <Badge tone="info">{titleCase(d.platform)}</Badge>
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-slate-400">{d.token}</div>
                    <div className="mt-1 text-[11px] text-slate-400">Registered {formatDateTime(d.created_at)}</div>
                  </div>
                  <Button size="sm" variant="ghost" loading={busy} onClick={() => removeDevice(d)} aria-label="Remove device">
                    <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                  </Button>
                </Card>
              ))
            )}
          </div>
          <Card className="p-5">
            <h2 className="text-base font-bold text-slate-900">Register a device</h2>
            <p className="mt-1 text-xs text-slate-500">
              Register a device push token to receive notifications on mobile. Tokens must be at least 8 characters.
            </p>
            <form onSubmit={registerDevice} className="mt-4 space-y-4">
              <Field label="Device token" required>
                <Input name="token" required minLength={8} maxLength={300} placeholder="Expo push token or FCM/APNs token" />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Platform" required>
                  <Select name="platform" defaultValue="android">
                    <option value="android">Android</option>
                    <option value="ios">iOS</option>
                  </Select>
                </Field>
                <Field label="Device name">
                  <Input name="device_name" maxLength={160} placeholder="e.g. My Pixel 8" />
                </Field>
              </div>
              <div className="flex justify-end">
                <Button type="submit" loading={busy}>
                  <Smartphone className="h-4 w-4" /> Register device
                </Button>
              </div>
            </form>
          </Card>
        </div>
        </div>
      ) : null}
    </div>
  );
}
