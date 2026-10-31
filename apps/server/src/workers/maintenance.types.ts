import { z } from "zod";

// Contract for a maintenance job (WORK-02/03/04, 04-03) — the ONLY names the "maintenance"
// queue may carry. There is no payload: each name IS the job, and every sweep resolves its
// own clock (now) and dry-run gate (SWEEP_DRY_RUN) at run time. The processor validates
// job.name against this union on entry (parse-on-entry discipline, mail.types.ts
// precedent) so an unknown name fails the job loudly instead of silently no-oping.
//
// Server-local for now (mail.types.ts precedent): a candidate for the shared @lnm/shared
// barrel in a later phase, promoted when a second consumer appears.
export const maintenanceJobNameSchema = z.enum([
  "archive-expired",
  "unreserve-stale",
  "purge-orphans",
]);

export type MaintenanceJobName = z.infer<typeof maintenanceJobNameSchema>;
