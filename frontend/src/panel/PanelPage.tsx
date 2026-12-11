import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { Layout } from "../components/Layout";
import { DEFAULT_LANGUAGE, pathInLanguage } from "../i18n";
import { NotFoundPage } from "../pages/NotFoundPage";
import { useAuth } from "../store/auth";
import { useSite } from "../store/site";
import { panelApi } from "./api";
import { IdeasTab } from "./components/IdeasTab";
import { OrdersTab } from "./components/OrdersTab";
import { ProductsTab } from "./components/ProductsTab";
import { StatsTab } from "./components/StatsTab";
import type { TaskDraft } from "./components/TaskModal";
import { TasksTab } from "./components/TasksTab";
import { PANEL_LANGUAGES, panelI18n, setPanelLanguage, type PanelLanguage } from "./i18n";
import "./panel.css";

type Tab = "orders" | "tasks" | "products" | "ideas" | "stats";
const TABS: Tab[] = ["orders", "tasks", "products", "ideas", "stats"];

/**
 * The team panel at /studio: orders, team tasks, products, ideas and statistics.
 * Who is not staff sees the usual “not found” page, as if the address did not exist.
 * A staff member confirms the password once more on entry. The server checks every request
 * anyway: this page is only the interface. The panel has its own language (EN/RU), separate from the site.
 */
export function PanelPage() {
  const { account } = useAuth();
  if (account === undefined) return null;
  // Not staff: the address “does not exist”, in the site language and layout.
  if (!account?.is_staff) return <Layout><NotFoundPage /></Layout>;
  return (
    <I18nextProvider i18n={panelI18n}>
      <PanelGate name={account.name || account.email} />
    </I18nextProvider>
  );
}

function PanelGate({ name }: { name: string }) {
  // null: asking the server whether the panel is open in this session
  const [unlocked, setUnlocked] = useState<boolean | null>(null);

  useEffect(() => {
    document.documentElement.lang = panelI18n.language;
    panelApi.isOpen().then(setUnlocked).catch(() => setUnlocked(false));
  }, []);

  return (
    <PanelLayout onLock={unlocked ? () => panelApi.lock().finally(() => setUnlocked(false)) : undefined}>
      {unlocked === null ? <div className="studio-empty"><span className="spinner" /></div>
        : unlocked ? <Panel onLocked={() => setUnlocked(false)} />
          : <Unlock name={name} onDone={() => setUnlocked(true)} />}
    </PanelLayout>
  );
}

/** The panel frame: site name, a link to the site, the panel language and the lock button. */
function PanelLayout({ children, onLock }: { children: ReactNode; onLock?: () => void }) {
  const { t, i18n } = useTranslation("panel");
  const { settings } = useSite();
  const name = settings?.site_name || "Site";

  useEffect(() => {
    const previous = document.title;
    document.title = `${t("panel.title")} · ${name}`;
    return () => { document.title = previous; };
  }, [t, name]);

  return (
    <div className="panel">
      <header className="panel-bar">
        <div className="sp-wrap panel-bar__inner">
          <Link to={pathInLanguage("/", DEFAULT_LANGUAGE)} className="panel-bar__brand" title={t("panel.toSite")}>
            <span className="panel-bar__mark" aria-hidden="true">{name.trim()[0]?.toUpperCase() ?? "S"}</span>
            <span>{name}</span>
          </Link>
          <div className="panel-bar__tools">
            <div className="panel-lang" role="group" aria-label={t("panel.language")}>
              {PANEL_LANGUAGES.map((item) => (
                <button
                  key={item.code} type="button" title={item.title} aria-pressed={i18n.language === item.code}
                  className={i18n.language === item.code ? "is-active" : ""}
                  onClick={() => { setPanelLanguage(item.code as PanelLanguage); document.documentElement.lang = item.code; }}
                >
                  {item.name}
                </button>
              ))}
            </div>
            <a className="link-btn" href={__ADMIN_PATH__}>{t("panel.admin")}</a>
            {onLock && <button type="button" className="link-btn" onClick={onLock}>{t("panel.lock")}</button>}
          </div>
        </div>
      </header>
      <main className="panel-main">{children}</main>
    </div>
  );
}

