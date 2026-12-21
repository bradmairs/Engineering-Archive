import { type FormEvent, useEffect, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import type { Role } from "../api/types";
import ThemeToggle from "./ThemeToggle";

const links = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/gallery", label: "Gallery" },
  { to: "/map", label: "Map" },
  { to: "/review", label: "Media Review", adminOnly: true },
  { to: "/file-review", label: "File Review", adminOnly: true },
  { to: "/upload", label: "Upload", adminOnly: true },
  { to: "/assets", label: "Assets" },
  { to: "/files", label: "Files" },
  { to: "/drawings", label: "Drawings" },
  { to: "/duplicates", label: "Duplicates" },
  { to: "/integrations", label: "Integrations", adminOnly: true },
  { to: "/users", label: "Users", adminOnly: true },
  { to: "/system", label: "System", adminOnly: true },
  { to: "/trash", label: "Trash", adminOnly: true },
];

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
  const visibleLinks = links.filter((link) => !link.adminOnly || role === "admin");

  // Close the mobile menu automatically whenever a link/search navigates
  // somewhere new — otherwise it'd stay open over the new page.
  useEffect(() => setMobileOpen(false), [location.pathname]);

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
  }

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `rounded-md px-3 py-1.5 text-sm font-medium transition ${
      isActive
        ? "bg-brand-600 text-white"
        : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
    }`;

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
      {/* Desktop/tablet layout — unchanged from before, just hidden below md */}
      <div className="mx-auto hidden max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 md:flex">
        <span className="flex items-baseline gap-2">
          <span className="text-lg font-semibold text-brand-700 dark:text-brand-400">Siris Engineering Archive</span>
          <span className="text-xs text-slate-400" title="Version">
            {__APP_VERSION__}
          </span>
        </span>
        <nav className="flex flex-wrap gap-1">
          {visibleLinks.map((link) => (
            <NavLink key={link.to} to={link.to} end={link.end} className={navLinkClass}>
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <form onSubmit={submitSearch} className="flex gap-1">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search assets, photos, files…"
              className="w-56 rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 shadow-glow"
            >
              Search
            </button>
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
        <div className="space-y-4 border-t border-slate-200 px-4 py-4 md:hidden dark:border-slate-800">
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
            {visibleLinks.map((link) => (
              <NavLink key={link.to} to={link.to} end={link.end} className={navLinkClass}>
                {link.label}
              </NavLink>
            ))}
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
