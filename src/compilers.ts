import { Alpine } from './alpine';
import up from './unpoly';

/**
 * Re-initialize Alpine over Unpoly-inserted fragments and undo it on removal.
 * The fragment loader swaps #main; anything carrying Alpine directives inside
 * gets a fresh component tree.
 */
export function registerCompilers(): void {
  up.compiler('[x-data], [x-show], [x-text], [x-cloak], [x-for], [x-if], [x-model]', (element: HTMLElement) => {
    Alpine.initTree(element);
    return () => Alpine.destroyTree(element);
  });
}
