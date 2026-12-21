import { useState } from "react";

/** The one time recovery codes are shown: they can't be looked up again. */
export default function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join("\n");

  function download() {
    const url = URL.createObjectURL(new Blob([`Siris Engineering Archive recovery codes\nEach works once.\n\n${text}\n`], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "siris-archive-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/30">
      <p className="font-medium">Save these recovery codes now. They won't be shown again.</p>
      <p>If you lose your authenticator app, use one in place of the 6-digit code. Each works once.</p>
      <ul className="grid grid-cols-1 gap-1 font-mono sm:grid-cols-2">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button onClick={download} className="btn-secondary">
          Download
        </button>
        {!!navigator.clipboard && (
          <button onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))} className="btn-secondary">
            {copied ? "Copied" : "Copy"}
          </button>
        )}
        <button onClick={onDone} className="btn-primary">
          I've saved them
        </button>
      </div>
    </div>
  );
}
