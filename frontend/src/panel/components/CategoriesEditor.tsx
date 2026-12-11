import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { PanelLocked, panelApi, type PanelCategory } from "../api";
import { LanguageTabs, TranslationMark, useContentLanguages } from "./translations";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A slug from a name: latin letters, digits and hyphens. Other alphabets give an empty slug to fill in by hand. */
function slugify(text: string) {
  return text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
}

/** Shop categories: name, address in the link (slug), order and translations of the name. */
export function CategoriesEditor({ categories, counts, onChange, onClose, onLocked }: {
  categories: PanelCategory[];
  /** Products in each category, by slug: a category with products cannot be deleted. */
  counts: Record<string, number>;
  onChange: (categories: PanelCategory[]) => void;
  onClose: () => void;
  onLocked: () => void;
}) {
  const { t } = useTranslation("panel");
  const languages = useContentLanguages();
  const [language, setLanguage] = useState("");
  const [draft, setDraft] = useState({ name: "", slug: "" });
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const translating = Boolean(languages && language && language !== languages.default);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function fail(failure: unknown) {
    if (failure instanceof PanelLocked) return onLocked();
    if (failure instanceof ApiError && failure.status === 400) setError(Object.values(failure.fields).flat().join(" "));
    else setError(t("common.saveFailed"));
  }

  async function update(category: PanelCategory, data: Parameters<typeof panelApi.updateCategory>[1]) {
    if (data.slug !== undefined && (data.slug === category.slug || !SLUG.test(data.slug))) {
      if (data.slug !== category.slug) setError(t("categories.badSlug"));
      return;
    }
    if (data.name !== undefined && data.name === category.name) return;
    try {
      const saved = await panelApi.updateCategory(category.id, data);
      onChange(categories.map((item) => (item.id === category.id ? saved : item)));
      setError("");
    } catch (failure) {
      fail(failure);
    }
  }

  async function remove(category: PanelCategory) {
    if (counts[category.slug]) return setError(t("categories.notEmpty", { count: counts[category.slug] }));
    if (!window.confirm(t("categories.confirmDelete", { name: category.name }))) return;
    try {
      await panelApi.deleteCategory(category.id);
      onChange(categories.filter((item) => item.id !== category.id));
    } catch (failure) {
      fail(failure);
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    const name = draft.name.trim();
    const slug = draft.slug.trim();
    if (!name) return setError(t("categories.needName"));
    if (!SLUG.test(slug)) return setError(t("categories.badSlug"));
    setBusy(true);
    try {
      const category = await panelApi.createCategory({ name, slug });
      onChange([...categories, category]);
      setDraft({ name: "", slug: "" });
      setSlugTouched(false);
      setError("");
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal studio-editor" role="dialog" aria-modal="true" aria-label={t("categories.title")}>
      <div className="modal__backdrop" onClick={onClose} />
      <div className="studio-editor__panel colors-editor">
        <header className="studio-editor__head">
          <div>
            <span className="studio-head__kicker">{t("tabs.products")}</span>
            <h2 className="studio-editor__title">{t("categories.title")}</h2>
            <p className="studio-hint">{t("categories.hint")}</p>
          </div>
          <button type="button" className="studio-editor__close" onClick={onClose} aria-label={t("common.close")}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div className="colors-editor__body">
          <LanguageTabs languages={languages} value={language || languages?.default || ""} onChange={setLanguage} />
          <ul className="colors-editor__list">
            {categories.map((category) => {
              const translated = translating ? category.translations?.[language]?.name : undefined;
              return (
                <li key={category.id} className="colors-editor__row categories-editor__row">
                  {translating ? (
                    <span className="colors-editor__translated">
                      <input
                        type="text" key={`${language}-${translated?.text ?? ""}`} defaultValue={translated?.text ?? ""} maxLength={60}
                        aria-label={`${t("categories.name")} · ${language.toUpperCase()}`} placeholder={t("translations.placeholder", { text: category.name })}
                        onBlur={(event) => event.target.value.trim() !== (translated?.text ?? "") && update(category, { translations: { [language]: { name: event.target.value.trim() } } })}
                      />
                      <TranslationMark manual={Boolean(translated?.manual)} empty={!translated?.text} />
                    </span>
                  ) : (
                    <input type="text" defaultValue={category.name} key={category.name} maxLength={60} aria-label={t("categories.name")} onBlur={(event) => event.target.value.trim() && update(category, { name: event.target.value.trim() })} />
                  )}
                  <input type="text" className="categories-editor__slug" defaultValue={category.slug} key={category.slug} maxLength={50} aria-label={t("categories.slug")} title={t("categories.slugHint")} onBlur={(event) => update(category, { slug: event.target.value.trim() })} />
                  <span className="categories-editor__count">{t("categories.products", { count: counts[category.slug] ?? 0 })}</span>
                  <button type="button" className="parts3d__remove" onClick={() => remove(category)} aria-label={t("categories.delete", { name: category.name })}>×</button>
                </li>
              );
            })}
          </ul>
          {categories.length === 0 && <p className="studio-hint">{t("categories.empty")}</p>}

          <form className="colors-editor__row colors-editor__new categories-editor__row" onSubmit={add}>
            <input
              type="text" value={draft.name} maxLength={60} placeholder={t("categories.namePlaceholder")} aria-label={t("categories.name")}
              onChange={(event) => setDraft({ name: event.target.value, slug: slugTouched ? draft.slug : slugify(event.target.value) })}
            />
            <input
              type="text" className="categories-editor__slug" value={draft.slug} maxLength={50} placeholder="slug" aria-label={t("categories.slug")} title={t("categories.slugHint")}
              onChange={(event) => { setSlugTouched(true); setDraft({ ...draft, slug: event.target.value.toLowerCase() }); }}
            />
            <button type="submit" className="btn-dark" disabled={busy}>{busy ? t("common.adding") : t("categories.add")}</button>
          </form>
          {translating && <p className="studio-hint">{languages?.autotranslate ? t("translations.hint") : t("translations.hintOff")}</p>}
          {error && <p className="studio-error" role="alert">{error}</p>}
        </div>
      </div>
    </div>
  );
}
