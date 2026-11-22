import { Dialog } from "@base-ui/react/dialog";
import { Loader2 } from "lucide-react";
import { Button } from "@/button";
import { formatPrice } from "../lib/priceFormat";

// The accept confirmation (D-01/D-02, E9 — the phase's ONLY confirmation
// dialog): acceptance runs the AVAILABLE→RESERVED transition AND auto-declines
// the other buyers' pending offers in one atomic transaction — the one tap
// whose effect on others is not undone by tapping again. Decline and Counter
// take NO confirmation (recoverable negotiation moves). Raw
// @base-ui/react/dialog with the price-popover composition (bg-card, max-w-sm,
// rounded-xl, p-6, ring-1 ring-foreground/10).
//
// Copy contract (binding): title "Accept ₹{amount} offer?", body
// "“{title}” will be marked reserved for {name}. Other pending offers will be
// declined.", confirm "Accept offer" (default, busy "Accepting…"), cancel
// "Not yet" (outline). {title} two-line clamps, {name} truncates — the body
// wraps, never clips. The dialog closes on ANY resolution (success or error —
// the alert lands in the room per E7); no optimistic flip anywhere.

export function AcceptConfirmDialog({
  open,
  onOpenChange,
  amount,
  listingTitle,
  buyerName,
  busy,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  amount: number; // integer paise
  listingTitle: string;
  buyerName: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next); // no dismiss mid-accept
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-black/50 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 flex w-full max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-card p-6 text-card-foreground ring-1 ring-foreground/10 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out data-closed:slide-out-to-bottom-2">
          <Dialog.Title className="font-heading text-xl font-semibold">
            Accept {formatPrice(amount)} offer?
          </Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">
            <span className="line-clamp-2 break-words">
              &ldquo;{listingTitle}&rdquo;
            </span>{" "}
            will be marked reserved for{" "}
            <span className="inline-block max-w-full truncate align-bottom">
              {buyerName}
            </span>
            . Other pending offers will be declined.
          </Dialog.Description>
          <div className="flex justify-end gap-2">
            <Dialog.Close render={<Button variant="outline" disabled={busy} />}>
              Not yet
            </Dialog.Close>
            <Button onClick={onConfirm} disabled={busy}>
              {busy && <Loader2 aria-hidden="true" className="animate-spin" />}
              {busy ? "Accepting…" : "Accept offer"}
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
