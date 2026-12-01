import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { api, type Category, errorMessage, type MineStatus } from "../../api";
import { IconBook, IconCheck, IconChevronDown, IconHeadphones, IconHeart } from "./icons";
import { MoreButton } from "./MoreButton";
import { moveHint, type Status, statusInfo } from "./StatusPicker";
import { Switch } from "./Switch";

const LISTS = [
  { value: "wish", label: "Wishlist", Icon: IconHeart },
  { value: "reading", label: "Reading", Icon: IconBook },
  { value: "read", label: "Read", Icon: IconCheck },
] as const;

// Space kept between the panel and its trigger, and between the panel and the window's edge.
const GAP = 6;
const EDGE = 12;

// One of the viewer's books: which list it's on, read or listened, and its categories,
// all changed from one panel that stays open while several things change.
export function StatusMenu({
  title,
  trigger,
  status,
  bookId,
  categories,
  categoryIds,
  onMoved,
  onCategories,
  onCreateCategory,
  remove,
  children,
}: {
  title: string;
  // A status pill on a book's page; an options button on a list row.
  trigger: "status" | "more";
  status: MineStatus;
  bookId: number;
  categories: Category[];
  categoryIds: number[];
  onMoved: (next: MineStatus) => void;
  onCategories: (ids: number[]) => void;
  // Throws if the name is refused.
  onCreateCategory: (name: string) => Promise<void>;
  remove?: { label: string; run: () => void };
  // Settings only a list row has, shown above Remove.
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Status | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setNaming(false);
    setError("");
    wrap.current?.querySelector("button")?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && close();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  // Opens below, else above, else slides over its trigger: whichever keeps it all on screen.
  useLayoutEffect(() => {
    const el = panel.current;
    const anchor = wrap.current?.getBoundingClientRect();
    if (!open || !el || !anchor) return;
    const height = el.offsetHeight;
    const room = window.innerHeight;
    const below = anchor.bottom + GAP;
    const above = anchor.top - GAP - height;
    const top = below + height <= room - EDGE ? below : above >= EDGE ? above : Math.max(EDGE, room - EDGE - height);
    el.classList.toggle("up", top < anchor.top);
    el.style.top = `${top - anchor.top}px`;
    el.style.maxHeight = `${room - 2 * EDGE}px`;
  }, [open]);

  const info = status ? statusInfo(status) : null;
  const formatted = info?.on === "reading" || info?.on === "read";
  // The server keeps books you've read off the wishlist.
  const alreadyRead = info?.on === "read" || !!info?.again;
  const current = LISTS.find((l) => l.value === info?.on);
  const StatusIcon = info?.audio ? IconHeadphones : (current?.Icon ?? IconHeart);

  async function pick(option: Status, next: Status | "listening" | "listened") {
    if (pending) return;
    setPending(option);
    setError("");
    try {
      const body = JSON.stringify({ book_id: bookId, status: next });
      const { mine } = await api<{ mine: MineStatus }>("/api/me/status", { method: "POST", body });
      onMoved(mine);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(null);
    }
  }

  function setAudio(audio: boolean) {
    if (info?.on === "reading") pick("reading", audio ? "listening" : "reading");
    else if (info?.on === "read") pick("read", audio ? "listened" : "read");
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setError("");
    try {
      await onCreateCategory(name);
      setName("");
      setNaming(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  // Up and down walk the panel's controls.
  function onPanelKey(e: KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if (/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[e.key === "ArrowDown" ? Math.min(at + 1, items.length - 1) : Math.max(at - 1, 0)]?.focus();
    e.preventDefault();
  }

  const toggle = () => (open ? close() : setOpen(true));

  return (
    <div className={`status-menu ${trigger}`} ref={wrap}>
      {trigger === "more" ? (
        <MoreButton title={title} open={open} onToggle={toggle} />
      ) : (
        <button
          type="button"
          className={`status-menu-trigger${info ? " on" : ""}`}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={toggle}
        >
          <StatusIcon size={15} />
          {info ? info.label : "Add to a list"}
          <IconChevronDown size={14} className="status-menu-chevron" />
        </button>
      )}

      {open && (
        <div
          ref={panel}
          className="status-menu-panel"
          role="dialog"
          aria-label={`Your lists for ${title}`}
          onKeyDown={onPanelKey}
        >
          <div className="status-menu-group">
            {LISTS.map(({ value, label, Icon }) => {
              const on = info?.on === value;
              const OptionIcon = on && info?.audio ? IconHeadphones : Icon;
              return (
                <button
                  key={value}
                  ref={(el) => on && el && !panel.current?.contains(document.activeElement) && el.focus()}
                  type="button"
                  className={`status-menu-item${on ? " on" : ""}`}
                  aria-pressed={on}
                  disabled={(value === "wish" && alreadyRead) || (!!pending && pending !== value)}
                  onClick={() => !on && pick(value, value)}
                >
                  <OptionIcon size={15} />
                  <span className="status-menu-label">{on && info ? info.label : label}</span>
                  <span className="status-menu-hint">
                    {pending === value ? "Saving…" : on ? <IconCheck size={14} /> : moveHint(value, status)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="status-menu-sep" />
          <MenuSwitch
            label="Audiobook"
            icon={<IconHeadphones size={15} />}
            checked={!!info?.audio}
            onChange={setAudio}
            off={formatted ? undefined : "Set when you start"}
          />

          {status && (
            <>
              <div className="status-menu-sep" />
              <div className="status-menu-heading">Categories</div>
              <div className="status-menu-group">
                {categories.map((c) => {
                  const on = categoryIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className="status-menu-item"
                      aria-pressed={on}
                      onClick={() =>
                        onCategories(on ? categoryIds.filter((id) => id !== c.id) : [...categoryIds, c.id])
                      }
                    >
                      <span className="status-menu-box">{on && <IconCheck size={11} />}</span>
                      <span className="status-menu-label">{c.name}</span>
                    </button>
                  );
                })}
                {naming ? (
                  <form className="status-menu-new" onSubmit={create}>
                    <input
                      ref={(el) => el?.focus()}
                      value={name}
                      maxLength={50}
                      placeholder="New category"
                      aria-label="New category"
                      onChange={(e) => setName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key !== "Escape") return;
                        // Leaves the panel open.
                        e.stopPropagation();
                        setNaming(false);
                      }}
                    />
                  </form>
                ) : (
                  <button type="button" className="status-menu-item status-menu-add" onClick={() => setNaming(true)}>
                    + New category
                  </button>
                )}
              </div>
            </>
          )}

          {children && (
            <>
              <div className="status-menu-sep" />
              {children}
            </>
          )}

          {error && <div className="error-text status-menu-error">{error}</div>}

          {remove && status && (
            <>
              <div className="status-menu-sep" />
              <button
                type="button"
                className="status-menu-item danger"
                onClick={() => {
                  remove.run();
                  close();
                }}
              >
                {remove.label}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// An on/off setting as a row of the panel.
export function MenuSwitch({
  label,
  icon,
  checked,
  onChange,
  off,
}: {
  label: string;
  icon?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  // Why it can't be set yet, shown in place of the switch.
  off?: string;
}) {
  return (
    <div className={`status-menu-row${off ? " off" : ""}`}>
      {icon}
      <span className="status-menu-label">{label}</span>
      {off ? (
        <span className="status-menu-hint">{off}</span>
      ) : (
        <Switch checked={checked} onChange={onChange} label={label} />
      )}
    </div>
  );
}
