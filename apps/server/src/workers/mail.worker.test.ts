import { Worker } from "bullmq";
import { afterAll, describe, expect, it } from "vitest";

import { redis } from "../config/redis";

import type { MailJob } from "./mail.types";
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
