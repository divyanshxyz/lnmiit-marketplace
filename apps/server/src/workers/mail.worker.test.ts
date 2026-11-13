import { Worker } from "bullmq";
import { afterAll, describe, expect, it } from "vitest";

import { env } from "../config/env";
import { redis } from "../config/redis";

import type { MailJob } from "./mail.types";
import { mailJobSchema } from "./mail.types";
import { processMailJob } from "./mail.worker";
import type { Mailer } from "./mailer/mailer";
import { mailQueue } from "./queues";

// Recording Mailer double (02-RESEARCH Validation Architecture): pushes what it was
// asked to send into an array — Nodemailer itself is never contacted in tests.
function recordingMailer(record: { to: string; code: string }[]): Mailer {
  return {
    async send(msg) {
      const code = /(\d{6})/.exec(msg.text)?.[1] ?? "";
      record.push({ to: msg.to, code });
    },
  };
}

describe("processMailJob (unit, recording mailer)", () => {
  it("sends the parsed payload once through the injected mailer", async () => {
    const record: { to: string; code: string }[] = [];
    await processMailJob(
      { data: { kind: "otp", to: "23cs001@lnmiit.ac.in", code: "123456" } },
      recordingMailer(record),
    );
    expect(record).toEqual([{ to: "23cs001@lnmiit.ac.in", code: "123456" }]);
  });

  it("rejects a malformed payload so the job fails loudly", async () => {
    const record: { to: string; code: string }[] = [];
    await expect(
      processMailJob(
        { data: { kind: "otp", to: "not-an-email", code: "12ab56" } },
        recordingMailer(record),
      ),
    ).rejects.toThrow();
    expect(record).toEqual([]);
  });
});

// CHAT-05 teaser fixtures (05-05, D-15/D-16): envelope fields only — sender display
// name, listing title, amount (integer paise), roomId deep link. No body-like key ever
// appears; the no-body structural rule is asserted against the schema below.
const chatFixtures = {
  message: {
    kind: "chat-message" as const,
    to: "seller-notify@lnmiit.ac.in",
    senderName: "Asha",
    listingTitle: "Study Lamp",
    roomId: "room-notify-1",
  },
  offer: {
    kind: "chat-offer" as const,
    to: "seller-notify@lnmiit.ac.in",
    senderName: "Asha",
    amount: 500_000,
    listingTitle: "Study Lamp",
    roomId: "room-notify-1",
  },
  resolved: (outcome: "accepted" | "declined" | "countered") => ({
    kind: "chat-offer-resolved" as const,
    to: "buyer-notify@lnmiit.ac.in",
    senderName: "Asha",
    amount: 500_000,
    listingTitle: "Study Lamp",
    roomId: "room-notify-1",
    outcome,
  }),
};

describe("mail union — the four kinds parse (CHAT-05, 05-05)", () => {
  it("accepts the otp kind unchanged (the live path must not move)", () => {
    expect(
      mailJobSchema.safeParse({
        kind: "otp",
        to: "23cs001@lnmiit.ac.in",
        code: "123456",
      }).success,
    ).toBe(true);
  });

  it("accepts the three chat teaser kinds with their teaser payloads", () => {
    const payloads = [
      chatFixtures.message,
      chatFixtures.offer,
      chatFixtures.resolved("accepted"),
      chatFixtures.resolved("declined"),
      chatFixtures.resolved("countered"),
    ];
    for (const payload of payloads) {
      expect(mailJobSchema.safeParse(payload)).toMatchObject({ success: true });
    }
  });

  it("rejects a chat job carrying a message-body field (the D-15 structural rule)", () => {
    for (const leak of ["text", "body", "message"] as const) {
      expect(
        mailJobSchema.safeParse({
          ...chatFixtures.message,
          [leak]: "secret message text",
        }).success,
      ).toBe(false);
    }
  });
});

