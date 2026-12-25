import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

// index.html reads this too, before the page is first painted
const KEY = "float-theme";
const listeners = new Set<() => void>();

const readTheme = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // still changes this page when nothing can be stored
  }
  for (const listener of listeners) listener();
}

export const useTheme = (): Theme => useSyncExternalStore(subscribe, readTheme);
