import { Dialog } from "@base-ui/react/dialog";
import { REPORT_REASON_LABELS, type ReportInput } from "@lnm/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/alert";
import { Button } from "@/button";
import { Field, FieldLabel } from "@/field";
import { Label } from "@/label";
import { Textarea } from "@/textarea";
import {
  submitReport,
  ReportApiError,
  type ReportTargetType,
} from "../lib/reportsApi";

// The report dialog (SAFE-01/D-05..D-08, 06-04 Task 1): the ONE dialog
// composition behind all three triggers (detail "Report listing" /
// "Report seller", room "Report {name}") — the caller composes the title, the
// target lives in props. Raw @base-ui/react/dialog with the
// ConfirmDeleteDialog composition VERBATIM (bg-card popup, max-w-sm,
// rounded-xl, p-6, ring-1 ring-foreground/10, dismiss ignored while busy).
//
// Mount-per-open (the OfferAmountDialog rule): the caller renders
// `{open && <ReportDialog … />}` so a failed attempt never seeds the next
// open — the reason/detail/error/submitted state here is fresh per mount.
//
// Body per 06-UI-SPEC S-report: the five shared REPORT_REASON_LABELS chips
// (size-sm rounded-full Buttons, inactive outline / active secondary, tap
// toggles, flex-wrap 8px gaps — never a local label copy), the optional
// detail textarea (placeholder "What happened? (optional)", wraps freely —
// the shared 1000-char reportDetailSchema cap is the only bound, applied as
// maxLength — never a visual truncation), "Submit report" disabled until a
// reason chip is selected (E3: the dialog's only incomplete state — the
// detail box is optional by contract), busy "Submitting…" + Loader2, and a
// ghost "Discard report" that closes without submitting.
//
// Server truth: on success the body swaps IN-DIALOG to the thanks copy with
// an outline "Done"; on ANY mutation settle the open-report state query for
// this exact target is invalidated so the owning trigger re-renders its
// "Reported" state from server truth — NEVER an optimistic flip inside the
// dialog. A 429 mounts the fixed rate-limit copy; other failures mount the
// parsed server message (network fallback) — the dialog stays open with the
// selected reason and typed detail preserved (component state, not remounted).

// Copywriting Contract rows (binding).
const RATE_LIMIT_COPY = "You're reporting too quickly. Try again in a moment.";
const THANKS_COPY = "Thanks — our moderators will review this report.";
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const DETAIL_PLACEHOLDER = "What happened? (optional)";
// The shared reportDetailSchema cap (z.string().max(1000)) — one bound, every
// consumer (D-06). Applied as maxLength: the textarea wraps freely, the worst
// case is bounded, nothing is ever visually truncated.
const DETAIL_MAX_LENGTH = 1000;

type ReportReason = ReportInput["reason"];

/** The dialog title is caller-composed: "Report listing" / "Report seller" /
 * "Report {name}" — the target's identity lives in the surrounding surface. */
export type ReportDialogTitle = string;

export function ReportDialog({
  open,
  onOpenChange,
  targetType,
  targetId,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetType: ReportTargetType;
  targetId: string;
  title: ReportDialogTitle;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [detail, setDetail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (input: ReportInput) => submitReport(input),
    onSuccess: () => {
      setError(null);
      setSubmitted(true);
    },
    onError: (err) => {
      // In-dialog error slot (E3): the 429 mounts its fixed copy, other
      // server failures the parsed message, a thrown fetch the standard
      // network alert. The dialog stays open — reason + detail preserved.
      if (err instanceof ReportApiError && err.status === 429) {
        setError(RATE_LIMIT_COPY);
      } else if (err instanceof ReportApiError) {
        setError(err.message);
      } else {
        setError(NETWORK_ERROR_COPY);
      }
    },
    onSettled: () => {
      // Server-truth re-render for the owning trigger (D-08): the open-report
      // state query for THIS exact target re-fetches — "Reported" renders
      // from the invalidated query, never an optimistic flip.
      void queryClient.invalidateQueries({
        queryKey: ["reports", "state", targetType, targetId],
      });
    },
  });
  const busy = mutation.isPending;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // E3 empty rule: "Submit report" is disabled until a chip is selected —
    // the only incomplete state (the detail box is optional by contract).
    if (!reason) return;
    setError(null);
    mutation.mutate({
      targetType,
      targetId,
      reason,
      detail: detail.length > 0 ? detail : undefined,
    });
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next); // no dismiss mid-submit
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-black/50 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 flex w-full max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-card p-6 text-card-foreground ring-1 ring-foreground/10 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out data-closed:slide-out-to-bottom-2">
          {submitted ? (
            // In-dialog success swap: the thanks copy + outline "Done". On
            // close the owning trigger re-renders from the invalidated
            // open-report query (the settle invalidation above already ran).
            <>
              <Dialog.Title className="font-heading text-xl font-semibold">
                {title}
              </Dialog.Title>
              <p className="text-base">{THANKS_COPY}</p>
              <div className="flex justify-end gap-2">
                <Dialog.Close render={<Button variant="outline" />}>
                  Done
                </Dialog.Close>
              </div>
            </>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={handleSubmit}
              noValidate={true}
            >
              <Dialog.Title className="font-heading text-xl font-semibold">
                {title}
              </Dialog.Title>
              <div className="flex flex-col gap-2">
                <Label id="report-reason-label" className="font-semibold">
                  Reason
                </Label>
                {/* The closed five-value preset set from the shared label map
                    (D-06) — single-select chips, tap the active one to
                    deselect. flex-wrap + 8px gaps; accent stays off chips. */}
                <div
                  role="group"
                  aria-labelledby="report-reason-label"
                  className="flex flex-wrap gap-2"
                >
                  {(
                    Object.entries(REPORT_REASON_LABELS) as Array<
                      [ReportReason, string]
                    >
                  ).map(([value, label]) => {
                    const selected = reason === value;
                    return (
                      <Button
                        key={value}
                        type="button"
                        size="sm"
                        variant={selected ? "secondary" : "outline"}
                        className="rounded-full"
                        aria-pressed={selected}
                        onClick={() => setReason(selected ? null : value)}
                      >
                        {label}
                      </Button>
                    );
                  })}
                </div>
              </div>
              <Field>
                <FieldLabel htmlFor="report-detail">Add context</FieldLabel>
                {/* Optional free-text detail (D-06): wraps freely (field-sizing
                    content, no clamp), bounded by the shared 1000-char cap. */}
                <Textarea
                  id="report-detail"
                  placeholder={DETAIL_PLACEHOLDER}
                  maxLength={DETAIL_MAX_LENGTH}
                  value={detail}
                  onChange={(event) => setDetail(event.target.value)}
                />
              </Field>
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <div className="flex justify-end gap-2">
                <Dialog.Close
                  render={
                    <Button type="button" variant="ghost" disabled={busy} />
                  }
                >
                  Discard report
                </Dialog.Close>
                <Button
                  type="submit"
                  disabled={!reason || busy}
                  aria-busy={busy || undefined}
                >
                  {busy && (
                    <Loader2 aria-hidden="true" className="animate-spin" />
                  )}
                  {busy ? "Submitting…" : "Submit report"}
                </Button>
              </div>
            </form>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
