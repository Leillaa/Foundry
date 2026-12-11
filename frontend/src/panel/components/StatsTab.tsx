import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelLocked, panelApi, type PanelStats, type StatsNumbers, type StatsPeriod, type StatsProduct, type StatsShare } from "../api";
import { panelLocale } from "../i18n";
import { ErrorsList } from "./ErrorsList";
import { useMoney } from "./money";
import { DailyBars, PERIODS } from "./statsShared";
import { VisitorsStats } from "./VisitorsStats";

type Metric = "leads" | "views" | "cart_adds" | "items_sold";
const METRICS: Metric[] = ["leads", "views", "cart_adds", "items_sold"];

/**
 * Statistics: sales and orders (a summary for today, the week and the month, a daily chart,
 * product ratings), visitors and client errors. Views and carts of the team are not counted.
 */
type View = "sales" | "visitors" | "errors";

export function StatsTab({ onLocked }: { onLocked: () => void }) {
  const { t } = useTranslation("panel");
  const [view, setView] = useState<View>("sales");
  const [errors, setErrors] = useState(0);
  useEffect(() => {
    panelApi.clientErrors().then((items) => setErrors(items.filter((item) => !item.resolved).length)).catch(() => undefined);
  }, [view]);

  return (
    <section className="sp-wrap studio-section stats">
      <div className="stats-seg stats-views" role="tablist" aria-label={t("stats.section")}>
        {(["sales", "visitors", "errors"] as const).map((value) => (
          <button type="button" role="tab" key={value} aria-selected={view === value} className={view === value ? "is-active" : ""} onClick={() => setView(value)}>
            {t(`stats.views.${value}`)}{value === "errors" && errors > 0 && <span className="stats-views__count">{errors}</span>}
          </button>
        ))}
      </div>
      {view === "sales" && <SalesStats onLocked={onLocked} />}
      {view === "visitors" && <VisitorsStats onLocked={onLocked} onShowErrors={() => setView("errors")} />}
      {view === "errors" && <ErrorsList onLocked={onLocked} onChange={setErrors} />}
    </section>
  );
}

function SalesStats({ onLocked }: { onLocked: () => void }) {
  const { t } = useTranslation("panel");
  const money = useMoney();
  const [period, setPeriod] = useState<StatsPeriod>("week");
  const [stats, setStats] = useState<PanelStats | null>(null);
  const [failed, setFailed] = useState(false);
  const [metric, setMetric] = useState<Metric>("leads");

  const load = useCallback(() => {
    setFailed(false);
    panelApi.stats(period).then(setStats).catch((failure) => (failure instanceof PanelLocked ? onLocked() : setFailed(true)));
  }, [period, onLocked]);
  useEffect(load, [load]);

  const compare = t(`stats.compare.${period}`);
  const metrics = METRICS.map((value) => ({ value, label: t(`stats.metrics.${value}`) }));
  const numbers = stats?.summary[period];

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
        <p className="studio-hint">{t("stats.teamExcluded")}</p>
      </div>

      {failed && <p className="studio-error" role="alert">{t("stats.loadFailed")} <button type="button" className="link-btn" onClick={load}>{t("common.retry")}</button></p>}
      {!stats && !failed && <div className="studio-empty"><span className="spinner" /></div>}

      {stats && numbers && (
        <>
          <PeriodsStrip stats={stats} money={money} />

          <div className="stats-tiles">
            <Tile label={t("stats.tiles.leads")} value={numbers.current.leads} previous={numbers.previous.leads} compare={compare} accent />
            <Tile label={t("stats.tiles.shopOrders")} value={numbers.current.shop_orders} previous={numbers.previous.shop_orders} compare={compare} />
            <Tile label={t("stats.tiles.revenue")} value={numbers.current.revenue} previous={numbers.previous.revenue} compare={compare} money={money} />
            <Tile label={t("stats.tiles.average")} value={average(numbers.current)} previous={average(numbers.previous)} compare={compare} money={money} />
            <Tile label={t("stats.tiles.views")} value={numbers.current.views} previous={numbers.previous.views} compare={compare} />
            <Tile label={t("stats.tiles.cartAdds")} value={numbers.current.cart_adds} previous={numbers.previous.cart_adds} compare={compare} />
          </div>

          <div className="stats-grid">
            <article className="stats-card stats-card--wide">
              <header className="stats-card__head">
                <h2 className="stats-card__title">{t("stats.byDay")}</h2>
                <div className="stats-seg" role="group" aria-label={t("stats.chartMetric")}>
                  {metrics.map((item) => (
                    <button type="button" key={item.value} className={metric === item.value ? "is-active" : ""} onClick={() => setMetric(item.value)} aria-pressed={metric === item.value}>{item.label}</button>
                  ))}
                </div>
              </header>
              <DailyBars series={stats.series} metric={metric} metrics={metrics} />
            </article>

            <article className="stats-card">
              <h2 className="stats-card__title">{t("stats.shopFunnel")}</h2>
              <Funnel numbers={numbers.current} />
            </article>

            <article className="stats-card">
              <h2 className="stats-card__title">{t("stats.byKind")}</h2>
              <Shares items={stats.by_kind} empty={t("stats.noOrders")} />
              <h3 className="stats-card__sub">{t("stats.byService")}</h3>
              <Shares items={stats.by_service.map((item) => ({ ...item, label: item.label || t("stats.noService") }))} empty="—" />
              <h3 className="stats-card__sub">{t("stats.byStatus")}</h3>
              <Shares items={stats.by_status} empty="—" />
            </article>

            <article className="stats-card">
              <h2 className="stats-card__title">{t("stats.topViewed")}</h2>
              <Top items={stats.top_viewed} unit={t("stats.unitViews")} empty={t("stats.noViews")} money={money} />
            </article>
            <article className="stats-card stats-card--half">
              <h2 className="stats-card__title">{t("stats.topCarted")}</h2>
              <Top items={stats.top_carted} unit={t("stats.unitPieces")} empty={t("stats.noCarts")} money={money} />
            </article>
            <article className="stats-card stats-card--half">
              <h2 className="stats-card__title">{t("stats.topBought")}</h2>
              <Top items={stats.top_bought} unit={t("stats.unitPieces")} empty={t("stats.noPurchases")} money={money} showRevenue />
            </article>
          </div>
        </>
      )}
    </>
  );
}

