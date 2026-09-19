import { type FormEvent, useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import type { Role } from "../api/types";

const links = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/gallery", label: "Gallery" },
  { to: "/map", label: "Map" },
  { to: "/review", label: "Review", adminOnly: true },
  { to: "/upload", label: "Upload", adminOnly: true },
  { to: "/assets", label: "Assets" },
  { to: "/files", label: "Files" },
  { to: "/duplicates", label: "Duplicates" },
  { to: "/integrations", label: "Integrations", adminOnly: true },
  { to: "/users", label: "Users", adminOnly: true },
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
  const [query, setQuery] = useState("");
  const visibleLinks = links.filter((link) => !link.adminOnly || role === "admin");

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
  }

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <span className="text-lg font-semibold text-brand-700 dark:text-brand-400">
          Engineering Archive
        </span>
        <nav className="flex flex-wrap gap-1">
          {visibleLinks.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) =>
                `rounded-md px-3 py-1.5 text-sm font-medium transition ${
                  isActive
                    ? "bg-brand-600 text-white"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                }`
              }
            >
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
              className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
            >
              Search
            </button>
          </form>
          <div className="flex items-center gap-2 text-sm">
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
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Log out
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
