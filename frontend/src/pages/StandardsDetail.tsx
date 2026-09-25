import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDateTime } from "../lib/format";

const EMPTY_FORM = {
  slug: "",
  name: "",
  description: "",
  extendsSlug: "",
  abstract: false,
  category: "",
  jurisdiction: "",
  rulesYaml: "",
};

export default function StandardsDetail() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();

  const [form, setForm] = useState(EMPTY_FORM);
  const [docDescription, setDocDescription] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: profile } = useQuery({
    queryKey: ["standards", id],
    queryFn: () => api.standards.get(id!),
    enabled: !isNew && !!id,
  });

  useEffect(() => {
    if (!profile) return;
    setForm({
      slug: profile.slug,
      name: profile.name,
      description: profile.description ?? "",
      extendsSlug: profile.extendsSlug ?? "",
      abstract: profile.abstract,
      category: profile.category ?? "",
      jurisdiction: profile.jurisdiction ?? "",
      rulesYaml: profile.rulesYaml,
    });
  }, [profile]);

  const payload = () => ({
    slug: form.slug.trim(),
    name: form.name.trim(),
    description: form.description.trim() || null,
    extendsSlug: form.extendsSlug.trim() || null,
    abstract: form.abstract,
    category: form.category.trim() || null,
    jurisdiction: form.jurisdiction.trim() || null,
    rulesYaml: form.rulesYaml,
  });

  const create = useMutation({
    mutationFn: () => api.standards.create(payload()),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["standards"] });
      navigate(`/standards/${created.id}/edit`, { replace: true });
    },
    onError: (err: Error) => setError(err.message),
  });

  const update = useMutation({
    mutationFn: () => api.standards.update(id!, payload()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["standards"] });
      queryClient.invalidateQueries({ queryKey: ["standard-documents"] });
      setError(null);
    },
    onError: (err: Error) => setError(err.message),
  });

  const remove = useMutation({
    mutationFn: () => api.standards.remove(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["standards"] });
      queryClient.invalidateQueries({ queryKey: ["standard-documents"] });
      navigate("/standards");
    },
  });

  const uploadDoc = useMutation({
    mutationFn: (file: File) => api.standards.uploadDocument(id!, file, docDescription.trim() || undefined),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["standards"] });
      queryClient.invalidateQueries({ queryKey: ["standard-documents"] });
      setDocDescription("");
    },
  });

  const removeDoc = useMutation({
    mutationFn: (docId: string) => api.standards.removeDocument(id!, docId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["standards"] });
      queryClient.invalidateQueries({ queryKey: ["standard-documents"] });
    },
  });

  function submit() {
    setError(null);
    if (isNew) create.mutate();
    else update.mutate();
  }

  if (!isNew && !profile) return <p className="text-slate-500">Loading…</p>;

  return (
    <div className="mx-auto max-w-3xl">
      <button
        onClick={() => navigate(isNew ? "/standards" : `/standards/${id}`)}
        className="mb-4 text-sm text-brand-600 hover:underline"
      >
        {isNew ? "← Back to Standards" : "← Back to standard"}
      </button>

      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-semibold">{isNew ? "New standard" : `Edit: ${profile?.name}`}</h1>
        {!isNew && isAdmin && (
          <button
            onClick={() => {
              if (window.confirm(`Delete "${profile?.name}"? This also removes its reference documents.`)) {
                remove.mutate();
              }
            }}
            className="rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950/30"
          >
            Delete standard
          </button>
        )}
      </div>

      {error && (
        <p className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
          {error}
        </p>
      )}

      <section className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="mb-3 text-sm font-semibold">Metadata</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              Slug (public id, e.g. "council-drainage-2024")
            </label>
            <input
              required
              disabled={!isAdmin}
              value={form.slug}
              onChange={(e) => setForm({ ...form, slug: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Name</label>
            <input
              required
              disabled={!isAdmin}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Category</label>
            <input
              disabled={!isAdmin}
              placeholder="e.g. drainage, water, roads"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Jurisdiction</label>
            <input
              disabled={!isAdmin}
              placeholder="e.g. Melbourne Water, City of Whittlesea"
              value={form.jurisdiction}
              onChange={(e) => setForm({ ...form, jurisdiction: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Extends (slug of base profile)</label>
            <input
              disabled={!isAdmin}
              value={form.extendsSlug}
              onChange={(e) => setForm({ ...form, extendsSlug: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <label className="flex items-center gap-2 self-end pb-1.5 text-sm">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={form.abstract}
              onChange={(e) => setForm({ ...form, abstract: e.target.checked })}
            />
            Abstract (base profile only, not applied directly)
          </label>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-500">Description</label>
            <textarea
              disabled={!isAdmin}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              rows={2}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
        </div>

        <div className="mt-4">
          <label className="mb-1 block text-xs font-medium text-slate-500">
            Rules (YAML or JSON list) — each item needs id, parameter, value, title
          </label>
          <textarea
            disabled={!isAdmin}
            value={form.rulesYaml}
            onChange={(e) => setForm({ ...form, rulesYaml: e.target.value })}
            spellCheck={false}
            rows={16}
            placeholder={`- id: min-cover-road\n  parameter: min_cover_m.road\n  value: 0.6\n  title: Minimum cover under roads\n  document: AS 3500.3\n  clause: "3.4.2"\n  verified: true\n  note: null`}
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900"
          />
        </div>

        {isAdmin && (
          <button
            onClick={submit}
            disabled={create.isPending || update.isPending}
            className="mt-4 rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {isNew ? "Create standard" : "Save changes"}
          </button>
        )}
      </section>

      {!isNew && (
        <section className="mt-6 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
          <h2 className="mb-3 text-sm font-semibold">Reference documents</h2>
          <p className="mb-3 text-xs text-slate-500">
            The source PDF/spec each rule above was taken from — kept here (not in Files) so they travel with the
            profile and are downloadable via the external API.
          </p>

          {profile?.documents.length ? (
            <ul className="mb-4 space-y-2 text-sm">
              {profile.documents.map((doc) => (
                <li
                  key={doc.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-200 px-3 py-2 dark:border-slate-800"
                >
                  <div className="min-w-0">
                    <a
                      href={api.standards.documentViewUrl(id!, doc.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="truncate text-brand-600 hover:underline"
                    >
                      {doc.filename}
                    </a>
                    <p className="text-xs text-slate-500">
                      {formatBytes(doc.fileSize)} · uploaded {formatDateTime(doc.uploadedAt)}
                      {doc.description ? ` · ${doc.description}` : ""}
                    </p>
                  </div>
                  {isAdmin && (
                    <button
                      onClick={() => {
                        if (window.confirm(`Delete "${doc.filename}"?`)) removeDoc.mutate(doc.id);
                      }}
                      className="shrink-0 text-xs text-red-600 hover:underline"
                    >
                      Delete
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-4 text-sm text-slate-500">No reference documents uploaded yet.</p>
          )}

          {isAdmin && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1">
                <label className="mb-1 block text-xs font-medium text-slate-500">Description (optional)</label>
                <input
                  value={docDescription}
                  onChange={(e) => setDocDescription(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <label className="cursor-pointer rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">
                {uploadDoc.isPending ? "Uploading…" : "Upload document"}
                <input
                  type="file"
                  className="hidden"
                  disabled={uploadDoc.isPending}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) uploadDoc.mutate(file);
                  }}
                />
              </label>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
