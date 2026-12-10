import 'unpoly';
import 'unpoly/unpoly.min.css';

/**
 * Single seam for the Unpoly global. Typed loosely on purpose: everything
 * imports `up` from this module, so any future typing lands in one place.
 */
declare global {
  interface Window {
    up: unknown;
  }
}

const up = window.up as Up;
export default up;

export interface Up {
  compiler(selector: string, callback: (element: HTMLElement) => void | (() => void)): void;
  on(eventType: string, handler: (event: Event) => void): void;
  fragment: {
    config: {
      mainTargets: string[];
      navigateOptions: { cache: boolean; transition: string };
    };
  };
  link: { config: { followSelectors: string[] } };
  history: { url: string };
  layer: {
    root: {
      location: { href: string } | null;
    };
    current: {
      isRoot(): boolean;
      close(): void;
      location: { href: string } | null;
    };
  };
}
