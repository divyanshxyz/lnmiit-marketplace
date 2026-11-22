import { Dialog } from "@base-ui/react/dialog";
import { Loader2 } from "lucide-react";
import { Button } from "@/button";

// Shared destructive confirmation for deleting a listing (UI-SPEC Copywriting
// Contract, binding copy): title "Delete this listing?", body
// "“{title}” will be removed from the marketplace. This can't be undone.",
// confirm "Delete listing" (busy "Deleting…"), cancel "Keep listing" (outline).
// Raw @base-ui/react/dialog composition copied from the Phase 2 ProfileScreen /
// S4 discard-draft precedent (bg-card popup, max-w-sm, rounded-xl, p-6,
// ring-1 ring-foreground/10). Used by BOTH the detail page's owner actions and
// the my-listings owner rows. The quoted title wraps (break-words) — a 40-char
// title must never overflow the dialog (UI-SPEC E5 backstop).

const DELETE_DIALOG_TITLE = "Delete this listing?";

export function ConfirmDeleteDialog({
  open,
  onOpenChange,
  listingTitle,
  busy,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listingTitle: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next); // no dismiss mid-delete
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-black/50 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 flex w-full max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-card p-6 text-card-foreground ring-1 ring-foreground/10 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out data-closed:slide-out-to-bottom-2">
          <Dialog.Title className="font-heading text-xl font-semibold">
            {DELETE_DIALOG_TITLE}
          </Dialog.Title>
          <Dialog.Description className="text-sm break-words text-muted-foreground">
            &ldquo;{listingTitle}&rdquo; will be removed from the marketplace.
            This can&apos;t be undone.
          </Dialog.Description>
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
              {busy ? "Deleting…" : "Delete listing"}
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
