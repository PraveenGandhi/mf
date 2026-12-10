import '../main';
import ApexCharts, { type ApexOptions } from 'apexcharts';
import { Alpine } from '../alpine';
import { buildDailySeries } from '../calc/series';
import { navsStore } from '../stores';
import { txnsStore } from '../data/transactions';
import up from '../unpoly';

/** Invested vs. current-value area chart; re-renders on data and theme changes. */
export function initDashboard(host: HTMLElement): () => void {
  const mount = host.querySelector<HTMLElement>('.chart');
  if (!mount) return () => {};

  const target: HTMLElement = mount;
  let chart: ApexCharts | null = null;

  function render(): void {
    const points = buildDailySeries(txnsStore().list, navsStore().data);
    if (!points.length) return;

    const styles = getComputedStyle(document.documentElement);
    const ink = styles.getPropertyValue('--ink-soft').trim();
    const accent = styles.getPropertyValue('--accent').trim();
    const grid = styles.getPropertyValue('--border').trim();
    const compact = new Intl.NumberFormat('en-IN', {
      notation: 'compact',
      maximumFractionDigits: 1,
    });

    const options: ApexOptions = {
      chart: {
        type: 'area',
        height: '100%',
        background: 'transparent',
        fontFamily: 'inherit',
        toolbar: { show: false },
        zoom: { enabled: false },
        animations: { enabled: false },
      },
      theme: { mode: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light' },
      series: [
        { name: 'Invested', data: points.map((p) => [p.date, Math.round(p.invested)]) },
        { name: 'Current', data: points.map((p) => [p.date, Math.round(p.running)]) },
      ],
      colors: [ink, accent],
      stroke: { curve: 'straight', width: 2 },
      fill: { type: 'gradient', opacity: 0.12 },
      dataLabels: { enabled: false },
      legend: { position: 'top' },
      xaxis: {
        type: 'datetime',
        tickAmount: 8,
        labels: { style: { colors: ink } },
        axisBorder: { color: grid },
        axisTicks: { color: grid },
      },
      yaxis: {
        labels: {
          formatter: (v: number) => compact.format(v),
          style: { colors: ink },
        },
      },
      grid: { borderColor: grid },
      tooltip: {
        x: { format: 'dd MMM yyyy' },
        y: { formatter: (v: number) => `₹${v.toLocaleString('en-IN')}` },
      },
    };

    if (chart) {
      void chart.updateOptions(options, false, false);
      return;
    }
    chart = new ApexCharts(target, options);
    void chart.render();
  }

  const stop = Alpine.effect(() => {
    if (txnsStore().loaded && navsStore().loaded) render();
  });
  document.addEventListener('theme:change', render);

  return () => {
    stop();
    document.removeEventListener('theme:change', render);
    chart?.destroy();
    chart = null;
  };
}

up.compiler('[data-view="dashboard"]', (host: HTMLElement) => {
  return initDashboard(host);
});
