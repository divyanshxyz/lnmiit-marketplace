import { isSafeReturnPath, verifyOtpSchema } from "@lnm/shared";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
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
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from "@/input-otp";
import { Separator } from "@/separator";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { useSession } from "../stores/session";

// Copywriting Contract rows (binding).
const WRONG_OTP_COPY =
  "That code doesn't match. Check the latest email and try again.";
const RATE_LIMITED_COPY =
  "Too many attempts. Wait a few minutes and try again.";
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";

const RESEND_SECONDS = 60;

interface RouterState {
  email?: string;
  message?: string;
  /** S9 (05-04): the RequireAuth-carried return path — honored only after the
   * isSafeReturnPath validation (T-05-10); every existing flow leaves it unset. */
  from?: unknown;
}

function formatCountdown(seconds: number): string {
  return `0:${String(seconds).padStart(2, "0")}`;
}

// E3 (UI-SPEC): 6-slot InputOTP, EXPLICIT "Verify & continue" — no auto-submit
// (a stray paste must not burn a verification attempt); live 60s resend countdown;
// "Change email" link with the email preserved in router state.
export function VerifyOtpScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state ?? {}) as RouterState;
  const email = state.email;
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [sentMessage, setSentMessage] = useState(state.message ?? null);
  const [resendIn, setResendIn] = useState(RESEND_SECONDS);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    timerRef.current = setInterval(() => {
      setResendIn((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  if (!email) {
    // Preserved-state rule: no email in flight -> back to the request screen.
    return <Navigate to="/auth" replace />;
  }

  async function verify() {
    setError(null);
    const parsed = verifyOtpSchema.safeParse({ email, code });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? WRONG_OTP_COPY);
      return;
    }
    setVerifying(true);
    try {
      const res = await apiFetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      if (!res.ok) {
        const api = parseApiError(res.status, await res.text());
        if (api?.code === "INVALID_OTP") {
          setError(WRONG_OTP_COPY);
        } else if (api?.code === "RATE_LIMITED") {
          setError(RATE_LIMITED_COPY);
        } else {
          setError(api?.message ?? NETWORK_ERROR_COPY);
        }
        return;
      }
      useSession.getState().setSession(await res.json());
      const status = useSession.getState().status;
      // S9 (05-04, D-15 payoff) + WR-01 closure (05-09): the return path now
      // survives BOTH hops of the real chain (request → verify → profile) —
      // RequireAuth carries it, RequestOtpScreen forwards it here, and this
      // screen forwards the validated value to /auth/profile on the
      // needs-profile branch so CompleteProfileScreen's validated consumer
      // receives it. Validation stays at every consuming handler (T-05-10
      // fail-closed): absolute URLs, protocol-relative forms, and non-strings
      // fall back to today's hardcoded targets byte-identically; every
      // from-less flow still navigates with NO state.
      const from = isSafeReturnPath(state.from) ? state.from : null;
      navigate(status === "authenticated" ? (from ?? "/") : "/auth/profile", {
        replace: true,
        state: from ? { from } : undefined,
      });
    } catch {
      setError(NETWORK_ERROR_COPY);
    } finally {
      setVerifying(false);
    }
  }

  async function resend() {
    setResending(true);
    setError(null);
    try {
      const res = await apiFetch("/api/auth/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.ok) {
        const body = (await res.json()) as { message?: string };
        setSentMessage(body.message ?? sentMessage);
      }
      setCode("");
      setResendIn(RESEND_SECONDS);
    } catch {
      setError(NETWORK_ERROR_COPY);
    } finally {
      setResending(false);
    }
  }

  const resendDisabled = resendIn > 0 || resending;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <Card className="max-w-sm p-6">
        <CardHeader>
          <CardTitle className="font-heading text-[28px] leading-[1.2] font-semibold">
            Verify your email
          </CardTitle>
          <CardDescription className="text-base">
            Enter the 6-digit code we sent to {email}.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {sentMessage && (
            <Alert>
              <AlertDescription>{sentMessage}</AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Field>
            <FieldLabel htmlFor="otp">6-digit code</FieldLabel>
            <InputOTP
              id="otp"
              maxLength={6}
              value={code}
              onChange={setCode}
              aria-invalid={error ? true : undefined}
            >
              <InputOTPGroup>
                <InputOTPSlot index={0} />
                <InputOTPSlot index={1} />
                <InputOTPSlot index={2} />
              </InputOTPGroup>
              <InputOTPSeparator />
              <InputOTPGroup>
                <InputOTPSlot index={3} />
                <InputOTPSlot index={4} />
                <InputOTPSlot index={5} />
              </InputOTPGroup>
            </InputOTP>
            <FieldError errors={error ? [{ message: error }] : []} />
          </Field>
          <Button
            onClick={verify}
            disabled={verifying}
            aria-busy={verifying || undefined}
          >
            {verifying && (
              <Loader2 aria-hidden="true" className="animate-spin" />
            )}
            {verifying ? "Verifying…" : "Verify & continue"}
          </Button>
          <Separator />
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="outline"
              onClick={resend}
              disabled={resendDisabled}
              aria-busy={resending || undefined}
            >
              {resendIn > 0
                ? `Resend code in ${formatCountdown(resendIn)}`
                : "Resend code"}
            </Button>
            <Link
              to="/auth"
              state={{ email }}
              className="text-sm text-foreground underline underline-offset-4"
            >
              Change email
            </Link>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
