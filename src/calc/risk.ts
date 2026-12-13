import type { DailyPoint } from '../types';

const DAY_MS = 86_400_000;
const TRADING_DAYS = 252;
/** Long-run Indian risk-free proxy used for Sharpe/Sortino. */
export const RISK_FREE_RATE = 0.065;

export interface RiskPoint {
  date: string;
  /** Growth of ₹1 after removing the effect of contributions. */
  twr: number;
  /** Peak-to-current drawdown as a fraction (0 to -1). */
  drawdown: number;
}

export interface RiskStat {
  series: RiskPoint[];
  annualizedTwr: number | null;
  volatility: number | null;
  sharpe: number | null;
  sortino: number | null;
  maxDrawdown: number | null;
  currentDrawdown: number | null;
  riskFreeRate: number;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function deviation(values: number[], centre = 0): number {
  const variance = values.reduce((sum, value) => sum + (value - centre) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Time-weighted portfolio risk: each day's return removes that day's net
 * contribution before chaining, so SIPs do not masquerade as performance.
 */
export function portfolioRisk(points: DailyPoint[], riskFreeRate = RISK_FREE_RATE): RiskStat {
  if (points.length < 2) {
    return {
      series: points.length ? [{ date: points[0].date, twr: 1, drawdown: 0 }] : [],
      annualizedTwr: null,
      volatility: null,
      sharpe: null,
      sortino: null,
      maxDrawdown: null,
      currentDrawdown: null,
      riskFreeRate,
    };
  }

  const series: RiskPoint[] = [{ date: points[0].date, twr: 1, drawdown: 0 }];
  const returns: number[] = [];
  let index = 1;
  let peak = 1;

  for (let i = 1; i < points.length; i += 1) {
    const previous = points[i - 1];
    const current = points[i];
    const flow = current.invested - previous.invested;
    if (previous.running > 0) {
      const daily = (current.running - flow) / previous.running - 1;
      if (Number.isFinite(daily)) {
        index *= 1 + daily;
        peak = Math.max(peak, index);
        returns.push(daily);
      }
    }
    series.push({ date: current.date, twr: index, drawdown: index / peak - 1 });
  }
  const first = series[0];
  const last = series[series.length - 1];
  const elapsedDays = (Date.parse(last.date) - Date.parse(first.date)) / DAY_MS;
  const annualizedTwr =
    returns.length && elapsedDays > 0 && index > 0 ? Math.pow(index, 365 / elapsedDays) - 1 : null;
  const dailyDeviation = returns.length ? deviation(returns, mean(returns)) : 0;
  const volatility = returns.length ? dailyDeviation * Math.sqrt(TRADING_DAYS) : null;
  const downside = returns.length
    ? Math.sqrt(returns.reduce((sum, value) => sum + Math.min(value, 0) ** 2, 0) / returns.length) *
      Math.sqrt(TRADING_DAYS)
    : 0;
  const excess = annualizedTwr == null ? null : annualizedTwr - riskFreeRate;

  return {
    series,
    annualizedTwr,
    volatility,
    sharpe: excess != null && volatility && volatility > 0 ? excess / volatility : null,
    sortino: excess != null && downside > 0 ? excess / downside : null,
    maxDrawdown: series.reduce((worst, point) => Math.min(worst, point.drawdown), 0),
    currentDrawdown: last.drawdown,
    riskFreeRate,
  };
}
