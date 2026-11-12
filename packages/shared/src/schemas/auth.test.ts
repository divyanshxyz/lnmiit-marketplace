import { describe, expect, it } from "vitest";
import * as auth from "./auth";
import {
  CAMPUS_GATE_COPY,
  isCampusEmail,
  requestOtpSchema,
  requestOtpResponseSchema,
  sessionResponseSchema,
  sessionUserSchema,
  verifyOtpSchema,
} from "./auth";

const validEmail = "student@lnmiit.ac.in";

const validRequestOtp = { email: validEmail };
const validVerifyOtp = { email: validEmail, code: "123456" };
const validSessionUser = {
  id: "cuid-1",
  email: validEmail,
  displayName: "Student",
  hostel: "BH1",
  batch: 2023,
};

// GATE-01: the ONE dot-anchored campus gate (D-01), closed-set table per the house
// idiom. Accepts the exact root and branch subdomains (plain, multi-label,
// mixed-case); rejects lookalike hosts, plus-tags (D-02), non-campus domains, and
// degenerate inputs — everything fails closed at this one function.
describe.each([
  ["student@lnmiit.ac.in", true],
  ["26uad23@cse.lnmiit.ac.in", true],
  ["26uai353@ai-ds.lnmiit.ac.in", true],
  ["Student@Lnmiit.Ac.In", true],
  ["user@lnmiit.ac.in.evil.com", false],
  ["user@evil-lnmiit.ac.in", false],
  ["user@xlnmiit.ac.in", false],
  ["user+tag@lnmiit.ac.in", false],
  ["student@gmail.com", false],
  ["@lnmiit.ac.in", false],
  ["", false],
])("isCampusEmail(%s)", (email, expected) => {
  it(`returns ${expected}`, () => {
    expect(isCampusEmail(email)).toBe(expected);
  });
});

describe("requestOtpSchema", () => {
  it("accepts a campus email", () => {
    expect(requestOtpSchema.parse(validRequestOtp).email).toBe(validEmail);
  });

  it("rejects a non-campus domain (the campus refine)", () => {
    expect(() =>
      requestOtpSchema.parse({ email: "student@gmail.com" }),
    ).toThrow();
  });

  it("rejects a campus domain that is not a suffix (lookalike)", () => {
    expect(() =>
      requestOtpSchema.parse({ email: "student@lnmiit.ac.in.evil.com" }),
    ).toThrow();
  });

  it("accepts a branch-subdomain email (the GATE-01 widening)", () => {
    expect(
      requestOtpSchema.parse({ email: "26uad23@cse.lnmiit.ac.in" }).email,
    ).toBe("26uad23@cse.lnmiit.ac.in");
  });

  it("rejects an empty local part at the schema edge (z.email() rejects before the refine)", () => {
    expect(() => requestOtpSchema.parse({ email: "@lnmiit.ac.in" })).toThrow();
  });

  it("rejects an empty email string at the format edge, before the gate refine (no gate copy on the issue)", () => {
    // The degenerate "" case from the matcher table, sampled at the SCHEMA edge:
    // z.email() fails the format check first, so the rejection is the email-format
    // error — never the D-03 gate copy (the copy renders only for a well-formed
    // non-campus address).
    const result = requestOtpSchema.safeParse({ email: "" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).not.toBe(CAMPUS_GATE_COPY);
    }
  });

  it("rejects a non-email string", () => {
    expect(() => requestOtpSchema.parse({ email: "not-an-email" })).toThrow();
  });
});

describe("campusEmail refine — the D-03 gate copy contract", () => {
  it("rejects a non-campus email and a lookalike host with the ONE shared CAMPUS_GATE_COPY (the refine is the copy's first consumer, imported — never re-typed)", () => {
    // D-03's three-consumer invariant: the doors' 422 pins (otp.service.test.ts)
    // cover consumers 2 and 3 — this pin closes consumer 1. A re-typed or edited
    // refine message in auth.ts turns red here, byte-checked against the import.
    for (const bad of ["student@gmail.com", "student@lnmiit.ac.in.evil.com"]) {
      const result = requestOtpSchema.safeParse({ email: bad });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues).toHaveLength(1);
        expect(result.error.issues[0]?.message).toBe(CAMPUS_GATE_COPY);
      }
    }
  });
});

describe("verifyOtpSchema", () => {
  it("accepts a campus email with a 6-digit code", () => {
    expect(verifyOtpSchema.parse(validVerifyOtp).code).toBe("123456");
  });

  it("rejects a 5-digit code", () => {
    expect(() =>
      verifyOtpSchema.parse({ ...validVerifyOtp, code: "12345" }),
    ).toThrow();
  });

  it("rejects a 7-digit code", () => {
    expect(() =>
      verifyOtpSchema.parse({ ...validVerifyOtp, code: "1234567" }),
    ).toThrow();
  });

  it("rejects a code with non-digits", () => {
    expect(() =>
      verifyOtpSchema.parse({ ...validVerifyOtp, code: "12a456" }),
    ).toThrow();
  });

  it("rejects a non-campus email", () => {
    expect(() =>
      verifyOtpSchema.parse({ email: "student@gmail.com", code: "123456" }),
    ).toThrow();
  });
});

