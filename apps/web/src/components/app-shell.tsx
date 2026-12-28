"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Bell,
  BookMarked,
  BookOpen,
  Building2,
  CalendarDays,
  FolderKanban,
  GraduationCap,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Menu,
  MessageSquare,
  Rocket,
  ShieldCheck,
  Sparkles,
  UserCircle,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { Button } from "@/components/ui";
import { api } from "@/lib/api";
import { hasAnyPerm, hasPerm, primaryRoleLabel, useAuthStore } from "@/lib/auth-store";
import { cn } from "@/lib/format";
import type { NotificationsPage, User } from "@/lib/types";

interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  show: boolean;
  exact?: boolean;
  badge?: number;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

function navSections(user: User, unread: number): NavSection[] {
  const sections: NavSection[] = [
    {
      title: "Workspace",
      items: [
        { href: "/app", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" />, show: true, exact: true },
        {
          href: "/app/ideas",
          label: "Ideas",
          icon: <Lightbulb className="h-4 w-4" />,
          show:
            Boolean(user.student_profile) ||
            hasAnyPerm(user, ["projects:review", "projects:view_all", "projects:view_faculty"]),
        },
        { href: "/app/projects", label: "Projects", icon: <FolderKanban className="h-4 w-4" />, show: true },
        {
          href: "/app/grades",
          label: "Grades & Assessment",
          icon: <GraduationCap className="h-4 w-4" />,
          show:
            Boolean(user.student_profile) ||
            hasAnyPerm(user, [
              "assessments:view_all",
              "assessments:approve",
              "assessments:grade_supervisor",
              "assessments:grade_panel",
              "assessments:manage_appeals",
            ]),
        },
        { href: "/app/incubation", label: "Incubation & Funding", icon: <Rocket className="h-4 w-4" />, show: true },
        { href: "/app/library", label: "Knowledge Library", icon: <BookOpen className="h-4 w-4" />, show: true },
        {
          href: "/app/passport",
          label: "Innovation Passport",
          icon: <BookMarked className="h-4 w-4" />,
          show:
            Boolean(user.student_profile) ||
            hasAnyPerm(user, ["passport:issue", "passport:view_all", "passport:verify"]),
        },
        { href: "/app/messages", label: "Messages", icon: <MessageSquare className="h-4 w-4" />, show: true },
        { href: "/app/calendar", label: "Calendar", icon: <CalendarDays className="h-4 w-4" />, show: true },
        {
          href: "/app/notifications",
          label: "Notifications",
          icon: <Bell className="h-4 w-4" />,
          show: true,
          badge: unread,
        },
      ],
    },
    {
      title: "Insights",
      items: [
        {
          href: "/app/analytics",
          label: "Analytics",
          icon: <BarChart3 className="h-4 w-4" />,
          show:
            Boolean(user.student_profile) ||
            hasAnyPerm(user, ["analytics:view_university", "analytics:view_department", "analytics:view_own"]),
        },
      ],
    },
    {
      title: "Administration",
      items: [
        {
          href: "/app/admin",
          label: "Admin Console",
          icon: <ShieldCheck className="h-4 w-4" />,
          show: hasAnyPerm(user, ["admin:dashboard", "admin:health", "settings:manage", "ai:configure", "audit:view"]),
          exact: true,
        },
        {
          href: "/app/admin/users",
          label: "Users & Roles",
          icon: <Users className="h-4 w-4" />,
          show: hasPerm(user, "users:manage"),
        },
        {
          href: "/app/admin/university",
          label: "University Setup",
          icon: <Building2 className="h-4 w-4" />,
          show: hasPerm(user, "org:manage"),
        },
        {
          href: "/app/admin/curriculum",
          label: "Rubrics & Grading",
          icon: <GraduationCap className="h-4 w-4" />,
          show: hasAnyPerm(user, ["assessments:manage_rubrics", "org:manage"]),
        },
      ],
    },
    {
      title: "Account",
      items: [{ href: "/app/profile", label: "Profile & Security", icon: <UserCircle className="h-4 w-4" />, show: true }],
    },
  ];
  return sections
    .map((section) => ({ ...section, items: section.items.filter((item) => item.show) }))
    .filter((section) => section.items.length > 0);
}

function isActive(pathname: string, item: NavItem): boolean {
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function SidebarContent({
  user,
  unread,
  onNavigate,
}: {
  user: User;
  unread: number;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const sections = useMemo(() => navSections(user, unread), [user, unread]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 px-5 py-5">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-sm font-black tracking-tight text-navy-950">
          AUST
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-extrabold text-white">Innovation Ecosystem</div>
          <div className="truncate text-[11px] font-medium uppercase tracking-wider text-navy-300">
            Innovation &amp; Startup Development
          </div>
        </div>
      </div>
      <nav className="scrollbar-thin flex-1 overflow-y-auto px-3 pb-4">
        {sections.map((section) => (
          <div key={section.title} className="mb-4">
            <div className="mb-1 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-navy-400">
              {section.title}
            </div>
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const active = isActive(pathname, item);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                        active
                          ? "bg-white/10 text-white shadow-inner"
                          : "text-navy-200 hover:bg-white/5 hover:text-white",
                      )}
                    >
                      <span className={cn(active ? "text-emerald-400" : "text-navy-300")}>{item.icon}</span>
                      <span className="flex-1 truncate">{item.label}</span>
                      {item.badge ? (
                        <span className="min-w-[20px] rounded-full bg-emerald-500 px-1.5 py-0.5 text-center text-[10px] font-bold text-navy-950">
                          {item.badge > 99 ? "99+" : item.badge}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 px-4 py-3 text-[11px] leading-relaxed text-navy-300">
        <Sparkles className="mb-1 inline h-3.5 w-3.5 text-emerald-400" /> AI guidance is advisory only. Official
        grades are approved and published by authorised staff.
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const hydrated = useAuthStore((s) => s.hydrated);
  const user = useAuthStore((s) => s.user);
  const refreshToken = useAuthStore((s) => s.refreshToken);
  const clear = useAuthStore((s) => s.clear);
  const mfaEnrollmentRequired = useAuthStore((s) => s.mfaEnrollmentRequired);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (hydrated && !user) {
      router.replace("/login");
    }
  }, [hydrated, user, router]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const unreadQuery = useQuery({
    queryKey: ["notifications-unread"],
    queryFn: () => api.get<NotificationsPage>("/notifications?page_size=1&unread_only=true"),
    enabled: Boolean(user),
    refetchInterval: 60_000,
    retry: 0,
  });
  const unread = unreadQuery.data?.unread_count ?? 0;

  async function logout() {
    setLoggingOut(true);
    try {
      if (refreshToken) await api.post("/auth/logout", { refresh_token: refreshToken }, { auth: false });
    } catch {
      // Best effort; the local session is cleared regardless.
    }
    clear();
    queryClient.clear();
    router.replace("/login");
  }

  if (!hydrated || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3 text-sm text-slate-500">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-navy-800" />
          Loading your workspace…
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 bg-navy-900 lg:block">
        <SidebarContent user={user} unread={unread} />
      </aside>

      {/* Mobile sidebar */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-950/60" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 bg-navy-900 shadow-2xl">
            <button
              type="button"
              aria-label="Close navigation"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-4 rounded-lg p-1.5 text-navy-200 hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            <SidebarContent user={user} unread={unread} onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      ) : null}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            aria-label="Open navigation"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="hidden min-w-0 flex-1 items-center gap-2 text-sm text-slate-500 md:flex">
            <span className="truncate font-medium">{primaryRoleLabel(user)}</span>
            {user.student_profile ? (
              <>
                <span className="text-slate-300">·</span>
                <span className="truncate">{user.student_profile.programme ?? "Student"}</span>
              </>
            ) : user.staff_profile?.department ? (
              <>
                <span className="text-slate-300">·</span>
                <span className="truncate">{user.staff_profile.department}</span>
              </>
            ) : null}
          </div>
          <div className="flex flex-1 items-center justify-end gap-2 md:flex-none">
            <Link
              href="/app/notifications"
              aria-label="Notifications"
              className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <Bell className="h-5 w-5" />
              {unread > 0 ? (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                  {unread > 9 ? "9+" : unread}
                </span>
              ) : null}
            </Link>
            <Link
              href="/app/profile"
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-100"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-navy-900 text-xs font-bold text-white">
                {(user.full_name || user.email)
                  .split(/\s+/)
                  .map((p) => p[0])
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()}
              </span>
              <span className="hidden max-w-[160px] truncate text-sm font-semibold text-slate-800 sm:block">
                {user.full_name || user.email}
              </span>
            </Link>
            <Button variant="ghost" size="sm" onClick={logout} loading={loggingOut} title="Sign out">
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </header>

        {mfaEnrollmentRequired && !user.mfa_enabled ? (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 sm:px-6">
            <strong>Action required:</strong> your role requires multi-factor authentication.{" "}
            <Link href="/app/profile" className="font-semibold underline">
              Set up MFA in Profile &amp; Security
            </Link>{" "}
            before the grace period ends.
          </div>
        ) : null}

        <main className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
