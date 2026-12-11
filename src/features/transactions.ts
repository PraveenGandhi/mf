import { Alpine } from '../alpine';
import { buildDailySeries, chartTxns, filterTxns } from '../calc/series';
import { txnsStore } from '../data/transactions';
import { filterStore, navsStore, schemesStore } from '../stores';
import type { DailyPoint, Txn } from '../types';
import up from '../unpoly';
import { trendIcon } from './icons';

const SVG_NS = 'http://www.w3.org/2000/svg';
const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

type SortKey = 'scheme' | 'date' | 'invested' | 'today' | 'pl' | 'pct';

/** One list row, precomputed so sorting and search never touch the DOM. */
interface RowModel {
  txn: Txn;
  scheme: string;
  date: string;
  invested: number;
  today: number | null;
  pl: number | null;
  pct: number | null;
  gain: boolean | null;
}

/** Latest value of one transaction: latest NAV x units (Go TodayAmount parity). */
function todayValue(txn: Txn, navs: Record<string, Record<string, number>>): { value: number; asOf: string } | null {
  const nav = navs[String(txn.scheme)];
  if (!nav) return null;
  let best: string | null = null;
  for (const date of Object.keys(nav)) if (!best || date > best) best = date;
  return best ? { value: nav[best] * txn.units, asOf: best } : null;
}

/** Value history of a single transaction from its investment date onward. */
function txnSeries(txn: Txn, navs: Record<string, Record<string, number>>): DailyPoint[] {
  return buildDailySeries([txn], navs);
}

/** Compact SVG line chart: dashed invested baseline + running-value line. */
function sparkline(points: DailyPoint[]): SVGSVGElement {
  const w = 200;
  const h = 40;
  const vals = points.flatMap((p) => [p.invested, p.running]);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  // ~100 points is plenty at this resolution and keeps the DOM light.
  const step = Math.max(1, Math.ceil(points.length / 100));
  // x scales over the SAMPLED points: older transactions have long series and
  // would otherwise compress to a sliver.
  const sampled = points.filter((_, i) => i % step === 0 || i === points.length - 1);
  const x = (i: number) => (i / Math.max(sampled.length - 1, 1)) * w;
  const y = (v: number) => h - 2 - ((v - min) / span) * (h - 4);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.classList.add('sparkline');
  const lines: [string, (p: DailyPoint) => number][] = [
    ['spark-invested', (p) => p.invested],
    ['spark-running', (p) => p.running],
  ];
  for (const [cls, pick] of lines) {
    const poly = document.createElementNS(SVG_NS, 'polyline');
    poly.setAttribute('points', sampled.map((p, i) => `${x(i).toFixed(1)},${y(pick(p)).toFixed(1)}`).join(' '));
    poly.setAttribute('vector-effect', 'non-scaling-stroke');
    poly.setAttribute('class', cls);
    svg.appendChild(poly);
  }
  if (sampled.length === 1) {
    // Single-point series (the All summary): draw a dot so it stays visible.
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', String(w / 2));
    dot.setAttribute('cy', String(y(sampled[0].running)));
    dot.setAttribute('r', '3');
    dot.setAttribute('class', 'spark-dot');
    svg.appendChild(dot);
  }
  return svg;
}

function pctOf(points: DailyPoint[]): number {
  const last = points[points.length - 1];
  if (!last || last.invested === 0) return 0;
  return ((last.running - last.invested) / last.invested) * 100;
}