function Unlock({ name, onDone }: { name: string; onDone: () => void }) {
  const { t } = useTranslation("panel");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await panelApi.unlock(password);
      onDone();
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 400 ? t("unlock.wrong")
          : failure instanceof ApiError && failure.status === 429 ? t("unlock.tooMany")
            : t("unlock.failed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sp-wrap studio-unlock">
      <form className="studio-unlock__card" onSubmit={submit}>
        <span className="studio-unlock__icon" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></svg>
        </span>
        <h1 className="studio-unlock__title">{t("panel.title")}</h1>
        <p className="studio-unlock__text">{t("unlock.text", { name })}</p>
        <label className="studio-field">
          <span>{t("unlock.password")}</span>
          <input type="password" autoComplete="current-password" autoFocus value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        {error && <p className="studio-error" role="alert">{error}</p>}
        <button type="submit" className="btn-dark studio-unlock__send" disabled={busy || !password}>{busy ? t("unlock.checking") : t("unlock.open")}</button>
      </form>
    </section>
  );
}

const ICONS: Record<Tab, ReactNode> = {
  orders: <path d="M8 4h8 M8.5 4V2.8h7V4 M6 4h12a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z M8.5 10h7 M8.5 14h7 M8.5 18h4" />,
  tasks: <path d="M4.5 6.5 6 8l2.5-2.5 M4.5 12.5 6 14l2.5-2.5 M4.5 18.5 6 20l2.5-2.5 M11.5 7h8 M11.5 13h8 M11.5 19h8" />,
  products: <path d="M5 8h14l-1.3 11.2a2 2 0 0 1-2 1.8H8.3a2 2 0 0 1-2-1.8Z M9 10.5V7a3 3 0 0 1 6 0v3.5" />,
  ideas: <path d="M9 18h6 M10 21h4 M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z" />,
  stats: <path d="M4 20h16 M7 16.5v-5 M12 16.5V6 M17 16.5v-8" />,
};

function Panel({ onLocked }: { onLocked: () => void }) {
  const { t } = useTranslation("panel");
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab") as Tab | null;
  const tab: Tab = raw && TABS.includes(raw) ? raw : "orders";
  const [newCount, setNewCount] = useState<number | null>(null);
  const [taskCount, setTaskCount] = useState<number | null>(null);
  // From an order to a task and back
  const [taskDraft, setTaskDraft] = useState<TaskDraft | null>(null);
  const [focusLead, setFocusLead] = useState<number | null>(null);
  const clearDraft = useCallback(() => setTaskDraft(null), []);
  const counts: Partial<Record<Tab, number | null>> = { orders: newCount, tasks: taskCount };

  function choose(next: Tab) {
    setParams(next === "orders" ? {} : { tab: next }, { replace: true });
  }

  return (
    <div className="studio">
      <section className="sp-wrap studio-head">
        <div>
          <span className="studio-head__kicker">{t("panel.title")}</span>
          <h1 className="studio-head__title">{t(`tabs.${tab}`)}</h1>
        </div>
        <div className="studio-tabs" role="tablist">
          {TABS.map((item) => (
            <button type="button" role="tab" key={item} aria-selected={tab === item} className={`shop-cat${tab === item ? " is-active" : ""}`} onClick={() => choose(item)}>
              <span className="shop-cat__icon">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[item]}</svg>
              </span>
              <span className="shop-cat__name">{t(`tabs.${item}`)}</span>
              {Boolean(counts[item]) && <span className="studio-tabs__count">{counts[item]}</span>}
            </button>
          ))}
        </div>
      </section>
      {/* Orders and tasks stay mounted: their counters are visible from any tab */}
      <div hidden={tab !== "orders"}>
        <OrdersTab
          onLocked={onLocked} onNewCount={setNewCount} focus={focusLead} onFocusClear={() => setFocusLead(null)}
          onTask={(lead) => {
            setTaskDraft({ lead: lead.id, title: t("orders.taskTitle", { id: lead.id, name: lead.name }), description: lead.service_name || lead.kind_label });
            choose("tasks");
          }}
        />
      </div>
      <div hidden={tab !== "tasks"}>
        <TasksTab
          onLocked={onLocked} onCount={setTaskCount} draft={taskDraft} onDraftUsed={clearDraft}
          onOpenLead={(id) => { setFocusLead(id); choose("orders"); }}
        />
      </div>
      {tab === "products" && <ProductsTab onLocked={onLocked} />}
      {tab === "ideas" && <IdeasTab onLocked={onLocked} />}
      {tab === "stats" && <StatsTab onLocked={onLocked} />}
    </div>
  );
}
