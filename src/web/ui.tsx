import { Moon, Sun } from "lucide-react";
import { type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { setTheme, useTheme } from "./theme.ts";

const tones = {
  plain: "bg-raised hover:text-accent",
  primary: "bg-text text-panel hover:opacity-85",
  deny: "bg-raised hover:text-deny",
  denied: "bg-deny text-panel",
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof tones };

export function Button({ tone = "plain", className = "", ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-full px-4 font-medium whitespace-nowrap transition disabled:pointer-events-none disabled:opacity-40 ${tones[tone]} ${className}`}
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
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-raised hover:text-text disabled:pointer-events-none disabled:opacity-40 ${className}`}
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
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-3xl bg-panel p-6 text-text shadow-card"
    >
      <h2 className="mb-3 text-xl font-bold tracking-tight">{props.title}</h2>
      {props.children}
    </dialog>
  );
}

export function ThemeToggle() {
  const theme = useTheme();
  const other = theme === "dark" ? "light" : "dark";
  return (
    <IconButton label={`Use the ${other} theme`} onClick={() => setTheme(other)}>
      {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
    </IconButton>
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
