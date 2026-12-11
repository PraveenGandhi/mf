import ApexCharts, { type ApexOptions } from 'apexcharts';
import { Alpine } from '../alpine';
import { fundStats, periodStats } from '../calc/analytics';
import { chartTxns, filterTxns } from '../calc/series';
import { txnsStore } from '../data/transactions';
import { filterStore, navsStore, schemesStore } from '../stores';
import up from '../unpoly';

const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** Categorical palette that stays legible on both light and dark themes. */
const PALETTE = ['#14a598', '#4a90d9', '#d9a441', '#9b7bd4', '#d96a8a', '#5cb85c', '#e07a4f', '#7f9aa6', '#6d7fd9'];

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

function initStats(host: HTMLElement): () => void {
  const fundsBody = host.querySelector<HTMLElement>('#stats-funds-body');
  const periodsBody = host.querySelector<HTMLElement>('#stats-periods-body');
  const allocationEl = host.querySelector<HTMLElement>('#stats-allocation');
  const sub = host.querySelector<HTMLElement>('#stats-sub');
  if (!fundsBody || !periodsBody) return () => {};
  const funds: HTMLElement = fundsBody;
  const periods: HTMLElement = periodsBody;
  const allocation: HTMLElement | null = allocationEl;
  let chart: ApexCharts | null = null;

  let stopped = false;

  function renderAllocation(rows: { name: string; current: number }[]): void {
    if (!allocation) return;
    chart?.destroy();
    const invested = rows.filter((r) => r.current > 0);
    allocation.replaceChildren();
    if (!invested.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No holdings for the selected filter';
      allocation.appendChild(empty);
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
    chart = new ApexCharts(allocation, options);
    chart.render().catch((err: unknown) => console.error('allocation render failed', err));
  }

  function render(): void {
    const filter = filterStore();
    const schemes = schemesStore().list;
    const txns = chartTxns(filterTxns(txnsStore().list, filter), schemes);
    const navs = navsStore().data;

    if (sub) {
      const selected = schemes.find((s) => s.id === filter.schemeId);
      sub.textContent = selected ? selected.name : '';
    }

    const rows = fundStats(txns, navs, schemes);
    renderAllocation(rows);

    funds.replaceChildren();
    if (!rows.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 9;
      td.className = 'empty';
      td.textContent = 'No holdings for the selected filter';
      tr.appendChild(td);
      funds.appendChild(tr);
    }
    for (const stat of rows) {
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
        cell(pct(stat.dayChangePct), `num ${toneClass(stat.dayChangePct)}`),
      );
      funds.appendChild(tr);
    }

    const totalInvested = txns.reduce((sum, t) => sum + t.amount, 0);
    const totalCurrent = rows.reduce((sum, s) => sum + s.current, 0);
    const totalProfit = totalCurrent - totalInvested;
    if (!rows.length) return;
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
    );
    funds.appendChild(totalRow);

    periods.replaceChildren();
    const windowRows = periodStats(txns, navs);
    if (!windowRows.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'empty';
      td.textContent = 'No data for the selected filter';
      tr.appendChild(td);
      periods.appendChild(tr);
    }
    for (const stat of windowRows) {
      const tr = document.createElement('tr');
      tr.append(
        cell(stat.label),
        cell(money$(stat.startValue), 'num'),
        cell(money$(stat.netInvested), 'num'),
        cell(money$(stat.profit), `num ${toneClass(stat.profit)}`),
        cell(pct(stat.returnPct), `num ${toneClass(stat.returnPct)}`),
      );
      periods.appendChild(tr);
    }
  }

  const stop = Alpine.effect(() => {
    if (!txnsStore().loaded || !navsStore().loaded || !schemesStore().loaded) return;
    const filter = filterStore();
    void filter.schemeId;
    void filter.startDate;
    void filter.endDate;
    if (!stopped) render();
  });

  return () => {
    stopped = true;
    stop();
    chart?.destroy();
    chart = null;
    funds.replaceChildren();
    periods.replaceChildren();
  };
}

up.compiler('[data-view="stats"]', (host: HTMLElement) => initStats(host));
