export interface PageLoader<T> {
  (): Promise<T>;
  loaded?: T;
  warm(): void;
}

export function pageLoader<T>(importPage: () => Promise<T>): PageLoader<T> {
  let pending: Promise<T> | undefined;
  const load: PageLoader<T> = () => pending ??= load.loaded !== undefined ? Promise.resolve(load.loaded) :
    importPage().then((page) => load.loaded = page, (error: unknown) => {
      pending = undefined;
      throw error;
    });
  load.warm = () => { if (!pending && load.loaded === undefined) void load().catch(() => {}); };
  return load;
}

export const loadAccount = pageLoader(() => import("./pages/account"));
export const loadHelp = pageLoader(() => import("./pages/help"));
export const loadStudio = pageLoader(() => import("./pages/studio"));
export const loadTextEntry = pageLoader(() => import("./pages/textEntry"));
export const loadSearch = pageLoader(async () => {
  const search = await import("./pages/search");
  // Search already loaded the keyboard for its own text entry.
  loadTextEntry.loaded = { TextEntryPage: search.TextEntryPage };
  return search;
});
export const loadViewer = pageLoader(() => import("./pages/flipnote"));
