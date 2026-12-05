import { advanceHomebrewGames, homebrewGames, type DirectSource, type HomebrewGame } from "../../library/homebrew";
import { getLibrary } from "../../library";
import { ADVANCE_MODEL_MESSAGE } from "../../library/types";
import { useLibrary } from "../../library/useLibrary";
import { isDSiModel, ScreenChange, type App, type AppContext, type Button, type TouchEvent } from "../../os/types";
import { drawBold, focusRing, panel, textCenter, wrapText } from "../../os/ui/draw";
import { inRect, spatialNext, type Dir, type Rect } from "../../os/ui/nav";
import { drawText } from "../../screens/font";
import type { ConsoleModel } from "../../store/profile";
import { drawShopTop, EDGE, INK, shopBackground } from "./art";
import { shopControls, type ShopControl } from "./controls";
import { downloadGame } from "./download";
import { SHOP_COLOR } from "./icon";

const CATEGORIES = [
  ["All", 30], ["Arcade", 44], ["Action", 44], ["Advance", 50], ["Your file", 52],
] as const;
const ROWS = 4;
const OWN_TITLE = "Add your own file";
const OWN_DESCRIPTION = "Choose an .nds or .gba file you have permission to use.";
type Entry = HomebrewGame | null;
type Phase = "browse" | "details" | "downloading" | "waiting" | "working" | "complete";
type Action = ShopControl & { rect: Rect; short?: string; primary?: boolean };

const ALL: readonly Entry[] = [...homebrewGames, ...advanceHomebrewGames, null];
const ENTRIES: readonly (readonly Entry[])[] = [
  ALL,
  homebrewGames.filter((game) => game.category === "Arcade & puzzle"),
  homebrewGames.filter((game) => game.category === "Adventure & action"),
  advanceHomebrewGames,
  [null],
];

