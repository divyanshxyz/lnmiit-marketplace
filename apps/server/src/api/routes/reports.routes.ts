import { Router } from "express";
import { z } from "zod";
import {
  openReportStateSchema,
  reportAckSchema,
  reportInputSchema,
  reportTargetTypeEnum,
  type ReportInput,
} from "@lnm/shared";
import { requireAuth } from "../middleware/requireAuth";
import { validate } from "../middleware/validate";
import * as reportService from "../../services/report.service";

// Reports routes (SAFE-01, 06-01): the member-only trust data plane. EVERY route
// carries requireAuth (D-07 members-only — anonymous reports are a harassment vector;
// reporters are accountable campus identities). Identity is req.user.id (never the
// request body) — the caller can only file reports AS themselves. Zod validates at the
// edge (the closed reason/target enums, targetId min-1, the 1000-char detail cap); the
// abuse controls live in the service (limitReport before the write — the call-site
// rule) and the DB (the partial-unique P2002 swallow in the repo). Responses parse
// through the shared contracts; controllers stay try/catch-free (Express 5 forwards
// rejections to the centralized errorHandler).
// ROUTE ORDER IS CONTRACT: /state is declared FIRST — Express matches in declaration
// order, so the literal path must never be swallowed by a param route.
export const reportsRouter = Router();

// The open-state query (06-04's "Reported" trigger consumes this endpoint): the
// validated target the caller asks about — state is only ever answered for the
// CALLER's own report, so no reporterId rides the wire.
const openStateQuerySchema = z.object({
  targetType: reportTargetTypeEnum,
  targetId: z.string().min(1),
});

// The server-reported "Reported" trigger state (SAFE-01): { open } for the caller's
// own open report on that target — re-arms to false when the case is resolved.
reportsRouter.get(
  "/state",
  requireAuth(),
  validate(openStateQuerySchema, "query"),
  async (req, res) => {
    const { targetType, targetId } = req.validated!.query as {
      targetType: string;
      targetId: string;
    };
    res.json(
      openReportStateSchema.parse(
        await reportService.getOpenReportState(
          req.user!.id,
          targetType,
          targetId,
        ),
      ),
    );
  },
);

// Structured report submission (SAFE-01/D-05): a duplicate while the case is still
// OPEN is idempotent success (P2002 swallowed in the repo) — the double-submit answer
// is always 200 { ok: true }.
reportsRouter.post(
  "/",
  requireAuth(),
  validate(reportInputSchema, "body"),
  async (req, res) => {
    await reportService.createReport(
      req.user!.id,
      req.validated!.body as ReportInput,
    );
    res.status(200).json(reportAckSchema.parse({ ok: true }));
  },
);
