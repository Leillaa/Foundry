import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { trackStep } from "../analytics";
import { api, errorText } from "../api/client";
import { useAuth } from "../store/auth";
import { cartDescription, MAX_CART_QUANTITY, useCart } from "../store/cart";
import { useSite } from "../store/site";

/**
 * The cart and checkout in one side panel. The order goes to /api/leads/ with the cart lines:
 * the team sees it in the panel (Orders), prices are taken on the server.
 */
export function CartDrawer() {
  const { t } = useTranslation();
  const { formatPrice } = useSite();
  const { account } = useAuth();
  const { cart, count, total, hasPriceOnRequest, setQuantity, remove, clear, cartOpen, setCartOpen } = useCart();
  const [form, setForm] = useState({ name: "", email: "", phone: "", delivery: "pickup" as "pickup" | "delivery", address: "", comment: "", website: "" });
  const [checkout, setCheckout] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<number | null>(null);

  useEffect(() => {
    if (!cartOpen) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setCartOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [cartOpen, setCartOpen]);

  // A signed-in buyer does not type their contacts again.
  useEffect(() => {
    if (!account) return;
    setForm((current) => ({
      ...current, name: current.name || account.name, email: current.email || account.email, phone: current.phone || account.phone,
      address: current.address || [account.postcode, account.city, account.address].filter(Boolean).join(", "),
    }));
  }, [account]);

  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [field]: event.target.value });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const description = [cartDescription(cart), form.comment.trim()].filter(Boolean).join("\n\n");
      const result = await api.createLead({
        name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim(),
        delivery: form.delivery, delivery_address: form.delivery === "delivery" ? form.address.trim() : "",
        description, items: cart.map((item) => ({ product: item.id, quantity: item.quantity })), website: form.website,
      });
      trackStep("order");
      setSent(result.id ?? 0);
      clear();
      setCheckout(false);
    } catch (failure) {
      setError(errorText(failure, t("form.failed")));
    } finally {
      setBusy(false);
    }
  }

  if (!cartOpen) return null;

  return (
    <div className="drawer" role="dialog" aria-modal="true" aria-label={t("cart.title")}>
      <div className="drawer__backdrop" onClick={() => setCartOpen(false)} />
      <aside className="drawer__panel">
        <header className="drawer__head">
          <h2>{t("cart.title")} {count > 0 && <small>{count}</small>}</h2>
          <button type="button" className="icon-button" onClick={() => setCartOpen(false)} aria-label={t("common.close")}>×</button>
        </header>

        {sent !== null && (
          <div className="notice notice--ok">
            <b>{t("cart.sent")}</b>
            <p>{sent ? t("cart.sentNumber", { id: sent }) : t("cart.sentText")}</p>
          </div>
        )}

        {cart.length === 0 ? (sent === null && <p className="muted">{t("cart.empty")}</p>) : (
          <>
            <ul className="cart-list">
              {cart.map((item) => (
                <li key={item.key} className="cart-line">
                  {item.image ? <img src={item.image} alt="" /> : <span className="cart-line__noimg" />}
                  <div className="cart-line__body">
                    <b>{item.title}</b>
                    {item.colors?.length ? (
                      <span className="cart-line__colors">
                        {item.colors.map((color) => (
                          <span key={`${color.partId}-${color.colorId}`}><i style={{ background: color.hex }} />{color.part ? `${color.part}: ` : ""}{color.color}</span>
                        ))}
                      </span>
                    ) : null}
                    <span className="cart-line__price">{item.price === null ? t("shop.onRequest") : formatPrice(Number(item.price) * item.quantity)}</span>
                  </div>
                  <div className="qty">
                    <button type="button" onClick={() => setQuantity(item.key, item.quantity - 1)} aria-label={t("cart.less")}>−</button>
                    <span>{item.quantity}</span>
                    <button type="button" onClick={() => setQuantity(item.key, item.quantity + 1)} disabled={item.quantity >= MAX_CART_QUANTITY} aria-label={t("cart.more")}>+</button>
                  </div>
                  <button type="button" className="icon-button" onClick={() => remove(item.key)} aria-label={t("cart.remove", { title: item.title })}>×</button>
                </li>
              ))}
            </ul>
            <p className="cart-total">
              <span>{t("cart.total")}</span>
              <b>{formatPrice(total)}</b>
            </p>
            {hasPriceOnRequest && <p className="muted small">{t("cart.onRequestNote")}</p>}

            {!checkout ? (
              <button type="button" className="button button--wide" onClick={() => { setCheckout(true); trackStep("checkout"); }}>{t("cart.checkout")}</button>
            ) : (
              <form className="form" onSubmit={submit}>
                <label className="field"><span>{t("form.name")}</span><input required maxLength={120} autoComplete="name" value={form.name} onChange={set("name")} /></label>
                <div className="form__row">
                  <label className="field"><span>{t("form.email")}</span><input type="email" maxLength={254} autoComplete="email" value={form.email} onChange={set("email")} /></label>
                  <label className="field"><span>{t("form.phone")}</span><input type="tel" maxLength={40} autoComplete="tel" value={form.phone} onChange={set("phone")} /></label>
                </div>
                <div className="segmented" role="radiogroup" aria-label={t("cart.delivery")}>
                  {(["pickup", "delivery"] as const).map((value) => (
                    <button key={value} type="button" role="radio" aria-checked={form.delivery === value} className={form.delivery === value ? "is-active" : ""} onClick={() => setForm({ ...form, delivery: value })}>
                      {t(`cart.${value}`)}
                    </button>
                  ))}
                </div>
                {form.delivery === "delivery" && (
                  <label className="field"><span>{t("cart.address")}</span><input required maxLength={300} autoComplete="street-address" value={form.address} onChange={set("address")} /></label>
                )}
                <label className="field"><span>{t("form.comment")}</span><textarea rows={3} maxLength={2000} value={form.comment} onChange={set("comment")} /></label>
                {/* A trap for bots: people do not see this field. */}
                <input className="trap" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={set("website")} />
                {error && <p className="notice notice--error" role="alert">{error}</p>}
                <button type="submit" className="button button--wide" disabled={busy}>{busy ? t("form.sending") : t("cart.send")}</button>
                <p className="muted small">{t("form.contactNote")}</p>
              </form>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
