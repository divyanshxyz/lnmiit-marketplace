import { Router } from "express";
import { z } from "zod";
import { adminQueueRowSchema, reportDetailSchema } from "@lnm/shared";
import { requireAuth } from "../middleware/requireAuth";
import { requireAdmin } from "../middleware/requireAdmin";
import { validate } from "../middleware/validate";
import * as reportService from "../../services/report.service";
import * as moderationService from "../../services/moderation.service";

// Admin routes (SAFE-02/SAFE-03, 06-02): the moderation engine's data plane — the
// queue read (evidence view), dismiss, takedown, and ban.
//
// ROUTER-LEVEL GUARD (D-02/T-06-04 — the documented deviation from the per-route
// favorites style): adminRouter.use(requireAuth(), requireAdmin()) runs for EVERY
// route declared on this router, so a route can never be added later without the
// chain. requireAuth re-reads the user fresh from the DB per request; requireAdmin
// then authorizes on THAT row's role — the fresh DB row is the ONLY authorization
// input, never the JWT's signed role claim (T-06-04). A STUDENT session gets 403
// FORBIDDEN from the shared error vocabulary on every route below.
//
// ROUTE ORDER IS CONTRACT: literal paths before param routes (the favorites comment
// contract) — Express matches in declaration order.
// The audit is append-only by construction (D-04): no route here updates or deletes a
// ModerationAction row — actions write theirs inside their transactions, and that is
// the only writer in the codebase.
export const adminRouter = Router();

adminRouter.use(requireAuth(), requireAdmin());

// Ack pattern — the declare-locally precedent (05-02/favorites 04-02): the smallest
// shared-contract-compliant body, parsed before sending.
const adminAckSchema = z.object({ ok: z.literal(true) });

// The irreversible actions' note input (05-02 declare-locally precedent): an optional
// free-text note whose ONLY bound is the shared reportDetailSchema cap (1000 chars) —
// it lands in the D-04 audit log and never leaves it (no email/note interpolation).
// Whole-schema .optional(): Express 5 leaves req.body UNDEFINED on a bodyless POST
// (validate.ts Pitfall 10 note), so a confirm-dialog submit with no note typed must
// still parse — the object itself tolerates the absent body.
const adminNoteInputSchema = z
  .object({ note: reportDetailSchema.optional() })
  .optional();

// The queue read (SAFE-02): OPEN and resolved reports together, newest-first, capped
// server-side at 100 (the UI-SPEC sanction). The tombstone-inclusive evidence-view
// joins + the D-04 byline projection live in report.repo.listReportsForAdmin; every
// row parses through the shared adminQueueRowSchema before it touches the wire.
adminRouter.get("/reports", async (_req, res) => {
  res.json(
    z
      .array(adminQueueRowSchema)
      .parse(await reportService.listReportsForAdmin()),
  );
});

// Dismiss (SAFE-02): flips ONLY an OPEN report (count 0 → 409 CONFLICT from the
// service) and writes its own DISMISSED audit row in the same transaction (D-04).
adminRouter.post("/reports/:id/dismiss", async (req, res) => {
  await moderationService.dismissReport(req.user!.id, String(req.params.id));
  res.status(200).json(adminAckSchema.parse({ ok: true }));
});

// Takedown (SAFE-03/D-09): the bounded tx (tombstone + moderatedAt marker + audit row
// + system-note fan-out + report flip) runs in the service; the seller email and the
// per-room chat:refresh "moderation" emissions are post-commit best-effort there.
adminRouter.post(
  "/listings/:id/takedown",
  validate(adminNoteInputSchema, "body"),
  async (req, res) => {
    const { note } = (req.validated!.body ?? {}) as { note?: string };
    await moderationService.takedownListing(
      req.user!.id,
      String(req.params.id),
      note ?? null,
    );
    res.status(200).json(adminAckSchema.parse({ ok: true }));
  },
);

// Ban (SAFE-03/D-10): the bounded tx (bannedAt + tokenVersion increment + refresh
// purge + audit row + report flip) runs in the service; Pitfall 2 guardrails (self /
// admin target) 409 there before any write. The ban-notice email is post-commit
// best-effort; no socket emission (sessions are dead — email is the only channel).
adminRouter.post(
  "/users/:id/ban",
  validate(adminNoteInputSchema, "body"),
  async (req, res) => {
    const { note } = (req.validated!.body ?? {}) as { note?: string };
    await moderationService.banUser(
      req.user!.id,
      String(req.params.id),
      note ?? null,
    );
    res.status(200).json(adminAckSchema.parse({ ok: true }));
  },
);
