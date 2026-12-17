/**
 * Ticks on a list for a Delete selected (16 Dec: the takes, the meets, the publishing history, the tracks, the meet
 * performances — the owner deleted twenty-three takes one by one). The ticks live in the list as shown: an id gone or
 * filtered out is unticked by itself; Select all ticks what is shown.
 */
import { useState } from 'preact/hooks';

export interface Picks {
  /** Whether this id is ticked. */
  has(id: string): boolean;
  /** The ticked ids among those shown, in the list's order. */
  shown: string[];
  /** Every shown id ticked. */
  all: boolean;
  toggle(id: string, on: boolean): void;
  /** Tick (or untick) every shown id. */
  setAll(on: boolean): void;
  clear(): void;
}

export function usePicks(shownIds: string[]): Picks {
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const shown = shownIds.filter((id) => picked.has(id));
  return {
    has: (id) => picked.has(id),
    shown,
    all: shownIds.length > 0 && shown.length === shownIds.length,
    toggle: (id, on) =>
      setPicked((prev) => {
        const next = new Set(prev);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      }),
    setAll: (on) => setPicked(on ? new Set(shownIds) : new Set()),
    clear: () => setPicked(new Set()),
  };
}
