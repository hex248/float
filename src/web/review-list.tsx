import { useEffect, useState } from "react";
import type { ReviewSummary } from "../core/schema.ts";
import { loadReviews } from "./api.ts";
import { Logo } from "./clay.tsx";
import { revealPage } from "./cover.ts";
import { ThemeToggle } from "./ui.tsx";

export function ReviewList() {
  const [reviews, setReviews] = useState<ReviewSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadReviews().then(setReviews, (cause: Error) => setError(cause.message));
  }, []);

  useEffect(() => {
    if (reviews || error) revealPage();
  }, [reviews, error]);

  return (
    <main className="mx-auto max-w-2xl px-4 py-12">
      <header className="mb-10 flex items-center justify-between">
        <Logo />
        <ThemeToggle />
      </header>
      <h1 className="mb-4 text-3xl font-bold tracking-tight">Reviews</h1>
      {error && <p className="text-deny">{error}</p>}
      {reviews?.length === 0 && (
        <p className="text-muted">Nothing here yet. Work your agent submits will show up here.</p>
      )}
      <ul className="-mx-4 empty:hidden">
        {reviews?.map((review) => (
          <li key={review.id}>
            <a
              href={`/r/${review.id}`}
              className="flex items-baseline gap-4 rounded-2xl px-4 py-3 hover:bg-raised"
            >
              <span className="min-w-0 flex-1 truncate font-semibold">{review.title}</span>
              <span className="text-muted">Round {review.round}</span>
              <span className={review.status === "reviewed" ? "text-muted" : "font-medium text-accent"}>
                {review.status === "reviewed" ? "Reviewed" : "Awaiting review"}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
