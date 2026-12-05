import type { ImportDetails } from "./types";

export interface DirectSource {
  url: `https://${string}`;
  sha256: string;
  size: number;
}

export interface HomebrewGame {
  id: string;
  title: string;
  author: string;
  description: string;
  license: string;
  url: `https://${string}`;
  category: "Arcade & puzzle" | "Adventure & action" | "Advance";
  /** Release to select on the official page when installing by hand. */
  release: string;
  expected?: ImportDetails["expected"];
  direct?: DirectSource;
  note?: string;
  companion?: { title: string; url: `https://${string}` };
}

/** Verified official releases for Advance cartridges. See docs/HOMEBREW.md. */
export const advanceHomebrewGames: readonly HomebrewGame[] = [
  {
    id: "healz",
    title: "Healz",
    author: "GalacticInsight (jaswged)",
    description: "Keep your party alive as the dungeon healer.",
    license: "Apache-2.0 code (itch.io lists MIT) · CC BY 4.0 assets, mostly CC0",
    url: "https://galacticinsight.itch.io/healz-gba-jam",
    category: "Advance",
    release: "Healz_jam.gba",
    direct: {
      url: "https://raw.githubusercontent.com/jaswged/Healz_gba_jam/2eb08c9c19cc7c6d310363f3acd2495088eb00d3/Healz_jam.gba",
      sha256: "3c129997d50c2ece30f15303fa995944cadde23717c311bcb2e19e6d46eb83c4",
      size: 10800880,
    },
  },
  {
    id: "hyperspace-roll",
    title: "Hyperspace Roll",
    author: "LostImmortal & setsquare",
    description: "Build dice combos in a space roguelike.",
    license: "MPL-2.0 code · CC BY-SA 4.0 assets · Pixelated by Greenma201 (CC BY-SA 3.0)",
    url: "https://lostimmortal.itch.io/hyperspace-roll",
    category: "Advance",
    release: "Hyperspace Roll.gba",
  },
  {
    id: "nonogram-advance",
    title: "Nonogram Advance",
    author: "EmmaToTheMax (emmabritton)",
    description: "Solve picture logic puzzles across six grid sizes.",
    license: "MIT code · Original assets · agb engine (MPL-2.0)",
    url: "https://emmatothemax.itch.io/nonogram-advance",
    category: "Advance",
    release: "a v0.9.5 cartridge file",
  },
  {
    id: "mordoboy",
    title: "MORDOBOY",
    author: "lipucka",
    description: "Fight off waves of attackers in an arcade brawler.",
    license: "MIT code · CC BY 4.0 assets · Cyrillic Pixel-7 font for non-commercial use",
    url: "https://lipucka.itch.io/mordoboy-gba",
    category: "Advance",
    release: "MORDOBOY.gba (v1.05)",
  },
  {
    id: "notenogram",
    title: "notenogram",
    author: "kva64",
    description: "Solve picture puzzles to shape the story, or make your own.",
    license: "zlib code · CC BY 4.0 art and sounds · CC0 music by congusbongus",
    url: "https://kva64.itch.io/notenogram",
    category: "Advance",
    release: "notenogram.gba",
  },
  {
    id: "noonlight-paradox",
    title: "Noonlight Paradox",
    author: "Pavlo Savchuk (zegalur)",
    description: "Explore a short metroidvania platformer.",
    license: "MIT code · CC BY assets · Cairopixel (OFL-1.1) · Nosutaru-dot (M+ licence)",
    url: "https://github.com/zegalur/noonlight-paradox-gba/releases/tag/v1.0.0",
    category: "Advance",
    release: "noonlight_paradox_gba.zip (v1.0.0)",
  },
];

