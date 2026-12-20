/** Small shared interface pieces. */
import { X } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "primary" | "ghost";
  size?: "sm" | "md";
  active?: boolean;
}

/** The classes of a Button, for a link that should look like one. */
export function buttonClass({ variant = "default", size = "md", active, className }: Pick<ButtonProps, "variant" | "size" | "active" | "className">): string {
  return cx(
    "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors disabled:opacity-45",
    size === "sm" ? "h-6 px-2 text-[11.5px]" : "h-7.5 px-2.5 text-[12.5px]",
    variant === "primary" && "bg-accent text-accent-ink hover:brightness-110",
    variant === "default" && "border border-line bg-panel text-ink hover:bg-sunken",
    variant === "ghost" && "text-muted hover:bg-sunken hover:text-ink",
    active && "!bg-accent-soft !text-accent",
    className,
  );
}

export function Button({ variant = "default", size = "md", active, className, ...props }: ButtonProps) {
  return <button type="button" {...props} className={buttonClass({ variant, size, active, className })} />;
}

export function IconButton({ label, className, ...props }: ButtonProps & { label: string }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={label}
      title={label}
      {...props}
      className={cx("!w-6 !px-0", className)}
    />
  );
}

export interface TabItem<T extends string> {
  id: T;
  label: string;
  badge?: ReactNode;
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: TabItem<T>[];
  value: T;
  onChange(id: T): void;
  className?: string;
}) {
  return (
    // In a narrow pane (see Pane) the tabs take a row of their own, and wrap if they still do not fit.
    <div role="tablist" className={cx("flex flex-wrap items-center gap-0.5 @max-sm:order-last @max-sm:w-full", className)}>
      {items.map((item) => (
        <button
          key={item.id}
          role="tab"
          type="button"
          aria-selected={item.id === value}
          onClick={() => onChange(item.id)}
          className={cx(
            "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium transition-colors @max-2xl:px-2 @max-sm:px-1.5",
            item.id === value ? "bg-accent-soft text-accent" : "text-muted hover:bg-sunken hover:text-ink",
          )}
        >
          {item.label}
          {item.badge}
        </button>
      ))}
    </div>
  );
}

export function Badge({
  tone = "neutral",
  children,
  title,
}: {
  tone?: "neutral" | "good" | "warn" | "info" | "accent";
  children: ReactNode;
  title?: string;
}) {
  const tones = {
    neutral: "bg-sunken text-muted",
    good: "bg-good-soft text-good",
    warn: "bg-warn-soft text-warn",
    info: "bg-info-soft text-info",
    accent: "bg-accent-soft text-accent",
  };
  return (
    <span
      title={title}
      className={cx("inline-flex items-center rounded-full px-1.5 py-px text-[10.5px] font-semibold", tones[tone])}
    >
      {children}
    </span>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  title,
}: {
  checked: boolean;
  onChange(value: boolean): void;
  label: ReactNode;
  title?: string;
}) {
  return (
    <label title={title} className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-muted select-none">
      <span
        className={cx(
          "relative h-4 w-7 rounded-full transition-colors",
          checked ? "bg-accent" : "bg-line",
        )}
      >
        <input
          type="checkbox"
          className="peer sr-only"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span
          className={cx(
            "absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform",
            checked && "translate-x-3",
          )}
        />
      </span>
      {label}
    </label>
  );
}

/** Makes the panes inside it movable: a press on a pane's header goes to `grab`, and `handle` is drawn before its title. */
export interface PaneMover {
  grab(event: ReactPointerEvent<HTMLElement>): void;
  handle: ReactNode;
}
export const PaneMoverContext = createContext<PaneMover | null>(null);

