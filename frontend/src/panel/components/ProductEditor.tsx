import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { useSite } from "../../store/site";
import { PanelLocked, panelApi, type PanelCategory, type PanelColor, type PanelProduct } from "../api";
import { ProductParts } from "./ProductParts";
import { LanguageTabs, TranslationMark, useContentLanguages, useTranslationDraft } from "./translations";

const TEXT_FIELDS = ["title", "caption", "description", "badge", "image_alt"] as const;
type TextField = (typeof TEXT_FIELDS)[number];
type Draft = Record<TextField, string> & { category: string; price: string; order: string; is_published: boolean };

function draftOf(product: PanelProduct | null, category: string, nextOrder = 0): Draft {
  return {
    title: product?.title ?? "",
    caption: product?.caption ?? "",
    description: product?.description ?? "",
    badge: product?.badge ?? "",
    image_alt: product?.image_alt ?? "",
    category: product?.category ?? category,
    price: product?.price ?? "",
    order: String(product?.order ?? nextOrder),
    is_published: product?.is_published ?? true,
  };
}

const MAX_PHOTO_MB = 10;

/**
 * Product window: photos (the main one and extra ones), texts in every site language,
 * category, price, badge, order, "shown in the shop". A new product is saved with its main
 * photo; extra photos and 3D parts can be added right after.
 */