describe("processMailJob chat teaser templates (D-15/D-16 copy, 05-05)", () => {
  /** Full-body recorder: captures subject/text/html per send. */
  function recordingBodyMailer(
    record: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }[],
  ): Mailer {
    return {
      async send(msg) {
        record.push({ ...msg });
      },
    };
  }
  const deepLink = `${env.CLIENT_URL}/chats/room-notify-1`;

  it("renders the chat-message teaser and the /chats/:roomId deep link", async () => {
    const record: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }[] = [];
    await processMailJob(
      { data: chatFixtures.message },
      recordingBodyMailer(record),
    );
    expect(record).toEqual([
      {
        to: "seller-notify@lnmiit.ac.in",
        subject: "New message on LNMIIT Marketplace",
        text: `Asha sent you a message about Study Lamp.\n\nOpen the conversation: ${deepLink}`,
        html: `<p>Asha sent you a message about Study Lamp.</p><p><a href="${deepLink}">Open the conversation</a></p>`,
      },
    ]);
  });

  it("renders the chat-offer teaser with the ₹ en-IN grouped amount", async () => {
    const record: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }[] = [];
    await processMailJob(
      { data: chatFixtures.offer },
      recordingBodyMailer(record),
    );
    expect(record).toEqual([
      {
        to: "seller-notify@lnmiit.ac.in",
        subject: "New offer on Study Lamp",
        text: `Asha made an offer of ₹5,000 on Study Lamp.\n\nOpen the conversation: ${deepLink}`,
        html: `<p>Asha made an offer of ₹5,000 on Study Lamp.</p><p><a href="${deepLink}">Open the conversation</a></p>`,
      },
    ]);
  });

  it.each([
    [
      "accepted",
      "Your offer was accepted on Study Lamp",
      "Asha accepted your ₹5,000 offer on Study Lamp.",
    ],
    [
      "declined",
      "Your offer was declined on Study Lamp",
      "Asha declined your ₹5,000 offer on Study Lamp.",
    ],
    [
      "countered",
      "You received a counter offer on Study Lamp",
      "Asha countered with ₹5,000 on Study Lamp.",
    ],
  ] as const)(
    "renders the %s resolution teaser with its subject",
    async (outcome, subject, teaser) => {
      const record: {
        to: string;
        subject: string;
        text: string;
        html: string;
      }[] = [];
      await processMailJob(
        { data: chatFixtures.resolved(outcome) },
        recordingBodyMailer(record),
      );
      expect(record).toEqual([
        {
          to: "buyer-notify@lnmiit.ac.in",
          subject,
          text: `${teaser}\n\nOpen the conversation: ${deepLink}`,
          html: `<p>${teaser}</p><p><a href="${deepLink}">Open the conversation</a></p>`,
        },
      ]);
    },
  );

  it("escapes user-controlled name/title in the html twin (never raw markup)", async () => {
    const record: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }[] = [];
    await processMailJob(
      {
        data: {
          ...chatFixtures.message,
          senderName: "E<v>a",
          listingTitle: "Lamp <b>&</b> desk",
        },
      },
      recordingBodyMailer(record),
    );
    const sent = record[0]!;
    expect(sent.html).not.toContain("<b>");
    expect(sent.html).toContain(
      "E&lt;v&gt;a sent you a message about Lamp &lt;b&gt;&amp;&lt;/b&gt; desk.",
    );
    // The text part is plain text — no escaping there.
    expect(sent.text).toContain(
      "E<v>a sent you a message about Lamp <b>&</b> desk.",
    );
  });
});

// Phase 6 moderation kinds (D-13, 06-02): envelope-only strictObject kinds with FIXED
// worker copy — listingTitle is the only user-controlled string and renders escaped;
// the ban notice structurally carries no user-controlled string at all.
const takedownFixture = {
  kind: "listing-takedown" as const,
  to: "seller-mod@lnmiit.ac.in",
  listingTitle: 'Bike <script>&"claim"</script>',
};
const banFixture = {
  kind: "ban-notice" as const,
  to: "banned-mod@lnmiit.ac.in",
};

