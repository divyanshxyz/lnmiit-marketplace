import { zodResolver } from "@hookform/resolvers/zod";
import {
  BATCH_MAX_ENTRY_YEAR,
  BATCH_MIN_ENTRY_YEAR,
  isSafeReturnPath,
  profileUpdateSchema,
  type ProfileUpdate,
} from "@lnm/shared";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import {
  Controller,
  useForm,
  type Control,
  type FieldErrors,
  type UseFormRegister,
} from "react-hook-form";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/select";
import { batchLabel } from "../lib/batchLabel";
import {
  profileFormSchema as profileForm,
  type ProfileForm,
} from "../lib/profileForm";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { useSession } from "../stores/session";

// Copywriting Contract rows (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";

// The form contract lives in lib/profileForm.ts — shared with the edit form.
const profileFormSchema = profileForm;

const HOSTELS = profileUpdateSchema.shape.hostel.options;
// Option VALUES derive from the shared batch contract (A8 precedent — the HOSTELS
// derivation one line above is the same discipline): the shared pins stay the sole
// year owners (D-10), so the annual bump never touches this file.
const BATCH_YEARS = Array.from(
  { length: BATCH_MAX_ENTRY_YEAR - BATCH_MIN_ENTRY_YEAR + 1 },
  (_, i) => BATCH_MIN_ENTRY_YEAR + i,
);
const BATCH_ITEMS = Object.fromEntries(
  BATCH_YEARS.map((y) => [String(y), batchLabel(y)]),
) as Record<string, string>;

// The shared display-name/hostel/batch field set — used by the completion screen
// (D-04) and the profile edit form (Task 3), so both render identical controls.
export function ProfileFormFields({
  register,
  control,
  errors,
}: {
  register: UseFormRegister<ProfileForm>;
  control: Control<ProfileForm>;
  errors: FieldErrors<ProfileForm>;
}) {
  return (
    <>
      <Field data-invalid={errors.displayName ? true : undefined}>
        <FieldLabel htmlFor="displayName">Display name</FieldLabel>
        <Input
          id="displayName"
          placeholder="Your name"
          aria-invalid={errors.displayName ? true : undefined}
          {...register("displayName")}
        />
        <FieldError errors={[errors.displayName]} />
      </Field>
      <Controller
        control={control}
        name="hostel"
        render={({ field }) => (
          <Field data-invalid={errors.hostel ? true : undefined}>
            <FieldLabel>Hostel</FieldLabel>
            <Select
              items={{
                BH1: "BH1",
                BH2: "BH2",
                BH3: "BH3",
                BH4: "BH4",
                GH: "GH",
              }}
              value={field.value || null}
              onValueChange={(v) => field.onChange(v ?? "")}
            >
              <SelectTrigger
                className="w-full"
                aria-invalid={errors.hostel ? true : undefined}
              >
                <SelectValue placeholder="Select your hostel" />
              </SelectTrigger>
              <SelectContent>
                {HOSTELS.map((h) => (
                  <SelectItem key={h} value={h}>
                    {h}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError errors={[errors.hostel]} />
          </Field>
        )}
      />
      <Controller
        control={control}
        name="batch"
        render={({ field }) => (
          <Field data-invalid={errors.batch ? true : undefined}>
            <FieldLabel>Batch</FieldLabel>
            <Select
              items={BATCH_ITEMS}
              value={field.value || null}
              onValueChange={(v) => field.onChange(v ?? "")}
            >
              <SelectTrigger
                className="w-full"
                aria-invalid={errors.batch ? true : undefined}
              >
                <SelectValue placeholder="Select your batch" />
              </SelectTrigger>
              <SelectContent>
                {BATCH_YEARS.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {batchLabel(y)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError errors={[errors.batch]} />
          </Field>
        )}
      />
    </>
  );
}

// E4 (UI-SPEC, D-04 complete-at-signup): one screen — display name, hostel Select,
// batch Select rendering the shared contract's cohort range — CTA "Save & continue".
export function CompleteProfileScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  // S9 (05-04): the return path RequireAuth may have carried into the auth
  // flow as router state; the OAuth callback's 302 additionally lands the
  // ?from= query carrier here (17-02, AUTH-13 — the only carrier across the
  // full-page-load boundary). Both ride the ONE shared hardened validator
  // (T-16-07 double-consumer discipline): state.from keeps precedence, the
  // query param is the OAuth hop's carrier, and every unsafe form fails
  // closed. The raw query value is never rendered — only navigated-to after
  // validation (T-17-07).
  const state = (location.state ?? {}) as { from?: unknown };
  const searchFrom = new URLSearchParams(location.search).get("from");
  const from = isSafeReturnPath(state.from)
    ? state.from
    : isSafeReturnPath(searchFrom)
      ? searchFrom
      : null;
  // AUTH-09 (17-02, D-08): the display-name field defaults from the session
  // user's stored Google claim — nullable-aware (blank when null) and fully
  // editable via plain RHF defaultValues. The needs-profile status only
  // exists after /api/auth/me resolved, so the user object is present at
  // mount (stores/session.ts state machine). Hostel/batch defaults stay ""
  // (the server stores them null on the Google create); no new endpoint, no
  // wire change — the shared profileFormSchema rules apply unchanged.
  const sessionUser = useSession((s) => s.user);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ProfileForm>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: {
      displayName: sessionUser?.displayName ?? "",
      hostel: "",
      batch: "",
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const payload = profileUpdateSchema.safeParse({
      displayName: values.displayName,
      hostel: values.hostel,
      batch: Number(values.batch),
    });
    if (!payload.success) {
      setFormError(payload.error.issues[0]?.message ?? null);
      return;
    }
    try {
      const res = await apiFetch("/api/users/me", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload.data),
      });
      if (!res.ok) {
        setFormError(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
        return;
      }
      useSession.getState().setSession(await res.json());
      // S9 (05-04): return to the validated same-origin from when present —
      // router state first, then the OAuth 302's ?from= query carrier
      // (17-02, AUTH-13). Every existing flow (no surface sets either) keeps
      // today's "/" target byte-identically.
      navigate(from ?? "/", { replace: true });
    } catch {
      setFormError(NETWORK_ERROR_COPY);
    }
  });

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <Card className="max-w-sm p-6">
        <CardHeader>
          <CardTitle className="font-heading text-[28px] leading-[1.2] font-semibold">
            Set up your profile
          </CardTitle>
          <CardDescription className="text-base">
            How you&apos;ll appear to other students on the marketplace.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {formError && (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
          <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
            <ProfileFormFields
              register={register}
              control={control}
              errors={errors}
            />
            <Button
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting || undefined}
            >
              {isSubmitting && (
                <Loader2 aria-hidden="true" className="animate-spin" />
              )}
              {isSubmitting ? "Saving…" : "Save & continue"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

// Re-export for consumers that need the wire type alongside the form.
export type { ProfileUpdate };
