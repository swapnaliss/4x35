/**
 * The closed, versioned transform table (ADR 0008) lives in `transforms/table.ts` since M2-10
 * (`transform-table@2`). This module re-exports it so `provenance.ts` keeps its import unchanged.
 */
export {
  CHAIN_VERSION,
  chainId,
  getTransform,
  TRANSFORM_IDS,
  TRANSFORM_TABLE_VERSION,
  TRANSFORMS,
  type TransformDef,
  type TransformId,
  type TransformRef,
  transformChain,
  transformRef,
} from "./transforms/table.js";
