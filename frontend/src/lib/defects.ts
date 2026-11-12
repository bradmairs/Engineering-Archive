import type { DefectSeverity, DefectStatus } from "../api/types";

export const SEVERITIES: DefectSeverity[] = ["low", "medium", "high", "critical"];
export const STATUSES: DefectStatus[] = ["open", "monitoring", "fixed"];

export const SEVERITY_STYLE: Record<DefectSeverity, string> = {
  low: "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200",
  medium: "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300",
  high: "bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-300",
  critical: "bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-300",
};

export const SEVERITY_COLOR: Record<DefectSeverity, string> = {
  low: "#64748b",
  medium: "#d97706",
  high: "#ea580c",
  critical: "#dc2626",
};

export const STATUS_STYLE: Record<DefectStatus, string> = {
  open: "text-red-600 dark:text-red-400",
  monitoring: "text-amber-600 dark:text-amber-400",
  fixed: "text-emerald-600 dark:text-emerald-400",
};
