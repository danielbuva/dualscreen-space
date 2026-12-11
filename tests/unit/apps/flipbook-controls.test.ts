import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("../../../client/src/os/System", () => ({
  system: { awake: true, shuttingDownNow: false, subscribe: () => () => {} },
}));

/** Just enough DOM for the mirror: elements with children, attributes and click listeners. */
class FakeElement {
  children: FakeElement[] = [];
  parent?: FakeElement;
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  listeners = new Map<string, (() => void)[]>();
  textContent = "";
  hidden = false;
  disabled = false;
  open = false;
  constructor(readonly tag: string) {}
  append(...nodes: FakeElement[]) {
    for (const node of nodes) { node.parent = this; this.children.push(node); }
  }
  replaceChildren() {
    for (const child of this.children) child.parent = undefined;
    this.children = [];
  }
  remove() {}
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, [...this.listeners.get(type) ?? [], listener]);
  }
  contains(node: unknown): boolean {
    return node === this || this.children.some((child) => child.contains(node));
  }
  focus() {}
  click() { for (const listener of this.listeners.get("click") ?? []) listener(); }
  buttons(): FakeElement[] {
    return this.children.flatMap((child) => child.tag === "button" ? [child] : child.buttons());
  }
}

let body: FakeElement;
beforeEach(() => {
  body = new FakeElement("body");
  vi.stubGlobal("document", { createElement: (tag: string) => new FakeElement(tag), body, activeElement: undefined });
});
afterEach(() => vi.unstubAllGlobals());

test("the mirror keeps its buttons across repaints that change nothing, and runs the latest action", async () => {
  const { flipbookControls } = await import("../../../client/src/apps/flipbook/controls");
  const mirror = flipbookControls(() => {}, () => {});
  const details = body.children[0];
  details.open = true;
  const ran: string[] = [];
  const controls = (round: number, disabled = false) => [
    { id: "back", label: "Back", run: () => ran.push(`back ${round}`) },
    { id: "publish", label: "Post flipbooks", disabled, run: () => ran.push(`publish ${round}`) },
  ];
  const buttons = () => details.buttons().filter((button) => button.dataset.action);

  mirror.render("Studio", "Counting", controls(1));
  const [back] = buttons();
  // A request in flight repaints every frame: the pressed button must survive it.
  for (let round = 2; round <= 5; round++) mirror.render("Studio", "Counting", controls(round));
  expect(buttons()[0]).toBe(back);
  expect(back.parent).toBeDefined();
  back.click();
  expect(ran).toEqual(["back 5"]);

  // A changed state is updated in place.
  mirror.render("Studio", "Counting", controls(6, true));
  expect(buttons()[0]).toBe(back);
  expect(buttons()[1].disabled).toBe(true);
  mirror.remove();
});

test("a repaint doesn't overwrite what someone typed in the text field", async () => {
  const { flipbookControls } = await import("../../../client/src/apps/flipbook/controls");
  const submitted: string[] = [];
  const mirror = flipbookControls(() => {}, (value) => submitted.push(value));
  const details = body.children[0];
  details.open = true;
  const find = (node: FakeElement, tag: string): FakeElement | undefined =>
    node.tag === tag ? node : node.children.map((child) => find(child, tag)).find(Boolean);
  const field = find(details, "input") as FakeElement & { value: string };
  const text = (value: string) => ({ label: "Login code", value });

  mirror.render("Login code", "", [], text(""));
  expect(field.value).toBe("");
  // Typed in the box, then focus moves to OK (as WebKit on Linux does on click) and a frame repaints.
  field.value = "rm-test-code-0001";
  mirror.render("Login code", "", [], text(""));
  expect(field.value).toBe("rm-test-code-0001");
  // The console keyboard changing the page's text still shows up.
  mirror.render("Login code", "", [], text("RM-"));
  expect(field.value).toBe("RM-");
  mirror.remove();
});
