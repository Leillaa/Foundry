import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";
import type { SiteSettings } from "../api/types";

interface SiteValue {
  /** null until loaded. */
  settings: SiteSettings | null;
  /** A price in the site currency and language: $12.50, 1 200 ₽. */
  formatPrice: (amount: number | string) => string;
}

const SiteContext = createContext<SiteValue | null>(null);

/** Site settings (name, contacts, currency) for all pages. Reloaded when the language changes. */
export function SiteProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const [settings, setSettings] = useState<SiteSettings | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api.settings(controller.signal).then(setSettings).catch(() => undefined);
    return () => controller.abort();
  }, [i18n.language]);

  const currency = settings?.currency ?? "USD";
  const formatPrice = useCallback((amount: number | string) => {
    const value = Number(amount);
    return value.toLocaleString(i18n.language, {
      style: "currency", currency, minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    });
  }, [currency, i18n.language]);

  const value = useMemo(() => ({ settings, formatPrice }), [settings, formatPrice]);
  return <SiteContext.Provider value={value}>{children}</SiteContext.Provider>;
}

export function useSite() {
  const value = useContext(SiteContext);
  if (!value) throw new Error("useSite outside SiteProvider");
  return value;
}
