import { useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo } from "react";
import type { WebGLRenderer } from "three";

interface Entry {
  colors: object;
  materials: unknown;
  dispose(): void;
}

const cache = new WeakMap<WebGLRenderer, Map<string, Entry>>();

function rendererMaterials(renderer: WebGLRenderer) {
  let entries = cache.get(renderer);
  if (!entries) cache.set(renderer, entries = new Map());
  return entries;
}

/** Keep the last set of materials for each model while its renderer is mounted. */
export function useModelMaterials<T>(model: string, colors: object, create: () => T, dispose: (materials: T) => void) {
  const renderer = useThree((state) => state.gl);
  const entry = useMemo(() => {
    const previous = rendererMaterials(renderer).get(model);
    if (previous?.colors === colors) return previous;
    const materials = create();
    return { materials, colors, dispose: () => dispose(materials) };
    // A model's material factories depend on its immutable palette.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderer, model, colors]);
  useLayoutEffect(() => {
    const entries = rendererMaterials(renderer);
    const previous = entries.get(model);
    entries.set(model, entry);
    if (previous && previous !== entry) disposeAfterRender(renderer, previous);
  }, [renderer, model, entry]);
  return entry.materials as T;
}

/**
 * Three.js deletes a shader program when its last material is disposed. A new
 * colour usually needs the same programs, so release the old set only after
 * the renderer has drawn the replacement and taken its own program references.
 */
function disposeAfterRender(renderer: WebGLRenderer, entry: Entry) {
  const frame = renderer.info.render.frame;
  let waited = 0;
  const check = () => {
    // A hidden page or a stopped loop never renders; dispose within about a second regardless.
    if (renderer.info.render.frame !== frame || ++waited > 60) entry.dispose();
    else requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

export function disposeModelMaterials(renderer: WebGLRenderer) {
  cache.get(renderer)?.forEach((entry) => entry.dispose());
  cache.delete(renderer);
}
