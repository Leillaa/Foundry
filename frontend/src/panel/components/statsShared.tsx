import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { StatsPeriod } from "../api";
import { panelLocale, panelT } from "../i18n";

/** Shared by the statistics views: periods, a daily chart and dates. */

/**
 * How the panel names the pages of the site: keys “pageNames./path” in the panel locales.
 * Paths come without the language prefix. A page with no name is shown by its path.
 */
export const pageName = (page: string) => panelT(`pageNames.${page}` as never, { defaultValue: page, nsSeparator: false });

export const PERIODS: StatsPeriod[] = ["day", "week", "month"];

type DayRow<M extends string> = { date: string } & Record<M, number>;

/** Bars by day for 30 days with a tooltip: every number of the day, the chosen one highlighted. */
export function DailyBars<M extends string>({ series, metric, metrics }: { series: DayRow<M>[]; metric: M; metrics: { value: M; label: string }[] }) {
  const { t } = useTranslation("panel");
  const [hover, setHover] = useState<number | null>(null);
  const label = metrics.find((item) => item.value === metric)!.label;
  const values = series.map((day) => day[metric]);
  const max = Math.max(...values, 1);
  const total = values.reduce((sum, value) => sum + value, 0);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const point = hover !== null ? series[hover] : null;

  return (
    <div className="stats-bars">
      <p className="stats-bars__total">{t("stats.total30", { label })} <b>{total.toLocaleString(panelLocale())}</b></p>
      <div className="stats-bars__plot" onMouseLeave={() => setHover(null)}>
        <div className="stats-bars__grid" aria-hidden="true">
          {[...ticks].reverse().map((tick) => <span key={tick} style={{ bottom: `${(tick / top) * 100}%` }}><i>{tick}</i></span>)}
        </div>
        <div className="stats-bars__cols" role="list" aria-label={t("stats.byDayOf", { label })}>
          {series.map((day, index) => (
            <div
              key={day.date} role="listitem" className={`stats-bars__col${hover === index ? " is-hover" : ""}`}
              onMouseEnter={() => setHover(index)} onFocus={() => setHover(index)} tabIndex={0}
              aria-label={`${dayLabel(day.date)}: ${day[metric]}`}
            >
              <span className="stats-bars__bar" style={{ height: `${(day[metric] / top) * 100}%` }} />
            </div>
          ))}
        </div>
        {point && hover !== null && (
          <div className="stats-tip" style={{ left: `${((hover + 0.5) / series.length) * 100}%` }} role="status">
            <b>{dayLabel(point.date, true)}</b>
            {metrics.map((item) => (
              <span key={item.value} className={item.value === metric ? "is-on" : ""}>{item.label}: {point[item.value]}</span>
            ))}
          </div>
        )}
      </div>
      <div className="stats-bars__axis" aria-hidden="true">
        {series.map((day, index) => <span key={day.date}>{index % 5 === 4 || index === 0 ? dayLabel(day.date) : ""}</span>)}
      </div>
    </div>
  );
}

function niceTicks(max: number) {
  const step = max <= 4 ? 1 : max <= 10 ? 2 : Math.pow(10, Math.floor(Math.log10(max / 2))) * ([1, 2, 5].find((value) => max / (value * Math.pow(10, Math.floor(Math.log10(max / 2)))) <= 5) ?? 10);
  const ticks = [];
  for (let tick = 0; tick < max + step; tick += step) ticks.push(tick);
  return ticks;
}

export function dayLabel(iso: string, long = false) {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString(panelLocale(), long ? { weekday: "short", day: "numeric", month: "long" } : { day: "numeric", month: "short" }).replace(".", "");
}