describe("mail union — the moderation kinds parse (D-13, 06-02)", () => {
  it("accepts the two moderation kinds with their envelope payloads", () => {
    expect(mailJobSchema.safeParse(takedownFixture)).toMatchObject({
      success: true,
    });
    expect(mailJobSchema.safeParse(banFixture)).toMatchObject({
      success: true,
    });
  });

  it("rejects ANY extra envelope key on either moderation kind (strictObject loud failure)", () => {
    // Chat content / report detail / reporter identity / admin notes structurally
    // cannot ride a moderation email — every extra key fails the schema loudly.
    expect(
      mailJobSchema.safeParse({ ...takedownFixture, body: "secret chat" })
        .success,
    ).toBe(false);
    expect(
      mailJobSchema.safeParse({ ...banFixture, note: "admin note" }).success,
    ).toBe(false);
    expect(
      mailJobSchema.safeParse({ ...banFixture, reporterName: "Asha" }).success,
    ).toBe(false);
  });
});

describe("processMailJob moderation templates (D-13 copy, 06-02)", () => {
  /** Full-body recorder: captures subject/text/html per send. */
  function recordingBodyMailer(
    record: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }[],
  ): Mailer {
    return {
      async send(msg) {
        record.push({ ...msg });
      },
    };
  }

  it("renders the takedown teaser with the hostile listingTitle escaped in the html twin", async () => {
    const record: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }[] = [];
    await processMailJob(
      { data: takedownFixture },
      recordingBodyMailer(record),
    );
    const sent = record[0]!;
    expect(sent.subject).toBe("Your listing was taken down");
    // No raw markup survives into the html part (T-06-06 — the escapeHtml discipline).
    expect(sent.html).not.toContain("<script>");
    expect(sent.html).toContain(
      "Your listing &quot;Bike &lt;script&gt;&amp;&quot;claim&quot;&lt;/script&gt;&quot; was removed by moderators.",
    );
    // The text part is plain text — no escaping there.
    expect(sent.text).toContain(
      'Your listing "Bike <script>&"claim"</script>" was removed by moderators.',
    );
  });

  it("renders the ban notice as FIXED copy — no note/reporter content can interpolate", async () => {
    const record: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }[] = [];
    await processMailJob({ data: banFixture }, recordingBodyMailer(record));
    const sent = record[0]!;
    expect(sent.subject).toBe("Your account has been banned");
    // Byte-exact fixed body: the envelope structurally carries no note, reporter, or
    // admin data — the fixed copy is all that can ever render (SAFE-01).
    expect(sent.html).toBe(
      "<p>Your account has been banned from LNMIIT Marketplace. Bans happen when an account breaks the marketplace rules. If you think this was a mistake, contact the marketplace moderators.</p>",
    );
  });
});

// 16-04 google-linked variant (AUTH-08, first-link notification): an envelope-only
// strictObject kind like the moderation kinds — the payload structurally carries NO
// user-controlled string beyond the recipient. The recipient sees their own address
// in their inbox, so the worker copy is FIXED and any future sub/displayName/token
// key is a loud schema failure (identity-only flow: no Google token material can
// ever ride the queue).
const googleLinkedFixture = {
  kind: "google-linked" as const,
  to: "23cs001@lnmiit.ac.in",
};

describe("mail union — the google-linked kind (16-04, AUTH-08)", () => {
  it("accepts the google-linked envelope payload", () => {
    expect(mailJobSchema.safeParse(googleLinkedFixture).success).toBe(true);
  });

  it("rejects ANY extra envelope key on the google-linked kind (strictObject loud failure)", () => {
    // Sub / display name / token keys must fail the schema loudly, never drift
    // silently onto the wire — the notification carries the recipient and nothing else.
    expect(
      mailJobSchema.safeParse({ ...googleLinkedFixture, sub: "google-sub-x" })
        .success,
    ).toBe(false);
    expect(
      mailJobSchema.safeParse({ ...googleLinkedFixture, displayName: "Asha" })
        .success,
    ).toBe(false);
  });

  it("rejects a non-email recipient on the google-linked kind", () => {
    expect(
      mailJobSchema.safeParse({ kind: "google-linked", to: "not-an-email" })
        .success,
    ).toBe(false);
  });
});

