import { useSearchParams } from "react-router-dom";
import FileUploadForm from "../components/FileUploadForm";
import MediaUpload from "../components/MediaUpload";

export default function Upload() {
  const [params, setParams] = useSearchParams();
  const mode = params.get("type") === "files" ? "files" : "media";

  return (
    <div className="mx-auto max-w-lg">
      <div role="tablist" className="glass mb-4 inline-flex rounded-full p-0.5 text-sm">
        {(
          [
            ["media", "Photos & videos"],
            ["files", "Files"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            role="tab"
            aria-selected={mode === value}
            onClick={() => setParams(value === "files" ? { type: "files" } : {})}
            className={`rounded-full px-4 py-1.5 font-medium transition ${
              mode === value ? "bg-brand-600 text-white" : "text-slate-600 dark:text-slate-300"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === "files" ? (
        <>
          <h1 className="mb-1 text-xl font-semibold">Upload files</h1>
          <p className="mb-4 text-sm text-slate-500">
            Add drawings, reports, spreadsheets and other documents straight to the files volume — no need to copy them
            onto the NAS and wait for a scan.
          </p>
          <FileUploadForm />
        </>
      ) : (
        <MediaUpload />
      )}
    </div>
  );
}
