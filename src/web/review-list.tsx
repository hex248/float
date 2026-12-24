import { useEffect, useState } from "react";
import type { ReviewSummary } from "../core/schema.ts";
import { loadReviews } from "./api.ts";

export function ReviewList() {
  const [reviews, setReviews] = useState<ReviewSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadReviews().then(setReviews, (cause: Error) => setError(cause.message));
  }, []);

  return (
    <main className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="mb-6 text-2xl font-semibold">Reviews</h1>
      {error && <p className="text-deny">{error}</p>}
      {reviews?.length === 0 && (
        <p className="text-muted">Nothing here yet. Work your agent submits will show up here.</p>
      )}
      <ul className="divide-y divide-line border-y border-line empty:hidden">
        {reviews?.map((review) => (
          <li key={review.id}>
            <a href={`/r/${review.id}`} className="flex items-baseline gap-4 px-2 py-3 hover:bg-raised">
              <span className="min-w-0 flex-1 truncate font-medium">{review.title}</span>
              <span className="text-muted">Round {review.round}</span>
              <span className={review.status === "reviewed" ? "text-muted" : "text-mark"}>
                {review.status === "reviewed" ? "Reviewed" : "Awaiting review"}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
