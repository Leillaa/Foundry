import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import type { ProductPart, ShopColor } from "../../api/types";
import { PanelLocked, panelApi, type PanelColor, type PanelPart, type PanelProduct } from "../api";
import { fileSize } from "./taskUtils";
import { TranslationMark } from "./translations";

const ProductStage = lazy(() => import("../../shop/ProductStage"));
const MODEL_EXTENSIONS = [".stl", ".3mf", ".obj", ".glb"];
const MAX_MODEL_MB = 40;

function asShopColor(color: PanelColor): ShopColor {
  return { id: color.id, name: color.name, name_original: color.name, hex: color.hex, finish: color.finish };
}

/**
 * The 3D viewer of a product: parts (one file each), the default color, which colors the buyer
 * chooses from, and a preview as in the shop. A GLB part can keep its own materials (textures):
 * then it is shown as is and is not recolored.
 */
export function ProductParts({ product, colors, language, onChange, onLocked }: {
  product: PanelProduct;
  colors: PanelColor[];
  /** A translation language chosen in the editor: part names are edited in it. null: the original. */
  language: string | null;
  onChange: (product: PanelProduct) => void;
  onLocked: () => void;
}) {
  const { t } = useTranslation("panel");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const parts = product.parts;
  const active = colors.filter((color) => color.is_active);
  const allowed = product.colors.length ? active.filter((color) => product.colors.includes(color.id)) : active;

  function fail(failure: unknown) {
    if (failure instanceof PanelLocked) return onLocked();
    if (failure instanceof ApiError && failure.status === 400) setError(Object.values(failure.fields).flat().join(" "));
    else setError(t("common.saveFailed"));
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
    if (!MODEL_EXTENSIONS.includes(extension)) return setError(t("parts.badType"));
    if (file.size > MAX_MODEL_MB * 1024 * 1024) return setError(t("parts.tooBig", { size: MAX_MODEL_MB }));
    const title = name.trim() || file.name.replace(/\.[^.]+$/, "").slice(0, 40);
    setBusy(true);
    setError("");
    try {
      const part = await panelApi.addPart(product.id, {
        model: file, name: title, keep_materials: false,
        default_color: allowed[parts.length % Math.max(allowed.length, 1)]?.id ?? null,
      });
      onChange({ ...product, parts: [...parts, part] });
      setName("");
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  async function update(part: PanelPart, data: Parameters<typeof panelApi.updatePart>[1]) {
    const changed = data.translations !== undefined
      || (Object.keys(data) as (keyof PanelPart)[]).some((key) => data[key as keyof typeof data] !== part[key]);
    if (!changed) return;
    try {
      const next = await panelApi.updatePart(part.id, data);
      onChange({ ...product, parts: parts.map((item) => (item.id === part.id ? next : item)) });
      setError("");
    } catch (failure) {
      fail(failure);
    }
  }

  async function remove(part: PanelPart) {
    if (!window.confirm(t("parts.confirmDelete", { name: part.name }))) return;
    try {
      await panelApi.deletePart(part.id);
      onChange({ ...product, parts: parts.filter((item) => item.id !== part.id) });
    } catch (failure) {
      fail(failure);
    }
  }

  async function toggleColor(id: number) {
    const current = product.colors.length ? product.colors : active.map((color) => color.id);
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    // All colors ticked: an empty list is stored, so new colors appear on the product too.
    const stored = active.every((color) => next.includes(color.id)) ? [] : next;
    if (stored.length === 0 && next.length === 0) return setError(t("parts.keepOne"));
    try {
      onChange(await panelApi.setProductColors(product.id, stored));
      setError("");
    } catch (failure) {
      fail(failure);
    }
  }

  const previewParts: ProductPart[] = parts.map((part) => ({
    id: part.id, name: part.name, name_original: part.name, model: part.model, default_color: part.default_color, keep_materials: part.keep_materials,
  }));
  const previewColors = parts.map((part) => {
    const color = allowed.find((item) => item.id === part.default_color) ?? allowed[0];
    return color && asShopColor(color);
  });

  return (
    <section className="parts3d">
      <div className="parts3d__head">
        <div>
          <span className="studio-label">{t("parts.title")}</span>
          <p className="studio-hint">{t("parts.hint", { size: MAX_MODEL_MB })}</p>
        </div>
        {parts.length > 0 && <button type="button" className="chip" onClick={() => setPreview(!preview)}>{preview ? t("parts.hide3d") : t("parts.show3d")}</button>}
      </div>

      {preview && parts.length > 0 && (
        <div className="parts3d__preview">
          <Suspense fallback={<div className="stage3d stage3d--studio" />}>
            <ProductStage parts={previewParts} colors={previewColors} />
          </Suspense>
        </div>
      )}

      {parts.length > 0 && (
        <ul className="parts3d__list">
          {parts.map((part) => {
            const glb = part.file_name.toLowerCase().endsWith(".glb");
            const translated = language ? part.translations?.[language]?.name : undefined;
            return (
              <li key={part.id} className="parts3d__part">
                {language ? (
                  <label className="studio-field">
                    <span>{t("parts.part")} <em>· {language.toUpperCase()}</em> <TranslationMark manual={Boolean(translated?.manual)} empty={!translated?.text} /></span>
                    <input
                      type="text" key={`${language}-${translated?.text ?? ""}`} defaultValue={translated?.text ?? ""} maxLength={40}
                      placeholder={t("translations.placeholder", { text: part.name })}
                      onBlur={(event) => event.target.value.trim() !== (translated?.text ?? "") && update(part, { translations: { [language]: { name: event.target.value.trim() } } })}
                    />
                  </label>
                ) : (
                  <label className="studio-field">
                    <span>{t("parts.part")}</span>
                    <input type="text" defaultValue={part.name} maxLength={40} onBlur={(event) => event.target.value.trim() && update(part, { name: event.target.value.trim() })} />
                  </label>
                )}
                <label className="studio-field">
                  <span>{t("parts.defaultColor")}</span>
                  <span className="parts3d__color">
                    <i style={{ background: colors.find((color) => color.id === part.default_color)?.hex ?? "transparent" }} aria-hidden="true" />
                    <select value={part.default_color ?? ""} disabled={part.keep_materials} onChange={(event) => update(part, { default_color: event.target.value ? Number(event.target.value) : null })}>
                      <option value="">{t("parts.firstAvailable")}</option>
                      {allowed.map((color) => <option key={color.id} value={color.id}>{color.name}</option>)}
                    </select>
                  </span>
                </label>
                <span className="parts3d__file" title={part.file_name}>
                  <a href={part.model} download>{part.file_name.split(".").pop()?.toUpperCase()}</a>
                  {part.size !== null && <em>{fileSize(part.size)}</em>}
                </span>
                <button type="button" className="parts3d__remove" onClick={() => remove(part)} aria-label={t("parts.deletePart", { name: part.name })}>×</button>
                {glb && (
                  <label className="parts3d__keep">
                    <input type="checkbox" checked={part.keep_materials} onChange={(event) => update(part, { keep_materials: event.target.checked })} />
                    <span>{t("parts.keepMaterials")}</span>
                  </label>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="parts3d__add">
        <label className="studio-field">
          <span>{t("parts.newName")}</span>
          <input type="text" value={name} maxLength={40} placeholder={parts.length ? t("parts.namePlaceholderNext") : t("parts.namePlaceholder")} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className={`btn-dark parts3d__upload${busy ? " is-busy" : ""}`}>
          {busy ? t("common.uploading") : t("parts.upload")}
          <input type="file" accept={MODEL_EXTENSIONS.join(",")} className="visually-hidden" disabled={busy} onChange={(event) => { upload(event.target.files?.[0]); event.target.value = ""; }} />
        </label>
      </div>

      {parts.some((part) => !part.keep_materials) && (
        <div className="parts3d__colors">
          <span className="studio-field"><span>{t("parts.buyerColors")} {product.colors.length === 0 && <em>· {t("parts.allNow")}</em>}</span></span>
          <div className="parts3d__swatches">
            {active.map((color) => {
              const on = product.colors.length === 0 || product.colors.includes(color.id);
              return (
                <button key={color.id} type="button" className={`parts3d__swatch${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => toggleColor(color.id)}>
                  <i style={{ background: color.hex }} aria-hidden="true" />{color.name}
                </button>
              );
            })}
          </div>
          {active.length === 0 && <p className="studio-hint">{t("parts.noColors")}</p>}
        </div>
      )}

      {error && <p className="studio-error" role="alert">{error}</p>}
    </section>
  );
}
