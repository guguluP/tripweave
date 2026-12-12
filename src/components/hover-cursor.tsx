import { useEffect, useRef } from "react";

type Mode = "idle" | "hot" | "press" | "text" | "hide";

const FINE = "(hover: hover) and (pointer: fine)";
const REDUCE = "(prefers-reduced-motion: reduce)";

function isTextField(node: Element): boolean {
  const field = node.closest("textarea, [contenteditable='true'], input");
  if (!field) return false;
  if (field instanceof HTMLInputElement) {
    const type = field.type;
    if (type === "button" || type === "submit" || type === "reset" || type === "checkbox" || type === "radio" || type === "range" || type === "file" || type === "color") {
      return false;
    }
  }
  return true;
}

const HIT =
  "a[href], button, summary, select, label[for], label:has(input[type='checkbox']), label:has(input[type='radio']), [role='button'], [role='link'], [role='tab'], [role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='option'], [role='switch'], [role='checkbox'], [role='radio']";

type Aim = { mode: Mode; x: number; y: number; hug: boolean };

function aimAt(x: number, y: number, pressed: boolean): Aim {
  const here = (mode: Mode): Aim => ({ mode, x, y, hug: false });
  const node = document.elementFromPoint(x, y);
  if (!node) return here("hide");
  if (node.closest(".map-frame, .maplibregl-map, iframe")) return here("hide");
  const video = node.closest("video");
  if (video instanceof HTMLVideoElement && video.controls) return here("hide");
  if (isTextField(node)) return here("text");
  const control = node.closest("input");
  const bare = control instanceof HTMLInputElement && !isTextField(control) ? control : null;
  const hit = bare ?? node.closest(HIT);
  if (!hit || hit.matches(":disabled") || hit.getAttribute("aria-disabled") === "true") return here("idle");
  if (pressed) return { mode: "press", x, y, hug: false };
  const rect = hit.getBoundingClientRect();
  const hug = rect.width <= 96 && rect.height <= 48;
  if (hug) {
    return { mode: "hot", hug: true, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  return { mode: "hot", hug: false, x, y };
}

/** A woven ring that trails the pointer and closes over a control. Touch and reduced motion leave the system cursor alone. */
export function HoverCursor() {
  const root = useRef<HTMLDivElement>(null);
  const lag = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fine = window.matchMedia(FINE);
    const reduce = window.matchMedia(REDUCE);
    const el = root.current;
    const ring = lag.current;
    if (!el || !ring) return;

    let x = -100;
    let y = -100;
    let tx = -100;
    let ty = -100;
    let cx = -100;
    let cy = -100;
    let pressed = false;
    let frame = 0;
    let running = false;
    let active = false;

    const place = () => {
      cx += (tx - cx) * 0.22;
      cy += (ty - cy) * 0.22;
      ring.style.transform = `translate3d(${cx - x}px, ${cy - y}px, 0)`;
      el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      if (Math.abs(tx - cx) > 0.4 || Math.abs(ty - cy) > 0.4) {
        frame = requestAnimationFrame(place);
      } else {
        running = false;
      }
    };

    const kick = () => {
      if (running) return;
      running = true;
      frame = requestAnimationFrame(place);
    };

    const paint = () => {
      const aim = aimAt(x, y, pressed);
      el.dataset.mode = aim.mode;
      el.dataset.hug = aim.hug ? "1" : "0";
      tx = aim.x;
      ty = aim.y;
    };

    const onMove = (event: PointerEvent) => {
      x = event.clientX;
      y = event.clientY;
      paint();
      kick();
    };

    const onDown = () => {
      pressed = true;
      paint();
      kick();
    };

    const onUp = () => {
      pressed = false;
      paint();
      kick();
    };

    const onLeave = () => {
      el.dataset.mode = "hide";
    };

    const onScroll = () => {
      paint();
      kick();
    };

    const detach = () => {
      if (!active) return;
      active = false;
      cancelAnimationFrame(frame);
      running = false;
      el.classList.remove("is-on");
      el.dataset.mode = "hide";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("scroll", onScroll, true);
    };

    const attach = () => {
      if (active || !fine.matches || reduce.matches) return;
      active = true;
      el.classList.add("is-on");
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerdown", onDown);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      document.documentElement.addEventListener("pointerleave", onLeave);
      window.addEventListener("scroll", onScroll, true);
    };

    const sync = () => {
      if (fine.matches && !reduce.matches) attach();
      else detach();
    };

    sync();
    fine.addEventListener("change", sync);
    reduce.addEventListener("change", sync);

    return () => {
      detach();
      fine.removeEventListener("change", sync);
      reduce.removeEventListener("change", sync);
    };
  }, []);

  return (
    <div ref={root} className="hover-cursor" data-mode="hide" aria-hidden>
      <div ref={lag} className="hover-cursor-lag">
        <svg className="hover-cursor-ring" viewBox="0 0 32 32">
          <circle className="hover-cursor-arc hover-cursor-arc-a" cx="16" cy="16" r="11" />
          <circle className="hover-cursor-arc hover-cursor-arc-b" cx="16" cy="16" r="7" />
        </svg>
      </div>
      <span className="hover-cursor-dot" />
    </div>
  );
}
