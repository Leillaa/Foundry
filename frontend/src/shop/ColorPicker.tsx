import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";
import type { Product, ShopColor } from "../api/types";
import type { CartColor } from "../store/cart";
import "./viewer.css";

let colorsRequest: Promise<ShopColor[]> | null = null;

/** Palette of the 3D viewer: one request per visit, shared by all products. */
export function useShopColors(enabled: boolean) {
  const [colors, setColors] = useState<ShopColor[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    colorsRequest ??= api.shopColors().catch((failure) => {
      colorsRequest = null;
      throw failure;
    });
    let alive = true;
    colorsRequest.then((list) => alive && setColors(list)).catch(() => alive && setColors([]));
    return () => { alive = false; };
  }, [enabled]);
  return colors;
}

export type ColorMode = "single" | "split";

/**
 * Color choice for a product with a 3D model: one color for everything or its own for each part.
 * Parts with their own materials (GLB) are not recolored. Returns the color of every part
 * (for the 3D view, in the order of product.parts) and the lines for the cart.
 */
export function useColorChoice(product: Product, palette: ShopColor[] | null) {
  const paintable = useMemo(() => product.parts.filter((part) => !part.keep_materials), [product.parts]);
  const allowed = useMemo(() => {
    if (!palette) return [];
    return product.colors.length ? palette.filter((color) => product.colors.includes(color.id)) : palette;
  }, [palette, product.colors]);
  const [mode, setMode] = useState<ColorMode>(paintable.length > 1 ? "split" : "single");
  const [chosen, setChosen] = useState<Record<number, number>>({});

  // Until the buyer chooses: the part's default color if it is allowed, otherwise the first one.
  const colorOf = (partId: number, defaultId: number | null) => {
    const id = chosen[partId] ?? defaultId;
    return allowed.find((color) => color.id === id) ?? allowed[0];
  };
  const first = paintable[0];
  const partColors = product.parts.map((part) => {
    if (part.keep_materials || !first) return undefined;
    return mode === "single" ? colorOf(first.id, first.default_color) : colorOf(part.id, part.default_color);
  });
  const paintableColors = paintable.map((part) => partColors[product.parts.indexOf(part)]!);

  function choose(partId: number | null, colorId: number) {
    if (partId === null) setChosen(Object.fromEntries(paintable.map((part) => [part.id, colorId])));
    else setChosen((current) => ({ ...current, [partId]: colorId }));
  }

  function switchMode(next: ColorMode) {
    // "One color": the whole product takes the color of the first part.
    if (next === "single" && paintableColors[0]) choose(null, paintableColors[0].id);
    setMode(next);
  }

  const cartColors: CartColor[] = allowed.length === 0 || paintable.length === 0 ? [] : mode === "single" || paintable.length === 1
    ? [{ part: "", partOriginal: "", partId: null, color: paintableColors[0].name, colorOriginal: paintableColors[0].name_original, hex: paintableColors[0].hex, colorId: paintableColors[0].id }]
    : paintable.map((part, index) => ({
        part: part.name, partOriginal: part.name_original, partId: part.id,
        color: paintableColors[index].name, colorOriginal: paintableColors[index].name_original, hex: paintableColors[index].hex, colorId: paintableColors[index].id,
      }));

  return { allowed, paintable, mode, switchMode, partColors, paintableColors, choose, cartColors };
}

type Choice = ReturnType<typeof useColorChoice>;

function Swatches({ colors, value, onChange, label }: { colors: ShopColor[]; value: ShopColor | undefined; onChange: (id: number) => void; label: string }) {
  return (
    <div className="cswatches" role="radiogroup" aria-label={label}>
      {colors.map((color) => (
        <button
          key={color.id}
          type="button"
          role="radio"
          aria-checked={value?.id === color.id}
          className={`cswatch cswatch--${color.finish}${value?.id === color.id ? " is-active" : ""}`}
          style={{ "--swatch": color.hex } as React.CSSProperties}
          title={color.name}
          aria-label={color.name}
          onClick={() => onChange(color.id)}
        />
      ))}
    </div>
  );
}

/** The "Color" block of a product: variants the buyer sees right away in 3D. */
export function ColorPicker({ choice }: { choice: Choice }) {
  const { t } = useTranslation();
  const { allowed, paintable, mode, switchMode, paintableColors, choose } = choice;
  if (allowed.length === 0 || paintable.length === 0) return null;
  const split = mode === "split" && paintable.length > 1;

  return (
    <div className="colorpick">
      <div className="colorpick__head">
        <span className="colorpick__title">{t("viewer.colorTitle")}</span>
        {paintable.length > 1 && (
          <div className="colorpick__mode" role="group" aria-label={t("viewer.colorTitle")}>
            {(["single", "split"] as const).map((item) => (
              <button key={item} type="button" className={mode === item ? "is-active" : ""} aria-pressed={mode === item} onClick={() => switchMode(item)}>
                {t(`viewer.mode.${item}`)}
              </button>
            ))}
          </div>
        )}
      </div>
      {split ? paintable.map((part, index) => (
        <div key={part.id} className="colorpick__row">
          <span className="colorpick__label">{part.name} <b>{paintableColors[index]?.name}</b></span>
          <Swatches colors={allowed} value={paintableColors[index]} onChange={(id) => choose(part.id, id)} label={part.name} />
        </div>
      )) : (
        <div className="colorpick__row">
          <span className="colorpick__label">{paintable.length > 1 ? t("viewer.wholeItem") : t("viewer.color")} <b>{paintableColors[0]?.name}</b></span>
          <Swatches colors={allowed} value={paintableColors[0]} onChange={(id) => choose(null, id)} label={t("viewer.colorTitle")} />
        </div>
      )}
    </div>
  );
}
