import Alpine from 'alpinejs';

let started = false;

/** Start Alpine exactly once; returns true when this call started it. */
export function ensureAlpine(): boolean {
  if (started) return false;
  started = true;
  Alpine.start();
  return true;
}

export { Alpine };
