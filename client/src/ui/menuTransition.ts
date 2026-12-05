import { curve, duration, menuMotion, prefersReducedMotion } from "../motion/tokens";
import { flipFrom, type Bounds } from "./menuGeometry";
import { playMenuSpring, type MotionSample } from "./menuSpring";

type Scene = string | undefined;
type SpringTrack = ReturnType<typeof playMenuSpring>;
type Fade = { opacity: number; scale: number };
type Echo = {
  node: HTMLDivElement;
  bounds: Bounds;
  scene: Scene;
  fade?: HTMLElement;
  animations: Animation[];
};
type KeyFrame = { node: HTMLButtonElement; sample: MotionSample };
type Snapshot = { plate: MotionSample; key?: KeyFrame; echo?: Echo; incoming: Fade };

const concealed = { opacity: 0, scale: menuMotion.scale };
const visible = { opacity: 1, scale: 1 };
const toggleCorners = [10, 10, 10, 10];
const dimensions = ({ left, top, width, height }: Bounds) => [left, top, width, height];
const bounds = ([left, top, width, height]: readonly number[]): Bounds =>
  ({ left, top, width: Math.max(1, width), height: Math.max(1, height) });
const corners = (frame: HTMLElement) =>
  getComputedStyle(frame).getPropertyValue("--menu-corners").trim().split(/\s+/).map(parseFloat);
const radius = (values: readonly number[]) => values.map(value => `${Math.max(0, value)}px`).join(" ");
const fadeFrame = ({ opacity, scale }: Fade, reduced: boolean) =>
  ({ opacity, transform: reduced ? "none" : `scale(${scale})` });

function clipTo(values: readonly number[], clipBox: Bounds, plateBox: Bounds): Keyframe {
  const box = bounds(values);
  const inset = [box.top - clipBox.top, clipBox.left + clipBox.width - box.left - box.width,
    clipBox.top + clipBox.height - box.top - box.height, box.left - clipBox.left];
  const radii = values.slice(5);
  const horizontal = radius(radii.map(r => r * box.width / plateBox.width));
  const vertical = radius(radii.map(r => r * box.height / plateBox.height));
  return { clipPath: `inset(${inset.map(px => `${px}px`).join(" ")} round ${horizontal} / ${vertical})` };
}

function contentParts(deck: HTMLElement, scene: Scene, shared?: HTMLElement | null): HTMLElement[] {
  if (scene !== "root" && shared) {
    const body = shared.nextElementSibling;
    return body instanceof HTMLElement ? [body] : [];
  }
  return [...deck.firstElementChild!.children].filter(
    (element): element is HTMLElement => element instanceof HTMLElement && !element.hidden && !element.contains(shared ?? null),
  );
}

function readFade(element?: HTMLElement): Fade {
  if (!element) return visible;
  const { opacity, transform } = getComputedStyle(element);
  return { opacity: Number(opacity), scale: transform === "none" ? 1 : new DOMMatrixReadOnly(transform).a };
}

function snapshotContent(deck: HTMLElement, frame: HTMLElement, scene: Scene, shared?: HTMLElement): Echo {
  const node = document.createElement("div");
  const copy = deck.cloneNode(true) as HTMLElement;
  node.className = "menu-ghost";
  node.inert = true;
  node.setAttribute("aria-hidden", "true");
  if (scene !== "root" && scene) node.dataset.route = scene;
  copy.className = "menu-ghost-content";
  copy.removeAttribute("id");
  for (const element of copy.querySelectorAll("[id], [data-testid], [autofocus], dialog")) {
    if (element instanceof HTMLDialogElement) element.remove();
    else {
      element.removeAttribute("id");
      element.removeAttribute("data-testid");
      element.removeAttribute("autofocus");
    }
  }
  if (shared) {
    const index = [...deck.querySelectorAll(".menu-key")].indexOf(shared);
    const copyKey = copy.querySelectorAll<HTMLElement>(".menu-key")[index];
    if (copyKey) {
      copyKey.style.visibility = "hidden";
      copyKey.dataset.shared = "";
    }
  }
  const bounds = frame.getBoundingClientRect();
  node.style.width = `${bounds.width}px`;
  node.style.setProperty("--menu-corners", corners(frame).map(r => `${r}px`).join(" "));
  node.append(copy);
  return { node, bounds, scene, animations: [] };
}

export class MenuTransition {
  private plate?: SpringTrack;
  private shared?: { node: HTMLButtonElement; track: SpringTrack };
  private layout?: Bounds;
  private geometry: Animation[] = [];
  private fades: Animation[] = [];
  private fadingPart?: HTMLElement;
  private echo?: Echo;
  private end?: Animation;

  constructor(
    private frame: HTMLElement,
    private plateNode: HTMLElement,
    private plastic: HTMLElement,
    private deck: HTMLElement,
    private opener: HTMLElement,
  ) {}

  capture(scene: Scene, next: Scene, key?: HTMLButtonElement): Snapshot {
    const plate = this.plate && (scene || this.end?.playState !== "finished")
      ? this.plate.read() : this.measurePlate(scene !== undefined);
    const keyFrame = key?.getClientRects().length ? {
      node: key, sample: this.shared?.node === key ? this.shared.track.read() : { values: dimensions(key.getBoundingClientRect()) },
    } : undefined;
    const fade = scene ? readFade(this.fadingPart) : concealed;
    const incoming = next && this.echo?.scene === next && this.echo.node.isConnected ? readFade(this.echo.fade) : concealed;
    const echo = scene && fade.opacity > 0 ? snapshotContent(this.deck, this.frame, scene, next ? key : undefined) : undefined;
    if (echo) {
      // Preserve scroll within the deck and the current branch's workspace as it leaves.
      const sources = [this.deck, ...this.deck.querySelectorAll<HTMLElement>(".menu-branch-body, .people-panel")];
      const copies = [echo.node.firstElementChild!, ...echo.node.querySelectorAll(".menu-branch-body, .people-panel")];
      this.frame.append(echo.node);
      copies.forEach((copy, index) => {
        copy.scrollTop = sources[index]?.scrollTop ?? 0;
        copy.scrollLeft = sources[index]?.scrollLeft ?? 0;
      });
      this.fadeEcho(echo, fade);
    }
    return { plate, key: keyFrame, echo, incoming };
  }

