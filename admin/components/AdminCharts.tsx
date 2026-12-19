/* Two simple charts, one colour each:
   ColumnChart — a value over time (sales per day, orders per hour).
   RankedBars  — biggest first (sales per category, best sellers).
   Hover or Tab to a bar to see its value; "Show as table" lists every number. */
import { useState } from "react";
import styles from "./AdminCharts.module.css";

export type ChartPoint = { label: string; axisLabel?: string; value: number; detail?: string };

// Clean steps for the left-hand numbers: 1 / 2 / 5 / 10 / 20 / 50 … (so 0, 10K, 20K, 30K)
function niceScale(maxValue: number) {
  if (maxValue <= 0) return { top: 1, ticks: [0, 1] };
  const roughStep = maxValue / 4;
  const power = 10 ** Math.floor(Math.log10(roughStep));
  const step = [1, 2, 5, 10].map((multiple) => multiple * power).find((candidate) => candidate >= roughStep)!;
  const top = step * Math.ceil(maxValue / step);
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step) };
}
const compactTick = (value: number) => (value >= 10_000 ? `${Math.round(value / 1000)}K` : value.toLocaleString("en-IN"));

function ChartTable({ caption, points, formatValue, valueHeader }: { caption: string; points: ChartPoint[]; formatValue: (value: number) => string; valueHeader: string }) {
  return (
    <table className={styles["chart-table-view"]}>
      <caption className="admin-visually-hidden">{caption}</caption>
      <thead><tr><th scope="col">{caption.split(",")[0]}</th><th scope="col">{valueHeader}</th></tr></thead>
      <tbody>
        {points.map((point) => (
          <tr key={point.label}><td>{point.label}</td><td>{formatValue(point.value)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

type ColumnChartProps = {
  chartLabel: string;      // e.g. "Sales per day, last 14 days"
  valueHeader: string;     // e.g. "Sales"
  points: ChartPoint[];
  formatValue: (value: number) => string;
  showEveryNthAxisLabel?: number;
};

export function ColumnChart({ chartLabel, valueHeader, points, formatValue, showEveryNthAxisLabel = 1 }: ColumnChartProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [isTableShown, setIsTableShown] = useState(false);
  const { top: scaleTop, ticks } = niceScale(Math.max(...points.map((point) => point.value)));
  const activePoint = activeIndex === null ? null : points[activeIndex];
  const tooltipSide = activeIndex === null ? "" : activeIndex < points.length * .2 ? "start" : activeIndex > points.length * .8 ? "end" : "middle";

  return (
    <figure className={styles["chart-figure"]}>
      {isTableShown ? (
        <ChartTable caption={chartLabel} points={points} formatValue={formatValue} valueHeader={valueHeader} />
      ) : (
        <div className={styles["column-chart"]}>
          <div className={styles["column-chart-axis"]} aria-hidden="true">
            {[...ticks].reverse().map((tick) => <span key={tick}>{compactTick(tick)}</span>)}
          </div>
          <div className={styles["column-chart-plot"]} role="group" aria-label={chartLabel} onPointerLeave={() => setActiveIndex(null)}>
            {ticks.map((tick) => <span key={tick} className={styles["column-chart-gridline"]} style={{ bottom: `${(tick / scaleTop) * 100}%` }} />)}
            {points.map((point, index) => (
              <button
                key={point.label}
                type="button"
                className={`${styles["column-chart-slot"]} ${activeIndex === index ? styles["column-chart-slot-active"] : ""}`}
                aria-label={`${point.label}: ${formatValue(point.value)}${point.detail ? `, ${point.detail}` : ""}`}
                onPointerEnter={() => setActiveIndex(index)}
                onFocus={() => setActiveIndex(index)}
                onBlur={() => setActiveIndex(null)}
              >
                <span className={styles["column-chart-bar"]} style={{ height: `${(point.value / scaleTop) * 100}%` }} />
              </button>
            ))}
            {activePoint && (
              <div
                className={`${styles["chart-tooltip"]} ${styles[`chart-tooltip-${tooltipSide}`]}`}
                style={{ left: `${((activeIndex! + .5) / points.length) * 100}%`, bottom: `calc(${(activePoint.value / scaleTop) * 100}% + 10px)` }}
                aria-hidden="true"
              >
                <b>{activePoint.label}</b>
                <span>{formatValue(activePoint.value)}</span>
                {activePoint.detail && <small>{activePoint.detail}</small>}
              </div>
            )}
          </div>
          <div className={styles["column-chart-x-labels"]} aria-hidden="true">
            {points.map((point, index) => (
              <span key={point.label}>{index % showEveryNthAxisLabel === 0 ? point.axisLabel ?? point.label : ""}</span>
            ))}
          </div>
        </div>
      )}
      <button type="button" className={styles["chart-table-toggle"]} onClick={() => setIsTableShown(!isTableShown)}>
        {isTableShown ? "Show as chart" : "Show as table"}
      </button>
    </figure>
  );
}

type RankedBarsProps = {
  chartLabel: string;
  valueHeader: string;
  points: ChartPoint[];    // already sorted biggest first
  formatValue: (value: number) => string;
};

export function RankedBars({ chartLabel, valueHeader, points, formatValue }: RankedBarsProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [isTableShown, setIsTableShown] = useState(false);
  const largest = Math.max(...points.map((point) => point.value), 1);
  const total = points.reduce((sum, point) => sum + point.value, 0);

  return (
    <figure className={styles["chart-figure"]}>
      {isTableShown ? (
        <ChartTable caption={chartLabel} points={points} formatValue={formatValue} valueHeader={valueHeader} />
      ) : (
        <ol className={styles["ranked-bars"]} aria-label={chartLabel} onPointerLeave={() => setActiveIndex(null)}>
          {points.map((point, index) => (
            <li key={point.label}>
              <button
                type="button"
                className={`${styles["ranked-bar-row"]} ${activeIndex === index ? styles["ranked-bar-row-active"] : ""}`}
                aria-label={`${point.label}: ${formatValue(point.value)}, ${Math.round((point.value / total) * 100)}% of all`}
                onPointerEnter={() => setActiveIndex(index)}
                onFocus={() => setActiveIndex(index)}
                onBlur={() => setActiveIndex(null)}
              >
                <span className={styles["ranked-bar-label"]}>{point.label}</span>
                <span className={styles["ranked-bar-track"]}>
                  <span className={styles["ranked-bar-fill"]} style={{ width: `${(point.value / largest) * 100}%` }} />
                  <span className={styles["ranked-bar-value"]}>{formatValue(point.value)}</span>
                </span>
                {activeIndex === index && (
                  <span className={styles["ranked-bar-tooltip"]} aria-hidden="true">
                    {Math.round((point.value / total) * 100)}% of all{point.detail ? ` · ${point.detail}` : ""}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ol>
      )}
      <button type="button" className={styles["chart-table-toggle"]} onClick={() => setIsTableShown(!isTableShown)}>
        {isTableShown ? "Show as chart" : "Show as table"}
      </button>
    </figure>
  );
}
