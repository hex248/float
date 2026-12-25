import moving from "./loading.webp";
import still from "./loading-still.webp";

// only shows up if there is a wait worth noticing
export function LoadingSign({ className = "" }: { className?: string }) {
  return (
    <div role="status" className={`loading-sign pointer-events-none grid place-items-center ${className}`}>
      <picture>
        <source srcSet={still} media="(prefers-reduced-motion: reduce)" />
        <img src={moving} alt="Loading" width={560} height={299} className="h-auto w-[min(17.5rem,70vw)]" />
      </picture>
    </div>
  );
}
