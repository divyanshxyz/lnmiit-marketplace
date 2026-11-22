import { zodResolver } from "@hookform/resolvers/zod";
import {
  CAMPUS_HINT_COPY,
  OAUTH_LANDING_CODES,
  OAUTH_LANDING_COPY,
  SESSION_ENDED_COPY,
  type OauthLandingCode,
  isCampusEmail,
  requestOtpResponseSchema,
  requestOtpSchema,
} from "@lnm/shared";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { z as zod } from "zod";
import { useLocation, useNavigate } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Button } from "@/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/card";
import { Field, FieldError, FieldLabel } from "@/field";
import { Input } from "@/input";
import { Separator } from "@/separator";
import { AuthGateIllustration } from "../components/illustrations/AuthGateIllustration";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { GoogleSignInButton } from "./GoogleSignInButton";

// Copywriting Contract row (client networking) — binding copy, rendered verbatim.
// The gate rows (D-05 hint, D-06 session) are user-approved VERBATIM constants in
// @lnm/shared — imported above, never re-typed here (15-02 copy migration).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";

// The shared contract's exact shape, re-declared with the UI-SPEC's binding inline
// copy so the non-campus rejection renders the contract row (not the schema's wire
// message). The server re-checks the domain at its own edge regardless.
const requestOtpFormSchema = requestOtpSchema.extend({
  email: zod.email().refine(isCampusEmail, {
    message: CAMPUS_HINT_COPY,
  }),
});

type RequestOtpForm = z.infer<typeof requestOtpFormSchema>;

interface RouterState {
  email?: string;
  sessionEnded?: boolean;
  signedOutEverywhere?: boolean;
  /** WR-01 (05-09): the RequireAuth-carried return path (S9/D-15) — forwarded
   * OPAQUELY to /auth/verify; the consuming handlers own the isSafeReturnPath
   * validation (T-05-10). Never honored on this screen. */
  from?: unknown;
}

// Recovery-path copy row (Task 3 behaviors) — D-06's session row lives in @lnm/shared.
const SIGNED_OUT_EVERYWHERE_COPY = "You have been signed out on all devices.";

// E2 (UI-SPEC): centered Card max-w-sm, campus email Field, "Send code" CTA.
// The success response's non-enumerable copy rides router state into the OTP screen.
export function RequestOtpScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const routerState = (location.state ?? {}) as RouterState;
  const [formError, setFormError] = useState<string | null>(null);
  // The ?oauth= landing code (AUTH-12, 17-01 D-03/D-04/D-05): read ONCE per
  // mount from window.location.search against the CLOSED shared enum
  // (unknown/invalid values leave this null — fail quiet, never render raw
  // query values). The read is a lazy useState initializer — one URL capture
  // at mount, banner on first paint, and a REMOUNT re-reads whatever URL the
  // strip has already cleaned, so a second run finds no param and renders no
  // banner: the WR-02 resurrection lesson is structurally impossible, not
  // just tested. (The direct setState-in-effect shape the plan sketched is
  // banned by the react-hooks/set-state-in-effect gate; the initializer is
  // its behavior-identical, one-render-earlier form.) The strip below is the
  // mount effect's ONLY job — it NEVER rides navigate(), whose re-render
  // would re-read the URL (Pitfall 4). No dismiss control (D-05) — the
  // banner lives in state for the screen's lifetime; navigation away removes
  // it by construction.
  const [landing] = useState<OauthLandingCode | null>(() => {
    const raw = new URLSearchParams(window.location.search).get("oauth");
    return OAUTH_LANDING_CODES.find((c) => c === raw) ?? null;
  });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("oauth")) {
      params.delete("oauth");
      const qs = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${qs ? `?${qs}` : ""}`,
      );
    }
  }, []);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RequestOtpForm>({
    resolver: zodResolver(requestOtpFormSchema),
    mode: "onTouched",
    defaultValues: { email: routerState.email ?? "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const res = await apiFetch("/api/auth/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      if (!res.ok) {
        setFormError(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
        return;
      }
      const body = requestOtpResponseSchema.parse(await res.json());
      // Hop 1 of the S9 chain (WR-01 closure, 05-09): `from` rides the verify
      // hop so the deep-link return survives past this screen. Opaque
      // passthrough — validation stays at the consumers (T-05-10 fail-closed).
      navigate("/auth/verify", {
        state: {
          email: values.email,
          message: body.message,
          from: routerState.from,
        },
      });
    } catch {
      setFormError(NETWORK_ERROR_COPY);
    }
  });

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <Card className="max-w-sm p-6">
        <CardHeader>
          {/* STATES-05 illustration 2 of 3 (19-04): the campus-tag decoration
              above the byte-locked title — aria-hidden, adds no words, and
              carries its own mb-4 h-24 w-auto classes (the mount site adds
              nothing). The Google door below stays the first INTERACTIVE
              element; every auth copy string is untouched. */}
          <AuthGateIllustration />
          <CardTitle className="font-heading text-[28px] leading-[1.2] font-semibold">
            Sign in to LNMIIT Marketplace
          </CardTitle>
          <CardDescription className="text-base">
            Use your campus email — we&apos;ll send a 6-digit code.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {/* The ?oauth= landing banner (AUTH-12, D-03): ONE neutral Alert —
              no variant (the destructive formError Alert below stays reserved
              for form/network errors), no icon, no dismiss (D-05). Copy is
              the user-approved shared map rendered VERBATIM — imported, never
              re-typed (15-02 hygiene). */}
          {landing && (
            <Alert>
              <AlertDescription>{OAUTH_LANDING_COPY[landing]}</AlertDescription>
            </Alert>
          )}
          {routerState.sessionEnded && (
            <Alert>
              <AlertDescription>{SESSION_ENDED_COPY}</AlertDescription>
            </Alert>
          )}
          {routerState.signedOutEverywhere && (
            <Alert>
              <AlertDescription>{SIGNED_OUT_EVERYWHERE_COPY}</AlertDescription>
            </Alert>
          )}
          {formError && (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
          {/* The Google door (AUTH-06 client leg, 17-01): the first INTERACTIVE
              element above the divider — Google's "at least as prominently
              displayed as other sign-in options" rule. The click navigates
              full-page to /api/auth/google/start (never apiFetch). */}
          <GoogleSignInButton from={routerState.from} />
          {/* The "or" divider (D-06) — the FieldSeparator idiom
              (field.tsx:144) with ONE deviation: the chip is bg-card, matching
              the Card surface (a bg-background chip would smudge on paper
              white / the raised panel). Inside the gap-4 stack the inherited
              -my-2 compresses the surrounding gaps to 8px. */}
          <div data-slot="auth-divider" className="relative -my-2 h-5">
            <Separator className="absolute inset-0 top-1/2" />
            <span className="relative mx-auto block w-fit bg-card px-2 text-sm text-muted-foreground">
              or
            </span>
          </div>
          <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
            <Field data-invalid={errors.email ? true : undefined}>
              <FieldLabel htmlFor="email">Campus email</FieldLabel>
              <Input
                id="email"
                type="email"
                inputMode="email"
                placeholder="you@lnmiit.ac.in"
                aria-invalid={errors.email ? true : undefined}
                {...register("email")}
              />
              <FieldError errors={[errors.email]} />
            </Field>
            <Button
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting || undefined}
            >
              {isSubmitting && (
                <Loader2 aria-hidden="true" className="animate-spin" />
              )}
              {isSubmitting ? "Sending…" : "Send code"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
