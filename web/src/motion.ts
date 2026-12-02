// Small WAAPI helpers for moving books between lists.

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// Tosses a fixed-position copy of `source` along an arc onto `to`, shrinking or growing to fit it.
export async function fly(source: Element, to: DOMRect, { duration = 650, lift = 120, spin = 0, fade = false } = {}) {
  if (reduced()) return;
  const from = source.getBoundingClientRect();
  const copy = source.cloneNode(true) as HTMLElement;
  copy.classList.add("flying");
  Object.assign(copy.style, {
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
    visibility: "visible",
  });
  document.body.append(copy);

  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const scale = to.width / from.width;
  // The control point sits above both ends, so the arc rises before it falls.
  const cx = dx / 2;
  const cy = Math.min(0, dy) / 2 - lift;
  const steps = 24;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = easeInOut(i / steps);
    const x = 2 * (1 - t) * t * cx + t * t * dx;
    const y = 2 * (1 - t) * t * cy + t * t * dy;
    frames.push({
      offset: i / steps,
      transform: `translate(${x}px, ${y}px) rotate(${spin * Math.sin(Math.PI * t)}deg) scale(${1 + (scale - 1) * t})`,
      opacity: fade ? 1 - t ** 4 : 1,
    });
  }
  await copy.animate(frames, { duration, fill: "forwards" }).finished.catch(() => undefined);
  copy.remove();
}

// Folds a row away; whoever renders it removes it afterwards.
export function collapse(el: HTMLElement, delay = 0) {
  if (reduced()) {
    el.style.display = "none";
    return Promise.resolve();
  }
  el.style.overflow = "hidden";
  const { paddingTop, paddingBottom } = getComputedStyle(el);
  return el
    .animate(
      [
        { height: `${el.offsetHeight}px`, opacity: 1, paddingTop, paddingBottom },
        { height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px" },
      ],
      { duration: 320, delay, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
    )
    .finished.catch(() => undefined);
}

// Restarts a one-shot CSS animation.
export function bump(el: Element | null | undefined, className: string) {
  if (!el) return;
  el.classList.remove(className);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(className);
  el.addEventListener("animationend", () => el.classList.remove(className), { once: true });
}

export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
