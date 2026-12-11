import { useCallback } from "react";
import { useSite } from "../../store/site";
import { panelLocale } from "../i18n";

/** A sum in the site currency, formatted for the panel language. */
export function useMoney() {
  const { settings } = useSite();
  const currency = settings?.currency ?? "USD";
  return useCallback((amount: number) => amount.toLocaleString(panelLocale(), {
    style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2,
  }), [currency]);
}
