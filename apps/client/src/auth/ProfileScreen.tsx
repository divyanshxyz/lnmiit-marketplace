import { zodResolver } from "@hookform/resolvers/zod";
import { Dialog } from "@base-ui/react/dialog";
import { BadgeCheck, Loader2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Badge } from "@/badge";
import { Button } from "@/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/card";
import { Separator } from "@/separator";
import { ProfileFormFields } from "./CompleteProfileScreen";
import { batchLabel } from "../lib/batchLabel";
import { profileFormSchema, type ProfileForm } from "../lib/profileForm";
import { apiFetch, SessionEndedError } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { useSession } from "../stores/session";

// Copywriting Contract rows (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const CONFIRM_TITLE = "Log out everywhere?";
const CONFIRM_BODY =
  "This signs you out on every device. You'll need to request a new email code to sign in again.";

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.charAt(0) ?? "";
  const second = parts.length > 1 ? (parts[1]?.charAt(0) ?? "") : "";
  return (first + second).toUpperCase();
}

// E5 (UI-SPEC): read-only profile card — initials avatar, display name (Heading),
// badge row in fixed order (Verified w/ glow, hostel, batch as "2023–27"; 0-field
// badges omitted entirely, 1+ wrap left-aligned with 8px gaps via flex-wrap) —
// swapping in place to the edit form, with the D-03 log-out-everywhere affordance
// (confirm dialog) at the bottom after a Separator.
export function ProfileScreen() {
  const navigate = useNavigate();
  const user = useSession((s) => s.user);
  const [editing, setEditing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<ProfileForm>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: {
      displayName: user?.displayName ?? "",
      hostel: user?.hostel ?? "",
      batch: user?.batch != null ? String(user.batch) : "",
    },
  });

  if (!user) return null; // unreachable behind RequireAuth's authenticated gate

  const onSave = handleSubmit(async (values) => {
    setError(null);
    setSaving(true);
    try {
      const res = await apiFetch("/api/users/me", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: values.displayName,
          hostel: values.hostel,
          batch: Number(values.batch),
        }),
      });
      if (!res.ok) {
        setError(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
        return;
      }
      useSession.getState().setSession(await res.json());
      setEditing(false);
    } catch (err) {
      if (err instanceof SessionEndedError) {
        navigate("/auth", { state: { sessionEnded: true }, replace: true });
        return;
      }
      setError(NETWORK_ERROR_COPY);
    } finally {
      setSaving(false);
    }
  });

  async function logoutEverywhere() {
    setSigningOut(true);
    setError(null);
    try {
      await apiFetch("/api/auth/logout-all", { method: "POST" });
      useSession.getState().setAnonymous();
      navigate("/auth", {
        state: { signedOutEverywhere: true },
        replace: true,
      });
    } catch (err) {
      if (err instanceof SessionEndedError) {
        navigate("/auth", { state: { sessionEnded: true }, replace: true });
        return;
      }
      setError(NETWORK_ERROR_COPY);
    } finally {
      setSigningOut(false);
    }
  }

  if (editing) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
        <Card className="max-w-sm p-6">
          <CardHeader>
            <CardTitle className="font-heading text-[28px] leading-[1.2] font-semibold">
              Edit your profile
            </CardTitle>
            <CardDescription className="text-base">
              Update how you appear to other students.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <form onSubmit={onSave} className="flex flex-col gap-4" noValidate>
              <ProfileFormFields
                register={register}
                control={control}
                errors={errors}
              />
              <div className="flex items-center gap-2">
                <Button
                  type="submit"
                  disabled={saving}
                  aria-busy={saving || undefined}
                >
                  {saving && (
                    <Loader2 aria-hidden="true" className="animate-spin" />
                  )}
                  {saving ? "Saving…" : "Save changes"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditing(false)}
                >
                  Discard changes
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <Card className="max-w-sm p-6">
        <CardHeader>
          <CardTitle className="font-heading text-[28px] leading-[1.2] font-semibold">
            Your profile
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="flex items-center gap-4">
            <div
              aria-hidden
              className="flex size-12 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground"
            >
              {initialsOf(user.displayName ?? user.email)}
            </div>
            <h2
              className="min-w-0 truncate font-heading text-xl font-semibold"
              title={user.displayName ?? user.email}
            >
              {user.displayName ?? user.email}
            </h2>
          </div>
          {/* Fixed order: Verified, hostel, batch — nulls omitted entirely. */}
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="stamp" className="text-primary badge-verified-glow">
              <BadgeCheck />
              Verified
            </Badge>
            {user.hostel && <Badge variant="outline">{user.hostel}</Badge>}
            {user.batch != null && (
              <Badge variant="outline">{batchLabel(user.batch)}</Badge>
            )}
          </div>
          <Button variant="outline" onClick={() => setEditing(true)}>
            Edit profile
          </Button>
          <Separator />
          <Button
            variant="destructive"
            onClick={() => setConfirmOpen(true)}
            disabled={signingOut}
          >
            {signingOut && (
              <Loader2 aria-hidden="true" className="animate-spin" />
            )}
            Log out everywhere
          </Button>
        </CardContent>
      </Card>
      <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 bg-black/50 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 flex w-full max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-card p-6 text-card-foreground ring-1 ring-foreground/10 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out data-closed:slide-out-to-bottom-2">
            <Dialog.Title className="font-heading text-xl font-semibold">
              {CONFIRM_TITLE}
            </Dialog.Title>
            <Dialog.Description className="text-sm text-muted-foreground">
              {CONFIRM_BODY}
            </Dialog.Description>
            <div className="flex justify-end gap-2">
              <Dialog.Close render={<Button variant="outline" />}>
                Stay signed in
              </Dialog.Close>
              <Button
                variant="destructive"
                onClick={logoutEverywhere}
                disabled={signingOut}
                aria-busy={signingOut || undefined}
              >
                {signingOut && (
                  <Loader2 aria-hidden="true" className="animate-spin" />
                )}
                Log out everywhere
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </main>
  );
}
