import { Dialog } from "@base-ui/react/dialog";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/alert";
import { Button } from "@/button";
import { Field, FieldError, FieldLabel } from "@/field";
import { Input } from "@/input";
import { rupeesToPaise } from "../lib/priceFormat";

// The offer amount dialog (CHAT-03/D-05..D-07, 05-07 Task 2): the one dialog
// both "Make an offer" and "Counter offer" flow through — the caller picks
// the adaptive title. Raw @base-ui/react/dialog (no vendored wrapper exists —
// the Phase 2 ProfileScreen / Phase 3 price-popover precedent) with the
// price-popover composition: bg-card popup, max-w-sm, rounded-xl, p-6,
// ring-1 ring-foreground/10.
//
// States per E8: opens EMPTY (the form remounts per open — a failed attempt
// never seeds the next one); an empty or sub-₹1 submit shows the inline 14px
// destructive validation and keeps the dialog open (no dead submit); while
// the POST runs the submit disables with Loader2 + "Sending…"; a 429 or a
// network/server failure mounts INSIDE the dialog, the dialog stays open and
// the entered amount is preserved (the caller only closes on success).
//
// Amount handling: rupees in the input -> integer paise for the POST
// (Math.round × 100); the shared offerAmountSchema re-validates at the server
// edge, so a >ceiling value surfaces the server's 422 message verbatim in the
// same slot via parseApiError.

// Copywriting Contract rows (binding).
const MIN_AMOUNT_COPY = "Enter an amount of at least ₹1.";

/** The adaptive dialog title — "Make an offer" normally, "Counter offer"
 * while a live offer authored by the other party is pending (D-05/D-07). */
export type OfferDialogTitle = "Make an offer" | "Counter offer";

/** The in-dialog error slot content: a 429 or network/server failure message
 * (mounted by the caller's onError branching — E8 keeps the dialog open). */
export type OfferDialogError = string | null;

function AmountForm({
  title,
  busy,
  error,
  onSubmit,
}: {
  title: OfferDialogTitle;
  busy: boolean;
  error: OfferDialogError;
  onSubmit: (amountPaise: number) => void;
}) {
  const [amount, setAmount] = useState("");
  const [validation, setValidation] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const rupees = Number(amount);
    if (!amount.trim() || Number.isNaN(rupees) || rupees < 1) {
      // Inline min-₹1 rule (E8 empty): no dead submit, the dialog stays open.
      setValidation(MIN_AMOUNT_COPY);
      return;
    }
    setValidation(null);
    onSubmit(rupeesToPaise(amount));
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={handleSubmit}
      noValidate={true}
    >
      <Dialog.Title className="font-heading text-xl font-semibold">
        {title}
      </Dialog.Title>
      <Field data-invalid={validation ? true : undefined}>
        <FieldLabel htmlFor="offer-amount">Your offer</FieldLabel>
        <div className="flex items-center gap-1.5">
          <span aria-hidden="true" className="text-sm text-muted-foreground">
            ₹
          </span>
          <Input
            id="offer-amount"
            inputMode="numeric"
            placeholder="e.g. 1200"
            value={amount}
            aria-invalid={validation ? true : undefined}
            onChange={(event) => {
              setAmount(event.target.value);
              if (validation) setValidation(null);
            }}
            className="flex-1"
          />
        </div>
        {validation && <FieldError>{validation}</FieldError>}
      </Field>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Dialog.Close
          render={<Button type="button" variant="ghost" disabled={busy} />}
        >
          Keep typing
        </Dialog.Close>
        <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy && <Loader2 aria-hidden="true" className="animate-spin" />}
          {busy ? "Sending…" : "Send offer"}
        </Button>
      </div>
    </form>
  );
}

export function OfferAmountDialog({
  open,
  onOpenChange,
  title,
  busy,
  error,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: OfferDialogTitle;
  busy: boolean;
  error: OfferDialogError;
  onSubmit: (amountPaise: number) => void;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next); // no dismiss mid-send
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-black/50 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 flex w-full max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-card p-6 text-card-foreground ring-1 ring-foreground/10 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out data-closed:slide-out-to-bottom-2">
          {/* Mount-per-open: the form's amount/validation state is fresh every
              time the dialog opens (E8 empty rule), deterministic regardless
              of Base UI's keepMounted default. */}
          {open && (
            <AmountForm
              title={title}
              busy={busy}
              error={error}
              onSubmit={onSubmit}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
