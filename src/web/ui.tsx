import { type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";

const tones = {
  plain: "border-line bg-raised hover:border-muted",
  primary: "border-text bg-text text-panel font-medium hover:bg-white",
  approve: "border-line bg-raised hover:border-approve hover:text-approve",
  approved: "border-approve bg-approve text-black font-medium",
  deny: "border-line bg-raised hover:border-deny hover:text-deny",
  denied: "border-deny bg-deny text-black font-medium",
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof tones };

export function Button({ tone = "plain", className = "", ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded border px-3 whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-40 ${tones[tone]} ${className}`}
      {...props}
    />
  );
}

export function IconButton({ label, className = "", ...props }: ButtonProps & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-raised hover:text-text disabled:pointer-events-none disabled:opacity-40 ${className}`}
      {...props}
    />
  );
}

export function Modal(props: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={props.title}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-lg border border-line bg-panel p-5 text-text"
    >
      <h2 className="mb-3 text-lg font-semibold">{props.title}</h2>
      {props.children}
    </dialog>
  );
}

// enter sends what was written, and shift and enter starts a new line
export function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>, send: () => void): void {
  // enter also confirms a word when writing in languages such as japanese
  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
  event.preventDefault();
  // holding the key down should not send anything twice
  if (!event.repeat) send();
}
