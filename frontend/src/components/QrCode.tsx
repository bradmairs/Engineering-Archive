import QRCode from "qrcode";
import { useEffect, useState } from "react";

/** A QR code for `text`, drawn on white so it scans in dark mode too. */
export default function QrCode({ text, label, className = "h-40 w-40" }: { text: string; label: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    QRCode.toString(text, { type: "svg", margin: 2, errorCorrectionLevel: "M" }).then(
      (svg) => current && setSrc(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [text]);
  return src ? <img src={src} alt={label} className={`bg-white ${className}`} /> : <span className={`inline-block bg-white ${className}`} />;
}
