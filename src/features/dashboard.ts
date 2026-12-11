import ApexCharts, { type ApexOptions } from 'apexcharts';
import { Alpine } from '../alpine';
import { buildDailySeries, chartTxns, filterTxns } from '../calc/series';
import { txnsStore } from '../data/transactions';
import { filterStore, navsStore, schemesStore } from '../stores';
import type { DailyPoint, Scheme, Txn } from '../types';
import up from '../unpoly';
import { trendIcon } from './icons';

/** One dashboard card: a scheme's (or the portfolio's) value history. */
interface CardModel {
  key: string;
  title: string;
  points: DailyPoint[];
}

const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

function percent(points: DailyPoint[]): number {
  const last = points[points.length - 1];
  if (!last || last.invested === 0) return 0;
  return ((last.running - last.invested) / last.invested) * 100;
}

/** Equity schemes first, then hybrids, each by id (Scheme.go sort parity). */
function orderedSchemes(schemes: Scheme[]): Scheme[] {
  const equity = schemes.filter((s) => s.typeId === 1).sort((a, b) => a.id - b.id);
  const hybrid = schemes.filter((s) => s.typeId !== 1).sort((a, b) => a.id - b.id);
  return [...equity, ...hybrid];
}

function groupByScheme(txns: Txn[]): Map<number, Txn[]> {
  const groups = new Map<number, Txn[]>();
  for (const t of txns) {
    const list = groups.get(t.scheme) ?? [];
    list.push(t);
    groups.set(t.scheme, list);
  }
  return groups;
}

