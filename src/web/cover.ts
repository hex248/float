import { studio } from "./studio.ts";

// a big model carries on behind its own sign after this
const LONGEST_MS = 4000;
const CHECK_MS = 60;

// takes away the loading screen in index.html, once the clay is shaped and the first item can be seen
export function revealPage(): void {
  const cover = document.getElementById("loading");
  if (!cover || cover.classList.contains("done")) return;
  const until = performance.now() + LONGEST_MS;
  const check = () => {
    const isLoading = document.querySelector('[data-status="loading"]') !== null;
    if (!studio.isSettled || (isLoading && performance.now() < until)) {
      setTimeout(check, CHECK_MS);
      return;
    }
    cover.classList.add("done");
    setTimeout(() => cover.remove(), 400);
  };
  check();
}
