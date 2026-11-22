import { Dialog } from "@base-ui/react/dialog";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/alert";
import { Button } from "@/button";

// Shared irreversible-action confirmations for the moderation surfaces
// (06-UI-SPEC S-admin confirm dialogs + S-admin direct action, binding copy):
// the Take-down and Ban dialogs copy the ConfirmDeleteDialog composition
// VERBATIM (raw @base-ui/react/dialog, bg-card popup, max-w-sm, rounded-xl,
// p-6, ring-1 ring-foreground/10, dismiss ignored while busy, break-words on
// the interpolated {title}/{name}, destructive confirm + outline cancel) with
// the exact UI-SPEC copy blocks. ONE composition shared by the /admin queue
// rows AND the listing-detail Take-down block (D-03 — one takedown UX for
// both paths; no duplication).
//
// Failures mount the destructive alert INSIDE the dialog (the server message
// verbatim via parseApiError from adminApi, the fixed network fallback when
// none — supplied by the consuming surface) and the dialog stays open — retry
// stays one click away.

export function TakeDownConfirmDialog({
  open,
  onOpenChange,
  listingTitle,
  busy,
  error,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listingTitle: string;
  busy: boolean;
  /** The in-dialog failure slot — server message verbatim or null. */
  error: string | null;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next); // no dismiss mid-takedown
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-black/50 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 flex w-full max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-card p-6 text-card-foreground ring-1 ring-foreground/10 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out data-closed:slide-out-to-bottom-2">
          <Dialog.Title className="font-heading text-xl font-semibold">
            Take down this listing?
          </Dialog.Title>
          <Dialog.Description className="text-sm break-words text-muted-foreground">
            &ldquo;{listingTitle}&rdquo; will be removed from the marketplace.
            The seller will be notified by email and their open chats will see a
            moderator note. This can&apos;t be undone.
          </Dialog.Description>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end gap-2">
            <Dialog.Close render={<Button variant="outline" disabled={busy} />}>
              Keep listing
            </Dialog.Close>
            <Button
              variant="destructive"
              onClick={onConfirm}
              disabled={busy}
              aria-busy={busy || undefined}
            >
              {busy && <Loader2 aria-hidden="true" className="animate-spin" />}
              {busy ? "Taking down…" : "Take down listing"}
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function BanConfirmDialog({
  open,
  onOpenChange,
  userName,
  busy,
  error,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The banned party's display name — the queue wire carries no seller name
   * for LISTING rows, so {name} rides the truncating "Student" fallback there
   * (UI-SPEC E6 long-text resolution). */
  userName: string;
  busy: boolean;
  /** The in-dialog failure slot — server message verbatim or null. */
  error: string | null;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next); // no dismiss mid-ban
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-black/50 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 flex w-full max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-card p-6 text-card-foreground ring-1 ring-foreground/10 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out data-closed:slide-out-to-bottom-2">
          <Dialog.Title className="font-heading text-xl font-semibold">
            Ban {userName}?
          </Dialog.Title>
          <Dialog.Description className="text-sm break-words text-muted-foreground">
            {userName} will be signed out everywhere immediately and won&apos;t
            be able to sign in again. Their listings stay live — take down any
            that break the rules separately. This can&apos;t be undone.
          </Dialog.Description>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end gap-2">
            <Dialog.Close render={<Button variant="outline" disabled={busy} />}>
              Keep user
            </Dialog.Close>
            <Button
              variant="destructive"
              onClick={onConfirm}
              disabled={busy}
              aria-busy={busy || undefined}
            >
              {busy && <Loader2 aria-hidden="true" className="animate-spin" />}
              {busy ? "Banning…" : "Ban user"}
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
