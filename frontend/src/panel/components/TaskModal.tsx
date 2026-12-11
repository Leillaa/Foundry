import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import {
  PanelLocked, panelApi,
  type PanelTask, type PanelTaskDetail, type TaskCategory, type TaskChanges, type TaskPriority, type TeamMember,
} from "../api";
import { PRIORITIES, TASK_STATUSES, avatarColor, dueLabel, fileSize, initial, isOverdue, when } from "./taskUtils";

export interface TaskDraft { title: string; description: string; lead: number | null }

const MAX_FILE_MB = 200;

/**
 * A task window. New: title, details, priority, assignee and due date.
 * Created: all of it changes at once, plus subtasks, files and a discussion with history.
 */
export function TaskModal({ taskId, draft, team, categories, me, onCreated, onChanged, onDeleted, onClose, onLocked, onOpenLead }: {
  taskId: number | null;
  draft: TaskDraft | null;
  team: TeamMember[];
  categories: TaskCategory[];
  me: number | null;
  onCreated: (task: PanelTask) => void;
  onChanged: (task: PanelTask) => void;
  onDeleted: (id: number) => void;
  onClose: () => void;
  onLocked: () => void;
  onOpenLead: (id: number) => void;
}) {
  const { t } = useTranslation("panel");
  const [task, setTask] = useState<PanelTaskDetail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose]);

  useEffect(() => {
    if (taskId === null) return;
    panelApi.task(taskId).then(setTask).catch((failure) => (failure instanceof PanelLocked ? onLocked() : setError(t("task.openFailed"))));
  }, [taskId, onLocked, t]);

  function fail(failure: unknown) {
    if (failure instanceof PanelLocked) return onLocked();
    if (failure instanceof ApiError && failure.status === 400) setError(Object.values(failure.fields).flat().join(" "));
    else setError(t("common.saveFailed"));
  }

  /** Every action returns the whole task: update the window and the board. */
  async function run(action: () => Promise<PanelTaskDetail>) {
    setError("");
    try {
      const next = await action();
      setTask(next);
      onChanged(next);
      return true;
    } catch (failure) {
      fail(failure);
      return false;
    }
  }

  return (
    <div className="modal studio-editor" role="dialog" aria-modal="true" aria-label={task?.title ?? t("task.new")}>
      <div className="modal__backdrop" onClick={onClose} />
      <div className="studio-editor__panel task-modal">
        <header className="studio-editor__head">
          <div>
            <span className="studio-head__kicker">{taskId === null ? t("task.new") : t("task.number", { id: taskId })}</span>
            {task && <p className="task-modal__by">{t("task.createdBy", { name: task.created_by_name || "—", date: when(task.created_at) })}</p>}
          </div>
          <button type="button" className="studio-editor__close" onClick={onClose} aria-label={t("common.close")}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        {taskId === null
          ? <CreateForm draft={draft} team={team} categories={categories} me={me} onCreated={onCreated} onLocked={onLocked} />
          : task
            ? <Details task={task} team={team} categories={categories} me={me} run={run} error={error} onDeleted={onDeleted} fail={fail} onOpenLead={onOpenLead} />
            : <div className="studio-empty">{error ? <p className="studio-error">{error}</p> : <span className="spinner" />}</div>}
      </div>
    </div>
  );
}

function PrioritySwitch({ value, onChange }: { value: TaskPriority; onChange: (value: TaskPriority) => void }) {
  const { t } = useTranslation("panel");
  return (
    <div className="task-seg" role="radiogroup" aria-label={t("task.priority")}>
      {PRIORITIES.map((item) => (
        <button type="button" role="radio" aria-checked={value === item} key={item} className={`task-seg__btn task-seg__btn--${item}${value === item ? " is-active" : ""}`} onClick={() => onChange(item)}>
          {t(`tasks.priorities.${item}`)}
        </button>
      ))}
    </div>
  );
}

function AssigneeSelect({ value, team, onChange }: { value: number | null; team: TeamMember[]; onChange: (value: number | null) => void }) {
  const { t } = useTranslation("panel");
  return (
    <select value={value ?? ""} onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}>
      <option value="">{t("task.nobody")}</option>
      {team.map((member) => <option key={member.id} value={member.id}>{member.name}{member.me ? ` ${t("task.me")}` : ""}</option>)}
    </select>
  );
}

function CategorySelect({ value, categories, onChange }: { value: number | null; categories: TaskCategory[]; onChange: (value: number | null) => void }) {
  const { t } = useTranslation("panel");
  return (
    <select value={value ?? ""} onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}>
      <option value="">{t("tasks.noCategory")}</option>
      {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
  );
}

