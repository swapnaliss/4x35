/**
 * The core pre-flight input read from a pain.001 (shared by `apps/server` and `apps/mcp`,
 * BL-01 7308693891): one party per `PstlAdr` with its address exactly as the file holds it, and one
 * transaction per `CdtTrfTxInf` carrying the reader's payment context.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  fileAddress,
  partyIdByOffset,
  preflightPartiesOf,
  preflightTransactionsOf,
} from "./preflight-input.js";
import { readPain001 } from "./read.js";

const demo = (v: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../../../data/demo/payroll.pain.001.001.${v}.xml`, import.meta.url)),
  );

describe("preflight input from a pain.001", () => {
  for (const v of ["03", "09"]) {
    const read = readPain001(demo(v));
    if (!read.ok) throw new Error("demo file not read");
    const doc = read.document;

    it(`${v}: one party per PstlAdr, keyed by offset by default, in file order`, () => {
      const parties = preflightPartiesOf(doc);
      expect(parties).toHaveLength(doc.parties.length);
      expect(new Set(parties.map((p) => p.id)).size).toBe(parties.length);
      parties.forEach((p, i) => {
        const src = doc.parties[i];
        if (src === undefined) throw new Error("missing party");
        expect(p.id).toBe(partyIdByOffset(src));
        expect(p.order).toBe(src.location.byteStart);
        expect(p.role).toBe(src.partyRole);
        expect(p.pmtInfIndex).toBe(src.location.pmtInfIndex);
        expect(p.txIndex).toBe(src.location.txIndex);
        expect(p.bic).toBe(src.account.bic);
        // Every original line lands in exactly one place: an AdrLine or its own element.
        const a = fileAddress(src);
        expect(p.address).toEqual(a);
        expect(a.adrLine.length + Object.keys(a.fields).length).toBe(src.originalLines.length);
      });
    });

    it(`${v}: a caller's id function keys the parties`, () => {
      const ids = preflightPartiesOf(doc, (p) => p.location.xpath).map((p) => p.id);
      expect(ids).toEqual(doc.parties.map((p) => p.location.xpath));
    });

    it(`${v}: one transaction per CdtTrfTxInf with its payment context`, () => {
      const txs = preflightTransactionsOf(doc);
      expect(txs).toHaveLength(doc.transactions.length);
      txs.forEach((t, i) => {
        const src = doc.transactions[i];
        expect(t).toEqual({
          pmtInfIndex: src?.pmtInfIndex,
          txIndex: src?.txIndex,
          endToEndId: src?.endToEndId,
          amount: src?.amount,
          currency: src?.currency,
          serviceLevel: src?.serviceLevel,
          debtorAgentBic: src?.debtorAgentBic,
          debtorAccountCountry: src?.debtorAccountCountry,
          creditorAccountCountry: src?.creditorAccountCountry,
        });
      });
    });
  }
});
