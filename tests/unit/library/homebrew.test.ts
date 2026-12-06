import { describe, expect, it } from "vitest";
import { advanceHomebrewGames, homebrewGames } from "../../../client/src/library/homebrew";
import { staticSecurityHeaders } from "../../../server/src/securityHeaders";

const catalog = [...homebrewGames, ...advanceHomebrewGames];

describe("homebrew catalog", () => {
  it("has distinct titles, complete credits and licenses, and HTTPS-only links", () => {
    const titles = new Set<string>();
    for (const { title, author, description, license, url, companion, direct } of catalog) {
      for (const field of [title, author, description, license]) expect(field.trim()).not.toBe("");
      expect(titles.has(title)).toBe(false);
      titles.add(title);
      for (const href of [url, companion?.url, direct?.url]) {
        if (!href) continue;
        const destination = new URL(href);
        expect(destination.protocol).toBe("https:");
        expect(destination.username).toBe("");
        expect(destination.password).toBe("");
      }
    }
    expect(homebrewGames.find(game => game.title === "Doom + Freedoom")?.companion?.title).toBe("Freedoom");
  });

  it("pins only Healz for direct download and allows exactly its origin in the page CSP", () => {
    const directGames = catalog.filter((game) => game.direct);
    expect(directGames.map((game) => game.id)).toEqual(["healz"]);
    for (const { direct } of directGames) {
      expect(direct?.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(direct?.size).toBe(10800880);
    }
    const directOrigins = new Set(directGames.map((game) => new URL(game.direct!.url).origin));
    expect([...directOrigins]).toEqual(["https://raw.githubusercontent.com"]);
    const policy = staticSecurityHeaders("/does-not-exist", undefined, true)(undefined)["content-security-policy"];
    const rules = policy.split("; ").filter((rule) => rule.startsWith("connect-src "));
    // Flipbook's community API is the only other connection the page may open.
    expect(rules).toEqual([`connect-src 'self' ${[...directOrigins].join(" ")} https://reximemo.net`]);
    for (const directive of ["img-src", "media-src"]) {
      expect(policy.split("; ").find((rule) => rule.startsWith(`${directive} `)) ?? "").not.toContain("reximemo");
    }
  });
});
