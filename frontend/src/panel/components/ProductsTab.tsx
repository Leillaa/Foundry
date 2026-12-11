import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelLocked, panelApi, type PanelCategory, type PanelColor, type PanelProduct } from "../api";
import { CategoriesEditor } from "./CategoriesEditor";
import { ColorsEditor } from "./ColorsEditor";
import { useMoney } from "./money";
import { ProductEditor } from "./ProductEditor";

/**
 * Shop products as a showcase: cards like in the shop, hidden products are marked.
 * The "Add product" tile and a click on a card open the editor.
 */
export function ProductsTab({ onLocked }: { onLocked: () => void }) {
  const { t } = useTranslation("panel");
  const money = useMoney();
  const [products, setProducts] = useState<PanelProduct[] | null>(null);
  const [categories, setCategories] = useState<PanelCategory[]>([]);
  const [colors, setColors] = useState<PanelColor[]>([]);
  const [colorsOpen, setColorsOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // null: the editor is closed, "new": a new product, otherwise the product id
  const [editing, setEditing] = useState<number | "new" | null>(null);

  const handle = useCallback((failure: unknown) => {
    if (failure instanceof PanelLocked) onLocked();
    else setFailed(true);
  }, [onLocked]);

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([panelApi.products(), panelApi.categories(), panelApi.colors()])
      .then(([items, cats, palette]) => { setProducts(items); setCategories(cats); setColors(palette); })
      .catch(handle);
  }, [handle]);
  useEffect(load, [load]);

  const visible = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (products ?? []).filter((product) => (!category || product.category === category)
      && (!words || `${product.title} ${product.caption}`.toLowerCase().includes(words)));
  }, [products, category, query]);
  const categoryName = (slug: string) => categories.find((item) => item.slug === slug)?.name ?? slug;

  function saved(product: PanelProduct) {
    setProducts((current) => {
      const list = current ?? [];
      return list.some((item) => item.id === product.id) ? list.map((item) => (item.id === product.id ? product : item)) : [...list, product];
    });
  }

  return (
    <section className="sp-wrap studio-section">
      <div className="studio-toolbar">
        <div className="studio-filters" role="group" aria-label={t("products.category")}>
          <button type="button" className={`chip${!category ? " is-active" : ""}`} onClick={() => setCategory(null)}>
            {t("products.all")} <span className="chip__count">{products?.length ?? 0}</span>
          </button>
          {categories.map((item) => (
            <button type="button" key={item.slug} className={`chip${category === item.slug ? " is-active" : ""}`} onClick={() => setCategory(item.slug)}>
              {item.name} <span className="chip__count">{(products ?? []).filter((product) => product.category === item.slug).length}</span>
            </button>
          ))}
        </div>
        <div className="studio-toolbar__tools">
          <button type="button" className="chip" onClick={() => setCategoriesOpen(true)}>{t("products.categories")}</button>
          <button type="button" className="chip colors-chip" onClick={() => setColorsOpen(true)}>
            <span className="colors-chip__dots" aria-hidden="true">{colors.filter((item) => item.is_active).slice(0, 4).map((item) => <i key={item.id} style={{ background: item.hex }} />)}</span>
            {t("products.colors")} <span className="chip__count">{colors.filter((item) => item.is_active).length}</span>
          </button>
          <label className="search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
            <input type="search" placeholder={t("products.searchPlaceholder")} aria-label={t("products.search")} value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
        </div>
      </div>

      {failed && <p className="studio-error" role="alert">{t("products.loadFailed")} <button type="button" className="link-btn" onClick={load}>{t("common.retry")}</button></p>}
      {products === null && !failed && <div className="studio-empty"><span className="spinner" /></div>}

      {products && (
        <div className="studio-products">
          <button type="button" className="studio-add" onClick={() => (categories.length ? setEditing("new") : setCategoriesOpen(true))}>
            <span className="studio-add__plus" aria-hidden="true">+</span>
            <b>{t("products.add")}</b>
            <span>{categories.length ? t("products.addHint") : t("products.needCategory")}</span>
          </button>
          {visible.map((product) => (
            <button type="button" key={product.id} className={`studio-product${product.is_published ? "" : " is-hidden"}`} onClick={() => setEditing(product.id)}>
              <span className="studio-product__photo">
                <img src={product.image} alt="" loading="lazy" />
                {!product.is_published && <span className="studio-product__flag">{t("products.hidden")}</span>}
                {product.badge && <span className="pcard__badge">{product.badge}</span>}
              </span>
              <span className="studio-product__body">
                <span className="studio-product__meta">
                  {categoryName(product.category)}
                  {product.gallery.length > 0 && ` · ${t("products.photos", { count: product.gallery.length + 1 })}`}
                  {product.parts.length > 0 && " · 3D"}
                </span>
                <span className="studio-product__title">{product.title}</span>
                <span className="studio-product__row">
                  <span className="studio-product__price">{product.price ? money(Number(product.price)) : t("products.onRequest")}</span>
                  <span className="studio-product__edit">{t("common.edit")}</span>
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {editing !== null && (
        <ProductEditor
          product={editing === "new" ? null : products?.find((item) => item.id === editing) ?? null}
          categories={categories}
          colors={colors}
          defaultCategory={category ?? categories[0]?.slug ?? ""}
          nextOrder={Math.max(-1, ...(products ?? []).map((item) => item.order)) + 1}
          onSaved={saved}
          onDeleted={(id) => setProducts((current) => current?.filter((item) => item.id !== id) ?? null)}
          onClose={() => setEditing(null)}
          onLocked={onLocked}
        />
      )}
      {colorsOpen && <ColorsEditor colors={colors} onChange={setColors} onClose={() => setColorsOpen(false)} onLocked={onLocked} />}
      {categoriesOpen && (
        <CategoriesEditor
          categories={categories}
          counts={Object.fromEntries(categories.map((item) => [item.slug, (products ?? []).filter((product) => product.category === item.slug).length]))}
          onChange={setCategories}
          onClose={() => setCategoriesOpen(false)}
          onLocked={onLocked}
        />
      )}
    </section>
  );
}
