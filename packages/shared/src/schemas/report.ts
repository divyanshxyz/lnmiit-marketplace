import { z } from "zod";

// Report + moderation contract (SAFE-01, Phase 6; 06-01) — the trust data plane's
// shared shapes: the structured report submission body and ack, the server-reported
// open-report state (the "Reported" trigger 06-04 renders — never client-derived),
// and the admin queue row projection 06-02's queue read emits (the LISTING/USER
// target blocks + the D-04 audit byline inputs).
// OWNERSHIP RULE (chat.ts/listing.ts precedent): this shared package is the SOLE owner
// of the report-target value set (LISTING|USER), the report-reason value set, the
// report-status value set (OPEN|ACTIONED|DISMISSED), the moderation-action value set
// (TAKEDOWN|BAN|DISMISSED), and their display labels — the Prisma schema deliberately
// duplicates the enum VALUES for storage (Message.kind precedent). Detail copy is
// capped at 1000 chars here (D-06) — one bound, every consumer.

/** What a report points at — the polymorphic discriminator (Pattern 1: no FK on targetId). */
export const reportTargetTypeEnum = z.enum(["LISTING", "USER"]);

/**
 * The closed D-06 reason set (06-UI-SPEC Reason labels row — display labels are fixed,
 * enum keys planner-owned). The queue slices on these; the client renders the chips
 * from the enum options + REPORT_REASON_LABELS.
 */
export const reportReasonEnum = z.enum([
  "SCAM_FRAUD",
  "SPAM",
  "PROHIBITED_ITEM",
  "HARASSMENT",
  "OTHER",
]);

/** Display labels for the reason chips — keyed by reportReasonEnum values. */
export const REPORT_REASON_LABELS: Record<
  z.infer<typeof reportReasonEnum>,
  string
> = {
  SCAM_FRAUD: "Scam or fraud",
  SPAM: "Spam",
  PROHIBITED_ITEM: "Prohibited item",
  HARASSMENT: "Harassment",
  OTHER: "Other",
};

/**
 * Report lifecycle (research-standard): OPEN is the queue's live state (D-08 — at most
 * one per (reporter, target) via the partial unique index); ACTIONED = a takedown/ban
 * resolved it, DISMISSED = the admin closed it without action.
 */
export const reportStatusEnum = z.enum(["OPEN", "ACTIONED", "DISMISSED"]);

/**
 * The D-04 audit action set. DISMISSED extends the CONTEXT letter's two-action table
 * because the 06-UI-SPEC queue resolved-byline attributes dismissals too — one
 * ModerationAction row per resolution, whatever its kind.
 */
export const moderationActionEnum = z.enum(["TAKEDOWN", "BAN", "DISMISSED"]);

/** Display labels for the queue's resolved badge — keyed by moderationActionEnum values. */
export const MODERATION_ACTION_LABELS: Record<
  z.infer<typeof moderationActionEnum>,
  string
> = {
  TAKEDOWN: "Taken down",
  BAN: "Banned",
  DISMISSED: "Dismissed",
};

/** Optional free-text context (D-06) — the planner-owned cap bounds payload size. */
export const reportDetailSchema = z.string().max(1000);

/** POST /api/reports body (SAFE-01/D-05): structured reason + optional detail. */
export const reportInputSchema = z.object({
  targetType: reportTargetTypeEnum,
  targetId: z.string().min(1), // polymorphic — no FK; a stale id yields a harmless OPEN row the queue degrades on
  reason: reportReasonEnum,
  detail: reportDetailSchema.optional(),
});

/** POST /api/reports ack — the favorites-ack shape ({ ok: true } literal). */
export const reportAckSchema = z.object({ ok: z.literal(true) });

/**
 * GET /api/reports/state response (SAFE-01): the CALLER's own open-report truth for one
 * target — the server-reported "Reported" trigger state 06-04 renders and re-arms
 * (open: false) when the report is actioned/dismissed. Never client-derived.
 */
export const openReportStateSchema = z.object({ open: z.boolean() });

/**
 * The admin queue row (SAFE-02, 06-02's projection contract — agreed HERE, consumed by
 * the dashboard). The LISTING/USER target blocks are mutually exclusive (exactly one is
 * non-null per row); `listing.live` drives the "Listing no longer available" degradation,
 * `user.role` lets the client suppress Ban on admin targets (Pitfall 2), and the
 * `resolution` byline is the D-04 audit join (newest ModerationAction per target).
 */
export const adminQueueRowSchema = z.object({
  id: z.string(), // the Report row id — the dismiss/action route param
  targetType: reportTargetTypeEnum,
  targetId: z.string(),
  reason: reportReasonEnum,
  detail: z.string().nullable(), // null = no free-text context supplied
  status: reportStatusEnum,
  createdAt: z.string(), // ISO timestamp — the queue's newest-first order key
  resolvedAt: z.string().nullable(), // null while OPEN
  reporterName: z.string().nullable(), // admins see who reported (null = deleted account)
  listing: z
    .object({
      slug: z.string(),
      title: z.string(),
      price: z.number().int(), // integer paise — the listing.price precedent
      coverPublicId: z.string().nullable(), // null = no images attached
      live: z.boolean(), // false = tombstoned since the report — the degradation flag
      sellerId: z.string(), // the report-seller USER target for rows that need it
    })
    .nullable(), // null = USER target
  user: z
    .object({
      displayName: z.string().nullable(),
      role: z.string(), // the client suppresses Ban on ADMIN targets (Pitfall 2)
    })
    .nullable(), // null = LISTING target
  resolution: z
    .object({
      action: moderationActionEnum,
      adminName: z.string().nullable(), // the D-04 "actioned by" byline input
      createdAt: z.string(), // ISO timestamp of the ModerationAction row
    })
    .nullable(), // null while OPEN
});

export type ReportInput = z.infer<typeof reportInputSchema>;
export type OpenReportState = z.infer<typeof openReportStateSchema>;
export type AdminQueueRow = z.infer<typeof adminQueueRowSchema>;