  play(snapshot: Snapshot, scene: Scene, key?: HTMLButtonElement) {
    this.clearContent();
    this.echo = snapshot.echo;
    const reduced = prefersReducedMotion();
    if (scene) {
      const parts = contentParts(this.deck, scene, key);
      this.fadingPart = parts[0];
      this.fades = parts.map(element => element.animate([
        fadeFrame(snapshot.incoming, reduced), fadeFrame(visible, reduced),
      ], {
        duration: reduced ? duration.instant : menuMotion.enter,
        delay: reduced || snapshot.incoming.opacity > 0 ? 0 : menuMotion.enterDelay,
        easing: curve.out,
        fill: "backwards",
      }));
    }
    this.morph(snapshot.plate, snapshot.key, !!scene);
  }

  resize(key?: HTMLButtonElement) {
    const next = this.frame.getBoundingClientRect();
    const previous = this.layout;
    if (!previous || !next.width || !next.height ||
        (previous.left === next.left && previous.top === next.top &&
          previous.width === next.width && previous.height === next.height)) return;
    let keyFrame: KeyFrame | undefined;
    if (key?.getClientRects().length) {
      const { left, top, width, height } = key.getBoundingClientRect();
      keyFrame = {
        node: key,
        sample: this.shared?.node === key ? this.shared.track.read() : {
          values: [left + previous.left - next.left, top + previous.top - next.top, width, height],
        },
      };
    }
    this.morph(this.plate?.read() ?? { values: [...dimensions(previous), 1, ...corners(this.frame)] }, keyFrame, true);
  }

  stop() {
    this.clearContent();
    this.clearGeometry();
    delete this.frame.dataset.settling;
  }

  private clearContent() {
    this.fades.forEach(animation => animation.cancel());
    this.fades = [];
    this.fadingPart = undefined;
    this.echo?.animations.forEach(animation => animation.cancel());
    this.echo?.node.remove();
    this.echo = undefined;
  }

  private clearGeometry() {
    this.geometry.forEach(animation => animation.cancel());
    this.end?.cancel();
    this.geometry = [];
    this.end = undefined;
    this.plate = undefined;
    this.shared = undefined;
  }

  private measurePlate(open: boolean): MotionSample {
    const box = open ? this.frame : this.opener;
    return { values: [...dimensions(box.getBoundingClientRect()), open ? 1 : 0, ...(open ? corners(this.frame) : toggleCorners)] };
  }

  private fadeEcho(echo: Echo, from: Fade) {
    const reduced = prefersReducedMotion();
    const deck = echo.node.firstElementChild as HTMLElement;
    const end = reduced ? duration.instant : menuMotion.exit;
    // A reversed transition can reclaim the outgoing scene at its current opacity and scale.
    const shared = deck.querySelector<HTMLElement>("[data-shared]");
    const parts = shared ? contentParts(deck, echo.scene, shared) : [deck];
    echo.fade = parts[0];
    echo.animations = parts.map(part => part.animate([fadeFrame(from, reduced), fadeFrame(concealed, reduced)], {
      duration: end, easing: curve.inOut, fill: "both",
    }));
    void Promise.all(echo.animations.map(animation => animation.finished)).then(() => echo.node.remove(), () => {});
  }

  private morph(from: MotionSample, key: KeyFrame | undefined, open: boolean) {
    this.clearGeometry();
    const layout = this.frame.getBoundingClientRect();
    this.layout = layout;
    const target = this.measurePlate(open).values;
    const reduced = prefersReducedMotion() || !layout.width || !layout.height;
    const echo = this.echo;
    if (echo?.node.isConnected) {
      echo.node.style.left = `${echo.bounds.left - layout.left}px`;
      echo.node.style.top = `${echo.bounds.top - layout.top}px`;
    }
    this.frame.dataset.settling = "";
    if (reduced) {
      this.end = this.plateNode.animate([{ opacity: from.values[4] }, { opacity: target[4] }], {
        duration: duration.instant, easing: curve.out,
      });
    } else {
      this.plate = playMenuSpring(this.plateNode, from, target, values => ({
        transform: flipFrom(bounds(values), layout), opacity: Math.max(0, Math.min(1, values[4])),
      }));
      this.end = this.plate.animation;
      this.geometry.push(
        playMenuSpring(this.plastic, from, target, values => ({
          clipPath: `inset(0px round ${radius(values.slice(5))})`,
        })).animation,
        playMenuSpring(this.deck, from, target, values => clipTo(values, layout, layout)).animation,
      );
      if (echo?.node.isConnected) {
        this.geometry.push(playMenuSpring(echo.node, from, target, values => clipTo(values, echo.bounds, layout)).animation);
      }
      if (open && key?.node.getClientRects().length) {
        const last = key.node.getBoundingClientRect();
        const track = playMenuSpring(key.node, key.sample, dimensions(last), values => ({
          transform: flipFrom(bounds(values), last),
        }));
        this.shared = { node: key.node, track };
        this.geometry.push(track.animation);
      }
    }
    const end = this.end;
    void end.finished.then(() => {
      if (this.end === end) delete this.frame.dataset.settling;
    }, () => {});
  }
}
