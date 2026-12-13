export interface Scheme {
  id: number;
  name: string;
  /** Fund house, when the scheme master provides it. */
  amc?: string;
  /** Investment category such as Flexi Cap or Aggressive Hybrid. */
  category?: string;
  typeId: number;
  mfId: number | null;
  isSwitched: boolean;
}

export interface Txn {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** Scheme id */
  scheme: number;
  amount: number;
  nav: number;
  units: number;
  grossAmount: number;
}

/** schemeId -> date -> nav */
export type NavSeries = Record<string, Record<string, number>>;

export interface DailyPoint {
  date: string;
  invested: number;
  running: number;
  /** running - invested */
  profit: number;
}
