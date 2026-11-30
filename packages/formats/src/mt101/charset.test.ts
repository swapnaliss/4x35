/** The SWIFT X check for MT101 line content (M2-04, R5): reported, never replaced. */
import { CHARSETS } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { charsetFinding, isXLine, nonXCharacters } from "./charset.js";
import { MT101_FINDINGS } from "./types.js";

describe("SWIFT X for MT101 lines", () => {
  it("accepts every X character except CR and LF, which only separate lines", () => {
    const x = CHARSETS["swift-x"].characters;
    const line = Array.from(x)
      .filter((c) => c !== "\r" && c !== "\n")
      .join("");
    expect(isXLine(line)).toBe(true);
    expect(isXLine("A\r\nB")).toBe(false);
  });

  it("names the distinct characters outside X, in order, and leaves the value as given", () => {
    const value = "Café 東京 & Co \tCafé";
    const copy = `${value}`;
    expect(nonXCharacters(value)).toEqual(["é", "東", "京", "&", " ", "\t"]);
    expect(charsetFinding("StrtNm", value)).toEqual({
      code: MT101_FINDINGS.charset,
      target: "StrtNm",
      characters: ["é", "東", "京", "&", " ", "\t"],
    });
    expect(value).toBe(copy);
  });

  it("an NFD letter is reported by its combining mark", () => {
    expect(nonXCharacters("Café")).toEqual(["́"]);
  });
});
