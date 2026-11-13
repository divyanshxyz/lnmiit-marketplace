import { z } from "zod";

// Contract for a mail job payload — the ONLY shape a producer may enqueue on the "mail"
// queue. The processor parses job.data through this schema on entry, so a malformed payload
// fails the job loudly instead of sending garbage mail.
//
// CHAT-05 (05-05): the single OTP literal grew into a discriminated union — the three
// chat teaser kinds carry ONLY envelope fields (recipient, sender display name, listing
// title, amount, roomId deep link). z.strictObject on the chat variants makes any future
// body/text/message key a LOUD schema failure — chat content structurally cannot leave
// the app inside an email (D-15 / T-05-12). The OTP shape is today's object verbatim
// (02-03's live path must not move).
//
// Server-local for now (02-PATTERNS.md §No Analog Found): a candidate for the shared
// @lnm/shared barrel in a later phase, promoted when a second consumer appears.
export const otpJobSchema = z.object({
  kind: z.literal("otp"),
  to: z.email(),
  code: z.string().regex(/^\d{6}$/), // 6-digit zero-padded OTP — rendered into the mail body
});

/** D-15 teaser: "{name} sent you a message about {listing title}" — NEVER the body. */
export const chatMessageJobSchema = z.strictObject({
  kind: z.literal("chat-message"),
  to: z.email(),
  senderName: z.string().min(1),
  listingTitle: z.string().min(1),
  roomId: z.string().min(1), // the /chats/:roomId deep-link target (D-15)
});

/**
 * D-16 received teaser: "{name} made an offer of ₹{amount} on {listing}" — amount in
 * integer paise (the price precedent), rendered by the worker's en-IN formatter.
 */
export const chatOfferJobSchema = z.strictObject({
  kind: z.literal("chat-offer"),
  to: z.email(),
  senderName: z.string().min(1),
  amount: z.number().int().positive(),
  listingTitle: z.string().min(1),
  roomId: z.string().min(1),
});

/**
 * D-16 resolved teaser: "{name} accepted/declined your ₹{amount} offer" / "{name}
 * countered with ₹{amount}" — outcome rides the job so the worker picks the copy.
 */
export const chatOfferResolvedJobSchema = z.strictObject({
  kind: z.literal("chat-offer-resolved"),
  to: z.email(),
  senderName: z.string().min(1),
  amount: z.number().int().positive(),
  listingTitle: z.string().min(1),
  roomId: z.string().min(1),
  outcome: z.enum(["accepted", "declined", "countered"]),
});

/**
 * D-13 (06-02): the takedown teaser — the seller learns their listing was removed.
 * Envelope-only: the listing title is the ONLY user-controlled string (escapeHtml at
 * render), and no admin note / report detail / reporter identity can ride it (SAFE-01
 * — the reported party never learns who reported them).
 */
export const listingTakedownJobSchema = z.strictObject({
  kind: z.literal("listing-takedown"),
  to: z.email(),
  listingTitle: z.string().min(1),
});

/**
 * D-13 (06-02): the ban notice — email is the banned user's ONLY channel left (sessions
 * are dead). The why-copy is fixed worker text; the strictObject envelope makes any
 * future note/reporter key a loud schema failure.
 */
export const banNoticeJobSchema = z.strictObject({
  kind: z.literal("ban-notice"),
  to: z.email(),
});

/**
 * 16-04 (AUTH-08): the first-link notification — an OTP account just became signable
 * with Google. Envelope-only strictObject (the ban-notice precedent): the recipient is
 * the ONLY user-controlled field (the worker copy is FIXED and the recipient sees
 * their own address in their inbox), so any future sub/displayName/token key is a
 * loud schema failure — no Google token material can ever ride the queue (AUTH-10
 * identity-only flow).
 */
export const googleLinkedJobSchema = z.strictObject({
  kind: z.literal("google-linked"),
  to: z.email(),
});

export const mailJobSchema = z.discriminatedUnion("kind", [
  otpJobSchema,
  chatMessageJobSchema,
  chatOfferJobSchema,
  chatOfferResolvedJobSchema,
  listingTakedownJobSchema,
  banNoticeJobSchema,
  googleLinkedJobSchema,
]);

export type MailJob = z.infer<typeof mailJobSchema>;

/** The OTP variant — what auth producers enqueue and tests fish out of recordings. */
export type OtpJob = Extract<MailJob, { kind: "otp" }>;

/** The three chat teaser variants — everything the offline-notify path may enqueue. */
export type ChatMailJob = Extract<
  MailJob,
  { kind: "chat-message" | "chat-offer" | "chat-offer-resolved" }
>;

/** The two moderation kinds (D-13, 06-02) — what moderation.service may enqueue. */
export type ModerationMailJob = Extract<
  MailJob,
  { kind: "listing-takedown" | "ban-notice" }
>;

/** The google-linked first-link variant — what google.auth.service enqueues (16-04). */
export type GoogleLinkedJob = Extract<MailJob, { kind: "google-linked" }>;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

/**
 * maybeNotifyOffline's input shape: a chat teaser WITHOUT its envelope recipient —
 * the `to` address is resolved server-side from the recipient's User row (T-05-14;
 * never client-supplied). Distributive so each variant keeps its own extra keys.
 */
export type ChatNotifyJob = DistributiveOmit<ChatMailJob, "to">;