function CreateForm({ draft, team, categories, me, onCreated, onLocked }: {
  draft: TaskDraft | null;
  team: TeamMember[];
  categories: TaskCategory[];
  me: number | null;
  onCreated: (task: PanelTask) => void;
  onLocked: () => void;
}) {
  const { t } = useTranslation("panel");
  const [title, setTitle] = useState(draft?.title ?? "");
  const [description, setDescription] = useState(draft?.description ?? "");
  const [priority, setPriority] = useState<TaskPriority>("normal");
  const [assignee, setAssignee] = useState<number | null>(null);
  const [category, setCategory] = useState<number | null>(draft?.lead ? categories.find((item) => item.name.toLowerCase() === t("task.ordersCategory").toLowerCase())?.id ?? null : null);
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) { setError(t("task.needTitle")); return; }
    setBusy(true);
    setError("");
    try {
      onCreated(await panelApi.createTask({
        title: title.trim(), description: description.trim(), priority, assignee, category,
        due_date: due || null, lead: draft?.lead ?? null,
        ...(assignee !== null ? { status: "in_progress" as const } : {}),
      }));
    } catch (failure) {
      if (failure instanceof PanelLocked) onLocked();
      else setError(t("task.createFailed"));
      setBusy(false);
    }
  }

  return (
    <form className="task-create" onSubmit={submit} noValidate>
      <div className="task-create__body">
        <label className="studio-field">
          <span>{t("task.what")}<i className="req">*</i></span>
          <input type="text" autoFocus maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t("task.whatPlaceholder")} />
        </label>
        <label className="studio-field">
          <span>{t("task.details")}</span>
          <textarea rows={4} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t("task.detailsPlaceholder")} />
        </label>
        <div className="studio-field">
          <span>{t("task.priority")}</span>
          <PrioritySwitch value={priority} onChange={setPriority} />
        </div>
        <label className="studio-field">
          <span>{t("task.category")}</span>
          <CategorySelect value={category} categories={categories} onChange={setCategory} />
        </label>
        <div className="studio-pair">
          <label className="studio-field">
            <span>{t("task.assignee")}</span>
            <AssigneeSelect value={assignee} team={team} onChange={setAssignee} />
          </label>
          <label className="studio-field">
            <span>{t("task.due")}</span>
            <input type="date" value={due} onChange={(event) => setDue(event.target.value)} />
          </label>
        </div>
        {me !== null && assignee !== me && <button type="button" className="link-btn task-create__me" onClick={() => setAssignee(me)}>{t("task.takeMyself")}</button>}
        <p className="studio-hint">{t("task.afterCreate")}</p>
        {error && <p className="studio-error" role="alert">{error}</p>}
      </div>
      <footer className="studio-editor__foot">
        <button type="submit" className="btn-dark" disabled={busy}>{busy ? t("task.creating") : t("task.create")}</button>
      </footer>
    </form>
  );
}

