import { Router } from "express";
import { z } from "zod";
import {
  favoriteIdsResponseSchema,
  savedListingsResponseSchema,
} from "@lnm/shared";
import { requireAuth } from "../middleware/requireAuth";
import * as favoriteService from "../../services/favorite.service";

// Favorites routes (FAV-01/02, 04-02): the member-only saved-listings data plane.
// EVERY route carries requireAuth — favorites are private to the session user, and
// identity is req.user.id (never the request body, T-02-14/T-04-03). Foreign/missing/
// tombstoned slugs all answer the same 404 NOT_FOUND from the service (no existence
// leak). The toggle endpoints are idempotent (P2002-as-success inside the repo /
// deleteMany count 0), so a double-submit or a retried request can neither duplicate a
// save nor surface an error. Responses parse through the shared contracts; controllers
// stay try/catch-free (Express 5 forwards rejections to the centralized errorHandler).
// ROUTE ORDER IS CONTRACT: /ids is declared FIRST — Express matches in declaration
// order, so the literal path must never be swallowed by a /:slug param route (the
// /mine-before-/:slug rule from listings.routes.ts applied verbatim).
export const favoritesRouter = Router();

// Toggle acknowledgement (FAV-01): the smallest shared-contract-compliant body — a
// literal { ok: true }, parsed before sending. Declared here rather than in the shared
// package for the same declare-locally reason as the listings router's DELETE ack (the
// 04-02 plan reserves the @lnm/shared barrel additions for the three saved-read
// contracts; a future plan needing the ack client-side moves it there additively).
const favoriteAckSchema = z.object({ ok: z.literal(true) });

// The light slug snapshot (FAV-02) — declared BEFORE any /:slug param route (the
// route-order contract above); the feed/detail hearts pre-check consumes this (04-05).
// Both read routes wrap the service's bare array in the shared contract envelope
// ({ slugs } / { items }): the schema is z.object, so parsing the raw array
// 422'd EVERY request — the route layer had no API test (the DB suite tests the
// repo's array return directly, the client tests mock fetch), and the hearts
// snapshot has been dead at the HTTP layer since 04-02 (found live during the
// 10-01 card critique's browser verification: every feed heart disabled behind
// the E2 error gate).
favoritesRouter.get("/ids", requireAuth(), async (req, res) => {
  res.json(
    favoriteIdsResponseSchema.parse({
      slugs: await favoriteService.listSlugs(req.user!.id),
    }),
  );
});

// The saved page (FAV-02): full fetch (campus scale — no cursor), most-recently-saved
// first, every item carrying the listing's CURRENT status + savedAt, tombstones
// dropped server-side. Same envelope wrap as /ids — same silent 422.
favoritesRouter.get("/", requireAuth(), async (req, res) => {
  res.json(
    savedListingsResponseSchema.parse({
      items: await favoriteService.list(req.user!.id),
    }),
  );
});

// Idempotent save (FAV-01): P2002 (already saved) is success semantics inside the repo —
// the double-submit answer is always 200 { ok: true }.
favoritesRouter.post("/:slug", requireAuth(), async (req, res) => {
  await favoriteService.saveBySlug(req.user!.id, String(req.params.slug));
  res.status(200).json(favoriteAckSchema.parse({ ok: true }));
});

// Idempotent unsave (FAV-01): deleteMany — count 0 (never saved) is a successful no-op.
favoritesRouter.delete("/:slug", requireAuth(), async (req, res) => {
  await favoriteService.unsaveBySlug(req.user!.id, String(req.params.slug));
  res.status(200).json(favoriteAckSchema.parse({ ok: true }));
});