describe("processMailJob google-linked template (16-04 fixed copy)", () => {
  /** Full-body recorder: captures subject/text/html per send. */
  function recordingBodyMailer(
    record: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }[],
  ): Mailer {
    return {
      async send(msg) {
        record.push({ ...msg });
      },
    };
  }

  it("sends exactly once with the FIXED subject and body — no per-user interpolation beyond the transport recipient", async () => {
    const record: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }[] = [];
    // Scalar-first error capture (the 16-02 TAP-evidence lesson): a RED parse
    // failure collapses to the error NAME so the evidence stays single-line.
    let sendError: string | null = null;
    await processMailJob(
      { data: googleLinkedFixture },
      recordingBodyMailer(record),
    ).catch((err: unknown) => {
      sendError = err instanceof Error ? err.name : String(err);
    });
    expect(sendError).toBeNull();
    expect(record).toHaveLength(1);
    const sent = record[0]!;
    expect(sent.to).toBe("23cs001@lnmiit.ac.in");
    expect(sent.subject).toBe("Google sign-in linked");
    // Byte-exact fixed body: the envelope structurally carries no sub, name, or
    // token data — the fixed copy is all that can ever render (ban-notice precedent).
    expect(sent.text).toBe(
      "Your LNMIIT Marketplace account can now be signed into with Google. If this wasn't you, contact the marketplace moderators.",
    );
    expect(sent.html).toBe(
      "<p>Your LNMIIT Marketplace account can now be signed into with Google. If this wasn't you, contact the marketplace moderators.</p>",
    );
  });
});

// Env-gated real-Upstash integration (02-RESEARCH Validation Architecture): exactly one
// file touches the real Upstash dev DB over TCP, proving enqueue -> process -> transport
// -> auto-removal end-to-end. A skip means the REDIS_URL env wiring regressed (02-01).
describe.skipIf(!process.env.REDIS_URL)(
  "mail queue path (integration, real Upstash)",
  () => {
    // Closed in shutdown order (worker before queue — the same contract index.ts keeps).
    const closables: { close(): Promise<void> }[] = [];
    afterAll(async () => {
      for (const c of closables.reverse()) await c.close();
    });

    it("delivers one job to the transport and removes it on completion", async () => {
      const record: { to: string; code: string }[] = [];
      const worker = new Worker<MailJob>(
        "mail",
        (job) => processMailJob(job, recordingMailer(record)),
        {
          connection: redis,
          concurrency: 1,
          drainDelay: 60,
          stalledInterval: 300000,
        },
      );
      closables.push(worker);

      const completed = new Promise<void>((resolve, reject) => {
        worker.on("completed", () => resolve());
        worker.on("failed", (job, err) =>
          reject(new Error(`job failed: ${err.message}`)),
        );
      });
      const job = await mailQueue.add("otp", {
        kind: "otp",
        to: `worker.it.${Date.now()}@lnmiit.ac.in`,
        code: "012345",
      });
      await completed;

      expect(record).toEqual([{ to: job.data.to, code: "012345" }]);
      // removeOnComplete proof (T-02-03), via the REAL mailQueue defaultJobOptions: the
      // plaintext OTP is purged from Redis once the job completes — getJob must resolve
      // null afterwards. Removal is best-effort and evaluated when the job finishes, so
      // poll briefly for it to settle.
      const jobId = job.id;
      expect(jobId).toBeDefined();
      await expect
        .poll(async () => Boolean(await mailQueue.getJob(jobId as string)), {
          timeout: 5_000,
          interval: 250,
        })
        .toBe(false);
    });

    afterAll(async () => {
      for (const c of closables.reverse()) await c.close();
      await mailQueue.close();
    });
  },
);