const average = (numbers: StatsNumbers) => (numbers.shop_orders ? numbers.revenue / numbers.shop_orders : 0);

type Money = (amount: number) => string;

/** In one row: orders and revenue for the day, the week and the month at once. */
function PeriodsStrip({ stats, money }: { stats: PanelStats; money: Money }) {
  const { t } = useTranslation("panel");
  return (
    <div className="stats-strip">
      {PERIODS.map((item) => {
        const current = stats.summary[item].current;
        return (
          <div key={item} className={`stats-strip__cell${stats.period === item ? " is-active" : ""}`}>
            <span className="stats-strip__label">{t(`stats.periods.${item}`)}</span>
            <b>{current.leads} <small>{t("stats.ordersWord", { count: current.leads })}</small></b>
            <span className="stats-strip__sub">{t("stats.fromShop", { count: current.shop_orders })} · {money(current.revenue)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Tile({ label, value, previous, compare, money, accent }: { label: string; value: number; previous: number; compare: string; money?: Money; accent?: boolean }) {
  const { t } = useTranslation("panel");
  const delta = previous ? Math.round(((value - previous) / previous) * 100) : null;
  const direction = value > previous ? "up" : value < previous ? "down" : "same";
  return (
    <div className={`stats-tile${accent ? " stats-tile--accent" : ""}`}>
      <span className="stats-tile__label">{label}</span>
      <b className="stats-tile__value">{money ? money(Math.round(value * 100) / 100) : value.toLocaleString(panelLocale())}</b>
      <span className={`stats-tile__delta is-${direction}`}>
        {direction === "up" ? "▲" : direction === "down" ? "▼" : "•"}{" "}
        {delta !== null ? `${delta > 0 ? "+" : ""}${delta}%` : previous === value ? t("stats.noChange") : t("stats.wasZero")} {compare}
      </span>
    </div>
  );
}

function Funnel({ numbers }: { numbers: StatsNumbers }) {
  const { t } = useTranslation("panel");
  const steps = [
    { label: t("stats.funnel.viewed"), value: numbers.views },
    { label: t("stats.funnel.carted"), value: numbers.cart_adds },
    { label: t("stats.funnel.ordered"), value: numbers.shop_orders },
  ];
  const max = Math.max(...steps.map((step) => step.value), 1);
  return (
    <ol className="stats-funnel">
      {steps.map((step, index) => {
        const before = index ? steps[index - 1].value : 0;
        return (
          <li key={step.label}>
            <div className="stats-funnel__row"><span>{step.label}</span><b>{step.value}</b></div>
            <div className="stats-meter"><span style={{ width: `${(step.value / max) * 100}%` }} /></div>
            {index > 0 && <em>{before ? t("stats.ofPrevious", { percent: Math.round((step.value / before) * 100) }) : "—"}</em>}
          </li>
        );
      })}
    </ol>
  );
}

function Shares({ items, empty }: { items: StatsShare[]; empty: string }) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  if (!total) return <p className="studio-hint">{empty}</p>;
  return (
    <ul className="stats-list">
      {items.map((item) => (
        <li key={String(item.value)}>
          <div className="stats-list__row"><span>{item.label}</span><b>{item.count} <small>{Math.round((item.count / total) * 100)}%</small></b></div>
          <div className="stats-meter"><span style={{ width: `${(item.count / total) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

function Top({ items, unit, empty, money, showRevenue }: { items: StatsProduct[]; unit: string; empty: string; money: Money; showRevenue?: boolean }) {
  const { t } = useTranslation("panel");
  if (!items.length) return <p className="studio-hint">{empty}</p>;
  const max = items[0].count || 1;
  return (
    <ol className="stats-top">
      {items.map((item, index) => (
        <li key={`${item.product}-${item.title}`}>
          <span className="stats-top__rank">{index + 1}</span>
          {item.image ? <img src={item.image} alt="" loading="lazy" /> : <span className="stats-top__noimg" aria-hidden="true" />}
          <div className="stats-top__body">
            <div className="stats-list__row">
              <span title={item.title}>{item.title}</span>
              <b>{item.count} <small>{unit}</small></b>
            </div>
            <div className="stats-meter"><span style={{ width: `${(item.count / max) * 100}%` }} /></div>
            {showRevenue && item.revenue > 0 && <em>{money(Math.round(item.revenue * 100) / 100)} · {t("stats.ordersCount", { count: item.times })}</em>}
          </div>
        </li>
      ))}
    </ol>
  );
}
