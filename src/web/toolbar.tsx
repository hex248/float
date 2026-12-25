import { type LucideIcon, Maximize } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { IconButton } from "./ui.tsx";

export type ToolOption<T extends string> = { tool: T; label: string; shortcut: string; icon: LucideIcon };

export function isTyping(event: KeyboardEvent): boolean {
  const { target } = event;
  return (
    target instanceof HTMLElement &&
    (target.matches("input:not([type=range]), textarea, select") || target.closest("dialog") !== null)
  );
}

export function useTool<T extends string>(options: ToolOption<T>[], initial: T) {
  const [tool, setTool] = useState(initial);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      const match = options.find(({ shortcut }) => shortcut === event.key.toLowerCase());
      if (match) setTool(match.tool);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [options]);
  return [tool, setTool] as const;
}

type ToolbarProps<T extends string> = {
  caption?: string;
  // left out when the stage can only be looked at
  tools?: { options: ToolOption<T>[]; current: T; onChange: (tool: T) => void };
  onFit: () => void;
  children?: ReactNode;
};

export function Toolbar<T extends string>({ caption, tools, onFit, children }: ToolbarProps<T>) {
  return (
    <div
      role="toolbar"
      aria-label="Tools"
      className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-wrap items-start justify-between gap-2 *:pointer-events-auto *:flex *:items-center *:gap-1 *:p-1"
    >
      {(caption || tools) && (
        <div className="card">
          {caption && <span className="shrink-0 px-2 leading-8 font-semibold">{caption}</span>}
          {tools?.options.map(({ tool, label, shortcut, icon: Icon }) => (
            <IconButton
              key={tool}
              label={`${label} (${shortcut.toUpperCase()})`}
              aria-pressed={tools.current === tool}
              className={tools.current === tool ? "bg-accent-soft text-accent!" : ""}
              onClick={() => tools.onChange(tool)}
            >
              <Icon size={17} />
            </IconButton>
          ))}
        </div>
      )}
      <div className="card ml-auto">
        <IconButton label="Fit to view (0)" onClick={onFit}>
          <Maximize size={16} />
        </IconButton>
        {children}
      </div>
    </div>
  );
}
