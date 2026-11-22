import {
  OFFER_STATE_LABELS,
  type ListingStatus,
  type Message,
  type OfferStatus,
} from "@lnm/shared";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/badge";
import { Button } from "@/button";
import { cn } from "cn";
import { formatPrice } from "../lib/priceFormat";

// The offer card (CHAT-03, S8 offer cards, 05-07): a hand-rolled block styled
// as an extension of the bubble system, rendered inside the message flow and
// aligned to its author's side (the 05-06 group flow provides the alignment).
// Anatomy top to bottom: the 14px muted framing line ("You offered" /
// "{name} offered"), the 20px/600 mono tabular amount (en-IN grouped via the
// shared price formatter — accent NEVER on amounts; the 18-04 figures-rule
// re-voice retires Fraunces from figures), the state chip from the
// shared OFFER_STATE_LABELS map, and the state-dependent interior:
//   - recipient of a PENDING offer while the listing is AVAILABLE -> the
//     action row (Accept default sm / Decline outline sm / Counter outline sm,
//     flex-wrap gap-2)
//   - author of a PENDING offer -> the muted waiting line, NO actions
//   - resolved states -> chip only (the negotiation-log read)
// The room-wide pending gate: while ANY offer mutation is in flight, every
// offer action across the room disables (double-accept impossible) and the
// in-flight one alone shows Loader2 + its busy label. Server-truth posture:
// this card NEVER flips its own state — resolution re-renders from REST
// invalidation (T-05-18).

/** The room-wide in-flight marker: which offer + action is mid-mutation, so
 * the in-flight button alone renders Loader2 + its busy label while every
 * offer action across the room sits disabled. */
export interface PendingOfferAction {
  offerId: string;
  action: "accept" | "decline";
}

/** The room-wide offer surface threaded into the message list: the listing
 * status the header strip shows (null while the room detail loads — the
 * action row needs the AVAILABLE truth, never a guess), the room-wide
 * pending gate, the in-flight marker, and the resolution callbacks. */
export interface OfferSurface {
  listingStatus: ListingStatus | null;
  offerPending: boolean;
  pendingAction: PendingOfferAction | null;
  onAccept: (offerId: string) => void;
  onDecline: (offerId: string) => void;
  onCounter: (offerId: string) => void;
}

type OfferMessage = Extract<Message, { kind: "OFFER" }>;

// Offer state chip (S8 offer-card row; the 18-04 stamp re-voice): ACCEPTED
// keeps the exact neutral fill ("committed" — never emerald, never red) on
// the stamp variant, PENDING rides the stamp variant with neutral foreground
// ink, the replaced states the muted ink. Labels from the shared map — never
// local strings.
//
// MOTION-05 (20-04): the stamp settles EXACTLY once on a real status-prop
// change — one fade-in + one scale-0.98-to-1 settle at --motion-base
// (the zoom token takes the number 98: calc(98 × 1%) = scale 0.98), cleared
// on animationend (event-anchored, no timer races). Swap-silence by
// construction: mounts and same-status refetches and socket invalidations
// re-render identical elements → no class flip → no animation. The previous
// status rides useState — the React-recommended derive-from-previous-render
// adjustment, initialized with the FIRST status so a mount never settles
// (the react-hooks/refs gate forbids reading a ref during render, so the
// prev-ref idiom is realized as the documented state-based pattern; the flag
// flips only on a real change).
export function OfferStateChip({ status }: { status: OfferStatus }) {
  const [settledStatus, setSettledStatus] = useState<OfferStatus>(status);
  const [settling, setSettling] = useState(false);
  if (settledStatus !== status) {
    setSettledStatus(status);
    setSettling(true);
  }
  return (
    <Badge
      variant="stamp"
      className={cn(
        status === "ACCEPTED" &&
          "border-transparent bg-foreground text-background",
        status === "PENDING"
          ? undefined
          : status !== "ACCEPTED" && "text-muted-foreground",
        settling &&
          "animate-in duration-(--motion-base) ease-(--ease-standard) fade-in zoom-in-[98]",
      )}
      onAnimationEnd={() => setSettling(false)}
    >
      {OFFER_STATE_LABELS[status]}
    </Badge>
  );
}

export function OfferCard({
  message,
  myUserId,
  counterpartName,
  listingStatus,
  offerPending,
  pendingAction,
  onAccept,
  onDecline,
  onCounter,
}: {
  message: OfferMessage;
  myUserId: string | null;
  counterpartName: string;
  listingStatus: ListingStatus | null;
  offerPending: boolean;
  pendingAction: PendingOfferAction | null;
  onAccept: (offerId: string) => void;
  onDecline: (offerId: string) => void;
  onCounter: (offerId: string) => void;
}) {
  const mine = message.senderId === myUserId;
  const offer = message.offer;
  const pending = offer.status === "PENDING";
  // The action row renders ONLY for the recipient of a PENDING offer while
  // the room can act (the listing is AVAILABLE — D-04; a stale pending offer
  // on a moved-on listing renders its chip alone, the server would 409).
  const canAct = pending && !mine && listingStatus === "AVAILABLE";
  const accepting =
    pendingAction?.offerId === offer.id && pendingAction.action === "accept";
  const declining =
    pendingAction?.offerId === offer.id && pendingAction.action === "decline";

  return (
    <div className="max-w-[75%] rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/10">
      <p className="text-sm text-muted-foreground">
        {mine ? "You offered" : `${counterpartName} offered`}
      </p>
      <p className="font-mono text-xl font-semibold tracking-[-0.02em] tabular-nums">
        {formatPrice(offer.amount)}
      </p>
      <div className="mt-1">
        <OfferStateChip status={offer.status} />
      </div>
      {canAct ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={offerPending}
            aria-busy={accepting || undefined}
            onClick={() => onAccept(offer.id)}
          >
            {accepting && (
              <Loader2 aria-hidden="true" className="animate-spin" />
            )}
            {accepting ? "Accepting…" : "Accept"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={offerPending}
            aria-busy={declining || undefined}
            onClick={() => onDecline(offer.id)}
          >
            {declining && (
              <Loader2 aria-hidden="true" className="animate-spin" />
            )}
            {declining ? "Declining…" : "Decline"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={offerPending}
            onClick={() => onCounter(offer.id)}
          >
            Counter
          </Button>
        </div>
      ) : pending && mine ? (
        // The author of a pending offer: structured closure, no actions —
        // D-07 lets the author supersede by sending a new offer instead.
        <p className="mt-2 text-sm text-muted-foreground">
          Waiting for {counterpartName}&apos;s response
        </p>
      ) : null}
    </div>
  );
}
