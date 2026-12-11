import { lazy, Suspense, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { trackPage } from "./analytics";
import { Layout } from "./components/Layout";
import { ensureLanguage, languageFromPath, rememberLanguage, stripLanguage } from "./i18n";
import { AccountPage } from "./pages/AccountPage";
import { ContactPage } from "./pages/ContactPage";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { ShopPage } from "./pages/ShopPage";
import { AuthProvider } from "./store/auth";
import { CartProvider } from "./store/cart";
import { SiteProvider } from "./store/site";

// The panel is a separate bundle: visitors never download it.
const PanelPage = lazy(() => import("./panel/PanelPage").then((module) => ({ default: module.PanelPage })));

/**
 * Routes of the site. Pages are written without the language prefix: /shop is also /ru/shop
 * and /de/shop. Add your pages here and to SITE_PUBLIC_PAGES in .env (for SEO and the sitemap).
 */
function SiteRoutes() {
  const location = useLocation();
  const { i18n } = useTranslation();
  const path = stripLanguage(location.pathname);

  // The language follows the address.
  useEffect(() => {
    const language = languageFromPath(location.pathname);
    if (language !== i18n.language) {
      ensureLanguage(language).then(() => i18n.changeLanguage(language));
      rememberLanguage(language);
    }
    document.documentElement.lang = language;
  }, [location.pathname, i18n]);

  useEffect(() => { trackPage(location.pathname); }, [location.pathname]);
  useEffect(() => { window.scrollTo(0, 0); }, [path]);

  if (path === "/studio" || path.startsWith("/studio/")) {
    return <Suspense fallback={null}><PanelPage /></Suspense>;
  }

  return (
    <Layout>
      <Routes location={{ ...location, pathname: path }}>
        <Route path="/" element={<HomePage />} />
        <Route path="/shop" element={<ShopPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/account/reset" element={<ResetPasswordPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <SiteProvider>
        <AuthProvider>
          <CartProvider>
            <SiteRoutes />
          </CartProvider>
        </AuthProvider>
      </SiteProvider>
    </BrowserRouter>
  );
}