describe("campusEmail casing normalization (CR-01)", () => {
  it("lowercases a mixed-case local part and domain (requestOtpSchema)", () => {
    expect(
      requestOtpSchema.parse({ email: "Student@Lnmiit.Ac.In" }).email,
    ).toBe("student@lnmiit.ac.in");
  });

  it("lowercases a mixed-case email (verifyOtpSchema)", () => {
    expect(
      verifyOtpSchema.parse({ email: "User@LNMIIT.AC.IN", code: "123456" })
        .email,
    ).toBe("user@lnmiit.ac.in");
  });

  it("still throws for a mixed-case non-campus domain (the refine runs on the lowercased value)", () => {
    expect(() =>
      requestOtpSchema.parse({ email: "Student@Gmail.COM" }),
    ).toThrow();
  });
});

describe("requestOtpResponseSchema", () => {
  it("accepts the non-enumerable message shape", () => {
    expect(
      requestOtpResponseSchema.parse({
        message:
          "If x@lnmiit.ac.in is an @lnmiit.ac.in address, a 6-digit code is on its way.",
      }).message,
    ).toContain("on its way");
  });

  it("rejects a missing message", () => {
    expect(() => requestOtpResponseSchema.parse({})).toThrow();
  });
});

describe("sessionUserSchema", () => {
  it("accepts a fully completed user", () => {
    const parsed = sessionUserSchema.parse(validSessionUser);
    expect(parsed.hostel).toBe("BH1");
  });

  it("accepts nullable profile fields (pre-completion)", () => {
    const parsed = sessionUserSchema.parse({
      ...validSessionUser,
      displayName: null,
      hostel: null,
      batch: null,
    });
    expect(parsed.displayName).toBeNull();
  });

  it("rejects hostel BH5 (outside the closed enum)", () => {
    expect(() =>
      sessionUserSchema.parse({ ...validSessionUser, hostel: "BH5" }),
    ).toThrow();
  });

  it("rejects a non-integer batch", () => {
    expect(() =>
      sessionUserSchema.parse({ ...validSessionUser, batch: 2023.5 }),
    ).toThrow();
  });
});

describe("sessionResponseSchema", () => {
  it("accepts user + derived profileComplete", () => {
    const parsed = sessionResponseSchema.parse({
      user: validSessionUser,
      profileComplete: true,
    });
    expect(parsed.profileComplete).toBe(true);
  });

  it("rejects a missing profileComplete (it is server-derived, never optional)", () => {
    expect(() =>
      sessionResponseSchema.parse({ user: validSessionUser }),
    ).toThrow();
  });
});

// The OAuth landing contract (16-02, D-01/D-05/D-06): the six-code closed set and
// the six user-approved copy strings are Phase 17's input contract — the screens
// render this map verbatim, so cardinality, membership, and byte-identity are
// pinned here and can never drift. Byte-identity is provable by IMPORT, not by
// re-typing: campus IS CAMPUS_GATE_COPY (the constant the campusEmail refine and
// both OTP AppErrors consume) and suspended IS the promoted BANNED_OTP_COPY
// (otp.service imports it back — one home, three doors).

// 16-02 RED-era typecheck aid (the 16-01 env-pin cast precedent): the landing
// contract exports do not exist on ./auth yet — the namespace cast keeps
// `tsc --noEmit` green while the pins fail at runtime on the missing exports.
const landing = auth as unknown as {
  BANNED_OTP_COPY?: string;
  OAUTH_LANDING_CODES?: unknown;
  OAUTH_LANDING_COPY?: Record<string, string | undefined>;
};

describe("OAUTH_LANDING_CODES — the closed six-code set (D-01)", () => {
  it("deep-equals exactly the six codes in D-01 order — no seventh code, no synonym", () => {
    expect(landing.OAUTH_LANDING_CODES).toHaveLength(6);
    expect(landing.OAUTH_LANDING_CODES).toEqual([
      "campus",
      "suspended",
      "declined",
      "state",
      "error",
      "unavailable",
    ]);
  });
});

describe("OAUTH_LANDING_COPY — the six-string map (D-05/D-06)", () => {
  it("reuses CAMPUS_GATE_COPY for campus by toBe identity — import, never re-type (D-05)", () => {
    expect(landing.OAUTH_LANDING_COPY?.campus).toBe(CAMPUS_GATE_COPY);
  });

  it("reuses the promoted BANNED_OTP_COPY for suspended by toBe identity", () => {
    expect(landing.OAUTH_LANDING_COPY?.suspended).toBe(landing.BANNED_OTP_COPY);
  });

  it("pins the four user-approved D-06 strings byte-identically (em-dashes and all)", () => {
    expect(landing.OAUTH_LANDING_COPY?.declined).toBe(
      "Google sign-in was cancelled — no worries. Continue with your institute email below, or try Google again.",
    );
    expect(landing.OAUTH_LANDING_COPY?.state).toBe(
      "That Google sign-in attempt expired. Try Google again, or continue with your institute email below.",
    );
    expect(landing.OAUTH_LANDING_COPY?.error).toBe(
      "Google sign-in hit a snag. Try again, or continue with your institute email below.",
    );
    expect(landing.OAUTH_LANDING_COPY?.unavailable).toBe(
      "Google sign-in isn't set up right now — continue with your institute email below.",
    );
  });

  it("pins the six-key shape: the map's keys match the closed set exactly", () => {
    expect(Object.keys(landing.OAUTH_LANDING_COPY ?? {})).toHaveLength(6);
    expect(Object.keys(landing.OAUTH_LANDING_COPY ?? {}).sort()).toEqual(
      [
        "campus",
        "suspended",
        "declined",
        "state",
        "error",
        "unavailable",
      ].sort(),
    );
  });
});