/** Transactions page parity with the Go app: List tab (value table) + Charts tab (per-txn sparklines) + an All card. */
export function initTransactions(host: HTMLElement): () => void {
  const tbodyEl = host.querySelector<HTMLElement>('#txn-list-body');
  const chartsEl = host.querySelector<HTMLElement>('#txn-charts');
  const navsEl = host.querySelector<HTMLElement>('#txn-navs');
  const sub = host.querySelector<HTMLElement>('#transactions-sub');
  if (!tbodyEl || !chartsEl) return () => {};
  const tbody: HTMLElement = tbodyEl;
  const chartsGrid: HTMLElement = chartsEl;
  const navsGrid: HTMLElement | null = navsEl;

  let stopped = false;
  let sortKey: SortKey = 'date';
  let sortDir: 1 | -1 = -1;
  let search = '';
  let rowModels: RowModel[] = [];

  const head = host.querySelector<HTMLElement>('#txn-table thead');
  const searchInput = host.querySelector<HTMLInputElement>('#txn-search');
  if (!head || !searchInput) return () => {};
  const thead: HTMLElement = head;
  const searchBox: HTMLInputElement = searchInput;

  function paintSortMarks(): void {
    for (const th of thead.querySelectorAll<HTMLElement>('th[data-sort]')) {
      th.classList.toggle('sort-asc', th.dataset.sort === sortKey && sortDir === 1);
      th.classList.toggle('sort-desc', th.dataset.sort === sortKey && sortDir === -1);
    }
  }

  function compare(a: RowModel, b: RowModel): number {
    const [av, bv] = sortKey === 'scheme'
      ? [a.scheme, b.scheme]
      : [a[sortKey], b[sortKey]];
    if (typeof av === 'string' || typeof bv === 'string') {
      return String(av).localeCompare(String(bv)) * sortDir;
    }
    // Missing values sort last in either direction.
    if (av == null || bv == null) return (av == null ? 1 : -1) * (av == null && bv == null ? 0 : 1);
    return (Number(av) - Number(bv)) * sortDir;
  }

  function paintList(): void {
    tbody.replaceChildren();
    const needle = search.trim().toLowerCase();
    const visible = rowModels
      .filter((row) => !needle || `${row.scheme} ${row.date}`.toLowerCase().includes(needle))
      .sort(compare);

    if (!visible.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty';
      td.textContent = rowModels.length ? 'No transactions match this search' : 'No transactions';
      tr.appendChild(td);
      tbody.appendChild(tr);
    }

    for (const row of visible) {
      const tr = document.createElement('tr');
      const valueCells: [string, string][] = [
        [row.scheme, ''],
        [row.date, ''],
        [money.format(Math.round(row.invested)), 'num'],
        [row.today == null ? '—' : money.format(Math.round(row.today)), `num ${row.gain == null ? '' : row.gain ? 'gain' : 'loss'}`],
        [row.pl == null ? '—' : money.format(Math.round(row.pl)), `num ${row.gain == null ? '' : row.gain ? 'gain' : 'loss'}`],
        [row.pct == null ? '—' : `${row.pct.toFixed(2)}%`, `num ${row.gain == null ? '' : row.gain ? 'gain' : 'loss'}`],
      ];
      for (const [text, cls] of valueCells) {
        const td = document.createElement('td');
        if (cls) td.className = cls.trim();
        td.textContent = text;
        tr.appendChild(td);
      }
      const actions = document.createElement('td');
      const edit = document.createElement('a');
      edit.className = 'btn ghost sm';
      edit.href = `./manage.html?id=${row.txn.id}`;
      edit.setAttribute('up-target', '#main');
      edit.setAttribute('up-layer', 'new');
      edit.setAttribute('up-size', 'medium');
      edit.setAttribute('up-history', 'false');
      edit.setAttribute('up-context', JSON.stringify({ id: row.txn.id }));
      edit.textContent = 'Edit';
      const del = document.createElement('button');
      del.className = 'btn danger sm';
      del.textContent = 'Delete';
      del.addEventListener('click', () => txnsStore().remove(row.txn.id));
      const buttons = document.createElement('div');
      buttons.className = 'actions';
      buttons.append(edit, del);
      actions.appendChild(buttons);
      tr.appendChild(actions);
      tbody.appendChild(tr);
    }

    // "All" summary row (Go todayRecord parity), one cell per column.
    let totalInvested = 0;
    let totalToday = 0;
    for (const row of rowModels) {
      totalInvested += row.invested;
      totalToday += row.today ?? 0;
    }
    const totalPl = totalToday - totalInvested;
    const totalPct = totalInvested ? (totalPl / totalInvested) * 100 : null;
    const gainCls = totalPct == null ? '' : totalPct >= 0 ? 'gain' : 'loss';
    const totalRow = document.createElement('tr');
    totalRow.className = 'total-row';
    const totals: [string, string][] = [
      ['All', ''],
      ['—', ''],
      [money.format(Math.round(totalInvested)), 'num'],
      [money.format(Math.round(totalToday)), `num ${gainCls}`],
      [money.format(Math.round(totalPl)), `num ${gainCls}`],
      [totalPct == null ? '—' : `${totalPct.toFixed(2)}%`, `num ${gainCls}`],
      ['', ''],
    ];
    for (const [text, cls] of totals) {
      const td = document.createElement('td');
      if (cls) td.className = cls.trim();
      td.textContent = text;
      totalRow.appendChild(td);
    }
    tbody.appendChild(totalRow);
  }

  thead.addEventListener('click', (event) => {
    const th = (event.target as HTMLElement).closest<HTMLElement>('th[data-sort]');
    if (!th) return;
    const key = th.dataset.sort as SortKey;
    if (key === sortKey) sortDir = sortDir === 1 ? -1 : 1;
    else {
      sortKey = key;
      sortDir = key === 'scheme' || key === 'date' ? 1 : -1;
    }
    paintSortMarks();
    paintList();
  });

  searchBox.addEventListener('input', () => {
    search = searchBox.value;
    paintList();
  });

  function renderList(txns: Txn[], navs: Record<string, Record<string, number>>): void {
    rowModels = txns.map((txn) => {
      const today = todayValue(txn, navs);
      const value = today ? today.value : null;
      return {
        txn,
        scheme: schemesStore().list.find((s) => s.id === txn.scheme)?.name ?? `#${txn.scheme}`,
        date: txn.date,
        invested: txn.amount,
        today: value,
        pl: value == null ? null : value - txn.amount,
        pct: value == null || txn.amount === 0 ? null : ((value - txn.amount) / txn.amount) * 100,
        gain: value == null ? null : value > txn.amount,
      };
    });
    paintSortMarks();
    paintList();
  }

  function txnCard(schemeName: string, date: string, amount: number, points: DailyPoint[], all = false): HTMLElement {
    const last = points[points.length - 1];
    const pct = pctOf(points);
    const gain = pct >= 0;
    const el = document.createElement('article');
    el.className = `card fund-card${all ? ' all-card' : ''}`;

    const head = document.createElement('div');
    head.className = 'card-head';
    const title = document.createElement('span');
    title.className = 'card-title small';
    title.textContent = all ? 'All' : `${schemeName} - ${date}`;
    const values = document.createElement('span');
    values.className = 'card-values';
    const invested = document.createElement('span');
    invested.textContent = money.format(Math.round(amount));
    const today = document.createElement('span');
    if (last) {
      today.textContent = money.format(Math.round(last.running));
      today.className = gain ? 'gain' : 'loss';
    } else {
      today.textContent = '—';
    }
    values.append(invested, document.createTextNode(' : '), today);
    const badge = document.createElement('span');
    badge.className = `badge ${gain ? 'gain' : 'loss'}`;
    badge.append(`${pct.toFixed(2)}%`, trendIcon(pct >= 0));
    head.append(title, values, badge);
    el.appendChild(head);

    if (points.length) {
      const mount = document.createElement('div');
      mount.className = 'sparkline-wrap';
      mount.appendChild(sparkline(points));
      el.appendChild(mount);
    }
    return el;
  }

  function renderCharts(txns: Txn[], navs: Record<string, Record<string, number>>): void {
    chartsGrid.replaceChildren();
    let totalInvested = 0;
    const cards: HTMLElement[] = [];

    for (const t of [...txns].sort((a, b) => b.date.localeCompare(a.date))) {
      const points = txnSeries(t, navs);
      totalInvested += t.amount;
      const name = schemesStore().list.find((s) => s.id === t.scheme)?.name ?? `#${t.scheme}`;
      cards.push(txnCard(name, t.date, t.amount, points));
    }

    if (!cards.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No transactions match the selected filter';
      chartsGrid.appendChild(empty);
      return;
    }

    // "All" card first: the portfolio's running value since the first investment.
    const allPoints: DailyPoint[] = totalInvested ? buildDailySeries(txns, navs) : [];
    chartsGrid.append(txnCard('', '—', totalInvested, allPoints, true), ...cards);
  }

  /** One card per fund: the latest 10 NAV rows, horizontally arranged. */
  function renderNavs(navs: Record<string, Record<string, number>>): void {
    if (!navsGrid) return;
    navsGrid.replaceChildren();
    const active = schemesStore().list.filter((s) => !s.isSwitched);
    const equity = active.filter((s) => s.typeId === 1).sort((a, b) => a.id - b.id);
    const hybrid = active.filter((s) => s.typeId !== 1).sort((a, b) => a.id - b.id);
    for (const scheme of [...equity, ...hybrid]) {
      const rows = Object.entries(navs[String(scheme.id)] ?? {})
        .sort((a, b) => b[0].localeCompare(a[0]))
        .slice(0, 10);
      if (!rows.length) continue;

      const card = document.createElement('article');
      card.className = 'card nav-card';
      const title = document.createElement('div');
      title.className = 'card-title small';
      title.textContent = scheme.name;
      card.appendChild(title);

      const wrap = document.createElement('div');
      wrap.className = 'table-wrap nav-wrap';
      const table = document.createElement('table');
      table.className = 'table nav-table';
      const head = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const [text, cls] of [['Date', ''], ['NAV', 'num']] as const) {
        const th = document.createElement('th');
        if (cls) th.className = cls;
        th.textContent = text;
        headRow.appendChild(th);
      }
      head.appendChild(headRow);
      table.appendChild(head);

      const body = document.createElement('tbody');
      if (!rows.length) continue;
      for (const [date, nav] of rows) {
        const tr = document.createElement('tr');
        const dateCell = document.createElement('td');
        dateCell.textContent = date;
        const navCell = document.createElement('td');
        navCell.className = 'num';
        navCell.textContent = nav.toFixed(4);
        tr.append(dateCell, navCell);
        body.appendChild(tr);
      }
      table.appendChild(body);
      wrap.appendChild(table);
      card.appendChild(wrap);
      navsGrid.appendChild(card);
    }
  }

  function render(): void {
    const filter = filterStore();
    const txns = chartTxns(filterTxns(txnsStore().list, filter), schemesStore().list);
    const navs = navsStore().data;

    if (sub) {
      const selected = schemesStore().list.find((s) => s.id === filter.schemeId);
      sub.textContent = selected ? selected.name : '';
    }

    renderList(txns, navs);
    renderCharts(txns, navs);
    renderNavs(navs);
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
    tbody.replaceChildren();
    chartsGrid.replaceChildren();
    navsGrid?.replaceChildren();
  };
}

up.compiler('[data-view="transactions"]', (host: HTMLElement) => {
  return initTransactions(host);
});
