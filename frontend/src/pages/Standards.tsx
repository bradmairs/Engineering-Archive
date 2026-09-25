import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../lib/AuthContext";

export default function Standards() {
  const { isAdmin } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ["standards"], queryFn: api.standards.list });

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Standards</h1>
          <p className="mt-1 text-sm text-slate-500">
            Engineering standards and design specifications — council manuals, Melbourne Water requirements,
            AS/NZS clauses — kept here so the Siris Engineering Reviewer app can fetch them live at review time.
          </p>
        </div>
        {isAdmin && (
          <Link
            to="/standards/new"
            className="shrink-0 rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
          >
            + New standard
          </Link>
        )}
      </div>

      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : !data?.items.length ? (
        <p className="text-slate-500">No standards defined yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
              <tr>
                <th className="px-3 py-2">Slug</th>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Category</th>
                <th className="px-3 py-2">Jurisdiction</th>
                <th className="px-3 py-2">Extends</th>
                <th className="px-3 py-2">Rules</th>
                <th className="px-3 py-2">Docs</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="px-3 py-2">
                    <Link to={`/standards/${p.id}`} className="text-brand-600 hover:underline">
                      {p.slug}
                    </Link>
                    {p.abstract && (
                      <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        abstract
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">{p.name}</td>
                  <td className="px-3 py-2 text-slate-500">{p.category ?? "—"}</td>
                  <td className="px-3 py-2 text-slate-500">{p.jurisdiction ?? "—"}</td>
                  <td className="px-3 py-2 text-slate-500">{p.extendsSlug ?? "—"}</td>
                  <td className="px-3 py-2">
                    {p.rulesValid ? (
                      p.ruleCount
                    ) : (
                      <span className="text-red-600" title="Rules text failed to parse">
                        invalid
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-500">{p.documentCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
