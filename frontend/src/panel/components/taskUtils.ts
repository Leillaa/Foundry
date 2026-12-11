import { panelLocale, panelT } from "../i18n";
import type { PanelTask, TaskPriority, TaskStatus } from "../api";

export const TASK_STATUSES: TaskStatus[] = ["new", "in_progress", "done"];
export const PRIORITIES: TaskPriority[] = ["urgent", "normal", "later"];
const PRIORITY_RANK: Record<TaskPriority, number> = { urgent: 0, normal: 1, later: 2 };
const t = panelT;

/** A date as YYYY-MM-DD in local time: the format of the due date field. */
export function isoDay(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isOverdue(task: Pick<PanelTask, "due_date" | "status">) {
  return Boolean(task.due_date && task.status !== "done" && task.due_date < isoDay());
}

/** “today”, “tomorrow”, “yesterday” or “12 Dec”. */
export function dueLabel(due: string) {
  if (due === isoDay()) return t("dates.today");
  if (due === isoDay(new Date(Date.now() + 86400000))) return t("dates.tomorrow");
  if (due === isoDay(new Date(Date.now() - 86400000))) return t("dates.yesterday");
  const [y, m, d] = due.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString(panelLocale(), { day: "numeric", month: "short", ...(y !== new Date().getFullYear() ? { year: "numeric" } : {}) }).replace(".", "");
}

/** Urgent first, then by due date (none last), then the freshest. Done: the latest done first. */
export function sortTasks(list: PanelTask[], status: TaskStatus) {
  return [...list].sort((a, b) => {
    if (status === "done") return (b.done_at ?? b.updated_at).localeCompare(a.done_at ?? a.updated_at);
    return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
      || (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")
      || b.updated_at.localeCompare(a.updated_at);
  });
}

const CATEGORY_COLORS = ["#8A55D6", "#D6457A", "#2E9466", "#E2692A", "#C08A12", "#3F6FD8", "#1E8A9A", "#6B7280"];
/** A category color: stable by its id. */
export const categoryColor = (id: number) => CATEGORY_COLORS[(id - 1 + CATEGORY_COLORS.length) % CATEGORY_COLORS.length];

const AVATAR_COLORS = ["#E2692A", "#3F6FD8", "#2E9466", "#9A4FD0", "#C8414B", "#1E8A9A"];
export const avatarColor = (id: number | null) => (id === null ? "#B8B6BA" : AVATAR_COLORS[id % AVATAR_COLORS.length]);
export const initial = (name: string) => (name.trim()[0] ?? "?").toUpperCase();

export function fileSize(bytes: number) {
  if (bytes < 1024 * 1024) return t("units.kb", { value: Math.max(1, Math.round(bytes / 1024)) });
  return t("units.mb", { value: (bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0) });
}

export function when(iso: string) {
  const date = new Date(iso);
  const day = isoDay(date) === isoDay() ? t("dates.today") : date.toLocaleDateString(panelLocale(), { day: "numeric", month: "short" }).replace(".", "");
  return `${day}, ${date.toLocaleTimeString(panelLocale(), { hour: "2-digit", minute: "2-digit" })}`;
}