/** A titled region of the workspace. */
export function Pane({
  title,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const mover = useContext(PaneMoverContext);
  return (
    // On narrow screens a pane is as tall as its content, up to most of the screen (measured with the
    // browser's bars showing, so it does not change size as they hide), and its content scrolls beyond that.
    <section
      className={cx(
        "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-panel max-lg:max-h-[80svh]",
        className,
      )}
    >
      {/*
        The controls wrap onto more rows when the pane is too narrow for one. In a
        pane about as narrow as a phone each control is placed on its own (`contents`), so the title
        shares its row with whatever fits and tabs go below. The header measures
        itself for this (`@container`); the whole pane does not, because that would
        confine the editor's tooltips to the pane in some browsers.
      */}
      <header
        className={cx(
          "@container flex min-h-9 shrink-0 flex-wrap items-center justify-end gap-x-2 border-b border-line px-2.5 py-[2.5px] @max-2xl:gap-x-1.5",
          // In a pane made small, controls that wrap onto many rows must not push its content out: they scroll instead.
          "lg:max-h-1/2 lg:overflow-y-auto",
          // Wide screens only: stacked panes are not moved. A finger still scrolls the controls up and down;
          // on the handle and the title it only ever moves the pane.
          mover && "lg:cursor-grab lg:touch-pan-y",
        )}
        onPointerDown={mover?.grab}
      >
        {/* In the header's own left padding, and taking back the gap after it: the handle leaves the title and the controls exactly the room they had. */}
        {mover && <div data-pane-handle className="-ml-2.5 w-6 shrink-0 touch-none max-lg:hidden">{mover.handle}</div>}
        <h2
          className={cx(
            "mr-auto flex h-7 min-w-0 items-center gap-2 text-[11px] font-semibold tracking-wider whitespace-nowrap text-muted uppercase",
            mover && "lg:touch-none",
          )}
        >
          {title}
        </h2>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-1.5 @max-sm:contents">{actions}</div>
      </header>
      {/* A column on narrow screens, so content shrinks to the height limit and scrolls inside, keeping toolbars and footers in view. */}
      <div className="min-h-0 flex-1 max-lg:flex max-lg:flex-col max-lg:[&>*]:min-h-0">{children}</div>
    </section>
  );
}

/** Scrolls `element` into view inside `scroller` only, leaving the page and other panes where they are. */
export function revealIn(scroller: HTMLElement | null, element: Element | null | undefined, margin = 0) {
  if (!scroller || !element) return;
  const box = scroller.getBoundingClientRect();
  const at = element.getBoundingClientRect();
  if (at.top < box.top + margin) scroller.scrollTop -= box.top + margin - at.top;
  else if (at.bottom > box.bottom - margin) scroller.scrollTop += at.bottom - (box.bottom - margin);
}

export function Dialog({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose(): void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-[8vh] max-sm:p-2 max-sm:pt-3"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx("w-full rounded-xl border border-line bg-panel shadow-2xl", wide ? "max-w-4xl" : "max-w-xl")}
      >
        <header className="flex items-center border-b border-line px-4 py-3">
          <h2 className="text-[14px] font-semibold">{title}</h2>
          <IconButton label="Close" className="ml-auto" onClick={onClose}>
            <X size={15} />
          </IconButton>
        </header>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

/**
 * A button that opens a small menu next to it. The menu is drawn over the page,
 * not inside the button's pane, so a small or scrolling pane cannot cut it off.
 * It takes the focus while open: arrow keys move through it, Escape or Tab leave it.
 */
export function Menu({
  label,
  children,
  align = "left",
  button,
}: {
  label: ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  /** How the button looks and what it is called, when not a plain labelled button. */
  button?: ButtonProps;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  /** Closes the menu and puts the focus back on its button, where the keyboard left off. */
  const leave = () => {
    setOpen(false);
    anchor.current?.querySelector("button")?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const within = (target: EventTarget | null) =>
      target instanceof Node && Boolean(menu.current?.contains(target) || anchor.current?.contains(target));
    const close = () => setOpen(false);
    const onDown = (event: PointerEvent) => !within(event.target) && close();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && leave();
    // The menu does not follow its button, so it closes when the button is scrolled away from under it.
    const onScroll = (event: Event) => event.target instanceof Node && event.target.contains(anchor.current) && close();
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  // Place the menu under the button, or above it when it only fits there, and keep it on screen.
  useLayoutEffect(() => {
    const list = menu.current;
    if (!open || !list || !anchor.current) return;
    const button = anchor.current.getBoundingClientRect();
    const margin = 8;
    const gap = 4;
    const below = innerHeight - button.bottom - gap - margin;
    const above = button.top - gap - margin;
    const up = list.scrollHeight > below && above > below;
    const left = align === "right" ? button.right - list.offsetWidth : button.left;
    list.style.left = `${Math.max(margin, Math.min(left, innerWidth - list.offsetWidth - margin))}px`;
    list.style.top = up ? "" : `${button.bottom + gap}px`;
    list.style.bottom = up ? `${innerHeight - button.top + gap}px` : "";
    list.style.maxHeight = `${Math.max(up ? above : below, 96)}px`;
    list.style.visibility = "visible";
    list.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open, align]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (index: number) => {
      items[(index + items.length) % items.length]?.focus();
      event.preventDefault();
    };
    if (event.key === "ArrowDown") go(at + 1);
    else if (event.key === "ArrowUp") go(at - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(-1);
    // Tab goes on from the button, as if the menu had not been in the way.
    else if (event.key === "Tab") leave();
  };
  return (
    <div ref={anchor} className="relative">
      <Button {...button} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {label}
      </Button>
      {open &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            style={{ visibility: "hidden" }}
            className="fixed z-40 max-w-[calc(100vw-1rem)] min-w-56 overflow-y-auto rounded-lg border border-line bg-panel p-1 shadow-xl"
            onKeyDown={onKeyDown}
          >
            {children(leave)}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function MenuItem({
  onClick,
  children,
  hint,
}: {
  onClick(): void;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full flex-col rounded-md px-2.5 py-1.5 text-left hover:bg-sunken"
    >
      <span className="text-[12.5px] font-medium">{children}</span>
      {hint && <span className="text-[11px] text-muted">{hint}</span>}
    </button>
  );
}

export const inputClass =
  "h-7.5 w-full rounded-md border border-line bg-panel px-2 text-[12.5px] text-ink placeholder:text-faint focus:border-accent focus:outline-none";

export const textareaClass =
  "w-full resize-y rounded-md border border-line bg-panel px-2 py-1.5 font-mono text-[12px] leading-relaxed text-ink placeholder:text-faint focus:border-accent focus:outline-none";

/** Shown in panels that have nothing to display yet. */
export function Empty({ children }: { children: ReactNode }) {
  return <div className="p-4 text-[12.5px] text-muted">{children}</div>;
}

export function download(fileName: string, text: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Plain text in which `backticks` mark inline code. */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) => (i % 2 ? <code key={i} className="inline-code">{part}</code> : part))}
    </>
  );
}
