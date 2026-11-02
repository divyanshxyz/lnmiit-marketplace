import {
  STATUS_LABELS,
  type ChatRoomDetail,
  type ListingStatus,
} from "@lnm/shared";
import { ArrowLeft, ImagePlus } from "lucide-react";
import { useEffect, useRef } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Badge } from "@/badge";
import { Button } from "@/button";
import { Skeleton } from "@/skeleton";
import {
  ChatApiError,
  useChatRoom,
  useMarkSeen,
  useRoomPresence,
} from "./chatsApi";
import { deliveryUrl } from "../lib/cloudinary";
import { formatPrice } from "../lib/priceFormat";
import { useSocketConnected } from "../lib/socket";

// Chat room (S8, D-12, 05-06): the full-page /chats/:roomId surface — a
// full-height column under the shell: pinned header (back / listing summary
// strip / counterpart presence) -> connection banner (informational) -> body
// (message list + composer, 05-06 Task 3). REST-first: the header reads
// useChatRoom, the D-13 re-arm fires markSeen once per room open, and the
// socket layer only adds live fan-out + presence on top. States per the E4
// matrix: skeleton header WITHOUT presence (presence appears with fetched
// data), error Alert + Try again with the back button always functional, and
// the 404 gone state with no partial room render (404 parity — missing room,
// foreign room, tombstoned listing all answer NOT_FOUND).

// Copywriting Contract rows (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const GONE_COPY = "This chat is no longer available.";
const BANNER_COPY = "Connection lost — reconnecting…";

