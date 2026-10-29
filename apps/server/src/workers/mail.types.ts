import { z } from "zod";

// Contract for a mail job payload — the ONLY shape a producer may enqueue on the "mail"
// queue. The processor parses job.data through this schema on entry, so a malformed payload
// fails the job loudly instead of sending garbage mail.
//
// Server-local for now (02-PATTERNS.md §No Analog Found): a candidate for the shared
// @lnm/shared barrel in a later phase, promoted when a second consumer appears.
export const mailJobSchema = z.object({
  kind: z.literal("otp"),
  to: z.email(),
  code: z.string().regex(/^\d{6}$/), // 6-digit zero-padded OTP — rendered into the mail body
});

export type MailJob = z.infer<typeof mailJobSchema>;
