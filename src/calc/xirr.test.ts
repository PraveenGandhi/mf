import { describe, expect, it } from 'vitest';
import { computeXirr } from './xirr';
import fixtures from './fixtures/xirr-golden.json';

interface FixtureCase {
  name: string;
  payments: { date: string; amount: number }[];
  /** null: the Go service rejected these payments. */
  expected: number | null;
}

describe('computeXirr (golden vs Go XirrService)', () => {
  for (const fx of fixtures as FixtureCase[]) {
    it(fx.name, () => {
      if (fx.expected == null) {
        expect(() => computeXirr(fx.payments)).toThrow('invalid payments');
      } else {
        expect(computeXirr(fx.payments)).toBeCloseTo(fx.expected, 9);
      }
    });
  }
});
