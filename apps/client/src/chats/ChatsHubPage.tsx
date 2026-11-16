import {
  OFFER_STATE_LABELS,
  type ChatRoomSummary,
  type LastEvent,
  type ListingStatus,
  STATUS_LABELS,
} from "@lnm/shared";
import { ImagePlus } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Badge } from "@/badge";
import { Button } from "@/button";
import { Skeleton } from "@/skeleton";
import { deliveryUrl } from "../lib/cloudinary";
import { formatPrice } from "../lib/priceFormat";
import { timeAgo } from "../lib/timeAgo";
import { useChatRooms } from "./chatsApi";

// Chats hub (S7, D-10, 05-04): the /chats inbox — ALL of the user's rooms,
// most-recent-activity-first (server-ordered; the 200-cap server read is the
// bound — no load-more, campus scale + favorites-page precedent). Each row is
// ONE Link to /chats/:roomId with the D-10 anatomy: 48x48 listing thumbnail,
// counterpart name (14px/600, truncate; null falls back to the generic campus
// identity "Student" — the 03-06 precedent), right-aligned timeAgo of last
// activity, the one-line preview of the room's LAST EVENT of ANY kind (TEXT
// body, the "₹{amount} offer · {state}" card line via the shared
// OFFER_STATE_LABELS + the ₹ en-IN price formatter, the system-note text, or
// "No messages yet"), and the listing's CURRENT status Badge (the Phase 4
// S3.1 mapping). The 18-01 wire extension (UI-10/D-12) adds the display-only
// unread chip on each row's trailing edge — rendered only when the payload
// carries unreadCount > 0 (the sanctioned wire commit precedes this file's
// 18-04 restyle). E3 states: 4-5 row-shaped skeletons
// in real list positions on first load (never a spinner-only page, never a
// flash of empty), destructive network Alert + "Try again" re-firing the
// query, and the documented empty state. Transport: useChatRooms over
// apiFetch (identity-scoped key, authenticated gating).

// Copywriting Contract rows (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const EMPTY_HEADING = "No chats yet";
const EMPTY_BODY =
  "Start a chat from any listing to negotiate with the seller.";
const NO_MESSAGES_PREVIEW = "No messages yet";

/** The D-10 line-2 preview for a room's last event: TEXT/SYSTEM bodies, the
 * offer card line (the shared labels + price formatter — the hub preview uses
 * the same ₹ en-IN grouped rendering as the room), or the no-messages copy. */
function previewText(lastEvent: LastEvent): string {
  if (lastEvent.kind === "NONE" || lastEvent.createdAt === null) {
    return NO_MESSAGES_PREVIEW;
  }
  if (lastEvent.kind === "OFFER" && lastEvent.offer) {
    return `${formatPrice(lastEvent.offer.amount)} offer · ${
      OFFER_STATE_LABELS[lastEvent.offer.status]
    }`;
  }
  return lastEvent.body ?? NO_MESSAGES_PREVIEW;
}

// The listing status Badge — the Phase 4 S3.1 mapping verbatim (AVAILABLE
// secondary, RESERVED outline, SOLD the stamp fill, ARCHIVED muted outline),
// as on the detail facts block (ListingDetailPage's StatusBadge).
function StatusBadge({ status }: { status: ListingStatus }) {
  if (status === "SOLD") {
    return (
      <Badge className="border-transparent bg-foreground text-background">
        {STATUS_LABELS[status]}
      </Badge>
    );
  }
  if (status === "RESERVED") {
    return <Badge variant="outline">{STATUS_LABELS[status]}</Badge>;
  }
  if (status === "ARCHIVED") {
    return (
      <Badge variant="outline" className="text-muted-foreground">
        {STATUS_LABELS[status]}
      </Badge>
    );
  }
  return <Badge variant="secondary">{STATUS_LABELS[status]}</Badge>;
}

// First-load skeleton (E3): 4-5 row-shaped placeholders in REAL list
// positions — a 48px thumb square + two text bars per row; never a
// spinner-only page, never a flash of the empty state.
function SkeletonRow() {
  return (
    <div className="flex items-center gap-3 px-4 py-3" aria-hidden="true">
      <Skeleton className="size-12 flex-none rounded-md" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  );
}

// One hub row: the whole row is ONE Link to the room (D-10). The name and the
// preview truncate one line with the full text in title (E3 overflow rule —
// nothing clips); the thumb and the status badge never shrink.
function HubRow({ room }: { room: ChatRoomSummary }) {
  const name = room.counterpart.displayName ?? "Student";
  const preview = previewText(room.lastEvent);
  return (
    <Link
      to={`/chats/${room.id}`}
      className="flex items-center gap-3 px-4 py-3"
    >
      {room.listing.coverPublicId ? (
        <img
          src={deliveryUrl(room.listing.coverPublicId, "card")}
          alt=""
          className="size-12 flex-none rounded-md object-cover"
        />
      ) : (
        // Defensive missing-cover render — the row degrades, never breaks.
        <div className="flex size-12 flex-none items-center justify-center rounded-md bg-muted text-muted-foreground">
          <ImagePlus aria-hidden="true" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="truncate text-sm font-semibold" title={name}>
            {name}
          </p>
          <span className="flex-none text-sm text-muted-foreground">
            {timeAgo(room.lastActivityAt)}
          </span>
        </div>
        <p className="truncate text-sm text-muted-foreground" title={preview}>
          {preview}
        </p>
      </div>
      {/* The 18-01 wire consumption (UI-10/D-12): the trailing edge becomes the
          committed column — the unread chip (renders ONLY when the hub payload
          carries unreadCount > 0; a stale payload without the field or a 0 count
          renders nothing — the zero-churn conditional) above the untouched
          S3.1 StatusBadge (its stamp re-voice belongs to the 18-04 restyle).
          Display-only: the chip reads the hub query's last fetch — no cache-key
          edit, no invalidation call, no socket listener (Phase 19 owns freshness). */}
      <div className="flex flex-none flex-col items-end gap-1">
        {room.unreadCount != null && room.unreadCount > 0 && (
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 font-mono text-xs text-primary-foreground">
            {room.unreadCount}
            <span className="sr-only"> unread</span>
          </span>
        )}
        <StatusBadge status={room.listing.status} />
      </div>
    </Link>
  );
}

export function ChatsHubPage() {
  const navigate = useNavigate();
  const rooms = useChatRooms();
  const items = rooms.data ?? [];

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="flex flex-col gap-4">
        <h1 className="font-heading text-xl font-semibold">Chats</h1>

        {rooms.isPending ? (
          <div className="divide-y divide-border">
            {Array.from({ length: 5 }, (_, index) => (
              <SkeletonRow key={index} />
            ))}
          </div>
        ) : rooms.isError ? (
          // E3 error: destructive Alert + "Try again" re-firing the rooms
          // query — no rows from stale data. The binding Copywriting Contract
          // row renders verbatim (the fixed network/server copy — the
          // ListingDetailPage DetailError precedent for QUERY failure states;
          // verbatim server messages stay the MUTATION-alert convention).
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{NETWORK_ERROR_COPY}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => void rooms.refetch()}
              >
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        ) : items.length === 0 ? (
          // E3 empty: the documented copy + the "Browse listings" path into
          // the discovery loop (the hub is the inbox — chats start at a
          // listing).
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <h2 className="font-heading text-xl font-semibold">
              {EMPTY_HEADING}
            </h2>
            <p className="max-w-sm text-sm text-muted-foreground">
              {EMPTY_BODY}
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate("/")}
            >
              Browse listings
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {items.map((room) => (
              <HubRow key={room.id} room={room} />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
