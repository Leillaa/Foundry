import { useCallback, useEffect, useMemo, useState, type DragEvent, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { PanelLocked, panelApi, type PanelTask, type TaskCategory, type TaskStatus, type TeamMember } from "../api";
import { TaskModal, type TaskDraft } from "./TaskModal";
import { TASK_STATUSES, avatarColor, categoryColor, dueLabel, initial, isOverdue, sortTasks } from "./taskUtils";

type Who = "all" | "mine" | "nobody" | "urgent";
const WHO: Who[] = ["all", "mine", "nobody", "urgent"];
const DONE_SHOWN = 8;
const REFRESH_MS = 60_000;

/**
 * Team tasks: a board “New / In progress / Done”. A card can be dragged to another column
 * or opened: subtasks, files, discussion and history are there. The list refreshes
 * itself once a minute to show what the others did.
 */
export function TasksTab({ onLocked, onCount, draft, onDraftUsed, onOpenLead }: {
  onLocked: () => void;
  /** How many tasks wait for this person: their open ones and new unassigned ones. */
  onCount: (count: number) => void;
  /** A new task from an order: open the create window with the fields filled in. */
  draft: TaskDraft | null;
  onDraftUsed: () => void;
  onOpenLead: (id: number) => void;
}) {
  const { t } = useTranslation("panel");
  const [tasks, setTasks] = useState<PanelTask[] | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [categories, setCategories] = useState<TaskCategory[]>([]);
  // null: all categories, 0: without a category
  const [category, setCategory] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [who, setWho] = useState<Who>("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<number | "new" | null>(null);
  const [newDraft, setNewDraft] = useState<TaskDraft | null>(null);
  const [allDone, setAllDone] = useState(false);
  const [dragOver, setDragOver] = useState<TaskStatus | null>(null);
  const me = team.find((member) => member.me)?.id ?? null;

  const handle = useCallback((failure: unknown) => {
    if (failure instanceof PanelLocked) onLocked();
    else setFailed(true);
  }, [onLocked]);

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([panelApi.tasks(), panelApi.team(), panelApi.taskCategories()])
      .then(([items, people, groups]) => { setTasks(items); setTeam(people); setCategories(groups); })
      .catch(handle);
  }, [handle]);
  useEffect(load, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") panelApi.tasks().then(setTasks).catch(() => {}); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    onCount((tasks ?? []).filter((task) => task.status !== "done" && (task.assignee === me || (task.assignee === null && task.status === "new"))).length);
  }, [tasks, me, onCount]);

  useEffect(() => {
    if (!draft) return;
    setNewDraft(draft);
    setOpen("new");
    onDraftUsed();
  }, [draft, onDraftUsed]);

  const visible = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (tasks ?? []).filter((task) => (who === "all" || (who === "mine" && task.assignee === me)
      || (who === "nobody" && task.assignee === null) || (who === "urgent" && task.priority === "urgent"))
      && (category === null || (task.category ?? 0) === category)
      && (!words || `${task.title} ${task.description} ${task.lead_label} ${task.id}`.toLowerCase().includes(words)));
  }, [tasks, who, me, query, category]);

  async function removeCategory(item: TaskCategory) {
    const used = (tasks ?? []).filter((task) => task.category === item.id).length;
    if (!window.confirm(`${t("tasks.confirmDeleteCategory", { name: item.name })}${used ? ` ${t("tasks.categoryTasksStay", { count: used })}` : ""}`)) return;
    try {
      await panelApi.deleteTaskCategory(item.id);
      setCategories((list) => list.filter((value) => value.id !== item.id));
      setTasks((list) => list?.map((task) => (task.category === item.id ? { ...task, category: null, category_name: "" } : task)) ?? null);
      if (category === item.id) setCategory(null);
    } catch (failure) {
      handle(failure);
    }
  }

  function changed(task: PanelTask) {
    setTasks((current) => {
      const list = current ?? [];
      return list.some((item) => item.id === task.id) ? list.map((item) => (item.id === task.id ? task : item)) : [task, ...list];
    });
  }

  async function move(id: number, status: TaskStatus) {
    const task = tasks?.find((item) => item.id === id);
    if (!task || task.status === status) return;
    changed({ ...task, status });
    try {
      changed(await panelApi.updateTask(id, status === "in_progress" && task.assignee === null && me ? { status, assignee: me } : { status }));
    } catch (failure) {
      changed(task);
      handle(failure);
    }
  }

  async function take(task: PanelTask) {
    if (!me) return;
    try {
      changed(await panelApi.updateTask(task.id, { assignee: me, ...(task.status === "new" ? { status: "in_progress" as const } : {}) }));
    } catch (failure) {
      handle(failure);
    }
  }

  function drop(event: DragEvent, status: TaskStatus) {
    event.preventDefault();
    setDragOver(null);
    const id = Number(event.dataTransfer.getData("text/task"));
    if (id) move(id, status);
  }

  const countOf = (value: Who) => (tasks ?? []).filter((task) => task.status !== "done" && (value === "all" || (value === "mine" && task.assignee === me)
    || (value === "nobody" && task.assignee === null) || (value === "urgent" && task.priority === "urgent"))).length;

  return (
    <section className="sp-wrap studio-section">
      <div className="studio-toolbar">
        <div className="studio-filters" role="group" aria-label={t("tasks.whose")}>
          {WHO.map((item) => (
            <button type="button" key={item} className={`chip${who === item ? " is-active" : ""}`} onClick={() => setWho(item)} aria-pressed={who === item}>
              {t(`tasks.who.${item}`)} <span className="chip__count">{countOf(item)}</span>
            </button>
          ))}
        </div>
        <div className="studio-toolbar__tools">
          <label className="search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
            <input type="search" placeholder={t("tasks.searchPlaceholder")} aria-label={t("tasks.search")} value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <button type="button" className="btn-dark tasks-new" onClick={() => { setNewDraft(null); setOpen("new"); }}>{t("tasks.new")}</button>
        </div>
      </div>

      <CategoryBar
        categories={categories} tasks={tasks ?? []} value={category} onChange={setCategory}
        onCreated={(item) => setCategories((list) => [...list, item])} onRemove={removeCategory} onLocked={onLocked}
      />

      {failed && <p className="studio-error" role="alert">{t("tasks.loadFailed")} <button type="button" className="link-btn" onClick={load}>{t("common.retry")}</button></p>}
      {tasks === null && !failed && <div className="studio-empty"><span className="spinner" /></div>}

      {tasks && (
        <div className="tasks-board">
          {TASK_STATUSES.map((status) => {
            const column = { value: status, label: t(`tasks.columns.${status}`) };
            const list = sortTasks(visible.filter((task) => task.status === column.value), column.value);
            const shown = column.value === "done" && !allDone ? list.slice(0, DONE_SHOWN) : list;
            return (
              <div
                key={column.value}
                className={`tasks-col tasks-col--${column.value}${dragOver === column.value ? " is-over" : ""}`}
                onDragOver={(event) => { event.preventDefault(); setDragOver(column.value); }}
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOver(null); }}
                onDrop={(event) => drop(event, column.value)}
              >
                <header className="tasks-col__head">
                  <span className="tasks-col__dot" aria-hidden="true" />
                  <b>{column.label}</b>
                  <span className="tasks-col__count">{list.length}</span>
                </header>
                {shown.map((task) => (
                  <TaskCard key={task.id} task={task} me={me} onOpen={() => setOpen(task.id)} onTake={() => take(task)} />
                ))}
                {list.length === 0 && <p className="tasks-col__empty">{column.value === "done" ? t("tasks.doneEmpty") : t("tasks.empty")}</p>}
                {column.value === "done" && list.length > DONE_SHOWN && (
                  <button type="button" className="link-btn tasks-col__more" onClick={() => setAllDone(!allDone)}>
                    {allDone ? t("common.collapse") : t("tasks.showAll", { count: list.length })}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {open !== null && (
        <TaskModal
          key={open}
          taskId={open === "new" ? null : open}
          draft={open === "new" ? newDraft : null}
          team={team}
          categories={categories}
          me={me}
          onCreated={(task) => { changed(task); setOpen(task.id); }}
          onChanged={changed}
          onDeleted={(id) => { setTasks((current) => current?.filter((item) => item.id !== id) ?? null); setOpen(null); }}
          onClose={() => setOpen(null)}
          onLocked={onLocked}
          onOpenLead={(id) => { setOpen(null); onOpenLead(id); }}
        />
      )}
    </section>
  );
}

function TaskCard({ task, me, onOpen, onTake }: { task: PanelTask; me: number | null; onOpen: () => void; onTake: () => void }) {
  const { t } = useTranslation("panel");
  const overdue = isOverdue(task);
  return (
    <article
      className={`task-card task-card--${task.priority}${task.status === "done" ? " is-done" : ""}`}
      draggable
      onDragStart={(event) => { event.dataTransfer.setData("text/task", String(task.id)); event.dataTransfer.effectAllowed = "move"; }}
    >
      <button type="button" className="task-card__open" onClick={onOpen} aria-label={t("tasks.open", { title: task.title })} />
      <div className="task-card__top">
        {task.priority === "urgent" && <span className="task-flag task-flag--urgent">{t("tasks.priorities.urgent")}</span>}
        {task.priority === "later" && <span className="task-flag task-flag--later">{t("tasks.priorities.later")}</span>}
        {task.due_date && task.status !== "done" && (
          <span className={`task-due${overdue ? " is-late" : ""}`}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
            {overdue ? t("tasks.overdue", { date: dueLabel(task.due_date) }) : t("tasks.dueBy", { date: dueLabel(task.due_date) })}
          </span>
        )}
      </div>
      {task.category !== null && (
        <span className="task-card__cat" style={{ "--cat": categoryColor(task.category) } as React.CSSProperties}>{task.category_name}</span>
      )}
      <h3 className="task-card__title">{task.title}</h3>
      {task.lead_label && <span className="task-card__lead">{t("tasks.order", { label: task.lead_label })}</span>}
      <div className="task-card__foot">
        <span className="task-card__meta">
          {task.items_total > 0 && (
            <span className={task.items_done === task.items_total ? "is-full" : ""} title={t("tasks.subtasks")}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" /><path d="m8.5 12 2.5 2.5 4.5-5" /></svg>
              {task.items_done}/{task.items_total}
            </span>
          )}
          {task.comments_count > 0 && (
            <span title={t("tasks.comments")}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 18.5V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H8.5Z" /></svg>
              {task.comments_count}
            </span>
          )}
          {task.files_count > 0 && (
            <span title={t("tasks.files")}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m19 11.5-7.4 7.4a4.6 4.6 0 0 1-6.5-6.5l7.8-7.8a3 3 0 0 1 4.3 4.3l-7.8 7.8a1.5 1.5 0 0 1-2.1-2.1l7-7" /></svg>
              {task.files_count}
            </span>
          )}
        </span>
        {task.assignee !== null ? (
          <span className="task-avatar" style={{ background: avatarColor(task.assignee) }} title={task.assignee_name}>{initial(task.assignee_name)}</span>
        ) : task.status !== "done" && me !== null ? (
          <button type="button" className="task-card__take" onClick={onTake}>{t("tasks.take")}</button>
        ) : null}
      </div>
    </article>
  );
}

/** Task categories: a filter of the board. Add your own, delete one you do not need. */
function CategoryBar({ categories, tasks, value, onChange, onCreated, onRemove, onLocked }: {
  categories: TaskCategory[];
  tasks: PanelTask[];
  value: number | null;
  onChange: (value: number | null) => void;
  onCreated: (item: TaskCategory) => void;
  onRemove: (item: TaskCategory) => void;
  onLocked: () => void;
}) {
  const { t } = useTranslation("panel");
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const open = (id: number) => tasks.filter((task) => task.status !== "done" && (task.category ?? 0) === id).length;
  const withoutCategory = open(0);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) { setAdding(false); return; }
    setError("");
    try {
      const item = await panelApi.createTaskCategory(name.trim());
      onCreated(item);
      setName("");
      setAdding(false);
    } catch (failure) {
      if (failure instanceof PanelLocked) onLocked();
      else setError(failure instanceof ApiError && failure.status === 400 ? Object.values(failure.fields).flat().join(" ") : t("common.saveFailed"));
    }
  }

  return (
    <div className="task-cats" role="group" aria-label={t("tasks.categories")}>
      <button type="button" className={`task-cat${value === null ? " is-active" : ""}`} onClick={() => onChange(null)} aria-pressed={value === null}>{t("tasks.allCategories")}</button>
      {categories.map((item) => (
        <span key={item.id} className={`task-cat task-cat--own${value === item.id ? " is-active" : ""}`} style={{ "--cat": categoryColor(item.id) } as React.CSSProperties}>
          <button type="button" className="task-cat__pick" onClick={() => onChange(value === item.id ? null : item.id)} aria-pressed={value === item.id}>
            <i aria-hidden="true" />{item.name}{open(item.id) > 0 && <span className="task-cat__count">{open(item.id)}</span>}
          </button>
          <button type="button" className="task-cat__x" onClick={() => onRemove(item)} aria-label={t("tasks.deleteCategory", { name: item.name })} title={t("tasks.deleteCategory", { name: item.name })}>×</button>
        </span>
      ))}
      {withoutCategory > 0 && (
        <button type="button" className={`task-cat${value === 0 ? " is-active" : ""}`} onClick={() => onChange(value === 0 ? null : 0)} aria-pressed={value === 0}>
          {t("tasks.noCategory")} <span className="task-cat__count">{withoutCategory}</span>
        </button>
      )}
      {adding ? (
        <form className="task-cat-new" onSubmit={create}>
          <input autoFocus maxLength={40} value={name} placeholder={t("tasks.categoryName")} aria-label={t("tasks.newCategory")}
            onChange={(event) => { setName(event.target.value); setError(""); }}
            onKeyDown={(event) => { if (event.key === "Escape") { setAdding(false); setName(""); setError(""); } }} />
          <button type="submit" className="task-cat-new__ok">{t("tasks.create")}</button>
          <button type="button" className="task-cat__x" onClick={() => { setAdding(false); setName(""); setError(""); }} aria-label={t("common.cancel")}>×</button>
        </form>
      ) : (
        <button type="button" className="task-cat task-cat--add" onClick={() => setAdding(true)}>{t("tasks.addCategory")}</button>
      )}
      {error && <span className="studio-error task-cats__error" role="alert">{error}</span>}
    </div>
  );
}
