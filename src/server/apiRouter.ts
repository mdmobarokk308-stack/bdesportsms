import type { Router } from 'express';

/**
 * QUARANTINED LEGACY MODULE (Phase 1 Safety Fix)
 *
 * This legacy router previously touched `data/db.json` and `data/db.backup.json`
 * directly at module load time with `fs.mkdirSync` and `defaultData` fallback writes.
 * All callers were verified absent across the codebase, and this module is
 * permanently quarantined so accidental import cannot create, overwrite, or reset
 * production database files. Use the authoritative routes in `server.ts`.
 */
export function createApiRouter(): Router {
  throw new Error(
    'LEGACY_API_ROUTER_QUARANTINED: src/server/apiRouter.ts is quarantined and disabled to protect persistent storage. Use server.ts routes instead.'
  );
}
