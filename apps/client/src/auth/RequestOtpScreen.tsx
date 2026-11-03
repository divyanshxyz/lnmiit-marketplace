import { zodResolver } from "@hookform/resolvers/zod";
import { requestOtpResponseSchema, requestOtpSchema } from "@lnm/shared";
import { Loader2 } from "lucide-react";
import { useState } from "react";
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
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";

// Copywriting Contract rows — binding copy, defined once, rendered verbatim.
const CAMPUS_DOMAIN = "@lnmiit.ac.in";
const CAMPUS_EMAIL_COPY =
  "Use your @lnmiit.ac.in email — the marketplace is campus-only.";
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";

// The shared contract's exact shape, re-declared with the UI-SPEC's binding inline
// copy so the non-campus rejection renders the contract row (not the schema's wire
// message). The server re-checks the domain at its own edge regardless.
const requestOtpFormSchema = requestOtpSchema.extend({
  email: zod.email().refine((e) => e.endsWith(CAMPUS_DOMAIN), {
    message: CAMPUS_EMAIL_COPY,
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

// Copywriting Contract rows for the recovery paths (Task 3 behaviors).
const SESSION_ENDED_COPY =
  "Your session ended. Sign in again with your @lnmiit.ac.in email.";
const SIGNED_OUT_EVERYWHERE_COPY = "You have been signed out on all devices.";

// E2 (UI-SPEC): centered Card max-w-sm, campus email Field, "Send code" CTA.
// The success response's non-enumerable copy rides router state into the OTP screen.
export function RequestOtpScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const routerState = (location.state ?? {}) as RouterState;
  const [formError, setFormError] = useState<string | null>(null);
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
    <main className="bg-background text-foreground flex min-h-screen items-center justify-center p-6">
      <Card className="max-w-sm p-6">
        <CardHeader>
          <CardTitle className="font-heading text-2xl font-semibold">
            Sign in to LNMIIT Marketplace
          </CardTitle>
          <CardDescription>
            Use your campus email — we&apos;ll send a 6-digit code.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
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
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="animate-spin" />}
              {isSubmitting ? "Sending…" : "Send code"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
