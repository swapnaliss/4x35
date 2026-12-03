// P-I18N-1 (M3-10, `.kiro/specs/accessibility-i18n/`): every key used in `apps/web/src` exists in
// `en.json`, and no JSX text node or user-visible attribute is a string literal. Static, with the
// TypeScript compiler API. Usage: tsx scripts/check-i18n.ts [--root <src dir>]
// Prints `file:line:col reason` per finding and exits 1 on any finding.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

/** Attributes a user reads or hears (ADR 0018). Class names, ids, data-* and ARIA states are not copy. */
export const VISIBLE_ATTRS = new Set([
  "aria-label",
  "aria-description",
  "aria-valuetext",
  "aria-roledescription",
  "aria-placeholder",
  "title",
  "placeholder",
  "alt",
  "label",
  "content",
  "description",
]);

/** Text with a letter in it is language; whitespace, digits, punctuation and symbols are not. */
const hasWords = (s: string) => /\p{L}/u.test(s);

export interface Finding {
  file: string;
  line: number;
  col: number;
  reason: string;
}

/** Every dotted path to a string leaf of a catalogue. */
export function leaves(node: unknown, prefix = ""): Set<string> {
  const out = new Set<string>();
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === "string") out.add(`${prefix}${k}`);
      else for (const l of leaves(v, `${prefix}${k}.`)) out.add(l);
    }
  }
  return out;
}

function stringOf(e: ts.Expression | undefined): string | undefined {
  if (!e) return undefined;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
  return undefined;
}

/** The findings of one source file against the catalogue's keys. */
export function checkSource(file: string, source: string, keys: Set<string>): Finding[] {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const found: Finding[] = [];
  const add = (n: ts.Node, reason: string) => {
    const p = sf.getLineAndCharacterOfPosition(n.getStart(sf));
    found.push({ file, line: p.line + 1, col: p.character + 1, reason });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node) && hasWords(node.text)) {
      add(node, `JSX text "${node.text.trim()}"`);
    } else if (ts.isJsxExpression(node) && node.expression && ts.isJsxElement(node.parent)) {
      const e = node.expression;
      const lit = stringOf(e);
      if (lit !== undefined && hasWords(lit)) add(node, `JSX child "${lit}"`);
      else if (
        ts.isTemplateExpression(e) &&
        hasWords(e.head.text + e.templateSpans.map((s) => s.literal.text).join(""))
      )
        add(node, `JSX template child ${e.getText(sf)}`);
    } else if (ts.isJsxAttribute(node) && VISIBLE_ATTRS.has(node.name.getText(sf))) {
      const init = node.initializer;
      const lit =
        init && ts.isStringLiteral(init)
          ? init.text
          : init && ts.isJsxExpression(init)
            ? stringOf(init.expression)
            : undefined;
      if (lit !== undefined && hasWords(lit)) add(node, `${node.name.getText(sf)}="${lit}"`);
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "t"
    ) {
      const key = stringOf(node.arguments[0]);
      if (key !== undefined && !keys.has(key)) add(node, `key "${key}" is not in en.json`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const SKIP_DIRS = new Set(["node_modules", "dev", "test", "__tests__", "generated"]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : sources(p);
    if (!/\.tsx?$/.test(e.name) || /\.(test|spec)\.tsx?$/.test(e.name) || e.name.endsWith(".d.ts"))
      return [];
    return [p];
  });
}

/** Checks every source file under `root` against `root/i18n/en.json`. */
export function checkRoot(root: string): Finding[] {
  const catalogue = join(root, "i18n", "en.json");
  if (!existsSync(catalogue)) throw new Error(`no catalogue at ${catalogue}`);
  const keys = leaves(JSON.parse(readFileSync(catalogue, "utf8")));
  return sources(root).flatMap((f) =>
    checkSource(relative(root, f), readFileSync(f, "utf8"), keys),
  );
}

function main(argv: string[]): number {
  const i = argv.indexOf("--root");
  const asked = i >= 0 ? argv[i + 1] : undefined;
  const root = resolve(asked ?? join(import.meta.dirname, "..", "src"));
  const found = checkRoot(root);
  for (const f of found) console.error(`${f.file}:${f.line}:${f.col} ${f.reason}`);
  if (found.length > 0) {
    console.error(`check-i18n: ${found.length} finding(s) under ${root} (P-I18N-1)`);
    return 1;
  }
  console.log(`check-i18n: P-I18N-1 holds under ${root}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
