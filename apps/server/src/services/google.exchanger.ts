import { OAuth2Client } from "google-auth-library";
import type { z } from "zod";
import { env, envSchema } from "../config/env";

// Google exchange seam (16-03, research Pattern 3): the ONE network boundary of the
// OAuth door. The port is deliberately narrow — `exchange(code)` returns ONLY the four
// signed ID-token claims the flow consumes; the Credentials/tokens object never leaves
// this module (AUTH-10: no Google token material is persisted or logged — outcomes
// only, and never the exchange response). resolveGoogleExchanger mirrors resolveMailer's
// factory shape (mailer.ts precedent), so tests vi.mock THIS module and inject claim
// fixtures — structurally zero requests to accounts.google.com in CI (Pitfall 7):
// never mock global fetch, never fake JWKS.
//
// Email canonicalization is the CALLER's job (google.auth.service lowercases once at
// the claims gate — the one lowercase point every email-keyed statement shares), so
// the payload passes through verbatim here and every consumer sees the same
// convention regardless of whether claims came from the real adapter or a stub.

type Env = z.infer<typeof envSchema>;

/** The four ID-token claims the OAuth flow consumes — nothing else crosses the seam. */
export type GoogleClaims = {
  sub: string;
  email: string;
  emailVerified: boolean;
  displayName: string | null;
};

export interface GoogleExchanger {
  exchange(code: string): Promise<GoogleClaims>;
}

/**
 * The consent URL (D-04): scope exactly the openid + userinfo.email + userinfo.profile
 * trio, state = the single-use nonce, prompt=select_account (account chooser on every
 * sign-in — shared-lab-machine safety). NO access_type — the online default means
 * Google issues NO refresh token to this app (AUTH-10 identity-only flow); NO hd —
 * the gate never keys on it (D-04) and a single-domain hint cannot express
 * *.lnmiit.ac.in branch accounts.
 */
export function buildConsentUrl(nonce: string): string {
  const client = new OAuth2Client(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    env.GOOGLE_REDIRECT_URI,
  );
  return client.generateAuthUrl({
    scope: [
      "openid",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/userinfo.profile",
    ],
    state: nonce,
    prompt: "select_account",
  });
}

/**
 * The real adapter (resolveMailer factory shape): getToken → verifyIdToken (the
 * library owns the only hard part — signing-cert fetch/cache, JWS signature, iss
 * dual-variant, aud, exp) → claim extraction. The redirect_uri comes from the SAME
 * env value the consent URL used (Pitfall 6: authorize and exchange must byte-match).
 */
export function resolveGoogleExchanger(env: Env): GoogleExchanger {
  return {
    async exchange(code: string): Promise<GoogleClaims> {
      const client = new OAuth2Client(
        env.GOOGLE_CLIENT_ID,
        env.GOOGLE_CLIENT_SECRET,
        env.GOOGLE_REDIRECT_URI,
      );
      const { tokens } = await client.getToken(code);
      if (!tokens.id_token) {
        throw new Error("google exchange: token response carried no id_token");
      }
      const ticket = await client.verifyIdToken({
        idToken: tokens.id_token,
        audience: env.GOOGLE_CLIENT_ID,
      });
      const payload = ticket.getPayload();
      if (!payload) {
        throw new Error(
          "google exchange: ID token verified to an empty payload",
        );
      }
      // Outcomes-only logging (research Pattern 4): sub/email — never token material.
      console.log(
        "[google] id_token verified (sub=%s email=%s)",
        payload.sub,
        payload.email ?? "<absent>",
      );
      return {
        sub: payload.sub,
        email: payload.email ?? "",
        // Literal normalization at the boundary: the payload's OPTIONAL verification
        // field becomes a strict boolean where absent === false — the claims gate's
        // `emailVerified !== true` then fails BOTH the false and the absent shapes
        // closed (Pitfall 3's takeover class).
        emailVerified: payload.email_verified === true,
        displayName: payload.name ?? null,
      };
    },
  };
}
