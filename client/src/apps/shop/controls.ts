import "./controls.css";
import { system } from "../../os/System";

export interface ShopControl {
  id: string;
  label: string;
  current?: boolean;
  group?: "Categories" | "Titles";
  run(): void;
}

/** Native controls mirror the canvas without changing its input or layout. */
export function shopControls(onFile: (file: File) => void, onToggle: () => void) {
  const details = document.createElement("details");
  details.className = "shop-controls";
  const summary = document.createElement("summary");
  summary.textContent = "Shop controls";
  const content = document.createElement("div");
  const info = document.createElement("p");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const setStatus = (message: string) => {
    if (details.open && status.textContent !== message) status.textContent = message;
  };
  const actions = document.createElement("div");
  content.append(info, status, actions);

  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".nds,.gba";
  input.hidden = true;
  input.setAttribute("aria-label", "Choose a game file");
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = "";
    if (file) onFile(file);
  });

  details.addEventListener("toggle", onToggle);
  details.append(summary, content, input);
  document.body.append(details);
  const syncVisibility = () => { details.hidden = !system.awake || system.shuttingDownNow; };
  const unsubscribe = system.subscribe(syncVisibility);
  syncVisibility();

  return {
    setStatus,
    choose() { input.click(); },
    remove() { unsubscribe(); details.remove(); },
    render(description: string, message: string, controls: readonly ShopControl[], focus: string) {
      if (!details.open) return;
      const focused = actions.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.action : undefined;
      info.textContent = description;
      setStatus(message);
      const buttons = new Map<string, HTMLButtonElement>();
      const groups = new Map<string, HTMLElement>();
      actions.replaceChildren();
      for (const control of controls) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = control.label;
        button.dataset.action = control.id;
        if (control.current !== undefined) button.setAttribute("aria-pressed", String(control.current));
        button.addEventListener("click", control.run);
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
      if (focused) (buttons.get(focused) ?? buttons.get(focus) ?? summary).focus({ preventScroll: true });
    },
  };
}
