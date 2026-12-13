import ApexCharts, { type ApexOptions } from 'apexcharts';
import { Alpine } from '../alpine';
import {
  allocationBy,
  bestWorst,
  bestWorstTxns,
  concentration,
  contributionRhythm,
  contributionsSeries,
  fundStats,
  lifetimeStats,
  moneyMultiple,
  monthlyReturns,
  navFreshness,
  periodStats,
  rollingReturns,
  txnStats,
  type AllocationSlice,
  type BestWorst,
  type BestWorstTxns,
  type ConcentrationStat,
  type ContributionPoint,
  type ContributionRhythm,
  type FundStat,
  type HeatmapRow,
  type LifetimeStat,
  type NavFreshness,
  type PeriodStat,
  type RollingStat,
  type TxnStat,
} from '../calc/analytics';
import { portfolioRisk, RISK_FREE_RATE, type RiskStat } from '../calc/risk';
import { chartTxns, filterTxns } from '../calc/series';
import { txnsStore } from '../data/transactions';
import { fetchFundMeta, type FundMeta } from '../data/fundMeta';
import { filterStore, navsStore, schemesStore } from '../stores';
import up from '../unpoly';
import type { Scheme } from '../types';

const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const monthFmt = new Intl.DateTimeFormat('en', { month: 'short', year: '2-digit' });
const qty = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });

/** Categorical palette that stays legible on both light and dark themes. */
const PALETTE = ['#14a598', '#4a90d9', '#d9a441', '#9b7bd4', '#d96a8a', '#5cb85c', '#e07a4f', '#7f9aa6', '#6d7fd9'];

type FundSortKey =
  | 'scheme'
  | 'firstBuy'
  | 'days'
  | 'invested'
  | 'current'
  | 'profit'
  | 'returnPct'
  | 'xirrRate'
  | 'dayChangePct'
  | 'avgCost'
  | 'moneyMultiple'
  | 'timingEffect'
  | 'trailing1y'
  | 'trailing3y'
  | 'trailing5y';

type PeriodSortKey = 'label' | 'startValue' | 'netInvested' | 'profit' | 'returnPct' | 'xirrRate';

function cell(text: string, className = ''): HTMLTableCellElement {
  const td = document.createElement('td');
  if (className) td.className = className;
  td.textContent = text;
  return td;
}

function toneClass(value: number | null): string {
  if (value == null) return '';
  return value >= 0 ? 'gain' : 'loss';
}

function money$(value: number | null): string {
  return value == null ? '—' : money.format(Math.round(value));
}

function pct(value: number | null, digits = 2): string {
  return value == null ? '—' : `${value.toFixed(digits)}%`;
}

/** Percentage points, used by the timing-effect column. */
function points$(value: number | null): string {
  return value == null ? '—' : `${value >= 0 ? '+' : ''}${value.toFixed(2)} pp`;
}

function multiple(value: number | null): string {
  return value == null ? '—' : `${value.toFixed(2)}×`;
}

function avgCost$(value: number | null): string {
  return value == null ? '—' : value.toFixed(4);
}

function addTxnLink(): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = './manage.html';
  a.setAttribute('up-target', '#main');
  a.setAttribute('up-layer', 'new');
  a.setAttribute('up-size', 'medium');
  a.setAttribute('up-history', 'false');
  a.textContent = 'Add a transaction';
  return a;
}

/** Block-level empty state with the add-transaction call to action. */
function emptyNote(text: string): HTMLElement {
  const p = document.createElement('p');
  p.className = 'empty';
  p.append(text, ' · ', addTxnLink());
  return p;
}

/** Table-body empty state spanning every column. */
function emptyRow(colSpan: number, text: string): HTMLTableRowElement {
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.colSpan = colSpan;
  td.className = 'empty';
  td.append(text, ' · ', addTxnLink());
  tr.appendChild(td);
  return tr;
}

/** Numeric/string comparison with missing values last in either direction. */
function compareValues(av: string | number | null, bv: string | number | null, dir: 1 | -1): number {
  if (typeof av === 'string' || typeof bv === 'string') {
    return String(av).localeCompare(String(bv)) * dir;
  }
  if (av == null || bv == null) return av == null ? (bv == null ? 0 : 1) : -1;
  return (av - bv) * dir;
}

/** 7 fixed heat tones: strong / medium / weak gain and loss, plus neutral. */
function heatLevel(value: number | null): string {
  if (value == null || Math.abs(value) < 1e-9) return 'hm-n';
  const magnitude = Math.abs(value) >= 3 ? 's' : Math.abs(value) >= 1 ? 'm' : 'w';
  return `hm-${magnitude}${value > 0 ? 'g' : 'l'}`;
}