// Display titles omit platform branding. See docs/HOMEBREW.md for upstream names and terms.
export const homebrewGames: readonly HomebrewGame[] = [
  {
    id: "pong",
    title: "Pong",
    author: "Asier Iturralde Sarasola",
    description: "A classic paddle-and-ball game.",
    license: "GPL-3.0",
    url: "https://pongds.aldatsa.eus/",
    category: "Arcade & puzzle",
    release: "v1.1.0",
    expected: { size: 403520, sha256: "102f3c58182aa1b9273b2825d67ad6e575a6223e2504b5ffc5370e117b764cd9" },
  },
  {
    id: "wordle",
    title: "Wordle",
    author: "Pk11 · Original by Josh Wardle · Music by Rocket Robz",
    description: "Guess a five-letter word in six tries.",
    license: "GPL-3.0",
    url: "https://github.com/Epicpkmn11/WordleDS/releases/tag/v3.2.3",
    category: "Arcade & puzzle",
    release: "v3.2.3",
    expected: { size: 978880, sha256: "cdbf18af105abfb00c699cff1b95de48d781468a3b52aeb3bb5a431e603b7075" },
  },
  {
    id: "freedoom",
    title: "Doom + Freedoom",
    author: "TheChuckster and WinterMute · Freedoom contributors",
    description: "A first-person shooter engine paired with a free campaign.",
    license: "GPL-2.0 engine · BSD-3-Clause Freedoom data",
    url: "https://dsdoom.net/downloads",
    category: "Adventure & action",
    release: "1.2.1 engine",
    note: "This console cannot supply the data files and launcher arguments needed for Freedoom.",
    companion: { title: "Freedoom", url: "https://freedoom.github.io/download.html" },
  },
  {
    id: "spelunky",
    title: "Spelunky Classic",
    author: "Daniel Zalega (dbeef) · Original game by Derek Yu",
    description: "Explore shifting caves full of traps and treasure.",
    license: "GPL-3.0 port · Spelunky User License v1.1b assets (no sale)",
    url: "https://github.com/dbeef/spelunky-ds/releases/tag/1.13DSi%2B%2B",
    category: "Adventure & action",
    release: "1.13 enhanced",
    expected: { size: 3170816, sha256: "1020d008765fbd7e21bc1122a8fd01187b2090f220e885c1869fa3f37fd9c430" },
  },
  {
    id: "anguna",
    title: "Anguna",
    author: "Nathan Tolbert and Chris Hildenbrand",
    description: "Explore five dungeons in a top-down fantasy adventure.",
    license: "MIT source with separate asset terms",
    url: "https://www.bitethechili.com/anguna/",
    category: "Adventure & action",
    release: "2008 handheld build",
    expected: { size: 2675776, sha256: "90617d4d3d2d363b08f99c369f4fa0691fae98917d5928fc4e3ac849b6d69d52" },
  },
  {
    id: "wolveslayer",
    title: "WolveSlayer",
    author: "Firehazard Studio · Code by Christian Hoffmann · Port by Antonio Niño Díaz",
    description: "A 3D action adventure about hunting a boss wolf.",
    license: "MIT code · Separate asset terms unverified",
    url: "https://codeberg.org/SkyLyrac/wolveslayer/releases/tag/v20240731",
    category: "Adventure & action",
    release: "v20240731",
    expected: { size: 5438464, sha256: "0a4469ee79405141bac4b5b4e5d911cb25b5be0501bc0d9ebcccd8d85e44bbc2" },
    note: "The maintainer calls for a handheld launcher with storage support, which this console cannot supply.",
  },
  {
    id: "openliero",
    title: "OpenLiero",
    author: "nomingal · Original game by Joosa Riekkinen",
    description: "Real-time worm battles with destructible terrain.",
    license: "GPL-3.0 port · Separate freeware data terms",
    url: "https://github.com/nomingal/openDSLiero/releases/tag/v0.2.0",
    category: "Adventure & action",
    release: "v0.2.0",
    expected: { size: 736256, sha256: "25de765551ba4d38e04023a9b9d8340b3a8b2c47e67371d6a31262af56bb9328" },
    note: "The release uses companion data files that the browser importer can’t mount.",
  },
];
