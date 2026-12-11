import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelLocked, panelApi, type FunnelStep, type StatsPeriod, type VisitNumbers, type VisitorStats } from "../api";
import { panelI18n, panelLocale, panelT } from "../i18n";
import { DailyBars, PERIODS, pageName } from "./statsShared";

const t = panelT;
const sourceName = (source: string) => source || t("visitors.direct");

const flag = (code: string) => (code ? String.fromCodePoint(...[...code.toUpperCase()].map((letter) => 127397 + letter.charCodeAt(0))) : "🌐");
function countryName(code: string) {
  if (!code) return t("visitors.unknownCountry");
  try {
    return new Intl.DisplayNames([panelI18n.language], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
const deviceName = (device: string) => (device === "mobile" ? t("visitors.phone") : device === "desktop" ? t("visitors.computer") : t("visitors.unknownDevice"));
const formName = (value: string) => t(`formNames.${value}`, { defaultValue: value });

const percent = (part: number, total: number) => (total ? Math.round((part / total) * 100) : 0);

function duration(seconds: number) {
  if (seconds < 60) return t("visitors.seconds", { s: seconds });
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? t("visitors.minutes", { m: minutes, s: seconds % 60 }) : t("visitors.hours", { h: Math.floor(minutes / 60), m: minutes % 60 });
}

type Metric = "visitors" | "visits";
const METRICS: Metric[] = ["visitors", "visits"];

// The summary refreshes itself while the section is open: “Online now” should be live.
const REFRESH_MS = 30_000;

/**
 * Site visitors: who is online, where they came from, which pages they walked through,
 * at which step they left, whether they came back. Collected by the site's own counter (frontend/src/analytics.ts).
 */
export function VisitorsStats({ onLocked, onShowErrors }: { onLocked: () => void; onShowErrors: () => void }) {
  const { t } = useTranslation("panel");
  const [period, setPeriod] = useState<StatsPeriod>("week");
  const [stats, setStats] = useState<VisitorStats | null>(null);
  const [failed, setFailed] = useState(false);
  const [metric, setMetric] = useState<Metric>("visitors");

  const load = useCallback(() => {
    panelApi.visitors(period).then((data) => { setStats(data); setFailed(false); })
      .catch((failure) => (failure instanceof PanelLocked ? onLocked() : setFailed(true)));
  }, [period, onLocked]);

  useEffect(() => {
    setStats((current) => (current?.period === period ? current : null));
    load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load, period]);

  const compare = t(`stats.compare.${period}`);
  const metrics = METRICS.map((value) => ({ value, label: t(`visitors.metrics.${value}`) }));

  return (
    <>
      <div className="studio-toolbar">
        <div className="studio-filters" role="group" aria-label={t("stats.period")}>
          {PERIODS.map((item) => (
            <button type="button" key={item} className={`chip${period === item ? " is-active" : ""}`} onClick={() => setPeriod(item)} aria-pressed={period === item}>
              {t(`stats.periods.${item}`)}
            </button>
          ))}
        </div>
        <p className="studio-hint">{t("visitors.hint")}</p>
      </div>

      {failed && !stats && <p className="studio-error" role="alert">{t("stats.loadFailed")} <button type="button" className="link-btn" onClick={load}>{t("common.retry")}</button></p>}
      {!stats && !failed && <div className="studio-empty"><span className="spinner" /></div>}

      {stats && (
        <>
          <Online online={stats.online} />

          <div className="stats-tiles">
            <VTile label={t("visitors.tiles.visitors")} value={stats.current.visitors} previous={stats.previous.visitors} compare={compare} accent />
            <VTile label={t("visitors.tiles.visits")} value={stats.current.visits} previous={stats.previous.visits} compare={compare} />
            <VTile label={t("visitors.tiles.perVisit")} value={perVisit(stats.current)} previous={perVisit(stats.previous)} compare={compare} format={(value) => value.toLocaleString(panelLocale(), { maximumFractionDigits: 1 })} />
            <VTile label={t("visitors.tiles.duration")} value={stats.current.duration} previous={stats.previous.duration} compare={compare} format={duration} />
            <VTile label={t("visitors.tiles.bounces")} hint={t("visitors.tiles.bouncesHint")} value={percent(stats.current.bounces, stats.current.visits)} previous={percent(stats.previous.bounces, stats.previous.visits)} compare={compare} format={(value) => `${value}%`} lowerIsBetter />
            <VTile label={t("visitors.tiles.converted")} hint={t("visitors.tiles.convertedHint")} value={percent(stats.current.converted, stats.current.visits)} previous={percent(stats.previous.converted, stats.previous.visits)} compare={compare} format={(value) => `${value}%`} />
          </div>

          <div className="stats-grid">
            <article className="stats-card stats-card--wide">
              <header className="stats-card__head">
                <h2 className="stats-card__title">{t("visitors.traffic")}</h2>
                <div className="stats-seg" role="group" aria-label={t("stats.chartMetric")}>
                  {metrics.map((item) => (
                    <button type="button" key={item.value} className={metric === item.value ? "is-active" : ""} onClick={() => setMetric(item.value)} aria-pressed={metric === item.value}>{item.label}</button>
                  ))}
                </div>
              </header>
              <DailyBars series={stats.series} metric={metric} metrics={metrics} />
            </article>

            <Funnels stats={stats} />
            <Sources stats={stats} />

            <article className="stats-card stats-card--half">
              <h2 className="stats-card__title">{t("visitors.countries")}</h2>
              <Shares items={stats.countries.map((row) => ({ key: row.value || "-", label: `${flag(row.value)} ${countryName(row.value)}`, count: row.count }))} empty={t("visitors.noVisits")} />
              {!stats.geo && <p className="studio-hint">{t("visitors.noGeo")}</p>}
            </article>

            <article className="stats-card stats-card--half">
              <h2 className="stats-card__title">{t("visitors.devices")}</h2>
              <Devices items={stats.devices} />
              <h3 className="stats-card__sub">{t("visitors.returning")}</h3>
              <p className="vstats-big">
                <b>{percent(stats.current.returning, stats.current.visits)}%</b>
                <span>{t("visitors.returningHint")}</span>
              </p>
            </article>

            <Flows stats={stats} />
            <Routes stats={stats} />
            <Retention stats={stats} />
          </div>

          <p className="vstats-foot">
            {stats.errors > 0 && <><button type="button" className="link-btn" onClick={onShowErrors}>{t("visitors.errorsWaiting", { count: stats.errors })}</button> · </>}
            {t("visitors.geoNote")}{" "}
            <a href="https://db-ip.com" target="_blank" rel="noreferrer">IP Geolocation by DB-IP</a>
          </p>
        </>
      )}
    </>
  );
}

const perVisit = (numbers: VisitNumbers) => (numbers.visits ? Math.round((numbers.pageviews / numbers.visits) * 10) / 10 : 0);

function VTile({ label, hint, value, previous, compare, format = (number) => number.toLocaleString(panelLocale()), accent, lowerIsBetter }: {
  label: string; hint?: string; value: number; previous: number; compare: string; format?: (value: number) => string; accent?: boolean; lowerIsBetter?: boolean;
}) {
  const delta = previous ? Math.round(((value - previous) / previous) * 100) : null;
  const direction = value > previous ? "up" : value < previous ? "down" : "same";
  const good = direction === "same" ? "same" : (direction === "up") !== Boolean(lowerIsBetter) ? "up" : "down";
  return (
    <div className={`stats-tile${accent ? " stats-tile--accent" : ""}`} title={hint}>
      <span className="stats-tile__label">{label}</span>
      <b className="stats-tile__value">{format(value)}</b>
      <span className={`stats-tile__delta is-${good}`}>
        {direction === "up" ? "▲" : direction === "down" ? "▼" : "•"}{" "}
        {delta !== null ? `${delta > 0 ? "+" : ""}${delta}%` : previous === value ? t("stats.noChange") : t("stats.wasZero")} {compare}
      </span>
    </div>
  );
}

function Online({ online }: { online: VisitorStats["online"] }) {
  return (
    <div className="vstats-online">
      <div className="vstats-online__count">
        <span className={`vstats-online__dot${online.count ? " is-live" : ""}`} aria-hidden="true" />
        <span className="stats-strip__label">{t("visitors.online")}</span>
        <b>{online.count}</b>
        <small>{online.count ? t("visitors.people", { count: online.count }) : t("visitors.nobody")}</small>
      </div>
      <ul className="vstats-online__list">
        {online.visits.map((visit, index) => (
          <li key={index} title={`${countryName(visit.country)} · ${deviceName(visit.device)} · ${sourceName(visit.source)}`}>
            <span aria-hidden="true">{flag(visit.country)}</span>
            <b>{pageName(visit.page)}</b>
            <small>{deviceName(visit.device)} · {t("visitors.pagesShort", { count: visit.pages })} · {sourceName(visit.source)}</small>
          </li>
        ))}
        {!online.count && <li className="vstats-online__empty">{t("visitors.refreshes")}</li>}
      </ul>
    </div>
  );
}

function FunnelSteps({ steps }: { steps: FunnelStep[] }) {
  const max = Math.max(steps[0]?.count ?? 0, 1);
  // The biggest drop between steps: look there first.
  const drops = steps.map((step, index) => (index ? steps[index - 1].count - step.count : 0));
  const worst = steps.length > 1 && steps[0].count ? drops.indexOf(Math.max(...drops.slice(1))) : -1;
  return (
    <ol className="stats-funnel vstats-funnel">
      {steps.map((step, index) => {
        const before = index ? steps[index - 1].count : 0;
        const lost = before - step.count;
        return (
          <li key={step.step} className={index === worst && lost > 0 ? "is-worst" : ""}>
            {index > 0 && (
              <p className="vstats-funnel__drop">
                {before ? <>↓ {t("visitors.left")} <b>{lost}</b> ({percent(lost, before)}%)</> : "↓"}
                {index === worst && lost > 0 && <span>{t("visitors.worst")}</span>}
              </p>
            )}
            <div className="stats-funnel__row"><span>{index + 1}. {step.label}</span><b>{step.count}</b></div>
            <div className="stats-meter"><span style={{ width: `${(step.count / max) * 100}%` }} /></div>
            {index > 0 && <em>{t("visitors.ofVisits", { percent: percent(step.count, steps[0].count) })}</em>}
          </li>
        );
      })}
    </ol>
  );
}

function Funnels({ stats }: { stats: VisitorStats }) {
  const { t } = useTranslation("panel");
  const [which, setWhich] = useState<"shop" | "lead">("shop");
  return (
    <article className="stats-card stats-card--half">
      <header className="stats-card__head">
        <h2 className="stats-card__title">{t("visitors.funnel")}</h2>
        <div className="stats-seg" role="group" aria-label={t("visitors.whichFunnel")}>
          <button type="button" className={which === "shop" ? "is-active" : ""} onClick={() => setWhich("shop")} aria-pressed={which === "shop"}>{t("visitors.funnels.shop")}</button>
          <button type="button" className={which === "lead" ? "is-active" : ""} onClick={() => setWhich("lead")} aria-pressed={which === "lead"}>{t("visitors.funnels.lead")}</button>
        </div>
      </header>
      <FunnelSteps steps={stats.funnels[which]} />
      {which === "lead" && stats.forms.length > 0 && (
        <table className="vstats-table">
          <thead><tr><th>{t("visitors.form")}</th><th>{t("visitors.started")}</th><th>{t("visitors.sent")}</th></tr></thead>
          <tbody>
            {stats.forms.map((form) => (
              <tr key={form.value}><td>{formName(form.value)}</td><td>{form.started}</td><td>{form.sent} <small>{form.started ? `${percent(form.sent, form.started)}%` : ""}</small></td></tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="studio-hint">{t("visitors.funnelHint")}</p>
    </article>
  );
}

function Sources({ stats }: { stats: VisitorStats }) {
  const { t } = useTranslation("panel");
  const total = stats.sources.reduce((sum, row) => sum + row.visits, 0);
  return (
    <article className="stats-card stats-card--half">
      <h2 className="stats-card__title">{t("visitors.sources")}</h2>
      {!total ? <p className="studio-hint">{t("visitors.noVisits")}</p> : (
        <ul className="stats-list">
          {stats.sources.map((row) => (
            <li key={`${row.source}-${row.kind}`}>
              <div className="stats-list__row">
                <span>{sourceName(row.source)} {row.kind && row.kind !== "direct" && <i className="vstats-kind">{t(`visitors.kinds.${row.kind}`)}</i>}</span>
                <b>{row.visits} <small>{percent(row.visits, total)}%{row.converted > 0 && ` · ${t("visitors.leads", { count: row.converted })}`}</small></b>
              </div>
              <div className="stats-meter"><span style={{ width: `${(row.visits / total) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
      <p className="studio-hint">{t("visitors.utmHint")} <code>{window.location.host}/?utm_source=instagram</code></p>
    </article>
  );
}

function Shares({ items, empty }: { items: { key: string; label: string; count: number }[]; empty: string }) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  if (!total) return <p className="studio-hint">{empty}</p>;
  return (
    <ul className="stats-list">
      {items.slice(0, 10).map((item) => (
        <li key={item.key}>
          <div className="stats-list__row"><span>{item.label}</span><b>{item.count} <small>{percent(item.count, total)}%</small></b></div>
          <div className="stats-meter"><span style={{ width: `${(item.count / total) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

function Devices({ items }: { items: VisitorStats["devices"] }) {
  const { t } = useTranslation("panel");
  const total = items.reduce((sum, item) => sum + item.count, 0);
  if (!total) return <p className="studio-hint">{t("visitors.noVisits")}</p>;
  const mobile = items.find((item) => item.value === "mobile")?.count ?? 0;
  return (
    <div className="vstats-devices">
      <div className="vstats-devices__bar" role="img" aria-label={`${t("visitors.phone")} ${percent(mobile, total)}%, ${t("visitors.computer")} ${100 - percent(mobile, total)}%`}>
        <span style={{ width: `${(mobile / total) * 100}%` }} />
      </div>
      <div className="vstats-devices__legend">
        <span><i className="is-mobile" />{t("visitors.phone")} <b>{percent(mobile, total)}%</b> <small>{mobile}</small></span>
        <span><i />{t("visitors.computer")} <b>{100 - percent(mobile, total)}%</b> <small>{total - mobile}</small></span>
      </div>
    </div>
  );
}

type FlowRow = { key: string; label: string; count: number; muted?: boolean };

function FlowList({ title, rows }: { title: string; rows: FlowRow[] }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return (
    <div className="vstats-flow__col">
      <h3 className="stats-card__sub">{title}</h3>
      {!total ? <p className="studio-hint">—</p> : (
        <ul className="stats-list">
          {rows.slice(0, 8).map((row) => (
            <li key={row.key} className={row.muted ? "is-muted" : ""}>
              <div className="stats-list__row"><span>{row.label}</span><b>{row.count} <small>{percent(row.count, total)}%</small></b></div>
              <div className="stats-meter"><span style={{ width: `${(row.count / total) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Transitions: choose a page to see where people came from and where they went next. */
function Flows({ stats }: { stats: VisitorStats }) {
  const { t } = useTranslation("panel");
  const pages = useMemo(() => {
    const exits = new Map(stats.exits.map((row) => [row.page, row.count]));
    const entries = new Map<string, number>();
    stats.entries.forEach((row) => entries.set(row.page, (entries.get(row.page) ?? 0) + row.count));
    return stats.pages.map((row) => ({ ...row, entries: entries.get(row.page) ?? 0, exits: exits.get(row.page) ?? 0 }));
  }, [stats]);
  const [chosen, setChosen] = useState<string | null>(null);
  const page = chosen && pages.some((row) => row.page === chosen) ? chosen : pages[0]?.page;

  const came: FlowRow[] = page ? [
    ...stats.transitions.filter((row) => row.to === page).map((row) => ({ key: `p${row.from}`, label: `← ${pageName(row.from)}`, count: row.count })),
    ...stats.entries.filter((row) => row.page === page).map((row) => ({ key: `s${row.source}${row.kind}`, label: t("visitors.entry", { source: sourceName(row.source) }), count: row.count, muted: true })),
  ].sort((a, b) => b.count - a.count) : [];
  const went: FlowRow[] = page ? [
    ...stats.transitions.filter((row) => row.from === page).map((row) => ({ key: `p${row.to}`, label: `→ ${pageName(row.to)}`, count: row.count })),
    ...stats.exits.filter((row) => row.page === page).map((row) => ({ key: "exit", label: t("visitors.leftSite"), count: row.count, muted: true })),
  ].sort((a, b) => b.count - a.count) : [];

  return (
    <article className="stats-card stats-card--wide">
      <h2 className="stats-card__title">{t("visitors.flows")}</h2>
      {!pages.length ? <p className="studio-hint">{t("visitors.noVisits")}</p> : (
        <div className="vstats-flow">
          <div className="vstats-flow__pages" role="listbox" aria-label={t("visitors.page")}>
            <div className="vstats-flow__head"><span>{t("visitors.page")}</span><span>{t("visitors.views")}</span><span>{t("visitors.entries")}</span><span>{t("visitors.exits")}</span></div>
            {pages.slice(0, 14).map((row) => (
              <button type="button" role="option" key={row.page} aria-selected={row.page === page} className={row.page === page ? "is-active" : ""} onClick={() => setChosen(row.page)}>
                <span>{pageName(row.page)}</span><b>{row.views}</b><b>{row.entries}</b><b>{row.exits}</b>
              </button>
            ))}
          </div>
          <FlowList title={t("visitors.cameTo", { page: pageName(page ?? "") })} rows={came} />
          <FlowList title={t("visitors.wentNext")} rows={went} />
        </div>
      )}
    </article>
  );
}

function Routes({ stats }: { stats: VisitorStats }) {
  const { t } = useTranslation("panel");
  return (
    <article className="stats-card stats-card--half">
      <h2 className="stats-card__title">{t("visitors.routes")}</h2>
      {!stats.routes.length ? <p className="studio-hint">{t("visitors.noVisits")}</p> : (
        <ol className="vstats-routes">
          {stats.routes.map((route, index) => (
            <li key={index}>
              <span className="vstats-routes__path">
                {route.pages.map((page, step) => (
                  <span key={step}>{step > 0 && <i aria-hidden="true">→</i>}<em>{page === "…" ? "…" : pageName(page)}</em></span>
                ))}
                {route.pages[route.pages.length - 1] !== "…" && <span><i aria-hidden="true">→</i><em className="is-exit">{t("visitors.leftShort")}</em></span>}
              </span>
              <b>{route.count}</b>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

/** Cohorts: of those who first came in a week, what share came back 1, 2… weeks later. */
function Retention({ stats }: { stats: VisitorStats }) {
  const { t } = useTranslation("panel");
  const { weeks, visitors, returned } = stats.retention;
  const columns = Math.max(0, weeks.length - 1);
  const weekLabel = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(panelLocale(), { day: "numeric", month: "short" }).replace(".", "");
  };
  return (
    <article className="stats-card stats-card--half">
      <h2 className="stats-card__title">{t("visitors.retention")}</h2>
      <p className="vstats-big">
        <b>{percent(returned, visitors)}%</b>
        <span>{t("visitors.retentionHint", { returned, visitors })}</span>
      </p>
      <div className="vstats-cohort-wrap">
        <table className="vstats-cohort">
          <thead>
            <tr><th>{t("visitors.firstCame")}</th><th>{t("visitors.peopleShort")}</th>{Array.from({ length: columns }, (_, index) => <th key={index}>{t("visitors.plusWeeks", { n: index + 1 })}</th>)}</tr>
          </thead>
          <tbody>
            {weeks.map((row) => (
              <tr key={row.week}>
                <td>{t("visitors.since", { date: weekLabel(row.week) })}</td>
                <td>{row.size}</td>
                {Array.from({ length: columns }, (_, index) => {
                  if (index >= row.returned.length) return <td key={index} className="is-future" />;
                  const share = percent(row.returned[index], row.size);
                  return (
                    <td key={index} style={{ background: row.size ? `rgba(226,105,42,${Math.min(0.85, share / 60 + (share ? 0.08 : 0))})` : undefined, color: share > 35 ? "#FFFFFF" : undefined }} title={t("task.itemsOf", { done: row.returned[index], total: row.size })}>
                      {row.size ? `${share}%` : "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}
