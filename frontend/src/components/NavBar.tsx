import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import type { Role } from "../api/types";
import { Logo } from "./Logo";
import ThemeToggle from "./ThemeToggle";

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  adminOnly?: boolean;
}
interface NavGroup {
  label: string;
  items: NavItem[];
}

const nav: (NavItem | NavGroup)[] = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/assets", label: "Assets" },
  { to: "/map", label: "Map" },
  {
    label: "Library",
    items: [
      { to: "/gallery", label: "Photos & videos" },
      { to: "/drawings", label: "Drawings" },
      { to: "/files", label: "Files" },
      { to: "/duplicates", label: "Duplicates" },
    ],
  },
  {
    label: "Review",
    items: [
      { to: "/review", label: "Photos & videos", adminOnly: true },
      { to: "/file-review", label: "Files", adminOnly: true },
    ],
  },
  { to: "/upload", label: "Upload", adminOnly: true },
  {
    label: "Admin",
    items: [
      { to: "/system", label: "System & backups", adminOnly: true },
      { to: "/users", label: "Users", adminOnly: true },
      { to: "/integrations", label: "Integrations", adminOnly: true },
      { to: "/audit-log", label: "Audit log", adminOnly: true },
      { to: "/trash", label: "Trash", adminOnly: true },
    ],
  },
];

const linkClass = (active: boolean) =>
  `rounded-md px-3 py-1.5 text-sm font-medium transition ${
    active ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
  }`;
const navLinkClass = ({ isActive }: { isActive: boolean }) => linkClass(isActive);

/** One menu of related pages. Closes on choosing, clicking elsewhere, tabbing away or Escape. */
function Menu({ group }: { group: NavGroup }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const active = group.items.some((i) => pathname === i.to || pathname.startsWith(`${i.to}/`));

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button ref={button} onClick={() => setOpen((v) => !v)} aria-expanded={open} className={`inline-flex items-center gap-1 ${linkClass(active)}`}>
        {group.label}
        <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 transition ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 flex w-48 flex-col gap-0.5 rounded-lg border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
          {group.items.map((i) => (
            <NavLink key={i.to} to={i.to} onClick={() => setOpen(false)} className={navLinkClass}>
              {i.label}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

export default function NavBar({
  username,
  role,
  onLogout,
}: {
  username: string;
  role: Role;
  onLogout: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [query, setQuery] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const allowed = (item: NavItem) => !item.adminOnly || role === "admin";
  const visible = nav
    .map((n) => ("items" in n ? { ...n, items: n.items.filter(allowed) } : n))
    .filter((n) => ("items" in n ? n.items.length > 0 : allowed(n)));

  // Close the mobile menu automatically whenever a link/search navigates
  // somewhere new — otherwise it'd stay open over the new page.
  useEffect(() => setMobileOpen(false), [location.pathname]);

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
  }

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
      {/* Desktop/tablet layout */}
      <div className="mx-auto hidden max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:flex">
        <Logo className="-mr-2 h-8 w-8" />
        <span className="flex items-baseline gap-2">
          <span className="whitespace-nowrap text-lg font-semibold text-brand-700 dark:text-brand-400">
            Siris <span className="hidden 2xl:inline">Engineering </span>Archive
          </span>
          <span className="text-xs text-slate-400" title="Version">
            {__APP_VERSION__}
          </span>
        </span>
        <nav className="flex flex-wrap gap-0.5">
          {visible.map((n) =>
            "items" in n ? (
              <Menu key={n.label} group={n} />
            ) : (
              <NavLink key={n.to} to={n.to} end={n.end} className={navLinkClass}>
                {n.label}
              </NavLink>
            ),
          )}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <form onSubmit={submitSearch} role="search">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search…"
              aria-label="Search assets, photos, files and drawings"
              className="w-44 rounded-full border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
          </form>
          <div className="flex items-center gap-2 text-sm">
            <ThemeToggle />
            <Link to="/account" className="text-slate-500 hover:text-brand-600 hover:underline">
              {username}
            </Link>
            {role === "viewer" && (
              <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                Viewer
              </span>
            )}
            <button
              onClick={onLogout}
              className="rounded-full border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Log out
            </button>
          </div>
        </div>
      </div>

      {/* Mobile layout — a compact bar with a hamburger toggle, below md only */}
      <div className="flex items-center gap-2 px-4 py-3 md:hidden">
        <Logo />
        <span className="flex-1 truncate text-base font-semibold text-brand-700 dark:text-brand-400">
          Siris Engineering Archive
        </span>
        <button
          onClick={() => setMobileOpen((v) => !v)}
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileOpen}
          className="rounded-md border border-slate-300 p-2 text-slate-600 dark:border-slate-700 dark:text-slate-300"
        >
          {mobileOpen ? (
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          )}
        </button>
      </div>
      {mobileOpen && (
        <div className="max-h-[calc(100vh-4rem)] space-y-4 overflow-y-auto border-t border-slate-200 px-4 py-4 md:hidden dark:border-slate-800">
          <form onSubmit={submitSearch} className="flex gap-1">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search assets, photos, files…"
              className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="shrink-0 rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 shadow-glow"
            >
              Search
            </button>
          </form>

          <nav className="flex flex-col gap-1">
            {visible.map((n) =>
              "items" in n ? (
                <div key={n.label} className="mt-2">
                  <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{n.label}</p>
                  <div className="flex flex-col gap-1">
                    {n.items.map((i) => (
                      <NavLink key={i.to} to={i.to} className={navLinkClass}>
                        {i.label}
                      </NavLink>
                    ))}
                  </div>
                </div>
              ) : (
                <NavLink key={n.to} to={n.to} end={n.end} className={navLinkClass}>
                  {n.label}
                </NavLink>
              ),
            )}
          </nav>
          <p className="text-xs text-slate-400">Siris Engineering Archive {__APP_VERSION__}</p>

          <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-3 text-sm dark:border-slate-800">
            <Link to="/account" className="flex items-center gap-2 text-slate-500 hover:text-brand-600 hover:underline">
              {username}
              {role === "viewer" && (
                <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  Viewer
                </span>
              )}
            </Link>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <button
                onClick={onLogout}
                className="rounded-full border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Log out
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
