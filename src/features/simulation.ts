import ApexCharts, { type ApexOptions } from 'apexcharts';
import { Alpine } from '../alpine';
import { inferSipPlan, simulateSip, summarizeSimulation, type SimTxn } from '../calc/simulation';
import { buildDailySeries, chartTxns, summary, xirr } from '../calc/series';
import { txnsStore } from '../data/transactions';
import { fetchSwitchedNavs } from '../data/navs';
import { fetchStoredSimulation } from '../data/simulation';
import { navsStore, schemesStore } from '../stores';
import type { NavSeries, Scheme, Txn } from '../types';
import up from '../unpoly';

const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const qty = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });

function cell(text: string, className = ''): HTMLTableCellElement {
  const td = document.createElement('td');
  if (className) td.className = className;
  td.textContent = text;
  return td;
}

function money$(value: number | null): string {
  return value == null ? '—' : money.format(Math.round(value));
}

function pct(value: number | null, digits = 2): string {
  return value == null ? '—' : `${value.toFixed(digits)}%`;
}

function tone(value: number | null): string {
  if (value == null) return '';
  return value >= 0 ? 'gain' : 'loss';
}

function latestDate(navs: NavSeries): string {
  let latest = '';
  for (const series of Object.values(navs)) {
    for (const date of Object.keys(series)) if (date > latest) latest = date;
  }
  return latest;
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

function emptyNote(text: string): HTMLElement {
  const p = document.createElement('p');
  p.className = 'empty';
  p.append(text, ' · ', addTxnLink());
  return p;
}

function fundName(schemes: Scheme[], id: number): string {
  return schemes.find((scheme) => scheme.id === id)?.name ?? `#${id}`;
}

export interface SimulationPageOptions {
  stepUpPct?: number;
  useStoredSimulation?: boolean;
}

export function initSimulationPage(
  host: HTMLElement,
  options: SimulationPageOptions = {},
): () => void {
  const comparisonEl = host.querySelector<HTMLElement>('#sim-comparison');
  const chartEl = host.querySelector<HTMLElement>('#sim-chart');
  const planEl = host.querySelector<HTMLElement>('#sim-plan');
  const txnsEl = host.querySelector<HTMLElement>('#sim-txns');
  if (!comparisonEl || !chartEl || !planEl || !txnsEl) return () => {};
  const comparison: HTMLElement = comparisonEl;
  const chartHost: HTMLElement = chartEl;
  const planHost: HTMLElement = planEl;
  const txnsHost: HTMLElement = txnsEl;
  let chart: ApexCharts | null = null;
  let stopped = false;
  let switchedNavs: NavSeries = {};
  let switchedReady = false;
  let storedTxns: SimTxn[] | null = null;
  let storedReady = false;
  const stepUpPct = options.stepUpPct ?? 0;
  const useStoredSimulation = options.useStoredSimulation ?? true;

  void fetchSwitchedNavs()
    .then((data) => {
      switchedNavs = data;
    })
    .catch((err: unknown) => console.error('switched NAVs load failed', err))
    .finally(() => {
      switchedReady = true;
      if (!stopped && txnsStore().loaded && navsStore().loaded && schemesStore().loaded) render();
    });

  if (useStoredSimulation) {
    void fetchStoredSimulation()
      .then((data) => {
        storedTxns = data;
      })
      .finally(() => {
        storedReady = true;
        if (!stopped && txnsStore().loaded && navsStore().loaded && schemesStore().loaded) render();
      });
  } else {
    storedReady = true;
  }

  function renderPlan(
    plan: ReturnType<typeof simulateSip>['plan'],
    schemes: Scheme[],
    source: string,
  ): void {
    planHost.replaceChildren();
    if (!plan.funds.length) {
      planHost.appendChild(emptyNote('No SIP pattern found yet'));
      return;
    }
    const intro = document.createElement('p');
    intro.className = 'sim-note';
    intro.textContent = `Inferred from ${plan.startDate}: SIP on day ${plan.day} of every month, continued through ${plan.endDate}.${stepUpPct ? ` Step-up ${stepUpPct}% every May 1.` : ''} Source: ${source}.`;
    const list = document.createElement('ul');
    list.className = 'sim-plan-list';
    for (const fund of plan.funds) {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = fundName(schemes, fund.schemeId);
      const amount = document.createElement('span');
      amount.className = 'sim-plan-amount';
      amount.textContent = `${money$(fund.amount)}/month${stepUpPct ? ' base' : ''}`;
      item.append(name, amount);
      if (fund.switchTo != null && fund.switchDate != null) {
        const swap = document.createElement('span');
        swap.className = 'sim-plan-switch';
        swap.textContent = `switched to ${fundName(schemes, fund.switchTo)} on ${fund.switchDate}`;
        item.appendChild(swap);
      }
      list.appendChild(item);
    }
    planHost.append(intro, list);
  }

  function renderComparison(
    actual: { invested: number; current: number; profit: number; returnPct: number; xirrRate: number | null },
    sip: { invested: number; current: number; profit: number; returnPct: number; xirrRate: number | null },
    hasData: boolean,
  ): void {
    comparison.replaceChildren();
    if (!hasData) {
      comparison.appendChild(emptyNote('No transactions yet'));
      return;
    }
    const table = document.createElement('table');
    table.className = 'table';
    const thead = document.createElement('thead');
    const head = document.createElement('tr');
    for (const [text, className] of [
      ['Scenario', ''],
      ['Invested', 'num'],
      ['Current', 'num'],
      ['Profit / loss', 'num'],
      ['Absolute return', 'num'],
      ['XIRR', 'num'],
    ] as const) {
      const th = document.createElement('th');
      if (className) th.className = className;
      th.textContent = text;
      head.appendChild(th);
    }
    thead.appendChild(head);
    table.appendChild(thead);

    const body = document.createElement('tbody');
    const row = (label: string, values: typeof actual, className = '') => {
      const tr = document.createElement('tr');
      if (className) tr.className = className;
      tr.append(
        cell(label),
        cell(money$(values.invested), 'num'),
        cell(money$(values.current), 'num'),
        cell(money$(values.profit), `num ${tone(values.profit)}`),
        cell(pct(values.returnPct), `num ${tone(values.returnPct)}`),
        cell(pct(values.xirrRate == null ? null : values.xirrRate * 100), `num ${tone(values.xirrRate)}`),
      );
      body.appendChild(tr);
    };
    row('Actual transactions', actual);
    row('Continued SIP', sip);
    const difference = {
      invested: sip.invested - actual.invested,
      current: sip.current - actual.current,
      profit: sip.profit - actual.profit,
      returnPct: sip.returnPct - actual.returnPct,
      xirrRate:
        sip.xirrRate == null || actual.xirrRate == null ? null : sip.xirrRate - actual.xirrRate,
    };
    row('SIP − actual', difference, 'total-row');
    table.appendChild(body);
    comparison.appendChild(table);
  }

  function renderChart(actualTxns: Txn[], navs: NavSeries, sipSeries: { date: string; value: number }[]): void {
    chart?.destroy();
    chart = null;
    chartHost.replaceChildren();
    const actualSeries = buildDailySeries(actualTxns, navs);
    if (!actualSeries.length && !sipSeries.length) {
      chartHost.appendChild(emptyNote('No data yet'));
      return;
    }
    const styles = getComputedStyle(document.documentElement);
    const border = styles.getPropertyValue('--border').trim();
    const muted = styles.getPropertyValue('--muted').trim();
    const options: ApexOptions = {
      chart: {
        type: 'line',
        height: Math.round(parseFloat(getComputedStyle(chartHost).height)) || 360,
        background: 'transparent',
        fontFamily: 'inherit',
        animations: { enabled: false },
        toolbar: { show: false },
        zoom: { enabled: false },
      },
      theme: { mode: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light' },
      series: [
        {
          name: 'Actual value',
          data: actualSeries.map((point) => ({ x: point.date, y: Math.round(point.running) })),
        },
        {
          name: 'Continued SIP',
          data: sipSeries.map((point) => ({ x: point.date, y: Math.round(point.value) })),
        },
      ],
      colors: [styles.getPropertyValue('--accent').trim(), styles.getPropertyValue('--warn').trim()],
      stroke: { curve: 'smooth', width: [2, 2] },
      markers: { size: 0, hover: { size: 4 } },
      dataLabels: { enabled: false },
      legend: { position: 'top', horizontalAlign: 'left', labels: { colors: muted } },
      grid: { borderColor: border, strokeDashArray: 4 },
      xaxis: {
        type: 'datetime',
        labels: { style: { colors: muted } },
        axisBorder: { color: border },
        axisTicks: { color: border },
      },
      yaxis: {
        labels: {
          formatter: (value: number) => `₹${money.format(Math.round(value))}`,
          style: { colors: muted },
        },
      },
      tooltip: {
        x: { format: 'dd MMM yyyy' },
        y: { formatter: (value: number) => `₹${money.format(Math.round(value))}` },
      },
    };
    chart = new ApexCharts(chartHost, options);
    chart.render().catch((err: unknown) => console.error('SIP comparison chart failed', err));
  }

  function renderTxns(txns: SimTxn[], schemes: Scheme[]): void {
    txnsHost.replaceChildren();
    if (!txns.length) {
      txnsHost.appendChild(emptyNote('No simulated transactions yet'));
      return;
    }
    const table = document.createElement('table');
    table.className = 'table';
    const thead = document.createElement('thead');
    const head = document.createElement('tr');
    for (const [text, className] of [
      ['Date', ''],
      ['Fund', ''],
      ['Type', ''],
      ['Amount', 'num'],
      ['NAV', 'num'],
      ['Units', 'num'],
    ] as const) {
      const th = document.createElement('th');
      if (className) th.className = className;
      th.textContent = text;
      head.appendChild(th);
    }
    thead.appendChild(head);
    table.appendChild(thead);

    const body = document.createElement('tbody');
    for (const txn of [...txns].sort((a, b) => b.date.localeCompare(a.date))) {
      const tr = document.createElement('tr');
      tr.append(
        cell(txn.date),
        cell(fundName(schemes, txn.scheme)),
        cell(txn.kind, `sim-kind ${txn.kind}`),
        cell(money$(txn.amount), `num ${tone(txn.amount)}`),
        cell(txn.nav.toFixed(4), 'num'),
        cell(qty.format(txn.units), 'num'),
      );
      body.appendChild(tr);
    }
    table.appendChild(body);
    txnsHost.appendChild(table);
  }

  function render(): void {
    const schemes = schemesStore().list;
    const navs = navsStore().data;
    const rawTxns = txnsStore().list;
    const actualTxns = chartTxns(rawTxns, schemes);
    const endDate = latestDate(navs);
    const combinedNavs: NavSeries = { ...navs, ...switchedNavs };

    const actualSummary = summary(actualTxns, navs);
    const actualXirr = xirr(actualTxns, navs);
    const actual = {
      invested: actualSummary.invested,
      current: actualSummary.running,
      profit: actualSummary.profit,
      returnPct: actualSummary.invested ? (actualSummary.profit / actualSummary.invested) * 100 : 0,
      xirrRate: actualXirr,
    };

    const plan = inferSipPlan(rawTxns, endDate);
    const generated = simulateSip(rawTxns, combinedNavs, endDate, { stepUpPct });
    const latestMonth = endDate.slice(0, 7);
    const storedLast = storedTxns?.reduce((max, txn) => (txn.date > max ? txn.date : max), '') ?? '';
    const storedUsable =
      useStoredSimulation && storedTxns != null && storedLast.slice(0, 7) >= latestMonth;
    const simulation =
      storedUsable && storedTxns
        ? { ...summarizeSimulation(storedTxns, combinedNavs, endDate), txns: storedTxns }
        : generated;
    renderPlan(
      plan,
      schemes,
      storedUsable ? 'Firestore simulation' : storedTxns ? 'computed locally (saved snapshot stale)' : 'computed locally',
    );
    renderComparison(
      actual,
      {
        invested: simulation.invested,
        current: simulation.current,
        profit: simulation.profit,
        returnPct: simulation.returnPct,
        xirrRate: simulation.xirrRate,
      },
      rawTxns.length > 0,
    );
    renderChart(actualTxns, navs, simulation.series);
    renderTxns(simulation.txns, schemes);
  }

  const stop = Alpine.effect(() => {
    if (!txnsStore().loaded || !navsStore().loaded || !schemesStore().loaded || !switchedReady || !storedReady) return;
    void txnsStore().list;
    if (!stopped) render();
  });

  return () => {
    stopped = true;
    stop();
    chart?.destroy();
    chart = null;
    comparison.replaceChildren();
    chartHost.replaceChildren();
    planHost.replaceChildren();
    txnsHost.replaceChildren();
  };
}

up.compiler('[data-view="simulation"]', (host: HTMLElement) => initSimulationPage(host));
