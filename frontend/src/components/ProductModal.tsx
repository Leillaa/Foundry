import { lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { trackStep } from "../analytics";
import { api } from "../api/client";
import type { Product } from "../api/types";
import { ColorPicker, useColorChoice, useShopColors } from "../shop/ColorPicker";
import { useCart } from "../store/cart";
import { useSite } from "../store/site";

// three.js is heavy: it loads only when a product with a 3D model is opened.
const ProductStage = lazy(() => import("../shop/ProductStage"));

/** A product window: photos, the 3D model with color variants, the description and “Add to cart”. */
export function ProductModal({ product, onClose }: { product: Product; onClose: () => void }) {
  const { t } = useTranslation();
  const { formatPrice } = useSite();
  const { add, setCartOpen } = useCart();
  const has3d = product.parts.length > 0;
  const palette = useShopColors(has3d);
  const choice = useColorChoice(product, palette);
  const [view, setView] = useState<"3d" | number>(has3d ? "3d" : 0);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    api.shopEvent("view", product.id);
    trackStep("product", String(product.id));
  }, [product.id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose]);

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={product.title}>
      <div className="modal__backdrop" onClick={onClose} />
      <div className="modal__panel product-modal">
        <button type="button" className="icon-button modal__close" onClick={onClose} aria-label={t("common.close")}>×</button>
        <div className="product-modal__media">
          <div className="product-modal__view">
            {view === "3d" ? (
              <Suspense fallback={<div className="stage3d stage3d--studio" />}>
                <ProductStage parts={product.parts} colors={choice.partColors} />
              </Suspense>
            ) : (
              <img src={product.images[view] ?? product.image} alt={product.image_alt || product.title} />
            )}
          </div>
          {(has3d || product.images.length > 1) && (
            <div className="product-modal__thumbs">
              {has3d && <button type="button" className={`thumb thumb--3d${view === "3d" ? " is-active" : ""}`} onClick={() => setView("3d")}>3D</button>}
              {product.images.map((image, index) => (
                <button key={image} type="button" className={`thumb${view === index ? " is-active" : ""}`} onClick={() => setView(index)} aria-label={t("shop.photo", { n: index + 1 })}>
                  <img src={image} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="product-modal__info">
          {product.subtitle && <span className="eyebrow">{product.subtitle}</span>}
          <h2>{product.title}</h2>
          <p className="price">{product.price === null ? t("shop.onRequest") : formatPrice(product.price)}</p>
          {has3d && <ColorPicker choice={choice} />}
          {product.description && <p className="product-modal__text">{product.description}</p>}
          <button
            type="button" className="button button--wide"
            onClick={() => { add(product, 1, choice.cartColors.length ? choice.cartColors : undefined); setAdded(true); }}
          >
            {t("shop.addToCart")}
          </button>
          {added && (
            <p className="muted small">{t("shop.added")} <button type="button" className="link" onClick={() => { onClose(); setCartOpen(true); }}>{t("shop.goToCart")}</button></p>
          )}
        </div>
      </div>
    </div>
  );
}
