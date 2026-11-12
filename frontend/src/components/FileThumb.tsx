import { useState } from "react";
import { api } from "../api/client";

const PREVIEWABLE = /\.(pdf|dwg|dxf|png|jpe?g|tiff?|gif|webp|heic|heif)$/i;

const ICONS: Record<string, string> = {
  drawing: "📐",
  spreadsheet: "📊",
  document: "📄",
  scan: "🖼️",
};

/** Small preview for a file document, falling back to a type icon when there's no preview. */
export default function FileThumb({
  id,
  fileName,
  category,
  className = "h-12 w-12",
}: {
  id: string;
  fileName: string;
  category?: string | null;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const icon = ICONS[category ?? ""] ?? "📄";
  if (failed || !PREVIEWABLE.test(fileName)) {
    return (
      <div className={`${className} flex shrink-0 items-center justify-center rounded bg-slate-100 text-lg dark:bg-slate-800`}>
        {icon}
      </div>
    );
  }
  return (
    <img
      src={api.files.thumbnailUrl(id)}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${className} shrink-0 rounded bg-white object-contain`}
    />
  );
}
