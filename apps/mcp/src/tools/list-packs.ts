/**
 * `list_packs`: the offered bundled version of each pack id (the latest unless pinned in `OFFERED_VERSIONS`), with its sources, effective date and
 * message versions. Any other bundled version is not listed but still resolves when a tool names it as
 * `<id>@<version>` (BL-01 7301083196).
 */
import { MESSAGE_VERSIONS } from "@4x35/core";
import type { PackStore } from "../packs.js";
import type { ListPacksOutput } from "./schemas.js";

export function listPacksTool(store: PackStore): ListPacksOutput {
  return {
    packs: store.latest().map((ref) => {
      const pack = store.resolve(`${ref.id}@${ref.version}`);
      return {
        id: pack.id,
        version: pack.version,
        title: pack.title,
        chain: [...pack.chain],
        sources: pack.sources.map((s) => ({
          id: s.id,
          title: s.title,
          url: s.url,
          retrieved: s.retrieved,
        })),
        effective_from: pack.effective_from,
        messageVersions: MESSAGE_VERSIONS.flatMap((version) => {
          const policy = pack.messageVersions[version];
          return policy === undefined
            ? []
            : [{ version, forms: [...policy.forms], adrLineOverflow: policy.adrLineOverflow }];
        }),
        rules: pack.rules.length,
      };
    }),
  };
}
