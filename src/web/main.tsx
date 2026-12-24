import { createRoot } from "react-dom/client";
import { signInFromLink } from "./api.ts";
import { ReviewList } from "./review-list.tsx";
import { ReviewPage } from "./review-page.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("missing root element");

await signInFromLink();
const reviewId = /^\/r\/([a-z0-9-]+)$/.exec(location.pathname)?.[1];
createRoot(root).render(reviewId ? <ReviewPage id={reviewId} /> : <ReviewList />);