export function ProductEditor({ product, categories, colors, defaultCategory, nextOrder, onSaved, onDeleted, onClose, onLocked }: {
  product: PanelProduct | null;
  categories: PanelCategory[];
  colors: PanelColor[];
  defaultCategory: string;
  /** Order of a new product: after all others, so it goes to the end of the shop. */
  nextOrder: number;
  onSaved: (product: PanelProduct) => void;
  onDeleted: (id: number) => void;
  onClose: () => void;
  onLocked: () => void;
}) {
  const { t } = useTranslation("panel");
  const { settings } = useSite();
  const languages = useContentLanguages();
  const [current, setCurrent] = useState(product);
  const [draft, setDraft] = useState(() => draftOf(product, defaultCategory, nextOrder));
  const translations = useTranslationDraft(current?.translations);
  const [language, setLanguage] = useState<string>("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<"" | "save" | "delete" | "gallery">("");
  const [savedNote, setSavedNote] = useState(false);
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => () => { if (photoUrl) URL.revokeObjectURL(photoUrl); }, [photoUrl]);
  const main = languages?.default ?? "";
  const editing = language || main;
  const translating = Boolean(languages && editing !== main);

  // Esc closes, the page under the window does not scroll
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => { setDraft((d) => ({ ...d, [key]: value })); setSavedNote(false); };

  function fail(failure: unknown) {
    if (failure instanceof PanelLocked) return onLocked();
    if (failure instanceof ApiError && failure.status === 400) {
      setErrors(Object.entries(failure.fields).map(([field, messages]) => `${t(`product.labels.${field}`, { defaultValue: field })}: ${[messages].flat().map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join(" ")}`));
    } else {
      setErrors([t("common.saveFailed")]);
    }
  }

  function checkPhoto(file: File | undefined) {
    if (!file) return null;
    if (!file.type.startsWith("image/")) { setErrors([t("product.needImage")]); return null; }
    if (file.size > MAX_PHOTO_MB * 1024 * 1024) { setErrors([t("product.photoTooBig", { size: MAX_PHOTO_MB })]); return null; }
    setErrors([]);
    return file;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const problems = [
      !draft.title.trim() && t("product.needTitle"),
      !current && !photo && t("product.needPhoto"),
      draft.price.trim() && !/^\d+([.,]\d{1,2})?$/.test(draft.price.trim()) && t("product.badPrice"),
    ].filter(Boolean) as string[];
    if (problems.length) { setErrors(problems); return; }

    const form = new FormData();
    (Object.keys(draft) as (keyof Draft)[]).forEach((key) => {
      const value = draft[key];
      form.append(key, key === "price" ? String(value).trim().replace(",", ".") : String(value));
    });
    if (photo) form.append("image", photo);
    if (translations.hasChanges) form.append("translations", JSON.stringify(translations.changes));
    setBusy("save");
    setErrors([]);
    try {
      const next = current ? await panelApi.updateProduct(current.id, form) : await panelApi.createProduct(form);
      setCurrent(next);
      setDraft(draftOf(next, defaultCategory));
      translations.reset();
      setPhoto(null);
      onSaved(next);
      setSavedNote(true);
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy("");
    }
  }

  async function remove() {
    if (!current || !window.confirm(t("product.confirmDelete", { title: current.title }))) return;
    setBusy("delete");
    try {
      await panelApi.deleteProduct(current.id);
      onDeleted(current.id);
      onClose();
    } catch (failure) {
      fail(failure);
      setBusy("");
    }
  }

  async function addPhotos(files: FileList | null) {
    if (!current || !files) return;
    setBusy("gallery");
    try {
      let next = current;
      for (const file of Array.from(files)) {
        if (!checkPhoto(file)) continue;
        const added = await panelApi.addPhoto(current.id, file);
        next = { ...next, gallery: [...next.gallery, added] };
      }
      setCurrent(next);
      onSaved(next);
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy("");
    }
  }

  async function removePhoto(photoId: number) {
    if (!current) return;
    try {
      await panelApi.deletePhoto(photoId);
      const next = { ...current, gallery: current.gallery.filter((item) => item.id !== photoId) };
      setCurrent(next);
      onSaved(next);
    } catch (failure) {
      fail(failure);
    }
  }

  /** A text field in the language chosen on the tabs: the original or its translation. */
  const text = (key: TextField, options: { area?: boolean; required?: boolean; hint?: string } = {}) => {
    const label = t(`product.labels.${key}`);
    if (!translating) {
      return (
        <label className="studio-field">
          <span>{label}{options.required && <i className="req">*</i>}</span>
          {options.area
            ? <textarea rows={4} value={draft[key]} onChange={(event) => set(key, event.target.value)} />
            : <input type="text" value={draft[key]} onChange={(event) => set(key, event.target.value)} placeholder={options.hint} />}
        </label>
      );
    }
    const value = translations.value(editing, key);
    const original = draft[key].trim();
    const change = (next: string) => { translations.set(editing, key, next); setSavedNote(false); };
    return (
      <label className="studio-field">
        <span>{label} <em>· {editing.toUpperCase()}</em> {original && <TranslationMark manual={translations.manual(editing, key)} empty={!value} />}</span>
        {options.area
          ? <textarea rows={4} value={value} disabled={!original} onChange={(event) => change(event.target.value)} placeholder={original ? t("translations.placeholder", { text: original.slice(0, 80) }) : ""} />
          : <input type="text" value={value} disabled={!original} onChange={(event) => change(event.target.value)} placeholder={original ? t("translations.placeholder", { text: original.slice(0, 80) }) : ""} />}
      </label>
    );
  };

  return (
    <div className="modal studio-editor" role="dialog" aria-modal="true" aria-label={current ? current.title : t("product.new")}>
      <div className="modal__backdrop" onClick={onClose} />
      <form className="studio-editor__panel" onSubmit={save} noValidate>
        <header className="studio-editor__head">
          <div>
            <span className="studio-head__kicker">{current ? t("product.number", { id: current.id }) : t("product.new")}</span>
            <h2 className="studio-editor__title">{draft.title.trim() || t("product.untitled")}</h2>
          </div>
          <button type="button" className="studio-editor__close" onClick={onClose} aria-label={t("common.close")}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div className="studio-editor__grid">
          <div className="studio-editor__photos">
            <label className="studio-photo">
              {photoUrl || current?.image ? <img src={photoUrl ?? current?.image} alt="" /> : <span className="studio-photo__empty">{t("product.mainPhoto")}</span>}
              <span className="studio-photo__change">{photoUrl || current ? t("product.replacePhoto") : t("product.choosePhoto")}</span>
              <input type="file" accept="image/*" className="visually-hidden" onChange={(event) => { setPhoto(checkPhoto(event.target.files?.[0])); setSavedNote(false); event.target.value = ""; }} />
            </label>
            {photo && <p className="studio-hint">{t("product.photoOnSave")}</p>}

            <span className="studio-label">{t("product.extraPhotos")}</span>
            {current ? (
              <div className="studio-gallery">
                {current.gallery.map((item) => (
                  <span key={item.id} className="studio-gallery__item">
                    <img src={item.image} alt="" />
                    <button type="button" onClick={() => removePhoto(item.id)} aria-label={t("product.deletePhoto")}>×</button>
                  </span>
                ))}
                <label className="studio-gallery__add">
                  {busy === "gallery" ? <span className="spinner" /> : "+"}
                  <input type="file" accept="image/*" multiple className="visually-hidden" onChange={(event) => { addPhotos(event.target.files); event.target.value = ""; }} />
                </label>
              </div>
            ) : <p className="studio-hint">{t("product.afterFirstSave")}</p>}

            <label className="studio-toggle">
              <input type="checkbox" checked={draft.is_published} onChange={(event) => set("is_published", event.target.checked)} />
              <span className="studio-toggle__track" aria-hidden="true" />
              <span>
                <b>{draft.is_published ? t("product.shown") : t("product.hiddenLong")}</b>
                <em>{t("product.hiddenHint")}</em>
              </span>
            </label>
          </div>

          <div className="studio-editor__fields">
            <LanguageTabs languages={languages} value={editing} onChange={setLanguage} />
            {translating && <p className="studio-hint">{languages?.autotranslate ? t("translations.hint") : t("translations.hintOff")}</p>}
            {text("title", { required: true })}
            {!translating && (
              <div className="studio-pair studio-pair--three">
                <label className="studio-field">
                  <span>{t("product.labels.category")}</span>
                  <select value={draft.category} onChange={(event) => set("category", event.target.value)}>
                    {categories.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}
                  </select>
                </label>
                <label className="studio-field">
                  <span>{t("product.labels.price")}{settings?.currency && <em> · {settings.currency}</em>}</span>
                  <input type="text" inputMode="decimal" placeholder={t("product.pricePlaceholder")} value={draft.price} onChange={(event) => set("price", event.target.value)} />
                </label>
                <label className="studio-field">
                  <span title={t("product.orderHint")}>{t("product.labels.order")}</span>
                  <input type="number" min={0} value={draft.order} onChange={(event) => set("order", event.target.value)} />
                </label>
              </div>
            )}
            {text("caption", { hint: t("product.captionHint") })}
            {text("description", { area: true })}
            <div className="studio-pair">
              {text("badge", { hint: t("product.badgeHint") })}
              {text("image_alt", { hint: t("product.altHint") })}
            </div>
          </div>

          {current ? (
            <ProductParts product={current} colors={colors} language={translating ? editing : null} onChange={(next) => { setCurrent(next); onSaved(next); }} onLocked={onLocked} />
          ) : (
            <section className="parts3d">
              <span className="studio-label">{t("parts.title")}</span>
              <p className="studio-hint">{t("parts.afterFirstSave")}</p>
            </section>
          )}
        </div>

        {errors.length > 0 && <ul className="studio-error studio-error--list" role="alert">{errors.map((error) => <li key={error}>{error}</li>)}</ul>}

        <footer className="studio-editor__foot">
          {current && <button type="button" className="studio-danger" onClick={remove} disabled={busy !== ""}>{busy === "delete" ? t("product.deleting") : t("product.delete")}</button>}
          {savedNote && <span className="studio-saved">{t("common.saved")}</span>}
          <button type="button" className="chip" onClick={onClose}>{t("common.close")}</button>
          <button type="submit" className="btn-dark" disabled={busy !== ""}>{busy === "save" ? t("common.saving") : current ? t("common.save") : t("product.addToShop")}</button>
        </footer>
      </form>
    </div>
  );
}
