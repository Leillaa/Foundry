import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { trackStep } from "../analytics";
import { api } from "../api/client";
import type { Product } from "../api/types";

/** A chosen color of a product (or of one of its 3D parts). */
export interface CartColor {
  /** Part name; empty: one color for the whole product. */
  part: string;
  /** Names in the main language: they go into the order text the team reads. */
  partOriginal: string;
  color: string;
  colorOriginal: string;
  hex: string;
  colorId: number;
  partId: number | null;
}

export interface CartItem {
  /** A cart line: the product and its colors. One product in different colors is different lines. */
  key: string;
  id: number;
  title: string;
  subtitle: string;
  price: string | null;
  image: string;
  quantity: number;
  colors?: CartColor[];
}

const CART_KEY = "site-cart";
export const MAX_CART_QUANTITY = 99;

function lineKey(id: number, colors?: CartColor[]) {
  return colors?.length ? `${id}:${colors.map((item) => `${item.partId ?? "all"}=${item.colorId}`).join(",")}` : String(id);
}

function readCart(): CartItem[] {
  try {
    const items = JSON.parse(localStorage.getItem(CART_KEY) ?? "[]");
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function writeCart(items: CartItem[]) {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(items));
  } catch {
    // Storage may be off: then the cart lives until the page reloads.
  }
}

function useCartState() {
  const [cart, setCart] = useState<CartItem[]>(readCart);
  const [cartOpen, setCartOpen] = useState(false);

  useEffect(() => writeCart(cart), [cart]);

  // The cart is shared by all tabs of the site.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === CART_KEY) setCart(readCart()); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const add = useCallback((product: Product, quantity = 1, colors?: CartColor[]) => {
    api.shopEvent("cart", product.id, quantity);
    trackStep("cart");
    const key = lineKey(product.id, colors);
    setCart((items) => {
      const existing = items.find((item) => item.key === key);
      if (existing) {
        return items.map((item) => (item.key === key ? { ...item, quantity: Math.min(MAX_CART_QUANTITY, item.quantity + quantity) } : item));
      }
      return [...items, { key, id: product.id, title: product.title, subtitle: product.subtitle, price: product.price, image: product.image, colors, quantity }];
    });
  }, []);

  const setQuantity = useCallback((key: string, quantity: number) => {
    setCart((items) =>
      quantity <= 0
        ? items.filter((item) => item.key !== key)
        : items.map((item) => (item.key === key ? { ...item, quantity: Math.min(MAX_CART_QUANTITY, quantity) } : item)),
    );
  }, []);

  const remove = useCallback((key: string) => setCart((items) => items.filter((item) => item.key !== key)), []);
  const clear = useCallback(() => setCart([]), []);

  const count = cart.reduce((sum, item) => sum + item.quantity, 0);
  // The total counts priced products only; "price on request" ones are flagged separately.
  const total = cart.reduce((sum, item) => sum + (item.price === null ? 0 : Number(item.price) * item.quantity), 0);
  const hasPriceOnRequest = cart.some((item) => item.price === null);

  return useMemo(
    () => ({ cart, count, total, hasPriceOnRequest, add, setQuantity, remove, clear, cartOpen, setCartOpen }),
    [cart, count, total, hasPriceOnRequest, add, setQuantity, remove, clear, cartOpen],
  );
}

type CartState = ReturnType<typeof useCartState>;
const CartContext = createContext<CartState | null>(null);

/** The cart without an account: kept in the browser. */
export function CartProvider({ children }: { children: ReactNode }) {
  const state = useCartState();
  return <CartContext.Provider value={state}>{children}</CartContext.Provider>;
}

export function useCart() {
  const state = useContext(CartContext);
  if (!state) throw new Error("useCart outside CartProvider");
  return state;
}

/** Order text for the team: product, colors (in the main language), quantity. */
export function cartDescription(items: CartItem[]) {
  return items.map((item) => {
    const colors = item.colors?.length
      ? ` (${item.colors.map((color) => (color.partOriginal ? `${color.partOriginal}: ${color.colorOriginal}` : color.colorOriginal)).join(", ")})`
      : "";
    return `${item.title}${colors} × ${item.quantity}`;
  }).join("\n");
}
