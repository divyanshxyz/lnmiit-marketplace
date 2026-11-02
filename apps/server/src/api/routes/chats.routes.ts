import { Router } from "express";
import { z } from "zod";
import {
  chatCursorSchema,
  chatRoomDetailSchema,
  chatRoomsResponseSchema,
  createRoomInputSchema,
  messageSchema,
  messagesPageSchema,
  offerAmountSchema,
  offerMessageSchema,
  postMessageInputSchema,
  roomCreatedResponseSchema,
  type ChatCursor,
} from "@lnm/shared";
import { requireAuth } from "../middleware/requireAuth";
import { validate } from "../middleware/validate";
import * as chatService from "../../services/chat.service";
import * as offerService from "../../services/offer.service";

// Chats routes (CHAT-01/02, 05-01): the member-only bargaining data plane. EVERY route
// carries requireAuth — rooms are private to their two participants, and identity is
// req.user.id (never the request body, T-02-14). Missing / tombstoned-listing /
// foreign room ids all answer the SAME 404 NOT_FOUND from the service (T-05-01 — no
// existence leak; the parity trio is asserted by the route suite). D-04: only NEW
// rooms are gated on AVAILABLE, server-enforced in the service — messages keep
// flowing in existing rooms at every status. Responses parse through the shared
// contracts; controllers stay try/catch-free (Express 5 forwards rejections to the
// centralized errorHandler).

export const chatsRouter = Router();

// The seen acknowledgement (D-13 groundwork): the smallest shared-contract-compliant
// body — a literal { ok: true }, parsed before sending (the 03-05 DELETE-ack shape;
// declared locally for the same declare-locally reason as the favorites ack).
const seenAckSchema = z.object({ ok: z.literal(true) });

// CHAT-03 offer input (05-02): the amount is the ONLY user-writable offer field, and
// its bounds live in the shared offerAmountSchema (the shared package stays SOLE owner
// of the paise bounds — ₹1 min, int4 ceiling). Declared locally per the same
// declare-locally reason as the acks (the shared barrel is untouched by 05-02); the
// shared offerMessageSchema remains the response contract. The accept/decline ack is
// the seen-ack shape.
const makeOfferInputSchema = z.object({ amount: offerAmountSchema });
const offerAckSchema = z.object({ ok: z.literal(true) });

// CHAT-01/D-10: create-or-return the buyer's ONE room per (listing, buyer) — a second
// POST returns the SAME room id; the seller's own listing answers 409 CONFLICT, and a
// non-AVAILABLE listing answers 409 CONFLICT naming the current status (D-04).
chatsRouter.post(
  "/",
  requireAuth(),
  validate(createRoomInputSchema, "body"),
  async (req, res) => {
    const data = req.validated!.body as { listingId: string };
    res
      .status(200)
      .json(
        roomCreatedResponseSchema.parse(
          await chatService.createOrReturnRoom(req.user!.id, data.listingId),
        ),
      );
  },
);

// The D-10 hub inbox: the caller's rooms in both roles, most-recent-activity-first,
// each row carrying the listing summary + counterpart + last event.
chatsRouter.get("/", requireAuth(), async (req, res) => {
  res.json(
    chatRoomsResponseSchema.parse(await chatService.listHubRooms(req.user!.id)),
  );
});

// Room detail (D-12 header strip) — participant-only, 404 parity.
chatsRouter.get("/:roomId", requireAuth(), async (req, res) => {
  res.json(
    chatRoomDetailSchema.parse(
      await chatService.getRoomDetail(req.user!.id, String(req.params.roomId)),
    ),
  );
});

// Keyset history (CHAT-02): newest first, 30 per page; the cursor arrives decoded by
// chatCursorSchema (a garbage token 422s HERE at the edge — never silently page 1).
chatsRouter.get(
  "/:roomId/messages",
  requireAuth(),
  validate(z.object({ cursor: chatCursorSchema.optional() }), "query"),
  async (req, res) => {
    const { cursor } = req.validated!.query as { cursor?: ChatCursor };
    res.json(
      messagesPageSchema.parse(
        await chatService.listMessages(
          req.user!.id,
          String(req.params.roomId),
          cursor ?? null,
        ),
      ),
    );
  },
);

// The REST-first write (roadmap criterion 1): validate body → service persists +
// stamps lastActivityAt in one transaction → emit seam AFTER commit; the response
// body IS the fan-out payload (server truth).
chatsRouter.post(
  "/:roomId/messages",
  requireAuth(),
  validate(postMessageInputSchema, "body"),
  async (req, res) => {
    const data = req.validated!.body as { body: string };
    res
      .status(200)
      .json(
        messageSchema.parse(
          await chatService.postMessage(
            req.user!.id,
            String(req.params.roomId),
            data.body,
          ),
        ),
      );
  },
);

// D-13 re-arm: stamp the CALLER's lastSeenAt (membership-checked; 404 parity).
chatsRouter.post("/:roomId/seen", requireAuth(), async (req, res) => {
  await chatService.markSeen(req.user!.id, String(req.params.roomId));
  res.status(200).json(seenAckSchema.parse({ ok: true }));
});

// CHAT-03 offer routes (05-02). The service owns every gate (membership 404 parity,
// the D-04 AVAILABLE 409, the T-05-06 offer cap, the D-07 supersede/P2002 net, and the
// accept/decline WHERE-keyed conflicts) — the route validates the amount edge, parses
// the response through the shared contract, and stays try/catch-free.
chatsRouter.post(
  "/:roomId/offers",
  requireAuth(),
  validate(makeOfferInputSchema, "body"),
  async (req, res) => {
    const data = req.validated!.body as { amount: number };
    res
      .status(201)
      .json(
        offerMessageSchema.parse(
          await offerService.makeOffer(
            req.user!.id,
            String(req.params.roomId),
            data.amount,
          ),
        ),
      );
  },
);

chatsRouter.post(
  "/:roomId/offers/:offerId/accept",
  requireAuth(),
  async (req, res) => {
    await offerService.acceptOffer(
      req.user!.id,
      String(req.params.roomId),
      String(req.params.offerId),
    );
    res.status(200).json(offerAckSchema.parse({ ok: true }));
  },
);

chatsRouter.post(
  "/:roomId/offers/:offerId/decline",
  requireAuth(),
  async (req, res) => {
    await offerService.declineOffer(
      req.user!.id,
      String(req.params.roomId),
      String(req.params.offerId),
    );
    res.status(200).json(offerAckSchema.parse({ ok: true }));
  },
);
