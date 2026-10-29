import type { Mailer } from "./mailer";

// D-02 console transport: the OTP is printed in the server terminal, but the send still
// rides the BullMQ queue path (the processor calls this through the Mailer port) — only
// the transport swaps, never the pipeline.
export function createConsoleMailer(): Mailer {
  return {
    async send(msg) {
      console.log(
        `[mail:console] to=${msg.to} subject="${msg.subject}"\n${msg.text}`,
      );
    },
  };
}
