import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, lazy, Suspense, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import type { Drawing, DrawingInput, DrawingSet } from "../api/types";
import NewAssetInline from "../components/NewAssetInline";
import DrawingMarkup from "../components/DrawingMarkup";
import ObsidianNotes from "../components/ObsidianNotes";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate, titleCase } from "../lib/format";

const LocationPicker = lazy(() => import("../components/LocationPicker"));

const INPUT = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";
const LABEL = "mb-1 block text-xs font-medium text-slate-500";
const BTN_SECONDARY =
  "rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";
const PREVIEWABLE = /\.(pdf|png|jpe?g|gif|webp)$/i;

function slugify(label: string) {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "type";
}

type FileChoice = "upload" | "existing" | "none";

type Saved = Drawing | (DrawingSet & { kind: "set" });

function DrawingForm({ drawing, onDone }: { drawing?: Drawing; onDone: (saved?: Saved) => void }) {
  const queryClient = useQueryClient();
  const { data: facets } = useQuery({ queryKey: ["drawing-facets"], queryFn: api.drawings.facets });
  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: api.stats });

  const [form, setForm] = useState({
    title: drawing?.title ?? "",
    drawingNumber: drawing?.drawingNumber ?? "",
    revision: drawing?.revision ?? "",
    discipline: drawing?.discipline ?? "",
    status: drawing?.status ?? "",
    drawingDate: drawing?.drawingDate?.slice(0, 10) ?? "",
    description: drawing?.description ?? "",
    address: drawing?.address ?? "",
    lat: drawing?.lat?.toString() ?? "",
    lon: drawing?.lon?.toString() ?? "",
  });
  const [typeIds, setTypeIds] = useState<string[]>(drawing?.assetTypes.map((t) => t.id) ?? []);
  const [assetIds, setAssetIds] = useState<string[]>(drawing?.assets.map((a) => a.id) ?? []);
  const [assetFilter, setAssetFilter] = useState("");
  const [newType, setNewType] = useState("");
  const [fileChoice, setFileChoice] = useState<FileChoice>(drawing ? (drawing.file ? "existing" : "none") : "upload");
  const [file, setFile] = useState<File | null>(null);
  const [folder, setFolder] = useState("");
  const [fileId, setFileId] = useState(drawing?.fileId ?? "");
  const [fileSearch, setFileSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [aiNote, setAiNote] = useState<string | null>(null);

  const { data: availableFiles } = useQuery({
    queryKey: ["drawing-available-files", fileSearch],
    queryFn: () => api.drawings.availableFiles(fileSearch || undefined),
    enabled: fileChoice === "existing",
  });

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const linkedAssetWithLocation = assets?.find((a) => assetIds.includes(a.id) && a.lat !== null && a.lon !== null);
  const pin = form.lat.trim() && form.lon.trim() && !Number.isNaN(+form.lat) && !Number.isNaN(+form.lon)
    ? { lat: +form.lat, lon: +form.lon }
    : null;

  const aiFileId = fileChoice === "existing" && fileId ? fileId : null;
  const aiFill = useMutation({
    mutationFn: () => api.files.aiDrawingDetails(aiFileId!),
    onSuccess: ({ suggestion }) => {
      const filled: string[] = [];
      const next = { ...form };
      for (const [key, value] of Object.entries(suggestion) as [keyof typeof form, string][]) {
        if (key in next && value && !next[key].trim()) {
          next[key] = value;
          filled.push(key.replace(/([A-Z])/g, " $1").toLowerCase());
        }
      }
      setForm(next);
      setAiNote(
        filled.length
          ? `Filled ${filled.join(", ")} — check them before saving.`
          : "The AI found nothing new for the empty fields.",
      );
    },
    onError: (err) => setAiNote(apiErrorMessage(err, "The AI couldn't read this drawing.")),
  });

  const addType = useMutation({
    mutationFn: async (label: string) => {
      const base = slugify(label);
      return api.assetTypes.create({ key: base, label }).catch(() =>
        api.assetTypes.create({ key: `${base}-${Date.now().toString(36)}`, label }),
      );
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["asset-types"] });
      setTypeIds((ids) => [...ids, created.id]);
      setNewType("");
    },
    onError: (err) => setError(apiErrorMessage(err, "Couldn't create that asset type.")),
  });

  const save = useMutation({
    mutationFn: async () => {
      const data: DrawingInput = {
        title: form.title.trim() || undefined,
        drawingNumber: form.drawingNumber,
        revision: form.revision,
        discipline: form.discipline,
        status: form.status,
        drawingDate: form.drawingDate || null,
        description: form.description,
        address: form.address,
        lat: form.lat.trim() ? Number(form.lat) : null,
        lon: form.lon.trim() ? Number(form.lon) : null,
        assetTypeIds: typeIds,
        assetIds,
      };
      if (fileChoice === "upload" && file && !drawing) return api.drawings.upload(file, data, folder.trim() || undefined);
      let fileField: string | null = fileChoice === "existing" ? fileId || null : null;
      if (fileChoice === "upload") {
        // Replacing an existing drawing's file: upload it as a file, then relink. The old file stays in Files.
        fileField = file
          ? (await api.files.upload(file, { folder: folder.trim() || "Drawings", category: "drawing", description: form.title })).id
          : (drawing?.fileId ?? null);
      }
      return drawing
        ? api.drawings.update(drawing.id, { ...data, fileId: fileField })
        : api.drawings.create({ ...data, fileId: fileField });
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["drawings"] });
      queryClient.invalidateQueries({ queryKey: ["drawing-facets"] });
      queryClient.invalidateQueries({ queryKey: ["files"] });
      onDone(saved);
    },
    onError: (err) => setError(apiErrorMessage(err, "Couldn't save the drawing.")),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!pin && (form.lat.trim() || form.lon.trim())) return setError("Enter both latitude and longitude, or neither.");
    if (fileChoice === "upload" && !file && !drawing) return setError("Choose a file to upload, or pick another option.");
    if (fileChoice === "existing" && !fileId) return setError("Pick a file from the archive, or choose another option.");
    save.mutate();
  }

  const visibleAssets = (assets ?? []).filter(
    (a) => assetIds.includes(a.id) || a.name.toLowerCase().includes(assetFilter.trim().toLowerCase()),
  );

  return (
    <form onSubmit={submit} className="space-y-6">
      {error && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">{error}</p>
      )}

      <section className="glass space-y-3 rounded-lg p-4">
        <h2 className="text-sm font-semibold">Drawing file</h2>
        <div className="flex flex-wrap gap-4 text-sm">
          {(
            [
              ["upload", drawing?.file ? "Replace with an upload" : "Upload a file"],
              ["existing", "Use a file already in the archive"],
              ["none", "No file yet"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex items-center gap-1.5">
              <input type="radio" checked={fileChoice === value} onChange={() => setFileChoice(value)} />
              {label}
            </label>
          ))}
        </div>
        {fileChoice === "upload" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL}>File (PDF, DWG…)</label>
              <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="w-full text-sm" />
            </div>
            <div>
              <label className={LABEL}>Folder on the files volume</label>
              <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="Drawings" className={INPUT} />
            </div>
          </div>
        )}
        {fileChoice === "existing" && (
          <div className="space-y-2">
            {drawing?.file && fileId === drawing.file.id && (
              <p className="text-sm">
                Current: <span className="font-medium">{drawing.file.relPath}</span>
              </p>
            )}
            <input
              value={fileSearch}
              onChange={(e) => setFileSearch(e.target.value)}
              placeholder="Search files by name or folder…"
              className={INPUT}
            />
            <select value={fileId} onChange={(e) => setFileId(e.target.value)} size={6} className={INPUT}>
              {drawing?.file && (
                <option value={drawing.file.id}>{drawing.file.relPath} (current)</option>
              )}
              {availableFiles?.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.relPath}
                  {f.category ? ` · ${f.category}` : ""}
                </option>
              ))}
            </select>
          </div>
        )}
      </section>

      <section className="glass grid gap-3 rounded-lg p-4 sm:grid-cols-2">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
          <h2 className="text-sm font-semibold">Details</h2>
          {stats?.aiEnabled && aiFileId && (
            <button type="button" onClick={() => aiFill.mutate()} disabled={aiFill.isPending} className="text-xs text-brand-600 hover:underline disabled:opacity-50">
              {aiFill.isPending ? "Reading the drawing…" : "Fill empty fields from the drawing (AI)"}
            </button>
          )}
        </div>
        {aiNote && <p className="text-xs text-slate-500 sm:col-span-2">{aiNote}</p>}
        <div className="sm:col-span-2">
          <label className={LABEL}>Title{fileChoice === "upload" && !drawing ? " (taken from the file name if left empty)" : ""}</label>
          <input value={form.title} onChange={set("title")} required={!(fileChoice === "upload" && !drawing)} className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Drawing number</label>
          <input value={form.drawingNumber} onChange={set("drawingNumber")} placeholder="e.g. WS-104-M-001" className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Revision</label>
          <input value={form.revision} onChange={set("revision")} placeholder="e.g. B" className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Discipline</label>
          <input list="drawing-disciplines" value={form.discipline} onChange={set("discipline")} className={INPUT} />
          <datalist id="drawing-disciplines">
            {facets?.disciplines.map((d) => <option key={d} value={d} />)}
          </datalist>
        </div>
        <div>
          <label className={LABEL}>Status</label>
          <input list="drawing-statuses" value={form.status} onChange={set("status")} className={INPUT} />
          <datalist id="drawing-statuses">
            {facets?.statuses.map((s) => <option key={s} value={s} />)}
          </datalist>
        </div>
        <div>
          <label className={LABEL}>Drawing date</label>
          <input type="date" value={form.drawingDate} onChange={set("drawingDate")} className={INPUT} />
        </div>
        <div className="sm:col-span-2">
          <label className={LABEL}>Description</label>
          <textarea rows={3} value={form.description} onChange={set("description")} className={INPUT} />
        </div>
      </section>

      <section className="glass grid gap-4 rounded-lg p-4 md:grid-cols-2">
        <div>
          <h2 className="mb-1 text-sm font-semibold">Asset types</h2>
          <p className="mb-2 text-xs text-slate-500">The kinds of asset this drawing applies to, e.g. a standard pump station arrangement.</p>
          <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
            {assetTypes?.map((t) => (
              <label key={t.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={typeIds.includes(t.id)} onChange={() => setTypeIds((ids) => toggle(ids, t.id))} />
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.color ?? "#64748b" }} />
                {t.label}
              </label>
            ))}
            {!assetTypes?.length && <p className="text-sm text-slate-500">No asset types yet.</p>}
          </div>
          <div className="mt-2 flex gap-2">
            <input
              value={newType}
              onChange={(e) => setNewType(e.target.value)}
              placeholder="New asset type"
              className={INPUT}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (newType.trim()) addType.mutate(newType.trim());
                }
              }}
            />
            <button
              type="button"
              onClick={() => newType.trim() && addType.mutate(newType.trim())}
              disabled={!newType.trim() || addType.isPending}
              className={BTN_SECONDARY}
            >
              Add
            </button>
          </div>
        </div>
        <div>
          <h2 className="mb-1 text-sm font-semibold">Assets</h2>
          <p className="mb-2 text-xs text-slate-500">Specific sites this drawing is for.</p>
          <input value={assetFilter} onChange={(e) => setAssetFilter(e.target.value)} placeholder="Filter assets…" className={`${INPUT} mb-2`} />
          <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
            {visibleAssets.map((a) => (
              <label key={a.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={assetIds.includes(a.id)} onChange={() => setAssetIds((ids) => toggle(ids, a.id))} />
                {a.name}
              </label>
            ))}
            {!visibleAssets.length && <p className="text-sm text-slate-500">No matching assets.</p>}
          </div>
          <div className="mt-2">
            <NewAssetInline onCreated={(a) => setAssetIds((ids) => [...ids, a.id])} />
          </div>
        </div>
      </section>

      <section className="glass space-y-3 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Location</h2>
          <div className="flex gap-2">
            {linkedAssetWithLocation && (
              <button
                type="button"
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    lat: String(linkedAssetWithLocation.lat),
                    lon: String(linkedAssetWithLocation.lon),
                    address: f.address || linkedAssetWithLocation.address || "",
                  }))
                }
                className="text-xs text-brand-600 hover:underline"
              >
                Use {linkedAssetWithLocation.name}'s location
              </button>
            )}
            {pin && (
              <button type="button" onClick={() => setForm((f) => ({ ...f, lat: "", lon: "" }))} className="text-xs text-slate-500 hover:underline">
                Clear pin
              </button>
            )}
          </div>
        </div>
        <p className="text-xs text-slate-500">Click the map to drop a pin, drag it to adjust, or type coordinates.</p>
        <Suspense fallback={<div className="h-64 rounded-md bg-slate-100 dark:bg-slate-800" />}>
          <LocationPicker
            value={pin}
            onChange={(lat, lon) => setForm((f) => ({ ...f, lat: String(lat), lon: String(lon) }))}
            near={linkedAssetWithLocation ? [linkedAssetWithLocation.lat!, linkedAssetWithLocation.lon!] : null}
          />
        </Suspense>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className={LABEL}>Latitude</label>
            <input inputMode="decimal" value={form.lat} onChange={set("lat")} className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>Longitude</label>
            <input inputMode="decimal" value={form.lon} onChange={set("lon")} className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>Address / location note</label>
            <input value={form.address} onChange={set("address")} className={INPUT} />
          </div>
        </div>
      </section>

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={save.isPending}
          className="rounded-full bg-brand-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
        >
          {save.isPending ? "Saving…" : drawing ? "Save changes" : "Add drawing"}
        </button>
        <button type="button" onClick={() => onDone()} className={BTN_SECONDARY}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function DrawingDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const [view, setView] = useState<"drawing" | "pins">("drawing");
  const { data: pins } = useQuery({ queryKey: ["drawing-pins", id], queryFn: () => api.drawings.pins.list(id!), enabled: !!id && id !== "new" });
  const pinCount = pins?.pins.filter((p) => !p.resolved).length ?? 0;
  const [editing, setEditing] = useState(false);
  const isNew = !id;

  const { data: drawing, isLoading } = useQuery({
    queryKey: ["drawings", id],
    queryFn: () => api.drawings.get(id!),
    enabled: !isNew,
  });

  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const summarize = useMutation({ mutationFn: (fileId: string) => api.files.aiSummary(fileId) });
  const saveSummary = useMutation({
    mutationFn: (description: string) => api.drawings.update(id!, { description }),
    onSuccess: () => {
      summarize.reset();
      queryClient.invalidateQueries({ queryKey: ["drawings", id] });
    },
  });

  const remove = useMutation({
    mutationFn: () => api.drawings.remove(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["drawings"] });
      navigate("/drawings");
    },
  });

  if (isNew) {
    return (
      <div className="mx-auto max-w-4xl">
        <Link to="/drawings" className="mb-4 inline-block text-sm text-brand-600 hover:underline">
          ← Drawings
        </Link>
        <h1 className="mb-4 text-xl font-semibold">Add a drawing</h1>
        <p className="mb-4 text-sm text-slate-500">
          A PDF with several sheets is split into one drawing per sheet and named automatically — you can review and
          edit every name afterwards. To upload several sets at once, use{" "}
          <Link to="/drawings/sets/new" className="text-brand-600 hover:underline">
            Upload drawing sets
          </Link>
          .
        </p>
        <DrawingForm
          onDone={(saved) =>
            navigate(!saved ? "/drawings" : "kind" in saved ? `/drawings/sets/${saved.id}` : `/drawings/${saved.id}`)
          }
        />
      </div>
    );
  }

  if (isLoading) return <p className="text-slate-500">Loading…</p>;
  if (!drawing) return <p className="text-slate-500">Drawing not found.</p>;

  if (editing) {
    return (
      <div className="mx-auto max-w-4xl">
        <h1 className="mb-4 text-xl font-semibold">Edit drawing</h1>
        <DrawingForm
          drawing={drawing}
          onDone={(saved) => {
            setEditing(false);
            if (saved) queryClient.invalidateQueries({ queryKey: ["drawings", id] });
          }}
        />
      </div>
    );
  }

  const canMarkUp = !!drawing.file && /\.pdf$/i.test(drawing.file.fileName);
  const canPreview = drawing.file && PREVIEWABLE.test(drawing.file.fileName);

  return (
    <div>
      <Link to="/drawings" className="mb-4 inline-block text-sm text-brand-600 hover:underline">
        ← Drawings
      </Link>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-sm text-slate-500">
            {[drawing.drawingNumber, drawing.revision && `Rev ${drawing.revision}`].filter(Boolean).join(" · ") || "No drawing number"}
          </p>
          <h1 className="text-xl font-semibold">{drawing.title}</h1>
          {drawing.set && (
            <p className="text-sm text-slate-500">
              Sheet {drawing.sheetNumber} of {drawing.set.sheetCount} in{" "}
              <Link to={`/drawings/sets/${drawing.set.id}`} className="text-brand-600 hover:underline">
                {drawing.set.name}
              </Link>
            </p>
          )}
          <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
            {drawing.status && (
              <span className="rounded-full bg-brand-100 px-2 py-0.5 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300">
                {titleCase(drawing.status)}
              </span>
            )}
            {drawing.discipline && (
              <span className="rounded-full bg-slate-200 px-2 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {titleCase(drawing.discipline)}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {drawing.file && (
            <a href={api.files.downloadUrl(drawing.file.id)} className={BTN_SECONDARY}>
              Download
            </a>
          )}
          {isAdmin && (
            <button onClick={() => setEditing(true)} className={BTN_SECONDARY}>
              Edit
            </button>
          )}
          {isAdmin && (
            <button
              onClick={() => {
                if (window.confirm(`Remove "${drawing.title}" from Drawings? Its file stays in Files.`)) remove.mutate();
              }}
              className="rounded-full border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950/30"
            >
              Remove
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="glass min-w-0 self-start overflow-hidden rounded-lg">
          {canMarkUp && (
            <div role="tablist" className="flex gap-1 border-b border-slate-200 p-2 text-sm dark:border-slate-800">
              {(["drawing", "pins"] as const).map((t) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={view === t}
                  onClick={() => setView(t)}
                  className={`rounded-full px-3 py-1 font-medium ${view === t ? "bg-brand-600 text-white" : "text-slate-600 dark:text-slate-300"}`}
                >
                  {t === "drawing" ? "Drawing" : `Pins${pinCount ? ` (${pinCount})` : ""}`}
                </button>
              ))}
            </div>
          )}
          {canMarkUp && view === "pins" ? (
            <DrawingMarkup drawingId={drawing.id} assetIds={drawing.assets.map((a) => a.id)} />
          ) : !drawing.file ? (
            <p className="p-6 text-sm text-slate-500">
              No file linked{isAdmin ? " — use Edit to upload one or pick one from the archive." : "."}
            </p>
          ) : canPreview ? (
            <iframe title={drawing.file.fileName} src={api.files.previewUrl(drawing.file.id)} className="h-[75vh] w-full bg-white" />
          ) : (
            <p className="p-6 text-sm text-slate-500">
              {drawing.file.fileName} can't be previewed in the browser — use Download.
            </p>
          )}
        </div>

        <aside className="space-y-4 text-sm">
          <div className="glass space-y-2 rounded-lg p-4">
            {drawing.drawingDate && <p>Drawn {formatDate(drawing.drawingDate)}</p>}
            {drawing.description && <p className="whitespace-pre-wrap">{drawing.description}</p>}
            {drawing.file && (
              <p className="text-xs text-slate-500">
                File: {drawing.file.relPath} ({formatBytes(drawing.file.fileSize)})
              </p>
            )}
            {isAdmin && stats?.aiEnabled && drawing.file && !summarize.data && (
              <button
                onClick={() => summarize.mutate(drawing.file!.id)}
                disabled={summarize.isPending}
                className="text-xs text-brand-600 hover:underline disabled:opacity-50"
              >
                {summarize.isPending ? "Summarising…" : "Summarise with AI"}
              </button>
            )}
            {summarize.isError && (
              <p className="text-xs text-red-600 dark:text-red-400">{apiErrorMessage(summarize.error, "Couldn't summarise.")}</p>
            )}
            {summarize.data && (
              <div className="rounded-md border border-slate-200 p-2 text-xs dark:border-slate-700">
                <p className="mb-1 font-medium text-slate-500">AI summary</p>
                <p className="whitespace-pre-wrap">{summarize.data.summary}</p>
                <div className="mt-2 flex gap-3">
                  <button
                    onClick={() => saveSummary.mutate(summarize.data!.summary)}
                    disabled={saveSummary.isPending}
                    className="text-brand-600 hover:underline"
                  >
                    {drawing.description ? "Replace description with this" : "Save as description"}
                  </button>
                  <button onClick={() => summarize.reset()} className="text-slate-500 hover:underline">
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="glass rounded-lg p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Asset types</h2>
            {drawing.assetTypes.length ? (
              <div className="flex flex-wrap gap-1.5">
                {drawing.assetTypes.map((t) => (
                  <Link
                    key={t.id}
                    to={`/drawings?assetTypeId=${t.id}`}
                    className="rounded-full px-2 py-0.5 text-xs text-white"
                    style={{ backgroundColor: t.color ?? "#64748b" }}
                  >
                    {t.label}
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-slate-500">None linked.</p>
            )}
            <h2 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Assets</h2>
            {drawing.assets.length ? (
              <ul className="space-y-1">
                {drawing.assets.map((a) => (
                  <li key={a.id}>
                    <Link to={`/assets/${a.id}`} className="text-brand-600 hover:underline">
                      {a.name}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-slate-500">None linked.</p>
            )}
          </div>

          <div className="glass rounded-lg p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Location</h2>
            {drawing.lat !== null && drawing.lon !== null ? (
              <>
                <p>
                  {drawing.lat.toFixed(5)}, {drawing.lon.toFixed(5)}
                </p>
                <Link to="/map" className="text-xs text-brand-600 hover:underline">
                  Show on the Map page
                </Link>
              </>
            ) : (
              <p className="text-slate-500">No location set.</p>
            )}
            {drawing.address && <p className="mt-1">{drawing.address}</p>}
          </div>

          <ObsidianNotes drawingId={drawing.id} />

          {drawing.revisions.length > 0 && (
            <div className="glass rounded-lg p-4">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Other revisions</h2>
              <ul className="space-y-1">
                {drawing.revisions.map((r) => (
                  <li key={r.id}>
                    <Link to={`/drawings/${r.id}`} className="text-brand-600 hover:underline">
                      {r.revision ? `Rev ${r.revision}` : r.title}
                    </Link>
                    <span className="text-xs text-slate-500">
                      {r.status ? ` · ${titleCase(r.status)}` : ""}
                      {r.drawingDate ? ` · ${formatDate(r.drawingDate)}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
