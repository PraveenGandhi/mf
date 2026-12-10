export interface Payment {
  /** YYYY-MM-DD */
  date: string;
  amount: number;
}

const MAX_ERROR = 1e-10;
const MAX_ITERATIONS = 50;

const MS_PER_DAY = 86_400_000;

/**
 * XIRR via Newton-Raphson, ported verbatim from mf-renew's XirrService.Compute:
 * start at guess 0.1; when the iteration fails to converge, rescan guesses
 * from -0.99 upward in 0.01 steps. Throws when payments lack both a positive
 * and a negative flow.
 */
export function computeXirr(payments: Payment[]): number {
  validate(payments);
  const sorted = [...payments].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

  let rate = computeWithGuess(sorted, 0.1);
  let guess = -0.99;
  while (guess < 1 && !Number.isFinite(rate)) {
    rate = computeWithGuess(sorted, guess);
    guess += 0.01;
  }
  return rate;
}

function validate(payments: Payment[]): void {
  const positive = payments.some((p) => p.amount > 0);
  const negative = payments.some((p) => p.amount < 0);
  if (!positive || !negative) throw new Error('invalid payments');
}

function computeWithGuess(payments: Payment[], guess: number): number {
  let r = guess;
  let e = 1.0;
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    if (e <= MAX_ERROR) return r;
    const r1 = r - xirrAt(payments, r) / dxirrAt(payments, r);
    e = Math.abs(r1 - r);
    r = r1;
  }
  return Number.NaN;
}

function xirrAt(payments: Payment[], rate: number): number {
  let result = 0;
  for (const p of payments) {
    result += p.amount / Math.pow(1 + rate, yearsFrom(p, payments[0]));
  }
  return result;
}

function dxirrAt(payments: Payment[], rate: number): number {
  let result = 0;
  for (const p of payments) {
    const exp = yearsFrom(p, payments[0]);
    result -= (p.amount * exp) / Math.pow(1 + rate, exp + 1);
  }
  return result;
}

/** Years between a payment and the first payment, using days/365. */
function yearsFrom(p: Payment, first: Payment): number {
  const days = (Date.parse(p.date) - Date.parse(first.date)) / MS_PER_DAY;
  return days / 365.0;
}
