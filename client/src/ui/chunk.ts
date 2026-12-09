/**
 * A code-split module that remembers its result. Components read `loaded` in
 * their first render, so a chunk that was warmed ahead of time renders on the
 * frame that opens it, with no loading line or Suspense fallback in between.
 */
export interface Chunk<M> {
  load(): Promise<M>;
  readonly loaded: M | undefined;
}

const menuChunks = new Set<Chunk<unknown>>();
let warming = false;

export function chunk<M>(importer: () => Promise<M>, { menu = false } = {}): Chunk<M> {
  let loaded: M | undefined;
  let pending: Promise<M> | undefined;
  const result: Chunk<M> = {
    load() {
      pending ??= importer().then(
        (module) => loaded = module,
        (error: unknown) => {
          // A later attempt can retry after a network failure.
          pending = undefined;
          throw error;
        },
      );
      return pending;
    },
    get loaded() {
      return loaded;
    },
  };
  if (menu) {
    menuChunks.add(result as Chunk<unknown>);
    // A section nested in a warmed chunk registers when that chunk evaluates.
    if (warming) void result.load().catch(() => {});
  }
  return result;
}

/** Fetch every menu destination's code while the page is idle. Failures stay silent until opened. */
export function warmMenuChunks() {
  warming = true;
  for (const menuChunk of menuChunks) void menuChunk.load().catch(() => {});
}