function Details({ task, team, categories, me, run, error, onDeleted, fail, onOpenLead }: {
  task: PanelTaskDetail;
  team: TeamMember[];
  categories: TaskCategory[];
  me: number | null;
  run: (action: () => Promise<PanelTaskDetail>) => Promise<boolean>;
  error: string;
  onDeleted: (id: number) => void;
  fail: (failure: unknown) => void;
  onOpenLead: (id: number) => void;
}) {
  const { t } = useTranslation("panel");
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [newItem, setNewItem] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<"" | "files" | "comment" | "delete">("");
  const [dropping, setDropping] = useState(false);
  const feed = useRef<HTMLOListElement>(null);
  const titleBox = useRef<HTMLTextAreaElement>(null);
  const update = (data: TaskChanges) => run(() => panelApi.updateTask(task.id, data));
  const overdue = isOverdue(task);
  const progress = task.items_total ? Math.round((task.items_done / task.items_total) * 100) : 0;

  // The title box grows with its text: field-sizing gives a wrong row height in the grid.
  useLayoutEffect(() => {
    const box = titleBox.current;
    if (!box) return;
    const fit = () => { box.style.height = "auto"; box.style.height = `${box.scrollHeight + 2}px`; };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [title]);

  // The feed scrolls itself to the last message, the window stays in place.
  useEffect(() => { if (feed.current) feed.current.scrollTop = feed.current.scrollHeight; }, [task.comments.length]);

  async function saveTitle() {
    const next = title.trim();
    if (!next) { setTitle(task.title); return; }
    if (next !== task.title) await update({ title: next });
  }

  async function addItem(event: FormEvent) {
    event.preventDefault();
    const text = newItem.trim();
    if (!text) return;
    if (await run(() => panelApi.addItem(task.id, text))) setNewItem("");
  }

  async function upload(list: FileList | File[] | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const big = files.find((file) => file.size > MAX_FILE_MB * 1024 * 1024);
    if (big) { fail(new ApiError(400, { files: [t("task.fileTooBig", { name: big.name, size: MAX_FILE_MB })] })); return; }
    setBusy("files");
    await run(() => panelApi.addFiles(task.id, files));
    setBusy("");
  }

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const text = comment.trim();
    if (!text) return;
    setBusy("comment");
    if (await run(() => panelApi.addComment(task.id, text))) setComment("");
    setBusy("");
  }

  function sendOnCtrlEnter(event: ReactKeyboardEvent) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) send();
  }

  async function remove() {
    if (!window.confirm(t("task.confirmDelete", { title: task.title }))) return;
    setBusy("delete");
    try {
      await panelApi.deleteTask(task.id);
      onDeleted(task.id);
    } catch (failure) {
      fail(failure);
      setBusy("");
    }
  }

  return (
    <div className="task-modal__grid">
      <textarea
        ref={titleBox} className="task-modal__title" rows={1} maxLength={200} value={title} aria-label={t("task.title")}
        onChange={(event) => setTitle(event.target.value.replace(/\n/g, " "))}
        onBlur={saveTitle}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); (event.target as HTMLTextAreaElement).blur(); } }}
      />
      <div className="task-modal__main">
        <section className="task-block">
          <h3 className="task-block__title">{t("task.details")}</h3>
          <textarea className="task-modal__desc" rows={3} value={description} placeholder={t("task.detailsHint")} onChange={(event) => setDescription(event.target.value)} />
          {description !== task.description && (
            <div className="task-block__row">
              <button type="button" className="chip is-active" onClick={() => update({ description })}>{t("common.save")}</button>
              <button type="button" className="chip" onClick={() => setDescription(task.description)}>{t("common.cancel")}</button>
            </div>
          )}
        </section>

        <section className="task-block">
          <h3 className="task-block__title">
            {t("tasks.subtasks")} {task.items_total > 0 && <span className="task-block__count">{t("task.itemsOf", { done: task.items_done, total: task.items_total })}</span>}
          </h3>
          {task.items_total > 0 && <div className="task-progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></div>}
          <ul className="task-items">
            {task.items.map((item) => (
              <li key={item.id} className={item.is_done ? "is-done" : ""}>
                <label>
                  <input type="checkbox" checked={item.is_done} onChange={(event) => run(() => panelApi.updateItem(item.id, { is_done: event.target.checked }))} />
                  <span className="task-items__box" aria-hidden="true" />
                  <span>{item.title}</span>
                </label>
                <button type="button" className="task-x" onClick={() => run(() => panelApi.deleteItem(item.id))} aria-label={t("task.deleteItem", { title: item.title })}>×</button>
              </li>
            ))}
          </ul>
          <form className="task-add" onSubmit={addItem}>
            <input type="text" maxLength={200} value={newItem} onChange={(event) => setNewItem(event.target.value)} placeholder={t("task.addItem")} aria-label={t("task.newItem")} />
          </form>
        </section>

        <section
          className={`task-block task-files${dropping ? " is-over" : ""}`}
          onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDropping(true); } }}
          onDragLeave={() => setDropping(false)}
          onDrop={(event) => { event.preventDefault(); setDropping(false); upload(event.dataTransfer.files); }}
        >
          <h3 className="task-block__title">{t("tasks.files")} {task.files.length > 0 && <span className="task-block__count">{task.files.length}</span>}</h3>
          <div className="task-files__list">
            {task.files.map((file) => (
              <div key={file.id} className={`task-file${file.is_image ? " task-file--image" : ""}`}>
                <a href={file.url} target="_blank" rel="noreferrer" download={file.is_image ? undefined : file.original_name} title={`${file.original_name} · ${file.uploaded_by_name}`}>
                  {file.is_image ? <img src={file.url} alt="" loading="lazy" /> : (
                    <span className="task-file__ext">{file.original_name.split(".").pop()?.toUpperCase().slice(0, 5)}</span>
                  )}
                  <span className="task-file__name">{file.original_name}</span>
                  <span className="task-file__size">{fileSize(file.size)}</span>
                </a>
                <button type="button" className="task-x" onClick={() => window.confirm(t("task.confirmDeleteFile", { name: file.original_name })) && run(() => panelApi.deleteFile(file.id))} aria-label={t("task.deleteFile", { name: file.original_name })}>×</button>
              </div>
            ))}
            <label className="task-file task-file--add">
              {busy === "files" ? <span className="spinner" /> : <span className="task-file__plus" aria-hidden="true">+</span>}
              <span className="task-file__name">{busy === "files" ? t("common.uploading") : t("task.filesAdd")}</span>
              <span className="task-file__size">{t("task.filesDrop")}</span>
              <input type="file" multiple className="visually-hidden" disabled={busy === "files"} onChange={(event) => { upload(event.target.files); event.target.value = ""; }} />
            </label>
          </div>
        </section>

        <section className="task-block">
          <h3 className="task-block__title">{t("task.feed")}</h3>
          <ol className="task-feed" ref={feed}>
            {task.comments.map((item) => item.kind === "event" ? (
              <li key={item.id} className="task-feed__event">
                <b>{item.author_name || "—"}</b> {item.text} <time>{when(item.created_at)}</time>
              </li>
            ) : (
              <li key={item.id} className={`task-feed__comment${item.mine ? " is-mine" : ""}`}>
                <span className="task-avatar task-avatar--sm" style={{ background: avatarColor(item.author) }} aria-hidden="true">{initial(item.author_name)}</span>
                <div className="task-feed__bubble">
                  <div className="task-feed__head">
                    <b>{item.author_name || "—"}</b>
                    <time>{when(item.created_at)}</time>
                    {item.mine && <button type="button" className="link-btn" onClick={() => window.confirm(t("task.confirmDeleteComment")) && run(() => panelApi.deleteComment(item.id))}>{t("task.deleteComment")}</button>}
                  </div>
                  <p>{item.text}</p>
                </div>
              </li>
            ))}
          </ol>
          <form className="task-comment" onSubmit={send}>
            <textarea rows={2} value={comment} onChange={(event) => setComment(event.target.value)} onKeyDown={sendOnCtrlEnter} placeholder={t("task.commentPlaceholder")} aria-label={t("task.comment")} />
            <button type="submit" className="btn-dark" disabled={!comment.trim() || busy === "comment"}>{busy === "comment" ? "…" : t("task.send")}</button>
          </form>
        </section>
        {error && <p className="studio-error" role="alert">{error}</p>}
      </div>

      <aside className="task-modal__side">
        <div className="studio-field">
          <span>{t("task.status")}</span>
          <div className="task-seg task-seg--status" role="radiogroup" aria-label={t("task.status")}>
            {TASK_STATUSES.map((status) => (
              <button type="button" role="radio" aria-checked={task.status === status} key={status} className={`task-seg__btn task-seg__btn--${status}${task.status === status ? " is-active" : ""}`} onClick={() => task.status !== status && update({ status })}>
                {t(`task.statuses.${status}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="studio-field">
          <span>{t("task.priority")}</span>
          <PrioritySwitch value={task.priority} onChange={(priority) => priority !== task.priority && update({ priority })} />
        </div>

        <label className="studio-field">
          <span>{t("task.category")}</span>
          <CategorySelect value={task.category} categories={categories} onChange={(category) => update({ category })} />
        </label>

        <label className="studio-field">
          <span>{t("task.assignee")}</span>
          <div className="task-who">
            <span className="task-avatar" style={{ background: avatarColor(task.assignee) }} aria-hidden="true">{task.assignee ? initial(task.assignee_name) : "?"}</span>
            <AssigneeSelect value={task.assignee} team={team} onChange={(assignee) => update({ assignee })} />
          </div>
        </label>
        {me !== null && task.assignee !== me && task.status !== "done" && (
          <button type="button" className="btn-dark task-take" onClick={() => update({ assignee: me, ...(task.status === "new" ? { status: "in_progress" as const } : {}) })}>{t("tasks.take")}</button>
        )}

        <label className="studio-field">
          <span>{t("task.due")} {task.due_date && <em className={overdue ? "is-late" : ""}>· {overdue ? t("tasks.overdue", { date: dueLabel(task.due_date) }) : dueLabel(task.due_date)}</em>}</span>
          <div className="task-who">
            <input type="date" value={task.due_date ?? ""} onChange={(event) => update({ due_date: event.target.value || null })} />
            {task.due_date && <button type="button" className="task-x task-x--inline" onClick={() => update({ due_date: null })} aria-label={t("task.removeDue")}>×</button>}
          </div>
        </label>

        {task.lead && (
          <div className="studio-field">
            <span>{t("task.order")}</span>
            <button type="button" className="task-lead" onClick={() => onOpenLead(task.lead!)}>
              {task.lead_label}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7 M9 7h8v8" /></svg>
            </button>
          </div>
        )}

        <p className="studio-hint">
          {t("task.updated", { date: when(task.updated_at) })}
          {task.done_at && <><br />{t("task.doneAt", { date: when(task.done_at) })}</>}
        </p>
        <button type="button" className="studio-danger task-delete" onClick={remove} disabled={busy === "delete"}>{busy === "delete" ? t("product.deleting") : t("task.delete")}</button>
      </aside>
    </div>
  );
}
