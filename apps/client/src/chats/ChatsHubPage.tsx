import {
  OFFER_STATE_LABELS,
  type ChatRoomSummary,
  type LastEvent,
  type ListingStatus,
  STATUS_LABELS,
} from "@lnm/shared";
import { ImagePlus } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { Badge } from "@/badge";
import { Button } from "@/button";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { Skeleton } from "@/skeleton";
import { deliveryUrl } from "../lib/cloudinary";
import { formatPrice } from "../lib/priceFormat";
import { timeAgo } from "../lib/timeAgo";
import { useIsOffline } from "../lib/useOffline";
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
// "No messages yet"), and the listing's CURRENT status stamp (the ONE stamp
// ink set, paper-ground — the 18-04 re-voice retires the Phase 4 S3.1
// mapping). The 18-01 wire extension (UI-10/D-12) adds the display-only
// unread chip on each row's trailing edge — rendered only when the payload
// carries unreadCount > 0 (the sanctioned wire commit precedes this file's
// 18-04 restyle). E3 states: 4-5 row-shaped skeletons
// in real list positions on first load (never a spinner-only page, never a
// flash of empty), the page-scope query failure re-housed into ErrorState +
// "Try again" re-firing the query, and the documented empty state re-housed
// into EmptyState. Transport: useChatRooms over
// apiFetch (identity-scoped key, authenticated gating).

// Copywriting Contract rows (binding). NETWORK_ERROR_COPY is split into
// cause + next step (the FeedPage P10 precedent): the page-level query
// failure re-houses into ErrorState with the heading/body rendered
// separately. The combined string stays as the WR-03 sentinel — the chatsApi
// queryFn falls back to it when no server message parses, so comparing the
// thrown error message against it routes unparseable bodies to the fixed
// cause.
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const NETWORK_ERROR_CAUSE = "Can't reach the marketplace";
const NETWORK_ERROR_NEXT_STEP = "Check your connection and try again.";
const EMPTY_HEADING = "No chats yet";
const EMPTY_BODY =
  "Start a chat from any listing to negotiate with the seller.";
const NO_MESSAGES_PREVIEW = "No messages yet";
// STATES-03 stale-data label (19-03; the 19-CONTEXT byte lock — em dash
// U+2014, no period, no action verb): the muted list-surface truth shown
// while offline AND the query holds rendered data. Text-only row at the
// 14px label rung (never text-xs); the isSuccess gate keeps it off
// skeletons/errors by construction; it clears when the reconnect refetch
// lands fresh data. Co-exists with the shell OfflineBanner (the warning
// network truth) and — on the chat room, a different surface — the room's
// own ConnectionBanner; both untouched here.
const OFFLINE_LABEL = "Offline — showing saved data";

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

// The listing status stamp — the ONE stamp ink set, paper-ground (the 18-04
// re-voice; the Phase 4 S3.1 mapping retires — one status language tree-wide):
// variant "stamp" + bare ink classes, NO bg-background (the row sits on the
// page, not over a photo — the §Color on-paper column). Labels still from the
// shared STATUS_LABELS via the barrel; the function stays local to the file.
function StatusBadge({ status }: { status: ListingStatus }) {
  if (status === "SOLD") {
    return (
      <Badge
        variant="stamp"
        className="border-transparent bg-foreground text-background"
      >
        {STATUS_LABELS[status]}
      </Badge>
    );
  }
  if (status === "RESERVED") {
    return (
      <Badge variant="stamp" className="text-warning">
        {STATUS_LABELS[status]}
      </Badge>
    );
  }
  if (status === "ARCHIVED") {
    return (
      <Badge variant="stamp" className="text-muted-foreground">
        {STATUS_LABELS[status]}
      </Badge>
    );
  }
  return (
    <Badge variant="stamp" className="text-success">
      {STATUS_LABELS[status]}
    </Badge>
  );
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
      className="flex items-center gap-3 px-4 py-3 transition-colors duration-(--motion-fast) ease-(--ease-standard) hover:bg-accent"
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
          renders nothing — the zero-churn conditional) above the stamp-voiced
          StatusBadge (the 18-04 re-voice landed).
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
  // STATES-03 (19-03): the ONE offline source (19-02's hook) — gates the
  // stale-data label below together with the rooms query's isSuccess.
  const isOffline = useIsOffline();
  const rooms = useChatRooms();
  const items = rooms.data ?? [];
  // WR-03 server-message convention (the P10 precedent): the parsed server
  // message renders verbatim in the ErrorState heading when present; the
  // fixed cause renders otherwise (the queryFn's fallback throws the combined
  // constant, so the sentinel comparison routes unparseable bodies to the
  // fixed cause).
  const errorMessage =
    rooms.error instanceof Error ? rooms.error.message : NETWORK_ERROR_COPY;
  const queryErrorHeading =
    rooms.error instanceof Error && errorMessage !== NETWORK_ERROR_COPY
      ? errorMessage
      : NETWORK_ERROR_CAUSE;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="flex flex-col gap-4">
        {/* PageHeader masthead (18-04): title only — no meta/actions slots. */}
        <PageHeader title="Chats" />

        {rooms.isPending ? (
          <div className="divide-y divide-border">
            {Array.from({ length: 5 }, (_, index) => (
              <SkeletonRow key={index} />
            ))}
          </div>
        ) : rooms.isError ? (
          // E3 error: page-scope query failure re-housed into ErrorState (the
          // FeedPage P10 precedent) with the WR-03 server-message convention —
          // the parsed server message rides the heading slot verbatim when
          // present, the fixed cause otherwise; the ONE "Try again" re-fires
          // the rooms query. No rows render from stale data.
          <div className="mt-6">
            <ErrorState
              heading={queryErrorHeading}
              body={NETWORK_ERROR_NEXT_STEP}
              action={
                <Button type="button" onClick={() => void rooms.refetch()}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : (
          <>
            {/* STATES-03 stale-data label (19-03): ONE mount at the
                data-region top — above the room-row list; the isSuccess gate
                excludes skeletons/errors by construction and the label clears
                when the reconnect refetch lands fresh data. The room's own
                ConnectionBanner is a different surface (chat room) and is
                untouched here. */}
            {isOffline && rooms.isSuccess && (
              <p role="status" className="text-sm text-muted-foreground">
                {OFFLINE_LABEL}
              </p>
            )}
            {items.length === 0 ? (
              // E3 empty: the documented copy + the "Browse listings" path into
              // the discovery loop (the hub is the inbox — chats start at a
              // listing), re-housed into the EmptyState geometry — copy and the
              // outline CTA variant byte-identical (the 18-03 saved-page
              // precedent).
              <div className="mt-6">
                <EmptyState
                  heading={EMPTY_HEADING}
                  body={EMPTY_BODY}
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => navigate("/browse")}
                    >
                      Browse listings
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {items.map((room) => (
                  <HubRow key={room.id} room={room} />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
