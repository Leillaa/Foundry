import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { api, errorText } from "../api/client";
import type { Account, MyOrder } from "../api/types";
import { useAuth } from "../store/auth";

/**
 * Customer account: sign in, sign up, password reset, profile, own orders.
 * A staff member also gets a link to the team panel.
 */
export function AccountPage() {
  const { account } = useAuth();
  if (account === undefined) return <section className="section"><div className="wrap"><span className="spinner" /></div></section>;
  return (
    <section className="section">
      <div className="wrap wrap--narrow">{account ? <Profile account={account} /> : <SignIn />}</div>
    </section>
  );
}

function SignIn() {
  const { t } = useTranslation();
  const { login, register } = useAuth();
  const [mode, setMode] = useState<"login" | "register" | "reset">("login");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resetSent, setResetSent] = useState(false);
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [field]: event.target.value });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "login") await login(form.email.trim(), form.password);
      else if (mode === "register") await register(form.name.trim(), form.email.trim(), form.password);
      else { await api.requestPasswordReset(form.email.trim()); setResetSent(true); }
    } catch (failure) {
      setError(errorText(failure, t("form.failed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>{t(`account.${mode}Title`)}</h1>
      <div className="chips" role="tablist">
        {(["login", "register"] as const).map((item) => (
          <button key={item} type="button" role="tab" aria-selected={mode === item} className={`chip${mode === item ? " is-active" : ""}`} onClick={() => { setMode(item); setError(""); }}>
            {t(`account.${item}`)}
          </button>
        ))}
      </div>
      {resetSent ? <p className="notice notice--ok">{t("account.resetSent")}</p> : (
        <form className="form card" onSubmit={submit}>
          {mode === "register" && <label className="field"><span>{t("form.name")}</span><input required maxLength={120} autoComplete="name" value={form.name} onChange={set("name")} /></label>}
          <label className="field"><span>{t("form.email")}</span><input required type="email" autoComplete="email" value={form.email} onChange={set("email")} /></label>
          {mode !== "reset" && (
            <label className="field"><span>{t("account.password")}</span><input required type="password" minLength={mode === "register" ? 8 : undefined} autoComplete={mode === "login" ? "current-password" : "new-password"} value={form.password} onChange={set("password")} /></label>
          )}
          {error && <p className="notice notice--error" role="alert">{error}</p>}
          <button type="submit" className="button" disabled={busy}>{busy ? t("form.sending") : t(`account.${mode}Send`)}</button>
          {mode === "login" && <button type="button" className="link" onClick={() => { setMode("reset"); setError(""); }}>{t("account.forgot")}</button>}
        </form>
      )}
    </>
  );
}

function Profile({ account }: { account: Account }) {
  const { t, i18n } = useTranslation();
  const { update, logout } = useAuth();
  const [form, setForm] = useState({ name: account.name, phone: account.phone, city: account.city, address: account.address, postcode: account.postcode });
  const [orders, setOrders] = useState<MyOrder[] | null>(null);
  const [status, setStatus] = useState("");
  const [passwords, setPasswords] = useState({ old_password: "", password: "" });
  const [passwordStatus, setPasswordStatus] = useState("");
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [field]: event.target.value });

  useEffect(() => {
    const controller = new AbortController();
    api.myOrders(controller.signal).then(setOrders).catch(() => setOrders([]));
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    try {
      await update(form);
      setStatus(t("account.saved"));
    } catch (failure) {
      setStatus(errorText(failure, t("form.failed")));
    }
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    try {
      await api.changePassword(passwords);
      setPasswords({ old_password: "", password: "" });
      setPasswordStatus(t("account.passwordChanged"));
    } catch (failure) {
      setPasswordStatus(errorText(failure, t("form.failed")));
    }
  }

  return (
    <>
      <div className="account-head">
        <h1>{t("account.hello", { name: account.name || account.email })}</h1>
        <button type="button" className="button button--ghost" onClick={() => logout()}>{t("account.logout")}</button>
      </div>
      {account.is_staff && (
        <a className="card panel-link" href="/studio">
          <b>{t("account.panel")}</b>
          <span>{t("account.panelText")}</span>
        </a>
      )}

      <h2>{t("account.orders")}</h2>
      {orders === null ? <span className="spinner" /> : orders.length === 0 ? <p className="muted">{t("account.noOrders")}</p> : (
        <ul className="orders">
          {orders.map((order) => (
            <li key={order.id} className="card">
              <div className="orders__head">
                <b>#{order.id}</b>
                <span className={`status status--${order.status}`}>{t(`account.statuses.${order.status}`)}</span>
                <time>{new Date(order.created_at).toLocaleDateString(i18n.language)}</time>
              </div>
              {order.description && <p className="orders__text">{order.description}</p>}
            </li>
          ))}
        </ul>
      )}

      <h2>{t("account.profile")}</h2>
      <form className="form card" onSubmit={save}>
        <label className="field"><span>{t("form.name")}</span><input maxLength={120} value={form.name} onChange={set("name")} /></label>
        <label className="field"><span>{t("form.phone")}</span><input type="tel" maxLength={40} value={form.phone} onChange={set("phone")} /></label>
        <div className="form__row">
          <label className="field"><span>{t("account.city")}</span><input maxLength={100} value={form.city} onChange={set("city")} /></label>
          <label className="field"><span>{t("account.postcode")}</span><input maxLength={20} value={form.postcode} onChange={set("postcode")} /></label>
        </div>
        <label className="field"><span>{t("cart.address")}</span><input maxLength={300} value={form.address} onChange={set("address")} /></label>
        <button type="submit" className="button">{t("account.save")}</button>
        {status && <p className="muted small" role="status">{status}</p>}
      </form>

      <h2>{t("account.passwordTitle")}</h2>
      <form className="form card" onSubmit={changePassword}>
        <label className="field"><span>{t("account.oldPassword")}</span><input required type="password" autoComplete="current-password" value={passwords.old_password} onChange={(event) => setPasswords({ ...passwords, old_password: event.target.value })} /></label>
        <label className="field"><span>{t("account.newPassword")}</span><input required type="password" minLength={8} autoComplete="new-password" value={passwords.password} onChange={(event) => setPasswords({ ...passwords, password: event.target.value })} /></label>
        <button type="submit" className="button">{t("account.changePassword")}</button>
        {passwordStatus && <p className="muted small" role="status">{passwordStatus}</p>}
      </form>
    </>
  );
}
