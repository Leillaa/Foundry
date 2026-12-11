import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { PanelLocked, panelApi, type IdeaStatus, type PanelIdea, type TaskFile } from "../api";
import { fileSize, when } from "./taskUtils";

type Filter = "all" | IdeaStatus;
const FILTERS: Filter[] = ["all", "idea", "done"];
const STATUSES: IdeaStatus[] = ["idea", "done"];
const MAX_FILE_MB = 200;
const PHOTO_ACCEPT = ".jpg,.jpeg,.png,.webp,.gif";
const FILE_ACCEPT = "";

/**
 * Ideas: the team's drafts (products, features, anything). They never reach the site.
 * An idea has photos, files, a description and a mark whether it is done.
 */
export function IdeasTab({ onLocked }: { onLocked: () => void }) {
  const { t } = useTranslation("panel");
  const [ideas, setIdeas] = useState<PanelIdea[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<number | "new" | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    panelApi.ideas().then(setIdeas).catch((failure) => (failure instanceof PanelLocked ? onLocked() : setFailed(true)));
  }, [onLocked]);
  useEffect(load, [load]);

  const visible = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (ideas ?? []).filter((idea) => (filter === "all" || idea.status === filter)
      && (!words || `${idea.title} ${idea.description}`.toLowerCase().includes(words)));
  }, [ideas, filter, query]);

  function changed(idea: PanelIdea) {
    setIdeas((list) => {
      const current = list ?? [];
      return current.some((item) => item.id === idea.id) ? current.map((item) => (item.id === idea.id ? idea : item)) : [idea, ...current];
    });
  }

  const count = (value: Filter) => (ideas ?? []).filter((idea) => value === "all" || idea.status === value).length;

  return (
    <section className="sp-wrap studio-section">
      <div className="studio-toolbar">
        <div className="studio-filters" role="group" aria-label={t("ideas.filter")}>
          {FILTERS.map((item) => (
            <button type="button" key={item} className={`chip${filter === item ? " is-active" : ""}`} onClick={() => setFilter(item)} aria-pressed={filter === item}>
              {t(`ideas.filters.${item}`)} <span className="chip__count">{count(item)}</span>
            </button>
          ))}
        </div>
        <div className="studio-toolbar__tools">
          <label className="search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
            <input type="search" placeholder={t("ideas.searchPlaceholder")} aria-label={t("ideas.search")} value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <button type="button" className="btn-dark tasks-new" onClick={() => setOpen("new")}>{t("ideas.new")}</button>
        </div>
      </div>
      <p className="studio-hint ideas-hint">{t("ideas.hint")}</p>

      {failed && <p className="studio-error" role="alert">{t("ideas.loadFailed")} <button type="button" className="link-btn" onClick={load}>{t("common.retry")}</button></p>}
      {ideas === null && !failed && <div className="studio-empty"><span className="spinner" /></div>}
      {ideas && visible.length === 0 && (
        <div className="studio-empty ideas-empty">
          {ideas.length === 0 ? <>{t("ideas.empty")} <button type="button" className="link-btn" onClick={() => setOpen("new")}>{t("ideas.addFirst")}</button></> : t("common.nothingFound")}
        </div>
      )}

      {visible.length > 0 && (
        <div className="ideas-grid">
          {visible.map((idea) => (
            <button type="button" key={idea.id} className={`idea-card${idea.status === "done" ? " is-done" : ""}`} onClick={() => setOpen(idea.id)}>
              <span className="idea-card__cover">
                {idea.photos[0] ? <img src={idea.photos[0].url} alt="" loading="lazy" /> : <span className="idea-card__blank" aria-hidden="true">
                  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18h6 M10 21h4 M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z" /></svg>
                </span>}
                <span className={`idea-status idea-status--${idea.status}`}>{t(`ideas.statuses.${idea.status}`)}</span>
              </span>
              <span className="idea-card__body">
                <b className="idea-card__title">{idea.title}</b>
                {idea.description && <span className="idea-card__text">{idea.description}</span>}
                <span className="idea-card__meta">
                  {idea.photos.length > 0 && <span>{t("ideas.photosCount", { count: idea.photos.length })}</span>}
                  {idea.files.length > 0 && <span>{t("ideas.filesCount", { count: idea.files.length })}</span>}
                  <span>{idea.created_by_name || "—"} · {when(idea.created_at)}</span>
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {open !== null && (
        <IdeaModal
          key={open}
          ideaId={open === "new" ? null : open}
          onChanged={changed}
          onCreated={(idea) => { changed(idea); setOpen(idea.id); }}
          onDeleted={(id) => { setIdeas((list) => list?.filter((item) => item.id !== id) ?? null); setOpen(null); }}
          onClose={() => setOpen(null)}
          onLocked={onLocked}
        />
      )}
    </section>
  );
}

function IdeaModal({ ideaId, onChanged, onCreated, onDeleted, onClose, onLocked }: {
  ideaId: number | null;
  onChanged: (idea: PanelIdea) => void;
  onCreated: (idea: PanelIdea) => void;
  onDeleted: (id: number) => void;
  onClose: () => void;
  onLocked: () => void;
}) {
  const { t } = useTranslation("panel");
  const [idea, setIdea] = useState<PanelIdea | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [pending, setPending] = useState<File[]>([]);
  const [busy, setBusy] = useState<"" | "save" | "photos" | "files" | "delete">("");
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose]);

  useEffect(() => {
    if (ideaId === null) return;
    panelApi.idea(ideaId).then((item) => { setIdea(item); setTitle(item.title); setDescription(item.description); })
      .catch((failure) => (failure instanceof PanelLocked ? onLocked() : setError(t("ideas.openFailed"))));
  }, [ideaId, onLocked, t]);

  function fail(failure: unknown) {
    if (failure instanceof PanelLocked) return onLocked();
    if (failure instanceof ApiError && failure.status === 400) setError(Object.values(failure.fields).flat().join(" "));
    else setError(t("common.saveFailed"));
  }

  async function run(action: () => Promise<PanelIdea>, what: typeof busy) {
    setError("");
    setBusy(what);
    try {
      const next = await action();
      setIdea(next);
      onChanged(next);
      return next;
    } catch (failure) {
      fail(failure);
      return null;
    } finally {
      setBusy("");
    }
  }

  function tooBig(files: File[]) {
    const big = files.find((file) => file.size > MAX_FILE_MB * 1024 * 1024);
    if (big) setError(t("task.fileTooBig", { name: big.name, size: MAX_FILE_MB }));
    return Boolean(big);
  }

  async function upload(list: FileList | null, what: "photos" | "files") {
    const files = Array.from(list ?? []);
    if (!files.length || tooBig(files)) return;
    if (!idea) { setPending((current) => [...current, ...files]); return; }
    await run(() => panelApi.addIdeaFiles(idea.id, files), what);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) { setError(t("ideas.needTitle")); return; }
    setError("");
    setBusy("save");
    try {
      let created = await panelApi.createIdea({ title: title.trim(), description: description.trim() });
      if (pending.length) {
        try {
          created = await panelApi.addIdeaFiles(created.id, pending);
        } catch (failure) {
          // The idea is already created: open it and say honestly what happened to the files
          onCreated(created);
          fail(failure);
          return;
        }
      }
      onCreated(created);
    } catch (failure) {
      fail(failure);
      setBusy("");
    }
  }

  async function remove() {
    if (!idea || !window.confirm(t("ideas.confirmDelete", { title: idea.title }))) return;
    setBusy("delete");
    try {
      await panelApi.deleteIdea(idea.id);
      onDeleted(idea.id);
    } catch (failure) {
      fail(failure);
      setBusy("");
    }
  }

  const isNew = ideaId === null;
  const photos = idea?.photos ?? [];
  const files = idea?.files ?? [];
  const pendingPhotos = pending.filter((file) => /\.(jpe?g|png|webp|gif)$/i.test(file.name));
  const pendingFiles = pending.filter((file) => !pendingPhotos.includes(file));
  const textChanged = idea && (title.trim() !== idea.title || description !== idea.description);

  return (
    <div className="modal studio-editor" role="dialog" aria-modal="true" aria-label={idea?.title ?? t("ideas.newTitle")}>
      <div className="modal__backdrop" onClick={onClose} />
      <form className="studio-editor__panel idea-modal" onSubmit={isNew ? create : (event) => { event.preventDefault(); if (textChanged) run(() => panelApi.updateIdea(idea!.id, { title: title.trim(), description }), "save"); }} noValidate>
        <header className="studio-editor__head">
          <div>
            <span className="studio-head__kicker">{isNew ? t("ideas.newTitle") : t("ideas.number", { id: ideaId })}</span>
            {idea && <p className="task-modal__by">{t("ideas.addedBy", { name: idea.created_by_name || "—", date: when(idea.created_at) })}{idea.done_at ? ` · ${t("ideas.doneAt", { date: when(idea.done_at) })}` : ""}</p>}
          </div>
          <button type="button" className="studio-editor__close" onClick={onClose} aria-label={t("common.close")}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        {!isNew && !idea ? (
          <div className="studio-empty">{error ? <p className="studio-error">{error}</p> : <span className="spinner" />}</div>
        ) : (
          <div className="idea-modal__body">
            <label className="studio-field">
              <span>{t("ideas.title")}<i className="req">*</i></span>
              <input type="text" autoFocus={isNew} maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t("ideas.titlePlaceholder")} />
            </label>
            <label className="studio-field">
              <span>{t("ideas.description")}</span>
              <textarea rows={5} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t("ideas.descriptionPlaceholder")} />
            </label>

            {idea && (
              <div className="studio-field">
                <span>{t("task.status")}</span>
                <div className="task-seg idea-seg" role="radiogroup" aria-label={t("ideas.status")}>
                  {STATUSES.map((value) => (
                    <button type="button" role="radio" aria-checked={idea.status === value} key={value} className={`task-seg__btn idea-seg__btn--${value}${idea.status === value ? " is-active" : ""}`}
                      onClick={() => idea.status !== value && run(() => panelApi.updateIdea(idea.id, { status: value }), "save")}>
                      {t(`ideas.statuses.${value}`)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <section className="task-block">
              <h3 className="task-block__title">{t("ideas.photos")} {photos.length + pendingPhotos.length > 0 && <span className="task-block__count">{photos.length + pendingPhotos.length}</span>}</h3>
              <div className="task-files__list">
                {photos.map((file) => <Attachment key={file.id} file={file} onDelete={() => run(() => panelApi.deleteIdeaFile(file.id), "photos")} />)}
                {pendingPhotos.map((file) => <PendingFile key={file.name + file.size} file={file} onDelete={() => setPending((list) => list.filter((item) => item !== file))} />)}
                <AddFiles label={t("ideas.addPhotos")} hint={t("ideas.several")} accept={PHOTO_ACCEPT} busy={busy === "photos"} onPick={(list) => upload(list, "photos")} />
              </div>
            </section>

            <section className="task-block">
              <h3 className="task-block__title">{t("tasks.files")} {files.length + pendingFiles.length > 0 && <span className="task-block__count">{files.length + pendingFiles.length}</span>}</h3>
              <div className="task-files__list">
                {files.map((file) => <Attachment key={file.id} file={file} onDelete={() => run(() => panelApi.deleteIdeaFile(file.id), "files")} />)}
                {pendingFiles.map((file) => <PendingFile key={file.name + file.size} file={file} onDelete={() => setPending((list) => list.filter((item) => item !== file))} />)}
                <AddFiles label={t("ideas.addFiles")} hint={t("ideas.upTo", { size: MAX_FILE_MB })} accept={FILE_ACCEPT} busy={busy === "files"} onPick={(list) => upload(list, "files")} />
              </div>
            </section>

            {error && <p className="studio-error" role="alert">{error}</p>}
          </div>
        )}

        <footer className="studio-editor__foot idea-modal__foot">
          {idea && <button type="button" className="studio-danger" onClick={remove} disabled={busy === "delete"}>{busy === "delete" ? t("product.deleting") : t("ideas.delete")}</button>}
          {isNew ? (
            <button type="submit" className="btn-dark" disabled={busy === "save"}>{busy === "save" ? t("common.saving") : t("ideas.add")}</button>
          ) : (
            <button type="submit" className="btn-dark" disabled={!textChanged || !title.trim() || busy === "save"}>{busy === "save" ? t("common.saving") : textChanged ? t("common.save") : t("common.saved")}</button>
          )}
        </footer>
      </form>
    </div>
  );
}

function Attachment({ file, onDelete }: { file: TaskFile; onDelete: () => void }) {
  const { t } = useTranslation("panel");
  return (
    <div className={`task-file${file.is_image ? " task-file--image" : ""}`}>
      <a href={file.url} target="_blank" rel="noreferrer" download={file.is_image ? undefined : file.original_name} title={`${file.original_name} · ${file.uploaded_by_name}`}>
        {file.is_image ? <img src={file.url} alt="" loading="lazy" /> : <span className="task-file__ext">{file.original_name.split(".").pop()?.toUpperCase().slice(0, 5)}</span>}
        <span className="task-file__name">{file.original_name}</span>
        <span className="task-file__size">{fileSize(file.size)}</span>
      </a>
      <button type="button" className="task-x" onClick={() => window.confirm(t("task.confirmDeleteFile", { name: file.original_name })) && onDelete()} aria-label={t("task.deleteFile", { name: file.original_name })}>×</button>
    </div>
  );
}

function PendingFile({ file, onDelete }: { file: File; onDelete: () => void }) {
  const { t } = useTranslation("panel");
  // The object URL is created and revoked in one effect: it lives exactly as long as the preview.
  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div className={`task-file${preview ? " task-file--image" : ""}`}>
      <span className="task-file__pending">
        {preview ? <img src={preview} alt="" /> : <span className="task-file__ext">{file.name.split(".").pop()?.toUpperCase().slice(0, 5)}</span>}
        <span className="task-file__name">{file.name}</span>
        <span className="task-file__size">{t("ideas.uploadOnSave")}</span>
      </span>
      <button type="button" className="task-x" onClick={onDelete} aria-label={t("ideas.remove", { name: file.name })}>×</button>
    </div>
  );
}

function AddFiles({ label, hint, accept, busy, onPick }: { label: string; hint: string; accept: string; busy: boolean; onPick: (list: FileList | null) => void }) {
  const { t } = useTranslation("panel");
  return (
    <label className="task-file task-file--add">
      {busy ? <span className="spinner" /> : <span className="task-file__plus" aria-hidden="true">+</span>}
      <span className="task-file__name">{busy ? t("common.uploading") : label}</span>
      <span className="task-file__size">{hint}</span>
      <input type="file" multiple accept={accept || undefined} className="visually-hidden" disabled={busy} onChange={(event) => { onPick(event.target.files); event.target.value = ""; }} />
    </label>
  );
}
