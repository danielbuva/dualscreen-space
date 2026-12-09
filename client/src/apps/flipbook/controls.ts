import "./controls.css";
import { system } from "../../os/System";

export interface MirrorControl {
  id: string;
  label: string;
  current?: boolean;
  disabled?: boolean;
  group?: string;
  run(): void;
}

/**
 * Named browser controls that mirror the canvas, like the Shop's. They do not
 * change canvas input or layout; screen readers and keyboard users get the
 * same actions, the page's status and a text field when the page takes text.
 */
export function flipbookControls(onToggle: () => void, onText: (value: string) => void) {
  const details = document.createElement("details");
  details.className = "flipbook-controls";
  const summary = document.createElement("summary");
  summary.textContent = "Flipbook controls";
  const content = document.createElement("div");
  const heading = document.createElement("h2");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const form = document.createElement("form");
  const field = document.createElement("input");
  field.type = "text";
  field.autocomplete = "off";
  field.spellcheck = false;
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.textContent = "OK";
  form.append(field, submit);
  form.hidden = true;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    onText(field.value);
  });
  const actions = document.createElement("div");
  content.append(heading, status, form, actions);
  details.addEventListener("toggle", onToggle);
  details.append(summary, content);
  document.body.append(details);
  const syncVisibility = () => { details.hidden = !system.awake || system.shuttingDownNow; };
  const unsubscribe = system.subscribe(syncVisibility);
  syncVisibility();
  const runs = new Map<string, () => void>();
  let shown = "";
  let shownText: string | undefined;

  return {
    get open() { return details.open; },
    announce(message: string) {
      if (details.open && status.textContent !== message) status.textContent = message;
    },
    remove() {
      unsubscribe();
      details.remove();
    },
    render(title: string, message: string, controls: readonly MirrorControl[], text?: { label: string; value: string }) {
      if (!details.open) return;
      const focused = content.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.action : undefined;
      heading.textContent = title;
      if (status.textContent !== message) status.textContent = message;
      form.hidden = !text;
      if (text) {
        field.setAttribute("aria-label", text.label);
        // Only the page's own changes (typing on the console keyboard, a cleared
        // field) replace what's in the box. A repaint while someone moves to OK
        // must not overwrite what they typed here.
        if (text.value !== shownText) field.value = text.value;
        shownText = text.value;
      } else shownText = undefined;
      // Buttons always run the latest control, and are rebuilt only when what they
      // show changes, so a repaint can't remove a button between press and release.
      runs.clear();
      for (const control of controls) runs.set(control.id, control.run);
      const shape = JSON.stringify(controls.map(({ id, label, current, disabled, group }) => [id, label, current, disabled, group]));
      if (shape === shown) return;
      shown = shape;
      const buttons = new Map<string, HTMLButtonElement>();
      const groups = new Map<string, HTMLElement>();
      actions.replaceChildren();
      for (const control of controls) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = control.label;
        button.dataset.action = control.id;
        button.disabled = !!control.disabled;
        if (control.current !== undefined) button.setAttribute("aria-pressed", String(control.current));
        button.addEventListener("click", () => runs.get(control.id)?.());
        buttons.set(control.id, button);
        let group = control.group ? groups.get(control.group) : actions;
        if (!group && control.group) {
          group = document.createElement("div");
          group.setAttribute("role", "group");
          group.setAttribute("aria-label", control.group);
          groups.set(control.group, group);
          actions.append(group);
        }
        group?.append(button);
      }
      if (focused) (buttons.get(focused) ?? summary).focus({ preventScroll: true });
    },
  };
}
