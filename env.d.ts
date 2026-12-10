/// <reference types="@cloudflare/workers-types" />

/**
 * Project-specific Cloudflare bindings.
 *
 * `DB` is optional on purpose: `.openai/hosting.json` ships `"d1": null`, so the
 * D1 binding only exists when a control plane injects it. `db/index.ts` checks
 * for it and throws a descriptive error when missing.
 */
declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
  }
}
