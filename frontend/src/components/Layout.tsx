import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { stripLanguage } from "../i18n";
import { useAuth } from "../store/auth";
import { useCart } from "../store/cart";
import { useSite } from "../store/site";
import { CartDrawer } from "./CartDrawer";
import { LanguageSwitch } from "./LanguageSwitch";
import { LocalLink, LocalNavLink } from "./LocalLink";

const NAV = [
  { to: "/", key: "home" },
  { to: "/shop", key: "shop" },
  { to: "/contact", key: "contact" },
] as const;

/**
 * Starter layout: header, page, footer. It is deliberately plain: replace it with your design.
 * Site name, contacts and links come from “Site settings” in the admin.
 */
export function Layout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { settings } = useSite();
  const { account } = useAuth();
  const { count, setCartOpen } = useCart();
  const [menu, setMenu] = useState(false);
  const page = stripLanguage(useLocation().pathname);
  const name = settings?.site_name || t("meta.title");

  useEffect(() => setMenu(false), [page]);

  // The tab title: “Shop · Site name”. Search engines get it from the server (core/seo.py).
  useEffect(() => {
    const key = NAV.find((item) => item.to === page)?.key;
    document.title = key && key !== "home" ? `${t(`nav.${key}`)} · ${name}` : name;
  }, [page, name, t]);

  return (
    <div className="site">
      <header className="site-header">
        <div className="wrap site-header__inner">
          <LocalLink to="/" className="site-header__brand">
            <span className="site-header__mark" aria-hidden="true">{name.trim()[0]?.toUpperCase()}</span>
            {name}
          </LocalLink>
          <button type="button" className="site-header__burger" aria-expanded={menu} aria-controls="site-nav" onClick={() => setMenu(!menu)}>
            <span className="visually-hidden">{t("nav.menu")}</span>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          </button>
          <nav id="site-nav" className={`site-nav${menu ? " is-open" : ""}`} aria-label={t("nav.main")}>
            {NAV.map((item) => <LocalNavLink key={item.to} to={item.to}>{t(`nav.${item.key}`)}</LocalNavLink>)}
            <LocalNavLink to="/account">{account ? t("nav.account") : t("nav.signIn")}</LocalNavLink>
            {account?.is_staff && <a href="/studio">{t("nav.panel")}</a>}
          </nav>
          <div className="site-header__tools">
            <LanguageSwitch />
            <button type="button" className="cart-button" onClick={() => setCartOpen(true)} aria-label={t("cart.open", { count })}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 8h14l-1.3 11.2a2 2 0 0 1-2 1.8H8.3a2 2 0 0 1-2-1.8Z M9 10.5V7a3 3 0 0 1 6 0v3.5" /></svg>
              {count > 0 && <span className="cart-button__count">{count}</span>}
            </button>
          </div>
        </div>
      </header>

      <main className="site-main">{children}</main>

      <footer className="site-footer">
        <div className="wrap site-footer__inner">
          <div>
            <b>{name}</b>
            {settings?.tagline && <p>{settings.tagline}</p>}
          </div>
          <div className="site-footer__contacts">
            {settings?.email && <a href={`mailto:${settings.email}`}>{settings.email}</a>}
            {settings?.phone && <a href={`tel:${settings.phone.replace(/[^+\d]/g, "")}`}>{settings.phone}</a>}
            {settings?.address && <span>{settings.address}</span>}
          </div>
          {settings?.links.length ? (
            <div className="site-footer__links">
              {settings.links.map((link) => <a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.label}</a>)}
            </div>
          ) : null}
        </div>
        <div className="wrap site-footer__copy">© {new Date().getFullYear()} {name}</div>
      </footer>

      <CartDrawer />
    </div>
  );
}
