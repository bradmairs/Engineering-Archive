const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".m4v": "video/x-m4v",
  ".avi": "video/x-msvideo",
  ".mkv": "video/x-matroska",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv",
  ".txt": "text/plain",
  ".dwg": "application/acad",
  ".dxf": "application/dxf",
};

export function mimeForExt(ext: string): string {
  return MIME_BY_EXT[ext.toLowerCase()] ?? "application/octet-stream";
}

/**
 * The type to send an original as. Chrome/Firefox refuse to play <video>
 * sources served as "video/quicktime" even when the underlying codec (almost
 * always H.264 for iPhone footage) is otherwise fully compatible — .mov and
 * .mp4 are both just the ISO base media container, so relabeling is enough to
 * unblock playback everywhere except genuinely HEVC-encoded clips, which only
 * Safari decodes either way.
 */
export function playableMime(ext: string): string {
  return ext.toLowerCase() === ".mov" ? "video/mp4" : mimeForExt(ext);
}
