import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import type { ColorFinish } from "../../api/types";
import { PanelLocked, panelApi, type PanelColor } from "../api";
import { LanguageTabs, TranslationMark, useContentLanguages } from "./translations";

const FINISHES: ColorFinish[] = ["matte", "gloss", "silk", "metal", "clear"];
const HEX = /^#[0-9A-Fa-f]{6}$/;

/** The palette of the 3D viewer: colors buyers choose for the parts of a product. */
export function ColorsEditor({ colors, onChange, onClose, onLocked }: {
  colors: PanelColor[];
  onChange: (colors: PanelColor[]) => void;
  onClose: () => void;
  onLocked: () => void;
}) {
  const { t } = useTranslation("panel");
  const languages = useContentLanguages();
  const [language, setLanguage] = useState("");
  const [draft, setDraft] = useState({ name: "", hex: "#3B82F6", finish: "matte" as ColorFinish });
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

  async function update(color: PanelColor, data: Parameters<typeof panelApi.updateColor>[1]) {
    const changed = data.translations !== undefined
      || (Object.keys(data) as (keyof PanelColor)[]).some((key) => data[key as keyof typeof data] !== color[key]);
    if (!changed) return;
    if (data.hex !== undefined && !HEX.test(data.hex)) return setError(t("colors.badHex"));
    // Shown at once, the server confirms.
    const { translations: _ignored, ...plain } = data;
    onChange(colors.map((item) => (item.id === color.id ? { ...item, ...plain } : item)));
    try {
      const saved = await panelApi.updateColor(color.id, data);
      onChange(colors.map((item) => (item.id === color.id ? saved : item)));
      setError("");
    } catch (failure) {
      onChange(colors);
      fail(failure);
    }
  }

  async function remove(color: PanelColor) {
    if (!window.confirm(t("colors.confirmDelete", { name: color.name }))) return;
    try {
      await panelApi.deleteColor(color.id);
      onChange(colors.filter((item) => item.id !== color.id));
    } catch (failure) {
      fail(failure);
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!draft.name.trim()) return setError(t("colors.needName"));
    if (!HEX.test(draft.hex)) return setError(t("colors.badHex"));
    setBusy(true);
    try {
      const color = await panelApi.createColor({ ...draft, name: draft.name.trim(), is_active: true });
      onChange([...colors, color]);
      setDraft({ ...draft, name: "" });
      setError("");
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal studio-editor" role="dialog" aria-modal="true" aria-label={t("colors.title")}>
      <div className="modal__backdrop" onClick={onClose} />
      <div className="studio-editor__panel colors-editor">
        <header className="studio-editor__head">
          <div>
            <span className="studio-head__kicker">{t("tabs.products")}</span>
            <h2 className="studio-editor__title">{t("colors.title")}</h2>
            <p className="studio-hint">{t("colors.hint")}</p>
          </div>
          <button type="button" className="studio-editor__close" onClick={onClose} aria-label={t("common.close")}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div className="colors-editor__body">
          <LanguageTabs languages={languages} value={language || languages?.default || ""} onChange={setLanguage} />
          <ul className="colors-editor__list">
            {colors.map((color) => {
              const translated = translating ? color.translations?.[language]?.name : undefined;
              return (
                <li key={color.id} className={`colors-editor__row${color.is_active ? "" : " is-off"}`}>
                  <label className="colors-editor__pick" style={{ background: color.hex }} title={t("colors.pick")}>
                    <input type="color" value={color.hex.toLowerCase()} className="visually-hidden" onChange={(event) => update(color, { hex: event.target.value.toUpperCase() })} />
                  </label>
                  <input type="text" className="colors-editor__hex" defaultValue={color.hex} key={color.hex} maxLength={7} aria-label={t("colors.hex")} onBlur={(event) => update(color, { hex: event.target.value.trim().toUpperCase() })} />
                  {translating ? (
                    <span className="colors-editor__translated">
                      <input
                        type="text" key={`${language}-${translated?.text ?? ""}`} defaultValue={translated?.text ?? ""} maxLength={40}
                        aria-label={`${t("colors.name")} · ${language.toUpperCase()}`} placeholder={t("translations.placeholder", { text: color.name })}
                        onBlur={(event) => event.target.value.trim() !== (translated?.text ?? "") && update(color, { translations: { [language]: { name: event.target.value.trim() } } })}
                      />
                      <TranslationMark manual={Boolean(translated?.manual)} empty={!translated?.text} />
                    </span>
                  ) : (
                    <input type="text" defaultValue={color.name} key={color.name} maxLength={40} aria-label={t("colors.name")} onBlur={(event) => event.target.value.trim() && update(color, { name: event.target.value.trim() })} />
                  )}
                  <select value={color.finish} aria-label={t("colors.finish")} onChange={(event) => update(color, { finish: event.target.value as ColorFinish })}>
                    {FINISHES.map((item) => <option key={item} value={item}>{t(`colors.finishes.${item}`)}</option>)}
                  </select>
                  <label className="colors-editor__active">
                    <input type="checkbox" checked={color.is_active} onChange={(event) => update(color, { is_active: event.target.checked })} /> {t("colors.active")}
                  </label>
                  <button type="button" className="parts3d__remove" onClick={() => remove(color)} aria-label={t("colors.delete", { name: color.name })}>×</button>
                </li>
              );
            })}
          </ul>
          {colors.length === 0 && <p className="studio-hint">{t("colors.empty")}</p>}

          <form className="colors-editor__row colors-editor__new" onSubmit={add}>
            <label className="colors-editor__pick" style={{ background: HEX.test(draft.hex) ? draft.hex : "transparent" }} title={t("colors.pick")}>
              <input type="color" value={HEX.test(draft.hex) ? draft.hex.toLowerCase() : "#000000"} className="visually-hidden" onChange={(event) => setDraft({ ...draft, hex: event.target.value.toUpperCase() })} />
            </label>
            <input type="text" className="colors-editor__hex" value={draft.hex} maxLength={7} aria-label={t("colors.hex")} onChange={(event) => setDraft({ ...draft, hex: event.target.value })} />
            <input type="text" value={draft.name} maxLength={40} placeholder={t("colors.namePlaceholder")} aria-label={t("colors.name")} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            <select value={draft.finish} aria-label={t("colors.finish")} onChange={(event) => setDraft({ ...draft, finish: event.target.value as ColorFinish })}>
              {FINISHES.map((item) => <option key={item} value={item}>{t(`colors.finishes.${item}`)}</option>)}
            </select>
            <button type="submit" className="btn-dark" disabled={busy}>{busy ? t("common.adding") : t("colors.add")}</button>
          </form>
          {translating && <p className="studio-hint">{languages?.autotranslate ? t("translations.hint") : t("translations.hintOff")}</p>}
          {error && <p className="studio-error" role="alert">{error}</p>}
        </div>
      </div>
    </div>
  );
}
