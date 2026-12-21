import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { api, apiErrorMessage } from "../api/client";
import { formatBytes, formatDateTime } from "../lib/format";

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="glass space-y-3 rounded-lg p-4 text-sm">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const muted = "text-slate-500";

export default function System() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["system"], queryFn: api.system.get });
  const [showAll, setShowAll] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["system"] });

  const backUp = useMutation({ mutationFn: api.system.backUp, onSettled: refresh });
  const testAlert = useMutation({ mutationFn: api.system.testAlert });
  const checkTimes = useMutation({ mutationFn: api.system.photoTimes });
  const fixTimes = useMutation({
    mutationFn: api.system.fixPhotoTimes,
    onSuccess: () => {
      checkTimes.reset();
      queryClient.invalidateQueries({ queryKey: ["media"] });
    },
  });

  if (isLoading || !data) return <p className={muted}>Loading…</p>;
  const { alerts, channels, backups } = data;
  const channelNames = [channels.ntfy && "your phone (ntfy)", channels.email && `email (${channels.emailTo})`].filter(Boolean);
  const times = checkTimes.data;

  return (
    <div className="max-w-3xl space-y-5">
      <h1 className="text-xl font-semibold">System</h1>

      <Card title="Needs attention">
        {alerts.length ? (
          <ul className="space-y-2">
            {alerts.map((a) => (
              <li key={a.key} className="rounded-md bg-red-50 px-3 py-2 dark:bg-red-950/30">
                <p className="font-medium text-red-700 dark:text-red-300">{a.title}</p>
                <p>{a.message}</p>
                <p className={`text-xs ${muted}`}>Since {formatDateTime(a.since)}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className={muted}>Nothing right now.</p>
        )}
        <p className={muted}>
          {channelNames.length
            ? `Problems and overdue inspections are sent to ${channelNames.join(" and ")}.`
            : "Alerts only show here for now. To get them on your phone or by email, set ALERT_NTFY_URL, or ALERT_EMAIL_TO and SMTP_HOST, in .env."}
        </p>
        {!!channelNames.length && (
          <button onClick={() => testAlert.mutate()} disabled={testAlert.isPending} className="btn-secondary">
            {testAlert.isPending ? "Sending…" : "Send a test alert"}
          </button>
        )}
        {testAlert.isSuccess && (
          <p className={testAlert.data.errors.length ? "text-amber-700 dark:text-amber-300" : "text-green-700 dark:text-green-400"}>
            {testAlert.data.errors.length ? `Partly sent. ${testAlert.data.errors.join(". ")}` : "Sent. Check it arrived."}
          </p>
        )}
        {testAlert.isError && <p className="text-red-600">{apiErrorMessage(testAlert.error, "Couldn't send it.")}</p>}
      </Card>

      <Card title="Backups">
        <p className={muted}>
          {backups.enabled
            ? `The database is backed up every night after ${String(backups.hour).padStart(2, "0")}:00, and the last ${backups.keep} are kept in:`
            : "Nightly backups are turned off (BACKUP_ENABLED). Backups you make here go to:"}{" "}
          <code className="break-all text-xs">{backups.folder}</code>
        </p>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => backUp.mutate()} disabled={backUp.isPending} className="btn-primary">
            {backUp.isPending ? "Backing up…" : "Back up now"}
          </button>
          <a href={api.backup.url()} className="btn-secondary">
            Download a copy
          </a>
        </div>
        {backUp.isError && <p className="text-red-600">{apiErrorMessage(backUp.error, "The backup failed.")}</p>}
        {backups.files.length ? (
          <>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {(showAll ? backups.files : backups.files.slice(0, 5)).map((b) => (
                <li key={b.name} className="flex justify-between gap-4 py-1.5">
                  <span>{formatDateTime(b.createdAt)}</span>
                  <span className={muted}>{formatBytes(b.sizeBytes)}</span>
                </li>
              ))}
            </ul>
            {backups.files.length > 5 && (
              <button onClick={() => setShowAll((v) => !v)} className="text-xs text-brand-600 hover:underline">
                {showAll ? "Show fewer" : `Show all ${backups.files.length}`}
              </button>
            )}
          </>
        ) : (
          <p className={muted}>No backups yet.</p>
        )}
      </Card>

      <Card title="Old photo times">
        <p className={muted}>
          Photos added before version 2.4.3 can show the wrong time, often the next day. This works out the right one from each
          photo's own details.
        </p>
        {!times && (
          <button onClick={() => checkTimes.mutate()} disabled={checkTimes.isPending} className="btn-secondary">
            {checkTimes.isPending ? "Checking…" : "Check photo times"}
          </button>
        )}
        {times && !times.toFix && <p>All photo times look right. The server's time zone is {times.serverTimeZone}.</p>}
        {!!times?.toFix && (
          <>
            <p>
              {times.toFix} photo{times.toFix === 1 ? "" : "s"} to correct.
              {times.fromServer > 0 &&
                ` ${times.fromServer} didn't record a time zone, so the server's (${times.serverTimeZone}) is used. If that's not where they were taken, change TZ in .env first.`}
            </p>
            <ul className={muted}>
              {times.examples.map((e) => (
                <li key={e.fileName}>
                  {e.fileName}: {formatDateTime(e.from)} → {formatDateTime(e.to)}
                </li>
              ))}
            </ul>
            <button
              onClick={() => window.confirm(`Correct the time of ${times.toFix} photo(s)?`) && fixTimes.mutate()}
              disabled={fixTimes.isPending}
              className="btn-primary"
            >
              {fixTimes.isPending ? "Correcting…" : "Correct them"}
            </button>
          </>
        )}
        {fixTimes.isSuccess && !times && <p className="text-green-700 dark:text-green-400">Corrected {fixTimes.data.fixed}.</p>}
        {(checkTimes.isError || fixTimes.isError) && (
          <p className="text-red-600">{apiErrorMessage(checkTimes.error ?? fixTimes.error, "That didn't work.")}</p>
        )}
      </Card>
    </div>
  );
}