function chartOptions(points: DailyPoint[], showInvested: boolean, height: number): ApexOptions {
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue('--ink-soft').trim();
  const accent = styles.getPropertyValue('--accent').trim();
  const grid = styles.getPropertyValue('--border').trim();
  const invested: ApexOptions['series'] = [
    { name: 'Invested', data: points.map((p) => [p.date, Math.round(p.invested)]) },
    { name: 'Running', data: points.map((p) => [p.date, Math.round(p.running)]) },
  ];
  return {
    chart: {
      type: 'area',
      height,
      background: 'transparent',
      fontFamily: 'inherit',
      toolbar: { show: false },
      zoom: { enabled: false },
      animations: { enabled: false },
    },
    theme: { mode: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light' },
    series: showInvested
      ? invested
      : [{ name: 'Profit/Loss', data: points.map((p) => [p.date, Math.round(p.profit)]) }],
    colors: showInvested ? [ink, accent] : [accent],
    stroke: { curve: 'straight', width: 2 },
    fill: { type: 'gradient', opacity: 0.12 },
    dataLabels: { enabled: false },
    legend: { show: showInvested },
    xaxis: {
      type: 'datetime',
      tickAmount: 6,
      labels: { style: { colors: ink } },
      axisBorder: { color: grid },
      axisTicks: { color: grid },
    },
    yaxis: { labels: { formatter: (v: number | null) => compact.format(Number(v ?? 0)), style: { colors: ink } } },
    grid: { borderColor: grid },
    tooltip: { x: { format: 'dd MMM yyyy' }, y: { formatter: (v: number | null) => `₹${Number(v ?? 0).toLocaleString('en-IN')}` } },
  } as ApexOptions;
}

/** Latest / highest / lowest profit-loss row (Go Profit/Loss card parity). */
function statRow(points: DailyPoint[]): HTMLElement {
  const profits = points.map((p) => p.profit);
  const latest = points[points.length - 1];
  const highest = Math.max(...profits);
  const lowest = Math.min(...profits);
  const at = (i: number) => `${money.format(Math.round(profits[i]))} (${points[i].date})`;

  const row = document.createElement('div');
  row.className = 'stat-mini';
  for (const [label, value, cls] of [
    ['Latest', latest ? at(points.length - 1) : '—', ''],
    ['Highest', at(profits.indexOf(highest)), 'gain'],
    ['Lowest', at(profits.indexOf(lowest)), 'loss'],
  ] as const) {
    const span = document.createElement('span');
    if (cls) span.className = cls;
    span.append(`${label} `);
    const b = document.createElement('b');
    b.textContent = value;
    span.appendChild(b);
    row.appendChild(span);
  }
  return row;
}

/** Dashboard parity with the Go app: XIRR headline + Profit/Loss, All, and per-fund cards. */
export function initDashboard(host: HTMLElement): () => void {
  const gridEl = host.querySelector<HTMLElement>('#dashboard-cards');
  if (!gridEl) return () => {};
  const grid: HTMLElement = gridEl;

  let charts: ApexCharts[] = [];
  let stopped = false;

  function destroyAll(): void {
    for (const chart of charts) chart.destroy();
    charts = [];
  }

  function render(): void {
    const schemes = schemesStore().list;
    const filter = filterStore();
    const txns = chartTxns(filterTxns(txnsStore().list, filter), schemes);
    const navs = navsStore().data;

    const overall = buildDailySeries(txns, navs);
    const sub = host.querySelector<HTMLElement>('#dashboard-sub');
    if (sub) {
      const selected = schemes.find((s) => s.id === filter.schemeId);
      sub.textContent = selected ? selected.name : '';
    }

    grid.replaceChildren();
    destroyAll();
    if (!overall.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No transactions match the selected filter';
      grid.appendChild(empty);
      return;
    }

    const groups = groupByScheme(txns);
    const cards: CardModel[] = [
      { key: 'profit', title: 'Profit/Loss', points: overall },
      ...(filter.schemeId === 0 ? [{ key: 'all', title: 'All', points: overall }] : []),
      ...orderedSchemes(schemes)
        .filter((s) => groups.has(s.id))
        .map((s) => ({
          key: `scheme-${s.id}`,
          title: s.name,
          points: buildDailySeries(groups.get(s.id)!, navs),
        })),
    ];

    for (const card of cards) {
      const el = document.createElement('article');
      el.className = 'card fund-card';

      const head = document.createElement('div');
      head.className = 'card-head';
      const title = document.createElement('span');
      title.className = 'card-title';
      title.textContent = card.title;
      const pct = percent(card.points);
      const badge = document.createElement('span');
      badge.className = `badge ${pct >= 0 ? 'gain' : 'loss'}`;
      badge.append(`${pct.toFixed(2)}%`, trendIcon(pct >= 0));
      head.append(title, badge);
      el.appendChild(head);

      if (card.key === 'profit') el.appendChild(statRow(card.points));
      if (card.key.startsWith('scheme-')) {
        title.classList.add(pct >= 0 ? 'gain' : 'loss', 'linkish');
        title.title = 'Show only this scheme';
        title.addEventListener('click', () => {
          filterStore().schemeId = Number(card.key.slice(7));
        });
      }

      const mount = document.createElement('div');
      mount.className = 'chart chart-card';
      el.appendChild(mount);
      grid.appendChild(el);

      // Numeric height from the CSS class: apexcharts' '100%' adds its axis/
      // legend space on top of the container and overflows the card, and
      // clientHeight is 0 while the auth gate still hides the page.
      const height = Math.round(parseFloat(getComputedStyle(mount).height)) || 300;
      const chart = new ApexCharts(mount, chartOptions(card.points, card.key !== 'profit', height));
      charts.push(chart);
      chart.render().catch((err: unknown) => console.error('chart render failed', err));
    }
  }

  const stop = Alpine.effect(() => {
    if (!txnsStore().loaded || !navsStore().loaded || !schemesStore().loaded) return;
    // Touch the filter so edits to it re-render.
    const filter = filterStore();
    void filter.schemeId;
    void filter.startDate;
    void filter.endDate;
    if (!stopped) render();
  });

  const onTheme = (): void => {
    if (!stopped) render();
  };
  document.addEventListener('theme:change', onTheme);

  // Chart heights/widths are measured at render time; re-render after the
  // viewport crosses a breakpoint.
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  const onResize = (): void => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!stopped) render();
    }, 200);
  };
  window.addEventListener('resize', onResize);

  return () => {
    stopped = true;
    stop();
    clearTimeout(resizeTimer);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('theme:change', onTheme);
    destroyAll();
    grid.replaceChildren();
  };
}

up.compiler('[data-view="dashboard"]', (host: HTMLElement) => {
  return initDashboard(host);
});
