import type { CSSProperties, RefObject } from "react";
import { MODEL_NAMES, MODEL_SHELLS, isCustomShell, resolveShell } from "../hardware/palettes";
import { useStore, type ConsoleModel } from "../store/profile";

export function ShellSwatches({ model, shell, select }: { model: ConsoleModel; shell: string; select(shell: string): void }) {
  const choices = Object.entries(MODEL_SHELLS[model]);
  if (isCustomShell(shell)) choices.unshift([shell, resolveShell(model, shell)]);
  return <div className="shell-swatches" role="group" aria-label="Console colour">
    {choices.map(([id, palette]) => {
      const secondary = palette.lower ?? palette.inner ?? palette.shell;
      return <button key={id} type="button" data-testid={`console-shell-${id}`}
        aria-label={palette.name} title={palette.name} aria-pressed={id === shell}
        style={{ background: secondary === palette.shell ? secondary : `linear-gradient(135deg, ${palette.shell} 50%, ${secondary} 50%)` }}
        onClick={() => select(id)} />;
    })}
  </div>;
}

const MODELS: readonly ConsoleModel[] = ["phat", "lite", "dsi", "dsixl"];

export function ConsoleChoices({
  modelPicker,
}: {
  modelPicker: RefObject<HTMLButtonElement | null>;
}) {
  const view = useStore((s) => s.view);
  const hw = useStore((s) => s.hardware);
  const setHardware = useStore((s) => s.setHardware);
  const warmPicker = (model: ConsoleModel) => {
    if (view === "3d" && model !== hw.model)
      void import("../hardware/loadModel")
        .then(({ warmModelPicker }) => warmModelPicker(hw.model, model))
        .catch(() => {});
  };
  return (
    <div className="model-picker" style={{ "--model-index": MODELS.indexOf(hw.model) } as CSSProperties}>
      <div className="console-models" role="group" aria-label="Console model">
        {MODELS.map((id) => {
          const selected = id === hw.model;
          return <button key={id} type="button" ref={selected ? modelPicker : undefined}
            aria-pressed={selected} data-testid={`console-model-${id}`}
            onPointerEnter={() => warmPicker(id)} onFocus={() => warmPicker(id)}
            onClick={() => setHardware({ model: id })}>
            {MODEL_NAMES[id]}
          </button>;
        })}
      </div>
      <div className="model-fan" key={hw.model}>
        <ShellSwatches model={hw.model} shell={hw.shell} select={shell => setHardware({ shell })} />
      </div>
    </div>
  );
}