function initStats(host: HTMLElement): () => void {
  const fundsEl = host.querySelector<HTMLElement>('#stats-funds-body');
  const periodsEl = host.querySelector<HTMLElement>('#stats-periods-body');
  const fundsTheadEl = host.querySelector<HTMLElement>('#stats-funds thead');
  const periodsTheadEl = host.querySelector<HTMLElement>('#stats-periods thead');
  const allocationEl = host.querySelector<HTMLElement>('#stats-allocation');
  const concentrationEl = host.querySelector<HTMLElement>('#stats-concentration');
  const contributionsEl = host.querySelector<HTMLElement>('#stats-contributions');
  const heatmapEl = host.querySelector<HTMLElement>('#stats-heatmap');
  const bestEl = host.querySelector<HTMLElement>('#stats-best');
  const worstEl = host.querySelector<HTMLElement>('#stats-worst');
  const bestTxnEl = host.querySelector<HTMLElement>('#stats-best-txn');
  const worstTxnEl = host.querySelector<HTMLElement>('#stats-worst-txn');
  const pulseEl = host.querySelector<HTMLElement>('#stats-pulse');
  const assetMixEl = host.querySelector<HTMLElement>('#stats-asset-mix');
  const riskEl = host.querySelector<HTMLElement>('#stats-risk');
  const drawdownEl = host.querySelector<HTMLElement>('#stats-drawdown');
  const rollingEl = host.querySelector<HTMLElement>('#stats-rolling');
  const overlapEl = host.querySelector<HTMLElement>('#stats-overlap');
  const qualityEl = host.querySelector<HTMLElement>('#stats-fund-quality');
  const sub = host.querySelector<HTMLElement>('#stats-sub');
  if (!fundsEl || !periodsEl || !fundsTheadEl || !periodsTheadEl) return () => {};

  const funds: HTMLElement = fundsEl;
  const periods: HTMLElement = periodsEl;
  const fundsThead: HTMLElement = fundsTheadEl;
  const periodsThead: HTMLElement = periodsTheadEl;
  const allocation: HTMLElement | null = allocationEl;
  const concentrationBody: HTMLElement | null = concentrationEl;
  const contributions: HTMLElement | null = contributionsEl;
  const heatmap: HTMLElement | null = heatmapEl;
  const bestCard: HTMLElement | null = bestEl;
  const worstCard: HTMLElement | null = worstEl;
  const bestTxnCard: HTMLElement | null = bestTxnEl;
  const worstTxnCard: HTMLElement | null = worstTxnEl;
  const pulse: HTMLElement | null = pulseEl;
  const assetMix: HTMLElement | null = assetMixEl;
  const riskBody: HTMLElement | null = riskEl;
  const drawdown: HTMLElement | null = drawdownEl;
  const rolling: HTMLElement | null = rollingEl;
  const overlap: HTMLElement | null = overlapEl;
  const quality: HTMLElement | null = qualityEl;

  let allocationChart: ApexCharts | null = null;
  let contributionsChart: ApexCharts | null = null;
  let drawdownChart: ApexCharts | null = null;
  let stopped = false;
  let fundMeta: FundMeta | null = null;
  let fundMetaReady = false;

  let fundRows: FundStat[] = [];
  let periodRows: PeriodStat[] = [];
  let fundSortKey: FundSortKey = 'profit';
  let fundSortDir: 1 | -1 = -1;
  let periodSortKey: PeriodSortKey | null = null;
  let periodSortDir: 1 | -1 = -1;

  void fetchFundMeta()
    .then((meta) => {
      fundMeta = meta;
    })
    .finally(() => {
      fundMetaReady = true;
      if (!stopped && txnsStore().loaded && navsStore().loaded && schemesStore().loaded) render();
    });

  function paintSortMarks(thead: HTMLElement, key: string | null, dir: 1 | -1): void {
    for (const th of thead.querySelectorAll<HTMLElement>('th[data-sort]')) {
      th.classList.toggle('sort-asc', key != null && th.dataset.sort === key && dir === 1);
      th.classList.toggle('sort-desc', key != null && th.dataset.sort === key && dir === -1);
    }
  }

  function compareFunds(a: FundStat, b: FundStat): number {
    const av = fundSortKey === 'scheme' ? a.name : a[fundSortKey];
    const bv = fundSortKey === 'scheme' ? b.name : b[fundSortKey];
    return compareValues(av, bv, fundSortDir);
  }

  function comparePeriods(a: PeriodStat, b: PeriodStat): number {
    if (!periodSortKey) return 0;
    return compareValues(a[periodSortKey], b[periodSortKey], periodSortDir);
  }

  function paintFunds(): void {
    funds.replaceChildren();
    if (!fundRows.length) {
      funds.appendChild(emptyRow(15, 'No holdings yet'));
      return;
    }
    for (const stat of [...fundRows].sort(compareFunds)) {
      const tr = document.createElement('tr');
      tr.append(
        cell(stat.name),
        cell(stat.firstBuy, 'num'),
        cell(String(stat.days), 'num'),
        cell(money$(stat.invested), 'num'),
        cell(money$(stat.current), 'num'),
        cell(money$(stat.profit), `num ${toneClass(stat.profit)}`),
        cell(pct(stat.returnPct), `num ${toneClass(stat.returnPct)}`),
        cell(pct(stat.xirrRate == null ? null : stat.xirrRate * 100), `num ${toneClass(stat.xirrRate)}`),
        cell(points$(stat.timingEffect), `num ${toneClass(stat.timingEffect)}`),
        cell(pct(stat.trailing1y), `num ${toneClass(stat.trailing1y)}`),
        cell(pct(stat.trailing3y), `num ${toneClass(stat.trailing3y)}`),
        cell(pct(stat.trailing5y), `num ${toneClass(stat.trailing5y)}`),
        cell(pct(stat.dayChangePct), `num ${toneClass(stat.dayChangePct)}`),
        cell(avgCost$(stat.avgCost), 'num'),
        cell(multiple(stat.moneyMultiple), `num ${toneClass(stat.moneyMultiple == null ? null : stat.moneyMultiple - 1)}`),
      );
      funds.appendChild(tr);
    }

    const totalInvested = fundRows.reduce((sum, s) => sum + s.invested, 0);
    const totalCurrent = fundRows.reduce((sum, s) => sum + s.current, 0);
    const totalProfit = totalCurrent - totalInvested;
    const totalMultiple = moneyMultiple(fundRows);
    const totalRow = document.createElement('tr');
    totalRow.className = 'total-row';
    totalRow.append(
      cell('All'),
      cell('—', 'num'),
      cell('—', 'num'),
      cell(money$(totalInvested), 'num'),
      cell(money$(totalCurrent), 'num'),
      cell(money$(totalProfit), `num ${toneClass(totalProfit)}`),
      cell(pct(totalInvested ? (totalProfit / totalInvested) * 100 : null), `num ${toneClass(totalProfit)}`),
      cell('—', 'num'),
      cell('—', 'num'),
      cell('—', 'num'),
      cell('—', 'num'),
      cell('—', 'num'),
      cell('—', 'num'),
      cell('—', 'num'),
      cell(multiple(totalMultiple), `num ${toneClass(totalMultiple == null ? null : totalMultiple - 1)}`),
    );
    funds.appendChild(totalRow);
  }

  function paintPeriods(): void {
    periods.replaceChildren();
    if (!periodRows.length) {
      periods.appendChild(emptyRow(6, 'No data yet'));
      return;
    }
    const rows = periodSortKey ? [...periodRows].sort(comparePeriods) : periodRows;
    for (const stat of rows) {
      const tr = document.createElement('tr');
      tr.append(
        cell(stat.label),
        cell(money$(stat.startValue), 'num'),
        cell(money$(stat.netInvested), 'num'),
        cell(money$(stat.profit), `num ${toneClass(stat.profit)}`),
        cell(pct(stat.returnPct), `num ${toneClass(stat.returnPct)}`),
        cell(pct(stat.xirrRate == null ? null : stat.xirrRate * 100), `num ${toneClass(stat.xirrRate)}`),
      );
      periods.appendChild(tr);
    }
  }

  function pulseTile(label: string, value: string, detail: string, tone = ''): HTMLElement {
    const el = document.createElement('div');
    el.className = 'stat';
    const labelEl = document.createElement('span');
    labelEl.className = 'stat-label';
    labelEl.textContent = label;
    const valueEl = document.createElement('span');
    valueEl.className = `stat-value${tone ? ` ${tone}` : ''}`;
    valueEl.textContent = value;
    const detailEl = document.createElement('span');
    detailEl.className = 'stat-sub';
    detailEl.textContent = detail;
    el.append(labelEl, valueEl, detailEl);
    return el;
  }

  function renderPulse(
    dayChange: number,
    dayPct: number | null,
    lifetime: LifetimeStat,
    rhythm: ContributionRhythm,
    fresh: NavFreshness,
  ): void {
    if (!pulse) return;
    pulse.replaceChildren(
      pulseTile('Day P/L', money$(dayChange), `${pct(dayPct)} today`, toneClass(dayChange)),
      pulseTile(
        'Lifetime P/L',
        money$(lifetime.profit),
        `${money$(lifetime.invested)} in · ${money$(lifetime.redeemed)} out`,
        toneClass(lifetime.profit),
      ),
      pulseTile(
        'Monthly investing',
        `${rhythm.months} months`,
        `avg ${money$(rhythm.avgMonthly)}/mo · ${rhythm.recentMonths} of last 12 months`,
      ),
      pulseTile(
        'NAV data',
        fresh.latest ?? '—',
        fresh.staleCount ? `${fresh.staleCount} of ${fresh.total} funds stale` : `all ${fresh.total} funds current`,
        fresh.staleCount ? 'loss' : '',
      ),
    );
  }

  function mixGroup(title: string, slices: AllocationSlice[]): HTMLElement | null {
    if (!slices.length) return null;
    const group = document.createElement('div');
    group.className = 'mix-group';
    const head = document.createElement('div');
    head.className = 'mix-head';
    head.textContent = title;
    const bar = document.createElement('div');
    bar.className = 'mix-bar';
    const legend = document.createElement('div');
    legend.className = 'mix-legend';

    slices.forEach((slice, index) => {
      const color = PALETTE[index % PALETTE.length];
      const segment = document.createElement('span');
      segment.className = 'mix-seg';
      segment.style.width = `${slice.pct}%`;
      segment.style.background = color;
      segment.title = `${slice.label}: ${pct(slice.pct, 1)}`;
      bar.appendChild(segment);

      const item = document.createElement('span');
      item.className = 'mix-item';
      const dot = document.createElement('span');
      dot.className = 'mix-dot';
      dot.style.background = color;
      item.append(dot, document.createTextNode(`${slice.label} ${pct(slice.pct, 1)}`));
      legend.appendChild(item);
    });

    group.append(head, bar, legend);
    return group;
  }

  function schemeName(schemes: Scheme[], id: number): string {
    return schemes.find((scheme) => scheme.id === id)?.name ?? `#${id}`;
  }

  function sectorSlices(): AllocationSlice[] {
    if (!fundMeta) return [];
    const totals = new Map<string, number>();
    let total = 0;
    for (const stat of fundRows) {
      if (stat.current <= 0) continue;
      for (const sector of fundMeta.schemes[String(stat.schemeId)]?.holdings?.sectors ?? []) {
        const value = (stat.current * sector.pct) / 100;
        totals.set(sector.industry, (totals.get(sector.industry) ?? 0) + value);
        total += value;
      }
    }
    return [...totals.entries()]
      .map(([label, value]) => ({ label, value, pct: total ? (value / total) * 100 : 0 }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
  }

  function renderAssetMix(schemes: Scheme[]): void {
    if (!assetMix) return;
    assetMix.replaceChildren();
    if (!fundRows.length) {
      assetMix.appendChild(emptyNote('No holdings yet'));
      return;
    }
    const groups = [
      mixGroup('Asset class', allocationBy(fundRows, schemes, 'asset')),
      mixGroup('Category', allocationBy(fundRows, schemes, 'category')),
      mixGroup('Fund house', allocationBy(fundRows, schemes, 'amc')),
      mixGroup('Sector exposure', sectorSlices()),
    ].filter((group): group is HTMLElement => group != null);
    assetMix.append(...groups);
  }

  function renderOverlap(schemes: Scheme[]): void {
    if (!overlap) return;
    overlap.replaceChildren();
    const data = fundMeta?.overlap;
    if (!data?.pairs.length) {
      overlap.appendChild(emptyNote('No overlap data yet'));
      return;
    }
    const mfToScheme = new Map<number, number>();
    for (const [id, meta] of Object.entries(fundMeta!.schemes)) mfToScheme.set(meta.mfId, Number(id));
    const held = new Set(fundRows.map((stat) => stat.schemeId));
    const pairs = data.pairs
      .map((pair) => ({ a: mfToScheme.get(pair.a), b: mfToScheme.get(pair.b), pct: pair.pct }))
      .filter(
        (pair): pair is { a: number; b: number; pct: number } =>
          pair.a != null && pair.b != null && held.has(pair.a) && held.has(pair.b),
      )
      .sort((a, b) => b.pct - a.pct)
      .slice(0, 10);
    if (!pairs.length) {
      overlap.appendChild(emptyNote('No overlap data yet'));
      return;
    }
    const note = document.createElement('p');
    note.className = 'sim-note';
    note.textContent = `Highest pairwise overlap ${pct(pairs[0].pct, 1)} · disclosure ${data.asOf}`;

    const table = document.createElement('table');
    table.className = 'table';
    const thead = document.createElement('thead');
    const head = document.createElement('tr');
    for (const [text, className] of [
      ['Fund A', ''],
      ['Fund B', ''],
      ['Overlap', 'num'],
    ] as const) {
      const th = document.createElement('th');
      if (className) th.className = className;
      th.textContent = text;
      head.appendChild(th);
    }
    thead.appendChild(head);
    table.appendChild(thead);
    const body = document.createElement('tbody');
    for (const pair of pairs) {
      const tr = document.createElement('tr');
      tr.append(
        cell(schemeName(schemes, pair.a)),
        cell(schemeName(schemes, pair.b)),
        cell(pct(pair.pct, 1), 'num'),
      );
      body.appendChild(tr);
    }
    table.appendChild(body);
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    wrap.appendChild(table);
    overlap.append(note, wrap);
  }

  function renderFundQuality(schemes: Scheme[]): void {
    if (!quality) return;
    quality.replaceChildren();
    if (!fundMeta) {
      quality.appendChild(emptyNote('No fund metadata yet'));
      return;
    }
    if (!fundRows.length) {
      quality.appendChild(emptyNote('No holdings yet'));
      return;
    }
    const horizon = (stat: FundStat) => {
      const metrics = fundMeta?.schemes[String(stat.schemeId)]?.metrics;
      return metrics?.['3Y'] ?? metrics?.['1Y'] ?? null;
    };
    const rows = [...fundRows].sort((a, b) => (horizon(b)?.alpha ?? -Infinity) - (horizon(a)?.alpha ?? -Infinity));

    const table = document.createElement('table');
    table.className = 'table';
    const thead = document.createElement('thead');
    const head = document.createElement('tr');
    for (const [text, className] of [
      ['Fund', ''],
      ['TER', 'num'],
      ['Benchmark', ''],
      ['α', 'num'],
      ['β', 'num'],
      ['Upside', 'num'],
      ['Downside', 'num'],
      ['Sharpe', 'num'],
    ] as const) {
      const th = document.createElement('th');
      if (className) th.className = className;
      th.textContent = text;
      head.appendChild(th);
    }
    thead.appendChild(head);
    table.appendChild(thead);
    const body = document.createElement('tbody');
    for (const stat of rows) {
      const meta = fundMeta.schemes[String(stat.schemeId)];
      const h = horizon(stat);
      trAppend(body, [
        [schemeName(schemes, stat.schemeId), ''],
        [meta?.ter ? `${meta.ter.latest.toFixed(2)}%` : '—', 'num'],
        [meta?.metrics?.benchmark ?? '—', ''],
        [h ? `${h.alpha >= 0 ? '+' : ''}${h.alpha.toFixed(2)}%` : '—', `num ${h ? toneClass(h.alpha) : ''}`],
        [h ? h.beta.toFixed(2) : '—', 'num'],
        [h ? pct(h.upsideCapture, 1) : '—', 'num'],
        [h ? pct(h.downsideCapture, 1) : '—', 'num'],
        [h ? h.sharpe.toFixed(2) : '—', 'num'],
      ]);
    }
    table.appendChild(body);
    quality.appendChild(table);
  }

  function trAppend(body: HTMLElement, values: [string, string][]): void {
    const tr = document.createElement('tr');
    for (const [text, className] of values) {
      const td = document.createElement('td');
      if (className) td.className = className;
      td.textContent = text;
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }

  function riskMetric(label: string, value: string, detail: string, tone = ''): HTMLElement {
    const el = document.createElement('div');
    el.className = 'risk-metric';
    const labelEl = document.createElement('span');
    labelEl.className = 'stat-label';
    labelEl.textContent = label;
    const valueEl = document.createElement('span');
    valueEl.className = `risk-value${tone ? ` ${tone}` : ''}`;
    valueEl.textContent = value;
    const detailEl = document.createElement('span');
    detailEl.className = 'stat-sub';
    detailEl.textContent = detail;
    el.append(labelEl, valueEl, detailEl);
    return el;
  }

  function renderDrawdownChart(risk: RiskStat): void {
    if (!drawdown) return;
    drawdownChart?.destroy();
    drawdownChart = null;
    drawdown.replaceChildren();
    if (risk.series.length < 2) {
      drawdown.appendChild(emptyNote('No drawdown history yet'));
      return;
    }
    const styles = getComputedStyle(document.documentElement);
    const muted = styles.getPropertyValue('--muted').trim();
    const border = styles.getPropertyValue('--border').trim();
    const options: ApexOptions = {
      chart: {
        type: 'area',
        height: Math.round(parseFloat(getComputedStyle(drawdown).height)) || 180,
        background: 'transparent',
        fontFamily: 'inherit',
        animations: { enabled: false },
        toolbar: { show: false },
        zoom: { enabled: false },
      },
      theme: { mode: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light' },
      series: [
        {
          name: 'Drawdown',
          data: risk.series.map((point) => ({ x: point.date, y: Number((point.drawdown * 100).toFixed(2)) })),
        },
      ],
      colors: [styles.getPropertyValue('--loss').trim()],
      stroke: { curve: 'smooth', width: 1.5 },
      fill: {
        type: 'gradient',
        gradient: { shadeIntensity: 0.2, opacityFrom: 0.25, opacityTo: 0.02 },
      },
      dataLabels: { enabled: false },
      grid: { borderColor: border, strokeDashArray: 4 },
      xaxis: {
        type: 'datetime',
        labels: { style: { colors: muted } },
        axisBorder: { color: border },
        axisTicks: { color: border },
      },
      yaxis: {
        labels: { formatter: (value: number) => `${value.toFixed(1)}%`, style: { colors: muted } },
      },
      tooltip: {
        x: { format: 'dd MMM yyyy' },
        y: { formatter: (value: number) => `${value.toFixed(2)}%` },
      },
    };
    drawdownChart = new ApexCharts(drawdown, options);
    drawdownChart.render().catch((err: unknown) => console.error('drawdown render failed', err));
  }

  function renderRisk(risk: RiskStat): void {
    if (!riskBody) return;
    riskBody.replaceChildren();
    const maxDrawdown = risk.maxDrawdown == null ? null : risk.maxDrawdown * 100;
    const currentDrawdown = risk.currentDrawdown == null ? null : risk.currentDrawdown * 100;
    const grid = document.createElement('div');
    grid.className = 'risk-grid';
    grid.append(
      riskMetric(
        'TWR annualized',
        pct(risk.annualizedTwr == null ? null : risk.annualizedTwr * 100),
        'removes contribution timing',
        toneClass(risk.annualizedTwr),
      ),
      riskMetric(
        'Volatility',
        pct(risk.volatility == null ? null : risk.volatility * 100),
        'annualized daily TWR',
      ),
      riskMetric('Max drawdown', pct(maxDrawdown), 'peak to trough', toneClass(maxDrawdown)),
      riskMetric('Current drawdown', pct(currentDrawdown), 'from peak', toneClass(currentDrawdown)),
      riskMetric(
        'Sharpe',
        risk.sharpe == null ? '—' : risk.sharpe.toFixed(2),
        `risk-free ${pct(RISK_FREE_RATE * 100, 1)}`,
      ),
      riskMetric('Sortino', risk.sortino == null ? '—' : risk.sortino.toFixed(2), 'downside deviation'),
    );
    riskBody.appendChild(grid);
    renderDrawdownChart(risk);
  }

  function renderRolling(rows: RollingStat[]): void {
    if (!rolling) return;
    rolling.replaceChildren();
    if (!rows.length) {
      rolling.appendChild(emptyNote('No NAV history yet'));
      return;
    }
    const table = document.createElement('table');
    table.className = 'table rolling-table';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    const headers: [string, string][] = [
      ['Fund', ''],
      ['1Y win', 'num'],
      ['1Y +%', 'num'],
      ['1Y worst', 'num'],
      ['1Y median', 'num'],
      ['1Y best', 'num'],
      ['3Y win', 'num'],
      ['3Y +%', 'num'],
      ['3Y worst', 'num'],
      ['3Y median', 'num'],
      ['3Y best', 'num'],
    ];
    for (const [text, className] of headers) {
      const th = document.createElement('th');
      if (className) th.className = className;
      th.textContent = text;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    const sorted = [...rows].sort(
      (a, b) =>
        (b.oneYear?.positivePct ?? b.threeYear?.positivePct ?? -1) -
        (a.oneYear?.positivePct ?? a.threeYear?.positivePct ?? -1),
    );
    for (const row of sorted) {
      const one = row.oneYear;
      const three = row.threeYear;
      const tr = document.createElement('tr');
      tr.append(
        cell(row.name),
        cell(one ? String(one.windows) : '—', 'num'),
        cell(one ? pct(one.positivePct, 1) : '—', `num ${one ? toneClass(one.positivePct - 50) : ''}`),
        cell(one ? pct(one.worst, 1) : '—', `num ${one ? toneClass(one.worst) : ''}`),
        cell(one ? pct(one.median, 1) : '—', `num ${one ? toneClass(one.median) : ''}`),
        cell(one ? pct(one.best, 1) : '—', `num ${one ? toneClass(one.best) : ''}`),
        cell(three ? String(three.windows) : '—', 'num'),
        cell(three ? pct(three.positivePct, 1) : '—', `num ${three ? toneClass(three.positivePct - 50) : ''}`),
        cell(three ? pct(three.worst, 1) : '—', `num ${three ? toneClass(three.worst) : ''}`),
        cell(three ? pct(three.median, 1) : '—', `num ${three ? toneClass(three.median) : ''}`),
        cell(three ? pct(three.best, 1) : '—', `num ${three ? toneClass(three.best) : ''}`),
      );
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    rolling.appendChild(table);
  }

  function renderAllocation(rows: FundStat[]): void {
    if (!allocation) return;
    allocationChart?.destroy();
    allocationChart = null;
    const invested = rows.filter((r) => r.current > 0);
    allocation.replaceChildren();
    if (!invested.length) {
      allocation.appendChild(emptyNote('No holdings yet'));
      return;
    }
    const styles = getComputedStyle(document.documentElement);
    const options: ApexOptions = {
      chart: {
        type: 'donut',
        height: Math.round(parseFloat(getComputedStyle(allocation).height)) || 320,
        background: 'transparent',
        fontFamily: 'inherit',
        animations: { enabled: false },
      },
      theme: { mode: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light' },
      labels: invested.map((r) => r.name),
      series: invested.map((r) => Math.round(r.current)),
      colors: invested.map((_, i) => PALETTE[i % PALETTE.length]),
      stroke: { width: 1, colors: [styles.getPropertyValue('--surface').trim()] },
      dataLabels: { enabled: false },
      legend: { position: 'bottom', labels: { colors: styles.getPropertyValue('--ink-soft').trim() } },
      tooltip: {
        y: { formatter: (v: number) => `₹${money.format(v)}` },
      },
    };
    allocationChart = new ApexCharts(allocation, options);
    allocationChart.render().catch((err: unknown) => console.error('allocation render failed', err));
  }

  function concentrationMetric(label: string, value: string, detail: string): HTMLElement {
    const box = document.createElement('div');
    box.className = 'conc-metric';
    const labelEl = document.createElement('span');
    labelEl.className = 'stat-label';
    labelEl.textContent = label;
    const valueEl = document.createElement('span');
    valueEl.className = 'conc-value';
    valueEl.textContent = value;
    const detailEl = document.createElement('span');
    detailEl.className = 'conc-sub';
    detailEl.textContent = detail;
    box.append(labelEl, valueEl, detailEl);
    return box;
  }

  function renderConcentration(stat: ConcentrationStat): void {
    if (!concentrationBody) return;
    concentrationBody.replaceChildren();
    if (!stat.total || !stat.top) {
      concentrationBody.appendChild(emptyNote('No holdings yet'));
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'conc-grid';
    grid.append(
      concentrationMetric('Funds', String(stat.fundCount), 'in the current view'),
      concentrationMetric('Largest holding', pct(stat.top.pct, 1), `${stat.top.name} · ${money$(stat.top.value)}`),
      concentrationMetric('Top 3 holdings', pct(stat.top3Pct, 1), 'of current value'),
      concentrationMetric('HHI', stat.hhi.toFixed(3), 'lower is more diversified'),
    );
    const bar = document.createElement('div');
    bar.className = 'conc-bar';
    const fill = document.createElement('span');
    fill.style.width = `${Math.min(100, Math.max(0, stat.top.pct))}%`;
    bar.appendChild(fill);
    const caption = document.createElement('p');
    caption.className = 'conc-caption';
    caption.textContent = `Largest holding share of ${money$(stat.total)} current value`;
    concentrationBody.append(grid, bar, caption);
  }

  function fillPerfCard(
    el: HTMLElement | null,
    label: string,
    stat: FundStat | null,
    role: 'gain' | 'loss',
  ): void {
    if (!el) return;
    el.classList.remove('gain', 'loss');
    el.classList.add(role);
    el.replaceChildren();
    if (!stat) {
      el.appendChild(emptyNote('No XIRR data yet'));
      return;
    }
    const labelEl = document.createElement('span');
    labelEl.className = 'stat-label';
    labelEl.textContent = label;
    const fundEl = document.createElement('span');
    fundEl.className = 'perf-fund';
    fundEl.textContent = stat.name;
    const valueEl = document.createElement('span');
    const xirrPct = stat.xirrRate == null ? null : stat.xirrRate * 100;
    valueEl.className = `perf-value ${toneClass(xirrPct)}`;
    valueEl.textContent = xirrPct == null ? '—' : `${xirrPct >= 0 ? '+' : ''}${xirrPct.toFixed(2)}%`;
    const detailEl = document.createElement('span');
    detailEl.className = 'stat-sub';
    detailEl.textContent = `${money$(stat.profit)} P/L · ${pct(stat.returnPct)} total`;
    el.append(labelEl, fundEl, valueEl, detailEl);
  }

  function renderBestWorst(pair: BestWorst): void {
    fillPerfCard(bestCard, 'Best fund · XIRR', pair.best, 'gain');
    fillPerfCard(worstCard, 'Worst fund · XIRR', pair.worst, 'loss');
  }

  function fillTxnPerfCard(
    el: HTMLElement | null,
    label: string,
    stat: TxnStat | null,
    role: 'gain' | 'loss',
  ): void {
    if (!el) return;
    el.classList.remove('gain', 'loss');
    el.classList.add(role);
    el.replaceChildren();
    if (!stat) {
      el.appendChild(emptyNote('No transaction XIRR yet'));
      return;
    }
    const labelEl = document.createElement('span');
    labelEl.className = 'stat-label';
    labelEl.textContent = label;
    const fundEl = document.createElement('span');
    fundEl.className = 'perf-fund';
    fundEl.textContent = stat.name;
    const metaEl = document.createElement('span');
    metaEl.className = 'perf-meta';
    metaEl.textContent = `${stat.date} · ${qty.format(stat.units)} units @ ₹${stat.nav.toFixed(4)}`;
    const valueEl = document.createElement('span');
    const xirrPct = stat.xirrRate == null ? null : stat.xirrRate * 100;
    valueEl.className = `perf-value ${toneClass(xirrPct)}`;
    valueEl.textContent = xirrPct == null ? '—' : `${xirrPct >= 0 ? '+' : ''}${xirrPct.toFixed(2)}%`;
    const detailEl = document.createElement('span');
    detailEl.className = 'stat-sub';
    detailEl.textContent = `${money$(stat.amount)} invested → ${money$(stat.current)} now · ${money$(stat.profit)} P/L`;
    el.append(labelEl, fundEl, metaEl, valueEl, detailEl);
  }

  function renderBestWorstTxns(pair: BestWorstTxns): void {
    fillTxnPerfCard(bestTxnCard, 'Best transaction · XIRR', pair.best, 'gain');
    fillTxnPerfCard(worstTxnCard, 'Worst transaction · XIRR', pair.worst, 'loss');
  }

  function renderContributions(points: ContributionPoint[]): void {
    if (!contributions) return;
    contributionsChart?.destroy();
    contributionsChart = null;
    contributions.replaceChildren();
    if (!points.length) {
      contributions.appendChild(emptyNote('No data yet'));
      return;
    }
    const styles = getComputedStyle(document.documentElement);
    const options: ApexOptions = {
      chart: {
        type: 'line',
        height: Math.round(parseFloat(getComputedStyle(contributions).height)) || 320,
        background: 'transparent',
        fontFamily: 'inherit',
        animations: { enabled: false },
        toolbar: { show: false },
        zoom: { enabled: false },
      },
      theme: { mode: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light' },
      series: [
        { name: 'Invested', data: points.map((p) => ({ x: p.date, y: Math.round(p.invested) })) },
        { name: 'Value', data: points.map((p) => ({ x: p.date, y: Math.round(p.running) })) },
      ],
      colors: [
        styles.getPropertyValue('--muted').trim(),
        styles.getPropertyValue('--accent').trim(),
      ],
      stroke: { curve: 'smooth', width: [2, 2], dashArray: [5, 0] },
      markers: { size: 0, hover: { size: 4 } },
      dataLabels: { enabled: false },
      legend: {
        position: 'top',
        horizontalAlign: 'left',
        labels: { colors: styles.getPropertyValue('--ink-soft').trim() },
      },
      grid: {
        borderColor: styles.getPropertyValue('--border').trim(),
        strokeDashArray: 4,
      },
      xaxis: {
        type: 'datetime',
        labels: { style: { colors: styles.getPropertyValue('--muted').trim() } },
        axisBorder: { color: styles.getPropertyValue('--border').trim() },
        axisTicks: { color: styles.getPropertyValue('--border').trim() },
      },
      yaxis: {
        labels: {
          formatter: (v: number) => `₹${money.format(Math.round(v))}`,
          style: { colors: styles.getPropertyValue('--muted').trim() },
        },
      },
      tooltip: {
        x: { format: 'dd MMM yyyy' },
        y: { formatter: (v: number) => `₹${money.format(Math.round(v))}` },
      },
    };
    contributionsChart = new ApexCharts(contributions, options);
    contributionsChart.render().catch((err: unknown) => console.error('contributions render failed', err));
  }

  function renderHeatmap(rows: HeatmapRow[]): void {
    if (!heatmap) return;
    heatmap.replaceChildren();
    if (!rows.length) {
      heatmap.appendChild(emptyNote('No NAV history yet'));
      return;
    }
    const months = [...new Set(rows.flatMap((row) => row.points.map((p) => p.month)))].sort();

    const table = document.createElement('table');
    table.className = 'heatmap';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    const corner = document.createElement('th');
    corner.textContent = 'Fund';
    corner.className = 'fund';
    headRow.appendChild(corner);
    for (const month of months) {
      const th = document.createElement('th');
      th.textContent = monthFmt.format(new Date(`${month}-01T00:00:00`));
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const row of rows) {
      const byMonth = new Map(row.points.map((p) => [p.month, p.pct]));
      const tr = document.createElement('tr');
      const name = document.createElement('th');
      name.scope = 'row';
      name.className = 'fund';
      name.textContent = row.name;
      name.title = row.name;
      tr.appendChild(name);
      for (const month of months) {
        const value = byMonth.get(month) ?? null;
        const td = document.createElement('td');
        td.className = heatLevel(value);
        td.textContent = value == null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
        td.title = `${row.name} · ${month}: ${pct(value)}`;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    heatmap.appendChild(table);
  }

  function render(): void {
    const filter = filterStore();
    const schemes = schemesStore().list;
    const rawTxns = filterTxns(txnsStore().list, filter);
    const txns = chartTxns(rawTxns, schemes);
    const navs = navsStore().data;

    if (sub) {
      const selected = schemes.find((s) => s.id === filter.schemeId);
      sub.textContent = selected ? selected.name : '';
    }

    fundRows = fundStats(txns, navs, schemes);
    periodRows = periodStats(txns, navs);
    const txnRows = txnStats(txns, navs, schemes);
    const points = contributionsSeries(txns, navs);
    const totalCurrent = fundRows.reduce((sum, s) => sum + s.current, 0);
    const dayChange = fundRows.reduce((sum, s) => sum + (s.dayChange ?? 0), 0);
    const previousValue = totalCurrent - dayChange;
    const dayPct = previousValue > 0 ? (dayChange / previousValue) * 100 : null;
    const latestNav =
      fundRows.reduce((max, s) => (s.latestNavDate && s.latestNavDate > max ? s.latestNavDate : max), '') ||
      txns[txns.length - 1]?.date ||
      '';
    const lifetime = lifetimeStats(rawTxns, totalCurrent);
    const rhythm = contributionRhythm(txns, latestNav);
    const fresh = navFreshness(fundRows);
    const risk = portfolioRisk(points);

    paintSortMarks(fundsThead, fundSortKey, fundSortDir);
    paintSortMarks(periodsThead, periodSortKey, periodSortDir);
    paintFunds();
    paintPeriods();
    renderPulse(dayChange, dayPct, lifetime, rhythm, fresh);
    renderAssetMix(schemes);
    renderAllocation(fundRows);
    renderConcentration(concentration(fundRows));
    renderBestWorstTxns(bestWorstTxns(txnRows));
    renderBestWorst(bestWorst(fundRows));
    renderContributions(points);
    renderRisk(risk);
    renderHeatmap(monthlyReturns(txns, navs, schemes));
    renderRolling(rollingReturns(txns, navs, schemes));
    renderOverlap(schemes);
    renderFundQuality(schemes);
  }

  fundsThead.addEventListener('click', (event) => {
    const th = (event.target as HTMLElement).closest<HTMLElement>('th[data-sort]');
    if (!th) return;
    const key = th.dataset.sort as FundSortKey;
    if (key === fundSortKey) fundSortDir = fundSortDir === 1 ? -1 : 1;
    else {
      fundSortKey = key;
      fundSortDir = key === 'scheme' || key === 'firstBuy' ? 1 : -1;
    }
    paintSortMarks(fundsThead, fundSortKey, fundSortDir);
    paintFunds();
  });

  periodsThead.addEventListener('click', (event) => {
    const th = (event.target as HTMLElement).closest<HTMLElement>('th[data-sort]');
    if (!th) return;
    const key = th.dataset.sort as PeriodSortKey;
    if (key === periodSortKey) periodSortDir = periodSortDir === 1 ? -1 : 1;
    else {
      periodSortKey = key;
      periodSortDir = key === 'label' ? 1 : -1;
    }
    paintSortMarks(periodsThead, periodSortKey, periodSortDir);
    paintPeriods();
  });

  const stop = Alpine.effect(() => {
    if (!txnsStore().loaded || !navsStore().loaded || !schemesStore().loaded || !fundMetaReady) return;
    const filter = filterStore();
    void filter.schemeId;
    void filter.startDate;
    void filter.endDate;
    if (!stopped) render();
  });

  return () => {
    stopped = true;
    stop();
    allocationChart?.destroy();
    allocationChart = null;
    contributionsChart?.destroy();
    contributionsChart = null;
    drawdownChart?.destroy();
    drawdownChart = null;
    funds.replaceChildren();
    periods.replaceChildren();
    allocation?.replaceChildren();
    concentrationBody?.replaceChildren();
    contributions?.replaceChildren();
    heatmap?.replaceChildren();
    pulse?.replaceChildren();
    assetMix?.replaceChildren();
    riskBody?.replaceChildren();
    drawdown?.replaceChildren();
    rolling?.replaceChildren();
    overlap?.replaceChildren();
    quality?.replaceChildren();
    bestCard?.replaceChildren();
    worstCard?.replaceChildren();
    bestTxnCard?.replaceChildren();
    worstTxnCard?.replaceChildren();
  };
}

up.compiler('[data-view="stats"]', (host: HTMLElement) => initStats(host));
