import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SandboxBanner } from "../src/components/SandboxBanner";
import { t } from "../src/i18n";
import en from "../src/i18n/en.json";

// M3-09 AC 6: the sandbox banner shows only in sandbox workspaces, its copy is an i18n key, its
// text meets AA contrast on the warning background in both themes, and it cannot obscure focus
// (WCAG 2.2 SC 2.4.11): it is in normal flow, never fixed or sticky. The app shell with and
// without it is checked by Playwright, axe and the ui-reviewer.
const css = readFileSync(join(import.meta.dirname, "..", "src", "styles", "tokens.css"), "utf8");

function vars(selector: (s: string) => boolean): Record<string, string> {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
    if (!selector(sel)) continue;
    const out: Record<string, string> = {};
    for (const d of (m[2] ?? "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g))
      out[d[1] as string] = (d[2] as string).trim();
    return out;
  }
  throw new Error("selector not found");
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (ch[0] as number) + 0.7152 * (ch[1] as number) + 0.0722 * (ch[2] as number);
}

function resolve(v: Record<string, string>, name: string): string {
  let value = v[name];
  for (let i = 0; i < 5 && value?.startsWith("var("); i++)
    value = v[value.slice(4, -1).split(",")[0]?.trim() ?? ""];
  if (!value || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name} is not a colour`);
  return value;
}

const ratio = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

describe("SandboxBanner (M3-09)", () => {
  it("renders nothing outside a sandbox workspace", () => {
    const { container } = render(<SandboxBanner sandbox={false} />);
    expect(container.innerHTML).toBe("");
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("renders the i18n copy as a note in a sandbox workspace", () => {
    render(<SandboxBanner sandbox />);
    const note = screen.getByRole("note");
    expect(en.appShell.sandbox.banner).toBe(
      "Sandbox: resets nightly at 03:00 UTC; synthetic data only.",
    );
    expect(note.textContent).toBe(t("appShell.sandbox.banner"));
    // The icon is decorative: the text carries the meaning, not the warning colour.
    expect(note.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("stays in normal flow, so it never covers a focused element (SC 2.4.11)", () => {
    render(<SandboxBanner sandbox />);
    const note = screen.getByRole("note");
    const classes = [note, ...note.querySelectorAll("*")].flatMap((e) => [...e.classList]);
    expect(classes.filter((c) => /^(fixed|sticky|absolute)$|^z-/.test(c))).toEqual([]);
    // Aligned to the content gutter of the top bar and main column.
    expect(note.firstElementChild?.className).toMatch(/max-w-7xl/);
    expect(note.firstElementChild?.className).toMatch(/px-4/);
  });

  it("text on the warning background meets 4.5:1 in light and dark", () => {
    const light = vars((s) => s === ":root");
    const dark = {
      ...light,
      ...vars((s) => s.includes('[data-theme="dark"]') && !s.includes(":not(")),
    };
    for (const theme of [light, dark]) {
      const bg = resolve(theme, "--status-warning-bg");
      expect(ratio(resolve(theme, "--color-text"), bg)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(resolve(theme, "--status-warning-fg"), bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
