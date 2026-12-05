interface HomebrewGame {
  title: string;
  author: string;
  description: string;
  license: string;
  url: `https://${string}`;
  note?: string;
  companion?: { title: string; url: `https://${string}` };
}

/** Verified official releases for Advance cartridges. See docs/HOMEBREW.md. */
export const advanceHomebrewGames: readonly HomebrewGame[] = [];

// Display titles omit platform branding. See docs/HOMEBREW.md for upstream names and terms.
export const homebrewGames: readonly HomebrewGame[] = [
  {
    title: "Pong",
    author: "Asier Iturralde Sarasola",
    description: "A classic paddle-and-ball game.",
    license: "GPL-3.0",
    url: "https://pongds.aldatsa.eus/",
  },
  {
    title: "Wordle",
    author: "Pk11",
    description: "Guess a five-letter word in six tries.",
    license: "GPL-3.0",
    url: "https://github.com/Epicpkmn11/WordleDS/releases",
  },
  {
    title: "Doom + Freedoom",
    author: "TheChuckster and WinterMute · Freedoom contributors",
    description: "A first-person shooter engine paired with a free campaign.",
    license: "GPL-2.0 engine · BSD-3-Clause Freedoom data",
    url: "https://dsdoom.net/downloads",
    note: "On a compatible handheld, put freedoom1.wad beside the engine and its support files. Launch with -iwad freedoom1.wad. The browser importer can’t mount the IWAD.",
    companion: { title: "Freedoom", url: "https://freedoom.github.io/download.html" },
  },
  {
    title: "Spelunky Classic",
    author: "Daniel Zalega (dbeef) · Original game by Derek Yu",
    description: "Explore shifting caves full of traps and treasure.",
    license: "GPL-3.0 port · Spelunky User License v1.1b assets (no sale)",
    url: "https://github.com/dbeef/spelunky-ds/releases",
  },
  {
    title: "Anguna",
    author: "Nathan Tolbert and Chris Hildenbrand",
    description: "Explore five dungeons in a top-down fantasy adventure.",
    license: "MIT source with separate asset terms",
    url: "https://www.bitethechili.com/anguna/",
  },
  {
    title: "WolveSlayer",
    author: "Firehazard Studio · Port by Antonio Niño Díaz",
    description: "A 3D action adventure about hunting a boss wolf.",
    license: "MIT code · Separate asset terms unverified",
    url: "https://codeberg.org/SkyLyrac/wolveslayer/releases",
    note: "The maintainer calls for a handheld launcher with storage support.",
  },
  {
    title: "OpenLiero",
    author: "nomingal · Original game by Joosa Riekkinen",
    description: "Real-time worm battles with destructible terrain.",
    license: "GPL-3.0 port · Separate freeware data terms",
    url: "https://github.com/nomingal/openDSLiero/releases",
    note: "The release uses companion data files that the browser importer can’t mount.",
  },
];