function external(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

export class ShopApp implements App {
  readonly id = "shop";
  #ctx!: AppContext;
  #controls?: ReturnType<typeof shopControls>;
  #category = 0;
  #selected = 0;
  #phase: Phase = "browse";
  #pressed?: string;
  #focus = "row-0";
  #notice = "";
  #drawnEntry?: Entry;
  #dirty = true;
  #active = false;
  #pickerPending = false;
  #download?: AbortController;

  constructor(private model: ConsoleModel) {}

  start(ctx: AppContext) {
    this.#ctx = ctx;
    this.#active = true;
    this.#controls = shopControls((file) => this.#filePicked(file), () => this.#syncControls());
  }

  stop() {
    this.#active = false;
    this.#abortDownload();
    this.#controls?.remove();
  }

  setModel(model: ConsoleModel) {
    this.model = model;
    if (this.#advanceModelNeeded && this.#phase === "downloading") {
      this.#abortDownload();
      this.#wait("");
      return;
    }
    if (this.#phase === "details" && this.#entry?.direct && (this.#focus === "get" || this.#focus === "source")) {
      this.#focus = this.#advanceModelNeeded ? "source" : "get";
    }
    if (this.#advanceModelNeeded && this.#phase === "waiting" && this.#focus === "choose") this.#focus = "source";
    this.#changed();
  }

  get #entries() { return ENTRIES[this.#category]; }
  get #entry() { return this.#entries[this.#selected]; }
  get #destination() { return isDSiModel(this.model) ? "the console menu" : "your game card shelf"; }
  get #advance() { return this.#entry?.category === "Advance"; }
  get #advanceModelNeeded() { return this.#advance && isDSiModel(this.model); }
  get #extension() { return this.#advance ? ".gba" : ".nds"; }

  #changed() {
    this.#dirty = true;
    this.#syncControls();
  }

  #message() {
    const game = this.#entry;
    switch (this.#phase) {
      case "browse": return "";
      case "downloading":
      case "working":
      case "complete": return this.#notice;
      case "waiting": return [
        this.#notice,
        this.#advanceModelNeeded ? ADVANCE_MODEL_MESSAGE : this.#advance
          ? `Download ${game?.release}. Unpack it if needed, then choose the .gba file.`
          : `Download the ${game?.release} release. Unpack it if needed, then choose its .nds file.`,
      ].filter(Boolean).join("\n");
      case "details":
        if (game?.direct) {
          const host = new URL(game.direct.url).hostname;
          const source = host === "raw.githubusercontent.com" ? "the developer’s GitHub repository" : host;
          return [
            this.#advanceModelNeeded ? ADVANCE_MODEL_MESSAGE : this.#notice,
            `Downloads from ${source}.`,
            game.note,
          ].filter(Boolean).join("\n");
        }
        if (this.#notice) return this.#notice;
        if (!game) return [
          `This file stays in your browser and goes to ${this.#destination}.`,
          isDSiModel(this.model) ? ADVANCE_MODEL_MESSAGE : "",
        ].filter(Boolean).join("\n");
        return [
          this.#advanceModelNeeded ? ADVANCE_MODEL_MESSAGE
            : `Get opens the official page. Then choose the downloaded ${this.#extension} file.`,
          game.note,
        ].filter(Boolean).join("\n");
    }
  }

  #syncControls() {
    const game = this.#entry;
    this.#controls?.render(
      game ? `${game.title}. ${game.description} ${game.author}. ${game.license}.`
        : `${OWN_TITLE}. ${OWN_DESCRIPTION}`,
      this.#message(), this.#actions(), this.#focus,
    );
  }

  #page(delta: number) {
    if (this.#phase !== "browse") return;
    const index = (Math.floor(this.#selected / ROWS) + delta) * ROWS;
    if (index >= 0 && index < this.#entries.length) this.#select(index);
  }

  #setCategory(index: number) {
    if (index === this.#category) return;
    this.#category = index;
    this.#selected = 0;
    this.#focus = "row-0";
    this.#ctx.sound("cursor");
    this.#changed();
  }

  #select(index: number) {
    if (index < 0 || index >= this.#entries.length || index === this.#selected) return;
    this.#selected = index;
    this.#focus = `row-${index}`;
    this.#ctx.sound("cursor");
    this.#changed();
  }

  #details(index: number) {
    this.#selected = index;
    this.#phase = "details";
    this.#focus = this.#entry?.direct && this.#advanceModelNeeded ? "source" : this.#entry ? "get" : "choose";
    this.#ctx.sound("select");
    this.#changed();
  }

  #leave() {
    this.#ctx.sound("close");
    this.#ctx.transition("menu");
  }

  #back() {
    if (this.#phase === "working") return;
    if (this.#phase === "browse") return this.#leave();
    if (this.#phase === "downloading") {
      this.#abortDownload();
      this.#phase = "details";
      this.#focus = "get";
      this.#notice = "Download canceled.";
      this.#ctx.sound("back");
      this.#changed();
      return;
    }
    this.#phase = "browse";
    this.#focus = `row-${this.#selected}`;
    this.#notice = "";
    this.#pickerPending = false;
    this.#ctx.sound("back");
    this.#changed();
  }

  #get(game: HomebrewGame) {
    this.#ctx.sound("select");
    if (game.direct) {
      void this.#downloadTitle(game, game.direct);
      return;
    }
    external(game.url);
    this.#wait("");
  }

  #wait(notice: string) {
    this.#phase = "waiting";
    this.#focus = this.#advanceModelNeeded ? "source" : "choose";
    this.#notice = notice;
    this.#changed();
  }

  #choose() {
    this.#pickerPending = true;
    this.#controls?.choose();
  }

  #filePicked(file: File) {
    if (!this.#active || !this.#pickerPending || (this.#phase !== "details" && this.#phase !== "waiting")) return;
    this.#pickerPending = false;
    void this.#installFile(file, this.#entry);
  }

  #abortDownload() {
    this.#download?.abort();
    this.#download = undefined;
  }

  async #downloadTitle(game: HomebrewGame, source: DirectSource) {
    const controller = new AbortController();
    this.#download = controller;
    this.#pickerPending = false;
    this.#phase = "downloading";
    this.#focus = "cancel";
    const progress = (bytes: number) => `Downloading… ${Math.floor(bytes * 100 / source.size)}%\n${bytes} of ${source.size} bytes`;
    this.#notice = progress(0);
    this.#changed();

    let file: Blob | null = null;
    let failure = "The downloaded file size differs from the listed release.";
    let lastUpdate = -Infinity;
    try {
      file = await downloadGame(source, controller.signal, (bytes) => {
        const now = performance.now();
        if (bytes < source.size && now - lastUpdate < 250) return;
        lastUpdate = now;
        this.#notice = progress(bytes);
        this.#dirty = true;
        this.#controls?.setStatus(this.#notice);
      });
    } catch {
      failure = globalThis.navigator?.onLine === false
        ? "You’re offline. Reconnect to download this title."
        : "Couldn’t download from the developer’s host. You can get the file from the official page.";
    }
    if (this.#download !== controller) return;
    this.#download = undefined;
    if (file) return this.#installFile(file, game, source);
    this.#ctx.sound("error");
    this.#wait(failure);
  }

  async #installFile(file: Blob, game: Entry, source?: DirectSource) {
    const downloaded = isDSiModel(this.model);
    this.#phase = "working";
    this.#notice = downloaded ? "Installing title…" : "Adding game card…";
    this.#changed();
    const expected = source ? { ...game?.expected, size: source.size, sha256: source.sha256 } : game?.expected;
    const options = game ? {
      label: game.title,
      expected: game.category === "Advance" ? { ...expected, platform: "gba" as const } : expected,
      catalogId: game.id,
    } : undefined;
    let failure = "";
    try {
      const lib = getLibrary();
      const result = downloaded ? await lib.importDownloaded(file, options) : await lib.importFile(file, options);
      if (result.ok) await useLibrary.getState().refresh();
      else failure = result.message;
    } catch {
      failure = "Couldn’t store the game file. Check browser storage and try again.";
    }
    if (!this.#active) return;
    if (failure) {
      this.#ctx.sound("error");
      if (game) this.#wait(failure);
      else {
        this.#phase = "details";
        this.#notice = failure;
        this.#changed();
      }
      return;
    }
    this.#phase = "complete";
    this.#notice = downloaded ? "Installed on the console menu." : "Added to your game card shelf. Insert it from Games.";
    if (game?.note) this.#notice += "\nThis release needs extra setup to play.";
    this.#focus = "menu";
    this.#ctx.sound("send");
    this.#changed();
  }

  #actions(): Action[] {
    const game = this.#entry;
    const action = (
      id: string, label: string, x: number, y: number, w: number, h: number, run: () => void,
    ): Action => ({ id, label, rect: { x, y, w, h }, run });
    const menu = action("menu", "Menu", 12, 158, 56, 24, () => this.#leave());
    if (this.#phase === "browse") {
      let x = 12;
      const tabs = CATEGORIES.map(([label, width], i): Action => {
        const tab = action(`category-${i}`, label, x, 21, width, 22, () => this.#setCategory(i));
        x += width + 3;
        return { ...tab, group: "Categories", current: i === this.#category };
      });
      const start = Math.floor(this.#selected / ROWS) * ROWS;
      const rows = this.#entries.slice(start, start + ROWS).map((entry, i): Action => ({
        ...action(`row-${start + i}`, entry?.title ?? OWN_TITLE, 12, 49 + i * 26, 232, 23, () => this.#details(start + i)),
        group: "Titles", current: start + i === this.#selected,
      }));
      const pages: Action[] = [];
      if (start > 0) pages.push({ ...action("prev", "Previous titles", 174, 158, 32, 24, () => this.#page(-1)), short: "←" });
      if (start + ROWS < this.#entries.length) pages.push({ ...action("next", "More titles", 212, 158, 32, 24, () => this.#page(1)), short: "→" });
      return [...tabs, ...rows, menu, ...pages];
    }
    if (this.#phase === "downloading") return [action("cancel", "Cancel download", 12, 158, 103, 24, () => this.#back())];
    if (this.#phase === "working") return [];
    const back = action("back", "Back", 12, 158, 56, 24, () => this.#back());
    if (this.#phase === "complete") return [back, { ...menu, rect: { ...menu.rect, x: 188 }, primary: true }];
    const choose = { ...action("choose", game ? `Choose ${this.#extension} file` : "Choose game file", 141, 158, 103, 24, () => this.#choose()), primary: true };
    if (!game) return [back, choose];
    const companion = game.companion;
    const links = companion ? [
      action("companion", `${companion.title} page`, 12, 124, 108, 24, () => external(companion.url)),
    ] : [];
    const source = action("source", "Official page", 132, 124, 112, 24, () => external(game.url));
    if (this.#phase === "waiting") {
      return this.#advanceModelNeeded ? [source, back] : [...links, source, back, choose];
    }
    if (game.direct && this.#advanceModelNeeded) return [source, back];
    const get = action("get", "Get (free)", 141, 158, 103, 24, () => this.#get(game));
    return [...links, back, { ...get, primary: true }];
  }

  frame() {
    const entry = this.#entry;
    let dirty = ScreenChange.None;
    if (entry !== this.#drawnEntry) {
      drawShopTop(this.#ctx.screens.top.ctx, entry?.title ?? OWN_TITLE, entry?.description ?? OWN_DESCRIPTION, entry ?? undefined);
      this.#drawnEntry = entry;
      dirty |= ScreenChange.Top;
    }
    if (this.#dirty) {
      this.#drawBottom();
      this.#dirty = false;
      dirty |= ScreenChange.Bottom;
    }
    return dirty;
  }

  #drawBottom() {
    const c = this.#ctx.screens.bottom.ctx;
    shopBackground(c);
    if (this.#phase === "browse") {
      drawBold(c, "Browse titles", 13, 5, INK);
      const page = 1 + Math.floor(this.#selected / ROWS);
      const count = Math.ceil(this.#entries.length / ROWS);
      if (count > 1) textCenter(c, `${page} / ${count}`, 129, 164, INK);
    } else {
      drawBold(c, this.#entry?.title ?? OWN_TITLE, 14, 12, INK);
      panel(c, 12, 31, 232, 87, 9, "#ffffff", EDGE);
      const lines = wrapText(this.#message(), 208);
      lines.forEach((line, i) => drawText(c, line, 24, 40 + 12 * i, INK));
    }
    for (const a of this.#actions()) {
      const { x, y, w, h } = a.rect;
      const down = a.id === this.#pressed;
      const fill = a.primary ? SHOP_COLOR : down || a.current ? "#c2e9d9" : "#ffffff";
      panel(c, x, y + 1, w, h, 6, "#d0e7df");
      panel(c, x, y + Number(down), w, h, 6, fill, a.current || a.primary ? SHOP_COLOR : EDGE);
      const color = a.primary ? "#ffffff" : INK;
      if (a.group === "Titles") {
        drawText(c, a.label, x + 11, y + 5, color);
        drawText(c, "→", x + w - 20, y + 5, color);
      } else textCenter(c, a.short ?? a.label, x + w / 2, y + 5 + Number(down), color);
      if (a.id === this.#focus) focusRing(c, x - 2, y - 2, w + 4, h + 4, SHOP_COLOR);
    }
  }

  #actionAt(x: number, y: number) {
    return this.#actions().find(({ rect }) => inRect(rect, x, y));
  }

  touch(e: TouchEvent) {
    if (e.phase === "cancel") return this.cancelTouch();
    const a = this.#actionAt(e.x, e.y);
    if (e.phase === "down") {
      if (!a) return;
      if (a.group === "Titles") this.#select(Number(a.id.slice(4)));
      this.#pressed = a.id;
      if (this.#phase !== "browse" || a.group === "Titles") this.#focus = a.id;
      this.#dirty = true;
    } else if (e.phase === "move") {
      if (a?.id !== this.#pressed) this.cancelTouch();
    } else {
      const run = a && a.id === this.#pressed;
      this.cancelTouch();
      if (run) a.run();
    }
  }

  cancelTouch() {
    if (!this.#pressed) return;
    this.#pressed = undefined;
    this.#dirty = true;
  }

  button(b: Button, down: boolean) {
    if (!down || this.#pressed) return;
    if (b === "B") return this.#back();
    const actions = this.#actions();
    if (b === "A") return actions.find(({ id }) => id === this.#focus)?.run();
    if (b !== "LEFT" && b !== "RIGHT" && b !== "UP" && b !== "DOWN") return;
    if (this.#phase === "browse") {
      if (b === "UP" || b === "DOWN") this.#select(this.#selected + (b === "UP" ? -1 : 1));
      else this.#setCategory(Math.max(0, Math.min(CATEGORIES.length - 1, this.#category + (b === "LEFT" ? -1 : 1))));
      return;
    }
    const index = actions.findIndex(({ id }) => id === this.#focus);
    const next = actions[spatialNext(actions.map(({ rect }) => rect), index, b as Dir)];
    if (!next || next.id === this.#focus) return;
    this.#focus = next.id;
    this.#ctx.sound("cursor");
    this.#dirty = true;
  }
}