// The S3.1 status Badge mapping (verbatim from the detail facts block and the
// hub rows — AVAILABLE secondary, RESERVED outline, SOLD the stamp fill,
// ARCHIVED muted outline; label from the shared map, never client-invented).
function StatusBadge({ status }: { status: ListingStatus }) {
  if (status === "SOLD") {
    return (
      <Badge className="bg-foreground text-background border-transparent">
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

// The pinned header (S8): ghost ArrowLeft back -> /chats, the listing summary
// strip as ONE Link to /listings/:slug (48px thumb fixed, title truncates one
// line, price + badge never shrink — min-w-0 flex keeps the header clipping-
// free), and the counterpart block with the presence dot/label pair. Presence
// renders NOWHERE else on the page (CHAT-04 literal + D-14: in-room scope
// only). The skeleton state (room pending) renders the thumb/title/price bars
// with the back button already functional and NEVER a presence indicator (E4:
// presence appears with fetched data).
function RoomHeader({
  room,
  pending,
}: {
  room: ChatRoomDetail | null;
  pending: boolean;
}) {
  const navigate = useNavigate();
  // Presence reads the bridge-written map; empty ids while pending keep the
  // hook call sites unconditional (the skeleton branch never renders it).
  const presenceOnline = useRoomPresence(
    room?.id ?? "",
    room?.counterpart.id ?? "",
  );
  const counterpartName = room?.counterpart.displayName ?? "Student";

  return (
    <header className="border-border flex items-center gap-3 border-b px-4 py-3">
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label="Back to chats"
        onClick={() => navigate("/chats")}
      >
        <ArrowLeft aria-hidden="true" />
      </Button>
      {pending || !room ? (
        // E4 loading: skeleton header — thumb square + title/price bars; no
        // presence, no partial identity (it appears with fetched data).
        <>
          <Skeleton className="size-12 flex-none rounded-md" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-1/4" />
          </div>
        </>
      ) : (
        <>
          {/* The listing summary strip — negotiation context pinned on screen
              (D-12); the whole strip is ONE Link into the detail page. */}
          <Link
            to={`/listings/${room.listing.slug}`}
            className="flex min-w-0 flex-1 items-center gap-3"
          >
            {room.listing.coverPublicId ? (
              <img
                src={deliveryUrl(room.listing.coverPublicId, "card")}
                alt=""
                className="size-12 flex-none rounded-md object-cover"
              />
            ) : (
              // Defensive missing-cover render — the strip degrades, never breaks.
              <div className="bg-muted text-muted-foreground flex size-12 flex-none items-center justify-center rounded-md">
                <ImagePlus aria-hidden="true" />
              </div>
            )}
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="min-w-0 flex-1">
                <p
                  className="truncate text-sm font-semibold"
                  title={room.listing.title}
                >
                  {room.listing.title}
                </p>
                <p className="text-sm font-semibold">
                  {formatPrice(room.listing.price)}
                </p>
              </div>
              <StatusBadge status={room.listing.status} />
            </div>
          </Link>
          {/* Counterpart identity + presence (CHAT-04, in-room scope only):
              8px dot + fixed Online/Offline label; online dot takes the
              accent (bg-primary — the phase's one new non-button consumer). */}
          <div className="flex min-w-0 flex-none flex-col items-end gap-0.5">
            <p
              className="max-w-32 truncate text-sm font-semibold"
              title={counterpartName}
            >
              {counterpartName}
            </p>
            <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${
                  presenceOnline ? "bg-primary" : "bg-muted-foreground/50"
                }`}
              />
              {presenceOnline ? "Online" : "Offline"}
            </span>
          </div>
        </>
      )}
    </header>
  );
}

// E11 connection banner: a full-width muted strip directly under the header,
// rendered exactly while the socket is disconnected and gone on reconnect.
// Informational only — REST-first means the composer keeps working (the
// useSocketConnected truth comes from the bridge's connect/disconnect events).
function ConnectionBanner() {
  const connected = useSocketConnected();
  if (connected) return null;
  return (
    <div
      role="status"
      className="text-muted-foreground border-border bg-background/95 border-b px-4 py-2 text-sm"
    >
      {BANNER_COPY}
    </div>
  );
}

// E4 error (non-404): destructive Alert + "Try again" re-firing the room
// query in the body — the header (and its back button) stays functional above
// it; the user is never trapped.
function RoomError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex-1 px-4 py-6">
      <Alert variant="destructive">
        <AlertDescription className="flex items-center justify-between gap-3">
          <span>{NETWORK_ERROR_COPY}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={onRetry}
          >
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    </div>
  );
}

// Room gone (404 — missing room, foreign room, or a tombstoned listing's room;
// the server answers the SAME NOT_FOUND for all three): the back button above
// plus the centered muted line and the outline way back. No partial room
// renders from a failed fetch.
function GoneState() {
  const navigate = useNavigate();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-muted-foreground">{GONE_COPY}</p>
      <Button
        type="button"
        variant="outline"
        onClick={() => navigate("/chats")}
      >
        Back to chats
      </Button>
    </div>
  );
}

export function ChatRoomPage() {
  const params = useParams();
  const roomId = params.roomId ?? "";

  // D-13 re-arm (CHAT-05): markSeen stamps the caller's lastSeenAt once per
  // room open, re-arming the offline-email suppression (05-05 consumes it).
  // The ref keys the fire on roomId — refire on room change only, never on
  // re-renders (the markSeen hook object changes every render; idempotent
  // endpoint regardless).
  const markSeen = useMarkSeen(roomId);
  const seenForRef = useRef<string | null>(null);
  useEffect(() => {
    if (seenForRef.current === roomId) return;
    seenForRef.current = roomId;
    markSeen.mutate();
  }, [roomId, markSeen]);

  const room = useChatRoom(roomId);
  // 404 parity selects the gone state; every other failure is retryable.
  const gone = room.error instanceof ChatApiError && room.error.status === 404;

  return (
    // Full-height column under the h-14 shell: header pinned -> banner ->
    // body (the message list becomes the scroll container in Task 3).
    <main className="flex h-[calc(100vh-3.5rem)] flex-col">
      <RoomHeader room={room.data ?? null} pending={room.isPending} />
      <ConnectionBanner />
      {gone ? (
        <GoneState />
      ) : room.isError ? (
        <RoomError onRetry={() => void room.refetch()} />
      ) : room.isPending ? (
        // Task 3 fills the body: bubble-shaped list skeletons + composer.
        <div className="flex-1" />
      ) : (
        <div className="flex-1" />
      )}
    </main>
  );
}
