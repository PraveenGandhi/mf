import up from '../unpoly';
import { initSimulationPage } from './simulation';

/** Same SIP comparison, with a 10% step-up every May 1 and no stored base data. */
up.compiler('[data-view="stepup"]', (host: HTMLElement) =>
  initSimulationPage(host, { stepUpPct: 10, useStoredSimulation: false }),
);
