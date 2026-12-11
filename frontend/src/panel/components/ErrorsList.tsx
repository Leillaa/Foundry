import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelLocked, panelApi, type ClientErrorItem } from "../api";
import { panelLocale, panelT } from "../i18n";
import { pageName } from "./statsShared";

function ago(iso: string) {
  const t = panelT;
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return t("errors.justNow");
  if (minutes < 60) return t("errors.minutesAgo", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("errors.hoursAgo", { count: hours });
  return new Date(iso).toLocaleDateString(panelLocale(), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

/** The file of an error without the domain and the build hash: index-AbC123.js → index.js. */
const fileName = (source: string) => source.replace(/^https?:\/\/[^/]+/, "").replace(/-[A-Za-z0-9_-]{6,}(?=\.js)/, "");

/**
 * JavaScript errors of visitors. The same errors fold into one row with a counter.
 * “Fixed” takes an error off the new list; if it happens again, it comes back by itself.
 */
export function ErrorsList({ onLocked, onChange }: { onLocked: () => void; onChange: (open: number) => void }) {
  const { t } = useTranslation("panel");
  const [items, setItems] = useState<ClientErrorItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [showResolved, setShowResolved] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    panelApi.clientErrors().then(setItems).catch((failure) => (failure instanceof PanelLocked ? onLocked() : setFailed(true)));
  }, [onLocked]);
  useEffect(load, [load]);
  useEffect(() => { if (items) onChange(items.filter((item) => !item.resolved).length); }, [items, onChange]);

  function resolve(item: ClientErrorItem, resolved: boolean) {
    setItems((current) => current?.map((row) => (row.id === item.id ? { ...row, resolved } : row)) ?? null);
    panelApi.resolveError(item.id, resolved).catch(load);
  }
  function remove(item: ClientErrorItem) {
    setItems((current) => current?.filter((row) => row.id !== item.id) ?? null);
    panelApi.deleteError(item.id).catch(load);
  }

  const open = items?.filter((item) => !item.resolved) ?? [];
  const resolved = items?.filter((item) => item.resolved) ?? [];
  const shown = showResolved ? [...open, ...resolved] : open;

  return (
    <>
      <div className="studio-toolbar">
        <div className="studio-filters" role="group" aria-label={t("errors.which")}>
          <button type="button" className={`chip${!showResolved ? " is-active" : ""}`} onClick={() => setShowResolved(false)} aria-pressed={!showResolved}>{t("errors.new")} · {open.length}</button>
          <button type="button" className={`chip${showResolved ? " is-active" : ""}`} onClick={() => setShowResolved(true)} aria-pressed={showResolved}>{t("errors.all")} · {items?.length ?? 0}</button>
        </div>
        <p className="studio-hint">{t("errors.hint")}</p>
      </div>

      {failed && <p className="studio-error" role="alert">{t("errors.loadFailed")} <button type="button" className="link-btn" onClick={load}>{t("common.retry")}</button></p>}
      {!items && !failed && <div className="studio-empty"><span className="spinner" /></div>}
      {items && !shown.length && (
        <div className="vstats-errors__empty">
          <span aria-hidden="true">✓</span>
          <p>{open.length || !items.length ? t("errors.none") : t("errors.allFixed")}</p>
        </div>
      )}

      <ul className="vstats-errors">
        {shown.map((item) => (
          <li key={item.id} className={item.resolved ? "is-resolved" : ""}>
            <div className="vstats-errors__main">
              <code className="vstats-errors__msg">{item.message}</code>
              <p className="vstats-errors__meta">
                <b>{t("errors.times", { count: item.count })}</b>
                <span>{t("errors.visitors", { count: item.visitors })}</span>
                {item.path && <span>{t("errors.page", { name: pageName(item.path) })}</span>}
                {item.browser && <span>{item.browser}</span>}
                <span>{t("errors.lastSeen", { when: ago(item.last_seen) })}</span>
                {item.source && <span>{fileName(item.source)}{item.line ? `:${item.line}` : ""}</span>}
              </p>
              {item.stack && (
                <details className="vstats-errors__stack">
                  <summary>{t("errors.details")}</summary>
                  <pre>{item.stack}</pre>
                  <p>{t("errors.firstSeen", { date: new Date(item.first_seen).toLocaleString(panelLocale()) })}</p>
                </details>
              )}
            </div>
            <div className="vstats-errors__actions">
              <button type="button" className="chip" onClick={() => resolve(item, !item.resolved)}>{item.resolved ? t("errors.reopen") : t("errors.fixed")}</button>
              <button type="button" className="link-btn" onClick={() => remove(item)}>{t("common.delete")}</button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
