/**
 * Flipbook's own data model and the provider boundary. Screens never see a
 * provider's JSON: a provider maps its responses into these shapes, so wiring
 * a community in (or changing how it is reached) never touches the screens.
 * The shipped provider is `reximemo.ts`; see docs/FLIPBOOK.md.
 */

/** Browse orders the interface offers. Each adapter maps them to its own names. */
export type BrowseOrder = "new" | "popular" | "hot";
export type CreatorShelf = "flipnotes" | "favorites";

export interface CreatorRef {
  id: string;
  name: string;
  /** The account name profile pages are addressed by, when the source gives one. */
  username?: string;
  /** The profile page the source gave, if any. */
  url?: string;
}

export interface FlipnoteSummary {
  id: string;
  title: string;
  creator: CreatorRef;
  /** Milliseconds since the epoch, when known. */
  createdAt?: number;
  stars?: number;
  views?: number;
  comments?: number;
}

export interface FlipnoteDetail extends FlipnoteSummary {
  description: string;
  downloads?: number;
  favorited: boolean;
  commentsEnabled: boolean;
  channel?: ChannelRef;
  /** The original page on the provider's site. Always shown for attribution. */
  webUrl: string;
}

export interface ChannelRef {
  id: string;
  title: string;
}

export interface Channel extends ChannelRef {
  description: string;
  flipnotes?: number;
}

export interface Creator extends CreatorRef {
  bio: string;
  flipnotes?: number;
  followers?: number;
  following?: number;
  /** Undefined when signed out. */
  followed?: boolean;
  webUrl: string;
}

export interface Comment {
  id: string;
  author: CreatorRef;
  /** Text comments carry text; memo comments are small drawings. */
  text: string;
  memo: boolean;
  createdAt?: number;
}

export interface Account extends CreatorRef {
  unread?: number;
  /** Star colour → balance, as the provider reports it. */
  stars: Record<string, number>;
}

export interface Page<T> {
  items: T[];
  page: number;
  hasMore: boolean;
}

export interface SearchResults {
  flipnotes: FlipnoteSummary[];
  creators: CreatorRef[];
  channels: ChannelRef[];
}

/**
 * Every failure the interface knows how to explain. Adapters translate their
 * transport errors into one of these so each screen can show the right state.
 */
export type FailureKind =
  | "offline" // the device reports no network
  | "unreachable" // the request never produced a readable response (network, CORS)
  | "signin" // the provider needs a signed-in account for this
  | "expired" // the stored sign-in was rejected
  | "forbidden" // signed in, but not allowed (restricted or moderated)
  | "missing" // removed or never existed
  | "rate" // too many requests; `retryAfter` may say how long to wait
  | "invalid" // the provider rejected our input (bad code, comment too long)
  | "server"; // the provider failed or answered something unreadable

export class FlipbookError extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string = kind,
    /** Seconds, when the provider says. */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "FlipbookError";
  }
}

export function failureOf(error: unknown): FlipbookError {
  if (error instanceof FlipbookError) return error;
  return new FlipbookError("server", error instanceof Error ? error.message : String(error));
}

/** True when the browser reports no network. */
export function offline() {
  return globalThis.navigator?.onLine === false;
}

export function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

/**
 * What a community source can do. Screens hide actions a source does not
 * offer instead of showing controls that fail.
 */
export interface Capabilities {
  favorite: boolean;
  star: boolean;
  comment: boolean;
  follow: boolean;
  /** Star colours the provider accepts, in display order. */
  starColors: readonly string[];
}

/**
 * The isolated boundary between Flipbook's screens and a community service:
 * browse, search, play, profiles, sign-in, comments, stars, favourites and
 * follows. Implement this once to connect a community; nothing else changes.
 */
export interface FlipbookSource {
  readonly name: string;
  readonly home: string;
  readonly capabilities: Capabilities;
  /** Where to get a one-time sign-in code. */
  readonly signInHelpUrl: string;
  /** One line explaining what a sign-in code looks like. */
  readonly signInCodeHint: string;
  /** The provider's canonical form of a typed code, or null if it can't be one. */
  normalizeSignInCode(input: string): string | null;

  browse(order: BrowseOrder, page: number, signal: AbortSignal): Promise<Page<FlipnoteSummary>>;
  search(query: string, signal: AbortSignal): Promise<SearchResults>;
  flipnote(id: string, signal: AbortSignal): Promise<FlipnoteDetail>;
  /** The animation file. Played in memory, never stored. */
  file(id: string, signal: AbortSignal): Promise<ArrayBuffer>;
  thumbnail(id: string, signal: AbortSignal): Promise<Blob>;
  comments(id: string, page: number, signal: AbortSignal): Promise<Page<Comment>>;
  commentThumbnail(id: string, signal: AbortSignal): Promise<Blob>;
  creator(id: string, signal: AbortSignal): Promise<Creator>;
  creatorShelf(id: string, shelf: CreatorShelf, page: number, signal: AbortSignal): Promise<Page<FlipnoteSummary>>;
  avatar(id: string, signal: AbortSignal): Promise<Blob | null>;
  channels(page: number, signal: AbortSignal): Promise<Page<Channel>>;
  channel(id: string, signal: AbortSignal): Promise<Channel>;
  channelFlipnotes(id: string, page: number, signal: AbortSignal): Promise<Page<FlipnoteSummary>>;
  creatorUrl(creator: CreatorRef): string;
  flipnoteUrl(id: string): string;

  // Account. All of these need a signed-in session.
  readonly signedIn: boolean;
  /** Ends when the current sign-in is replaced, expires or is signed out. */
  readonly sessionSignal: AbortSignal | undefined;
  signIn(code: string, signal: AbortSignal): Promise<Account>;
  signOut(): void;
  account(signal: AbortSignal): Promise<Account>;
  setFavorite(id: string, enabled: boolean, signal: AbortSignal): Promise<void>;
  giveStar(id: string, color: string, signal: AbortSignal): Promise<void>;
  postComment(id: string, text: string, signal: AbortSignal): Promise<void>;
  setFollow(creatorId: string, enabled: boolean, signal: AbortSignal): Promise<void>;
}
