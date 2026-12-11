import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { trackStep } from "../analytics";
import { api } from "../api/client";
import type { Category, Product } from "../api/types";
import { ProductModal } from "../components/ProductModal";
import { useSite } from "../store/site";

/**
 * Shop: categories, products, a product window with 3D and colors, the cart.
 * Products, categories and colors are managed in the team panel (/studio → Products).
 * The address keeps the state: /shop?category=desk&product=12 can be shared.
 */
export function ShopPage() {
  const { t, i18n } = useTranslation();
  const { formatPrice } = useSite();
  const [params, setParams] = useSearchParams();
  const category = params.get("category");
  const productId = Number(params.get("product")) || null;
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState<Product | null>(null);

  useEffect(() => { trackStep("shop"); }, []);

  useEffect(() => {
    const controller = new AbortController();
    api.categories(controller.signal).then(setCategories).catch(() => undefined);
    return () => controller.abort();
  }, [i18n.language]);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    api.products(category, controller.signal).then(setProducts).catch((failure) => {
      if (failure?.name !== "AbortError") setFailed(true);
    });
    return () => controller.abort();
  }, [category, i18n.language]);

  // A product from the address: from the list, or on its own (a shared link to another category).
  useEffect(() => {
    if (!productId) { setOpened(null); return; }
    const known = products?.find((item) => item.id === productId);
    if (known) { setOpened(known); return; }
    const controller = new AbortController();
    api.product(productId, controller.signal).then(setOpened).catch(() => undefined);
    return () => controller.abort();
  }, [productId, products]);

  const go = useCallback((next: { category?: string | null; product?: number | null }) => {
    const value = new URLSearchParams(params);
    for (const [key, item] of Object.entries(next)) {
      if (item) value.set(key, String(item));
      else value.delete(key);
    }
    setParams(value, { replace: "product" in next && !next.product });
  }, [params, setParams]);

  const close = useCallback(() => go({ product: null }), [go]);
  const skeletons = useMemo(() => Array.from({ length: 6 }, (_, index) => index), []);

  return (
    <section className="section">
      <div className="wrap">
        <h1>{t("shop.title")}</h1>
        {categories.length > 0 && (
          <div className="chips" role="group" aria-label={t("shop.categories")}>
            <button type="button" className={`chip${!category ? " is-active" : ""}`} aria-pressed={!category} onClick={() => go({ category: null })}>{t("shop.all")}</button>
            {categories.map((item) => (
              <button key={item.slug} type="button" className={`chip${category === item.slug ? " is-active" : ""}`} aria-pressed={category === item.slug} onClick={() => go({ category: item.slug })}>
                {item.name}
              </button>
            ))}
          </div>
        )}

        {failed && <p className="notice notice--error">{t("shop.loadFailed")}</p>}
        {products?.length === 0 && <p className="muted">{t("shop.empty")}</p>}

        <div className="products">
          {products === null && !failed && skeletons.map((index) => <div key={index} className="product product--skeleton" />)}
          {products?.map((product) => (
            <button key={product.id} type="button" className="product" onClick={() => go({ product: product.id })}>
              <span className="product__photo">
                {product.image && <img src={product.image} alt={product.image_alt || product.title} loading="lazy" />}
                {product.badge && <span className="badge">{product.badge}</span>}
                {product.parts.length > 0 && <span className="badge badge--3d">3D</span>}
              </span>
              <span className="product__body">
                {product.subtitle && <span className="eyebrow">{product.subtitle}</span>}
                <b>{product.title}</b>
                <span className="price">{product.price === null ? t("shop.onRequest") : formatPrice(product.price)}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      {opened && <ProductModal key={opened.id} product={opened} onClose={close} />}
    </section>
  );
}
