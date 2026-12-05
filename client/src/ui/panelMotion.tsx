import { useLayoutEffect, useRef, type ComponentProps, type CSSProperties, type RefObject } from "react";
import { duration, menuMotion, motionMs, prefersReducedMotion } from "../motion/tokens";
import { revealInsets } from "./menuGeometry";
import { playMenuSpring, type MotionSample } from "./menuSpring";
import { menuDialogLauncher } from "./MenuSurface";

// Motion can load on demand. Offline launchers work with native controls while it is uncached.
export const panelMotionReady = import("./panel-motion.css").catch(() => {});

const openers = new WeakMap<HTMLDialogElement, HTMLButtonElement>();
const folds = new WeakMap<HTMLDialogElement, ReturnType<typeof playMenuSpring>>();
// The exit currently in flight for each dialog, so a stale exit can never close a reopened one.
const exits = new WeakMap<HTMLDialogElement, object>();
const openMask = [0, 0, 0, 0, 0];

function foldDialog(dialog: HTMLDialogElement, opener: HTMLButtonElement | undefined, closing = false, from?: MotionSample) {
  folds.get(dialog)?.animation.cancel();
  folds.delete(dialog);
  if (!opener?.getClientRects().length || prefersReducedMotion()) return;
  const mask = [...revealInsets(opener.getBoundingClientRect(), dialog.getBoundingClientRect()), 8];
  const fold = playMenuSpring(dialog, from ?? { values: closing ? openMask : mask }, closing ? mask : openMask,
    values => ({ clipPath: `inset(${values.slice(0, 4).map(value => `${value}px`).join(" ")} round ${Math.max(0, values[4])}px)` }));
  folds.set(dialog, fold);
  return fold.animation;
}

export function useShellDialog(initialFocus?: RefObject<HTMLElement | null>) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    let active = true;
    const focused = document.activeElement;
    const opener = focused instanceof HTMLButtonElement && focused.getAttribute("aria-haspopup") === "dialog"
      ? focused : menuDialogLauncher(node);
    if (opener) openers.set(node, opener);
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const stopTravel = () => { if (preference.matches) folds.get(node)?.animation.finish(); };
    preference.addEventListener("change", stopTravel);
    void panelMotionReady.then(() => {
      if (!active) return;
      if (opener?.getClientRects().length) node.dataset.menuFold = "";
      node.showModal();
      initialFocus?.current?.focus();
      foldDialog(node, opener);
    });
    return () => {
      active = false;
      preference.removeEventListener("change", stopTravel);
      folds.get(node)?.animation.cancel();
      node.close();
    };
  }, [initialFocus]);
  return dialog;
}

function rememberDialogFrame(dialog: HTMLDialogElement) {
  const style = getComputedStyle(dialog);
  dialog.style.setProperty("--exit-opacity", style.opacity);
  dialog.style.setProperty("--exit-translate", style.translate);
  dialog.style.setProperty("--exit-backdrop", getComputedStyle(dialog, "::backdrop").opacity);
}

/** Release modality immediately while keeping a non-interactive exit in the top layer. */
export function dismissDialog(dialog: HTMLDialogElement | null, afterClose: () => void) {
  if (!dialog?.open) return;
  if (!dialog.showPopover || !getComputedStyle(dialog).getPropertyValue("--modal-rise")) {
    dialog.close();
    afterClose();
    return;
  }
  rememberDialogFrame(dialog);
  const opener = openers.get(dialog);
  const from = folds.get(dialog)?.read();
  dialog.close();
  opener?.focus({ preventScroll: true });
  dialog.dataset.state = "closing";
  dialog.inert = true;
  dialog.popover = "manual";
  dialog.showPopover();
  const fold = foldDialog(dialog, opener, true, from);
  const exit = {};
  exits.set(dialog, exit);
  const clearExit = () => {
    dialog.hidePopover();
    dialog.removeAttribute("popover");
    delete dialog.dataset.state;
    dialog.inert = false;
  };
  const reopen = (event: Event) => {
    if (!dialog.isConnected) return;
    event.preventDefault();
    event.stopPropagation();
    exits.delete(dialog);
    window.clearTimeout(timeout);
    const mask = folds.get(dialog)?.read();
    rememberDialogFrame(dialog);
    clearExit();
    dialog.showModal();
    foldDialog(dialog, opener, false, mask);
  };
  function finish() {
    window.clearTimeout(timeout);
    opener?.removeEventListener("click", reopen);
    if (exits.get(dialog!) !== exit) return;
    exits.delete(dialog!);
    if (!dialog?.isConnected || !dialog.matches(":popover-open")) return;
    clearExit();
    afterClose();
  }
  // Finish when the fold ends, or if anything interrupts it. The timer is a backstop in case
  // neither happens (e.g. the animation is cancelled without settling its promise).
  const timeout = window.setTimeout(finish, fold ? menuMotion.settle + 250 : motionMs(duration.quick, duration.instant));
  if (fold) void fold.finished.then(finish, finish);
  opener?.addEventListener("click", reopen, { once: true });
}

type Props = Omit<ComponentProps<"input">, "type" | "min" | "max" | "value"> & {
  min: number;
  max: number;
  value: number;
};

export function RangeControl({ min, max, value, ...input }: Props) {
  const fraction = max > min ? (value - min) / (max - min) : 0;
  return <span className="shell-range" style={{ "--range-value": fraction } as CSSProperties}>
    <i aria-hidden="true" />
    <input {...input} type="range" min={min} max={max} value={value} />
  </span>;
}
