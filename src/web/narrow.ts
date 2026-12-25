import { useSyncExternalStore } from "react";

// a phone held upright, the same as tailwind's max-sm
const query = matchMedia("(width < 40rem)");

function subscribe(listener: () => void): () => void {
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

export const useIsNarrow = (): boolean => useSyncExternalStore(subscribe, () => query.matches);
