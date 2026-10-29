import { zodResolver } from "@hookform/resolvers/zod";
import { profileUpdateSchema, type ProfileUpdate } from "@lnm/shared";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { useNavigate } from "react-router-dom";
import { z } from "zod";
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
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { useSession } from "../stores/session";

// Copywriting Contract rows (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";

// A8: batch is the ENTRY year; the display format is {entry}–{entry+4 last two digits}.
function batchLabel(entry: number): string {
  return `${entry}–${String(entry + 4).slice(-2)}`;
}

const HOSTELS = profileUpdateSchema.shape.hostel.options;
const BATCH_YEARS = [2023, 2024, 2025, 2026] as const;
const BATCH_ITEMS = Object.fromEntries(
  BATCH_YEARS.map((y) => [String(y), batchLabel(y)]),
) as Record<string, string>;

// The Select works in strings; the shared contract re-asserts the exact wire shape
// (enum hostel, number batch) in onSubmit. The option VALUES are DERIVED from the
// shared contract (shape.hostel.options) — the contract stays the sole owner (A8).
const profileFormSchema = z.object({
  displayName: profileUpdateSchema.shape.displayName,
  hostel: z.string().min(1, "Select your hostel"),
  batch: z.string().min(1, "Select your batch"),
});

type ProfileForm = z.infer<typeof profileFormSchema>;

// E4 (UI-SPEC, D-04 complete-at-signup): one screen — display name, hostel Select,
// batch Select rendering the shared contract's cohort range — CTA "Save & continue".
// The PUT /users/me happy path activates when the Task 2 endpoint lands; until then
// the Alert renders the parsed contract error (404/422 body). No client change needed.
export function CompleteProfileScreen() {
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ProfileForm>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: { displayName: "", hostel: "", batch: "" },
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
      navigate("/", { replace: true });
    } catch {
      setFormError(NETWORK_ERROR_COPY);
    }
  });

  return (
    <main className="bg-background text-foreground flex min-h-screen items-center justify-center p-6">
      <Card className="max-w-sm p-6">
        <CardHeader>
          <CardTitle className="font-heading text-2xl font-semibold">
            Set up your profile
          </CardTitle>
          <CardDescription>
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
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="animate-spin" />}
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
