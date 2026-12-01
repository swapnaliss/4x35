export interface LicenceEntry {
  name: string;
  version: string;
  licence: string | null;
}
export const ALLOWED: ReadonlySet<string>;
export function permissive(expression: unknown): boolean;
export function collect(root: string): { packages: LicenceEntry[]; problems: string[] };
export function render(packages: LicenceEntry[]): string;
