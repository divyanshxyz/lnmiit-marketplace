import {
  STATUS_LABELS,
  type ChatRoomDetail,
  type ListingStatus,
  type Message,
} from "@lnm/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Flag, ImagePlus, Send, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Badge } from "@/badge";
import { Button } from "@/button";
import { ErrorState } from "@/components/ErrorState";
import { Input } from "@/input";
import { Skeleton } from "@/skeleton";
import { fetchOpenReportState } from "../lib/reportsApi";
import { ReportDialog } from "../reports/ReportDialog";
import {
  appendMessageToCache,
  ChatApiError,
  markOutgoingFailed,
  markOutgoingSending,
  OFFER_CONFLICT_FALLBACK,
  pushOutgoingMessage,
  removeOutgoingMessage,
  useAcceptOffer,
  useChatMessages,
  useChatRoom,
  useDeclineOffer,
  useMakeOffer,
  useMarkSeen,
  useOutgoingMessages,
  usePostMessage,
  useRoomPresence,
  type OutgoingMessage,
} from "./chatsApi";
import { AcceptConfirmDialog } from "./AcceptConfirmDialog";
import { OfferAmountDialog, type OfferDialogTitle } from "./OfferAmountDialog";
import {
  OfferCard,
  type OfferSurface,
  type PendingOfferAction,
} from "./OfferCard";
import { deliveryUrl } from "../lib/cloudinary";
import { formatPrice } from "../lib/priceFormat";
import { socket, useSocketConnected } from "../lib/socket";
import { timeAgo as timeAgoLabel } from "../lib/timeAgo";
import { useSession } from "../stores/session";

// Chat room (S8, D-12, 05-06): the full-page /chats/:roomId surface — a
// full-height column under the shell: pinned header (back / listing summary
// strip / counterpart presence) -> connection banner (informational) -> message
// list (the scroll container) -> composer bar (pinned). REST-first: history
// loads over the keyset REST query, sends are optimistic-over-REST (the socket
// echo dedupes by server id), and the socket layer adds live fan-out + presence
// only. States per the E5/E6 matrix: history empty/loading/error/populated
// with consecutive-sender grouping and centered system notes; the composer's
// optimistic -> firm -> failed-ring-retry lifecycle with the 429 alert slot.

// Copywriting Contract rows (binding). NETWORK_ERROR_COPY is split into
// cause + next step (19-05 completes the tree-wide sweep — the MyListingsPage
// constant convention): the page-level room failure re-houses into ErrorState
// with the heading/body rendered separately; the combined constant STAYS
// DEFINED as the WR-03 sentinel — the composer network alert and the
// offer-dialog fallback keep rendering it byte-stably, and the heading
// derivation compares parsed server messages against it (a message equal to
// the combined sentinel routes to the fixed cause).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const NETWORK_ERROR_CAUSE = "Can't reach the marketplace";
const NETWORK_ERROR_NEXT_STEP = "Check your connection and try again.";
const GONE_COPY = "This chat is no longer available.";
const BANNER_COPY = "Connection lost — reconnecting…";
const EMPTY_ROOM_COPY = "No messages yet — start the conversation below.";
const NOT_SENT_COPY = "Not sent. Tap to retry.";
const MESSAGE_RATE_LIMIT_COPY =
  "You're sending messages too quickly. Try again in a moment.";
const OFFER_RATE_LIMIT_COPY =
  "You're sending offers too quickly. Try again in a moment.";

/** The room's live offer (D-07 — at most one per room, DB-enforced): the
 * OFFER message still PENDING, if any. Drives the affordance's adaptive
 * label ("Counter offer" while the OTHER party's live offer is pending). */
function findLiveOffer(
  data: ReturnType<typeof useChatMessages>["data"],
): Extract<Message, { kind: "OFFER" }> | null {
  for (const page of data?.pages ?? []) {
    for (const message of page.messages) {
      if (message.kind === "OFFER" && message.offer.status === "PENDING") {
        return message;
      }
    }
  }
  return null;
}

/** The OFFER message carrying a given offer id — the accept confirm needs the
 * offer's amount for its title (the card callbacks pass ids only). */
function findOfferMessage(
  data: ReturnType<typeof useChatMessages>["data"],
  offerId: string,
): Extract<Message, { kind: "OFFER" }> | null {
  for (const page of data?.pages ?? []) {
    for (const message of page.messages) {
      if (message.kind === "OFFER" && message.offer.id === offerId) {
        return message;
      }
    }
  }
  return null;
}

// Optimistic temp ids are client-only (the REST ack replaces them by pairing
// through the outgoing slice — the server never sees them).
let tempSeq = 0;
function nextTempId(): string {
  tempSeq += 1;
  return `temp-${Date.now().toString(36)}-${tempSeq}`;
}

/** Initials for the 32px avatar circle — first letters of the first two words
 * (the seller-card pattern); the generic "Student" fallback collapses to "S". */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0]?.charAt(0) ?? "";
  const last =
    words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

/** The full timestamp riding every timeAgo's title attribute. */
function fullTimestamp(iso: string): string {
  return new Date(iso).toLocaleString();
}

// The listing status stamp — the ONE stamp ink set, paper-ground (the 18-04
// re-voice, byte-identical mapping to the hub's StatusBadge; the Phase 4 S3.1
// mapping retires — one status language tree-wide): variant "stamp" + bare
// ink classes, NO bg-background (the header strip sits on the page, not over
// a photo). Labels from the shared map, never client-invented.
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

// The pinned header (S8): ghost ArrowLeft back -> /chats, the room's report +
// Safety chrome (06-04: the icon-only Flag report control and the ShieldCheck
// Safety link — BOTH header branches, chrome-level like the back button,
// never data-dependent; the min-w-0 strip absorbs the two fixed 32px
// controls per the D-12 flex rules), the listing summary strip as ONE Link
// to /listings/:slug (48px thumb fixed, title truncates one line, price +
// badge never shrink), and the counterpart block with the presence
// dot/label pair. Presence renders NOWHERE else on the page (CHAT-04
// literal + D-14: in-room scope only). The skeleton state (room pending)
// renders the thumb/title/price bars with the back button already functional
// and NEVER a presence indicator (E4: presence appears with fetched data);
// the Flag control renders there too but disabled — the counterpart target
// only exists with the room.
function RoomHeader({
  room,
  pending,
  counterpartReported,
  onReportCounterpart,
}: {
  room: ChatRoomDetail | null;
  pending: boolean;
  counterpartReported: boolean;
  onReportCounterpart: () => void;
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
    <header className="flex items-center gap-3 border-b border-border px-4 py-3">
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label="Back to chats"
        onClick={() => navigate("/chats")}
      >
        <ArrowLeft aria-hidden="true" />
      </Button>
      {/* S-report/D-05 (06-04): the icon-only Flag report control — the ONLY
          place a misbehaving BUYER is reachable. aria-label interpolates the
          counterpart name with the header's truncating "Student" fallback;
          while the viewer's open USER-report exists it renders disabled with
          title="Reported" (server truth, D-08). Disabled while the room is
          pending — the counterpart target only exists with fetched data.
          No visitor branch: the room surface requires auth. */}
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label={`Report ${counterpartName}`}
        title={counterpartReported ? "Reported" : undefined}
        disabled={pending || !room || counterpartReported}
        onClick={onReportCounterpart}
      >
        <Flag aria-hidden="true" />
      </Button>
      {/* D-15/S-room (06-04): the Safety link anchors the risk moment where
          meetups are arranged — ghost icon ShieldCheck beside the back
          button in BOTH header branches, a plain client-side navigation to
          the public /safety page (no fetch, no failure mode). */}
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label="Safety tips"
        onClick={() => navigate("/safety")}
      >
        <ShieldCheck aria-hidden="true" />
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
              <div className="flex size-12 flex-none items-center justify-center rounded-md bg-muted text-muted-foreground">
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
                <p className="font-mono text-sm font-semibold tabular-nums">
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
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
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
      className="border-b border-border bg-background/95 px-4 py-2 text-sm text-muted-foreground"
    >
      {BANNER_COPY}
    </div>
  );
}

// E4 error (non-404, 19-05 WR-03 sweep): re-housed into ErrorState (page
// scope — the feed/hub/admin/my-listings precedent) with the split
// cause/next-step copy and ONE default-variant "Try again" re-firing the
// room query — the header (and its back/report/safety chrome) stays
// functional above it; the user is never trapped. The destructive Alert
// container retires here (its outline+sm Try-again styling retires with it,
// the P18 hub precedent). WR-03: the derived heading arrives from the caller
// — the parsed server message rides the heading slot verbatim when present,
// the fixed cause otherwise (the ChatsHubPage derivation idiom); API codes
// never headline.
function RoomError({
  heading,
  onRetry,
}: {
  heading: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex-1 px-4 py-6">
      <ErrorState
        heading={heading}
        body={NETWORK_ERROR_NEXT_STEP}
        action={
          <Button type="button" onClick={onRetry}>
            Try again
          </Button>
        }
      />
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

// --- Message list (S8, E5) ------------------------------------------------------

// One render row: a schema-validated server message or an optimistic send.
type ChatRow =
  | { type: "server"; message: Message }
  | { type: "optimistic"; entry: OutgoingMessage };

function rowKey(row: ChatRow): string {
  return row.type === "server"
    ? `s-${row.message.id}`
    : `o-${row.entry.tempId}`;
}

function rowSenderId(row: ChatRow, myId: string | null): string | null {
  return row.type === "server" ? row.message.senderId : myId;
}

interface MessageGroup {
  key: string;
  /** null = system note (renders centered between runs). */
  senderId: string | null;
  rows: ChatRow[]; // oldest -> newest within the run
  systemBody: string | null;
}

/** Consecutive same-sender rows group into one run (one timestamp under the
 * last timestamped bubble); SYSTEM notes break runs and render sender-less. */
function buildGroups(rows: ChatRow[], myId: string | null): MessageGroup[] {
  const groups: MessageGroup[] = [];
  for (const row of rows) {
    if (row.type === "server" && row.message.kind === "SYSTEM") {
      groups.push({
        key: `sys-${row.message.id}`,
        senderId: null,
        rows: [row],
        systemBody: row.message.body,
      });
      continue;
    }
    const senderId = rowSenderId(row, myId);
    const last = groups[groups.length - 1];
    if (last && last.senderId === senderId) {
      last.rows.push(row);
    } else {
      groups.push({
        key: `run-${rowKey(row)}`,
        senderId,
        rows: [row],
        systemBody: null,
      });
    }
  }
  return groups;
}

// E5 loading: 5-6 bubble-shaped skeletons alternating alignment — never a
// spinner-only page, never a flash of the empty state.
function ListSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => (
        <div
          key={index}
          className={`flex ${index % 2 === 0 ? "justify-start" : "justify-end"}`}
        >
          <Skeleton className="h-10 w-2/3 max-w-[75%] rounded-xl" />
        </div>
      ))}
    </div>
  );
}

// The offer-card slot (CHAT-03/D-05) is OfferCard (05-07): the bubble-styled
// block aligned to its author's side (the group flow aligns it) with the full
// state matrix — the interior 05-06 reserved is filled without structural
// change to the list.

// One bubble (E5/E6): own right-filled neutral with the 2px accent
// left-border marker (D-10, the 18-04 restyle — the own-ness marker, NOT a
// state marker: it rides firm AND optimistic own sends and STAYS on failed
// sends, whose destructive retry ring remains the failure signal),
// counterpart left-outlined unchanged, both wrapping (whitespace-pre-wrap,
// never truncate — the 2000-char shared cap bounds the worst case). Optimistic
// sends render dimmed without a timestamp until the REST ack firms them;
// failed sends carry the destructive retry ring and the tap-to-retry line.
function Bubble({
  row,
  myId,
  counterpartName,
  onRetry,
  offers,
}: {
  row: ChatRow;
  myId: string | null;
  counterpartName: string;
  onRetry: (entry: OutgoingMessage) => void;
  offers: OfferSurface;
}) {
  if (row.type === "optimistic") {
    const { entry } = row;
    const failed = entry.status === "failed";
    const bubbleClass = `max-w-full rounded-xl px-3 py-2 text-left text-base whitespace-pre-wrap border-l-2 border-l-primary bg-secondary text-secondary-foreground ${
      failed ? "ring-destructive ring-1" : "opacity-60"
    }`;
    return (
      <div className="flex max-w-[75%] flex-col items-end gap-0.5">
        {failed ? (
          <button
            type="button"
            className={`cursor-pointer ${bubbleClass}`}
            onClick={() => onRetry(entry)}
          >
            {entry.body}
          </button>
        ) : (
          <div className={bubbleClass}>{entry.body}</div>
        )}
        {failed && (
          <span className="text-sm text-destructive">{NOT_SENT_COPY}</span>
        )}
      </div>
    );
  }
  const message = row.message;
  if (message.kind === "OFFER") {
    return (
      <OfferCard
        message={message}
        myUserId={myId}
        counterpartName={counterpartName}
        listingStatus={offers.listingStatus}
        offerPending={offers.offerPending}
        pendingAction={offers.pendingAction}
        onAccept={offers.onAccept}
        onDecline={offers.onDecline}
        onCounter={offers.onCounter}
      />
    );
  }
  const mine = message.senderId === myId;
  return (
    <div
      className={`max-w-[75%] rounded-xl px-3 py-2 text-base whitespace-pre-wrap ${
        mine
          ? "border-l-2 border-l-primary bg-secondary text-secondary-foreground"
          : "bg-card text-foreground ring-1 ring-border"
      }`}
    >
      {message.body}
    </div>
  );
}

// One group: system notes render centered between runs (E10 — sender-less, no
// bubble, 14px muted, 8px vertical margins); counterpart runs lead with the
// 32px initials avatar; the run's ONE timeAgo renders under the last bubble
// when that bubble is server truth (optimistic tails defer the timestamp).
function MessageGroupView({
  group,
  myId,
  counterpartName,
  onRetry,
  offers,
}: {
  group: MessageGroup;
  myId: string | null;
  counterpartName: string;
  onRetry: (entry: OutgoingMessage) => void;
  offers: OfferSurface;
}) {
  if (group.systemBody !== null) {
    return (
      <p className="my-2 text-center text-sm text-muted-foreground">
        {group.systemBody}
      </p>
    );
  }
  const mine = group.senderId === myId;
  const lastRow = group.rows[group.rows.length - 1];
  const lastServer =
    lastRow?.type === "server" && lastRow.message.kind !== "SYSTEM"
      ? lastRow.message
      : null;
  return (
    <div
      className={`flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}
    >
      {!mine && (
        <div
          aria-hidden="true"
          className="flex size-8 flex-none items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground"
        >
          {initialsOf(counterpartName)}
        </div>
      )}
      {group.rows.map((row) => (
        <Bubble
          key={rowKey(row)}
          row={row}
          myId={myId}
          counterpartName={counterpartName}
          onRetry={onRetry}
          offers={offers}
        />
      ))}
      {lastServer && (
        <span
          className="text-sm text-muted-foreground"
          title={fullTimestamp(lastServer.createdAt)}
        >
          {timeAgoLabel(lastServer.createdAt)}
        </span>
      )}
    </div>
  );
}

// E5 populated + empty + error + loading, over the keyset history: pages fetch
// newest-first and grow OLDER via fetchNextPage ("Load earlier messages"); the
// flatten reverses both levels so the DOM reads oldest -> newest. Auto-scroll
// follows the bottom on open and on new tails while the user is already near
// the bottom — reading older history is never yanked.
function MessageList({
  messages,
  outgoing,
  myId,
  counterpartName,
  onRetry,
  offers,
}: {
  messages: ReturnType<typeof useChatMessages>;
  outgoing: OutgoingMessage[];
  myId: string | null;
  counterpartName: string;
  onRetry: (entry: OutgoingMessage) => void;
  offers: OfferSurface;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);

  const rows = useMemo<ChatRow[]>(() => {
    // Pages fetch newest-first and grow OLDER; reverse both levels so the DOM
    // reads oldest -> newest, then append the optimistic sends (they render
    // after the history, as the newest tails).
    const serverRows: ChatRow[] = (messages.data?.pages ?? [])
      .slice()
      .reverse()
      .flatMap((page) => page.messages.slice().reverse())
      .map((message) => ({ type: "server", message }) as ChatRow);
    return [
      ...serverRows,
      ...outgoing.map((entry) => ({ type: "optimistic", entry }) as ChatRow),
    ];
  }, [messages.data, outgoing]);

  const tailKey = rows.length > 0 ? rowKey(rows[rows.length - 1]) : "";

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [tailKey]);

  return (
    // The list IS the scroll container (E5 overflow) — long histories and
    // wrapped long messages never clip.
    <div
      ref={listRef}
      onScroll={() => {
        const el = listRef.current;
        if (!el) return;
        nearBottomRef.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < 120;
      }}
      className="flex-1 overflow-y-auto px-4 py-3"
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-2">
        {messages.isPending ? (
          <ListSkeleton />
        ) : messages.isError ? (
          // E5 error: the destructive Alert STAYS (row/panel scope inside the
          // list) and its copy splits two-tone (19-05 WR-03 sweep) — cause +
          // next step with EXPLICIT inks on BOTH spans: the destructive
          // variant forces *:data-[slot=alert-description]:text-destructive
          // onto the description subtree (alert.tsx:14-17), so a plain cause
          // span would inherit destructive red. Try again re-fires the
          // history query; a socket reconnect ALSO invalidates this key via
          // the bridge so fan-out resumes against server truth.
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>
                <span className="text-foreground">{NETWORK_ERROR_CAUSE}</span>{" "}
                <span className="text-muted-foreground">
                  {NETWORK_ERROR_NEXT_STEP}
                </span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => void messages.refetch()}
              >
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        ) : rows.length === 0 ? (
          // E5 empty: a fresh room is usable the moment it exists (D-04) —
          // the documented line above the composer; the offer affordance
          // (05-07) stays available.
          <p className="my-2 text-center text-sm text-muted-foreground">
            {EMPTY_ROOM_COPY}
          </p>
        ) : (
          <>
            {messages.hasNextPage && (
              // Load earlier (E5 loading): centered outline sm button at the
              // list top; busy "Loading…" + disabled while the older page
              // fetches; exhausted history renders nothing.
              <div className="flex justify-center pb-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={messages.isFetchingNextPage}
                  onClick={() => void messages.fetchNextPage()}
                >
                  {messages.isFetchingNextPage
                    ? "Loading…"
                    : "Load earlier messages"}
                </Button>
              </div>
            )}
            {buildGroups(rows, myId).map((group) => (
              <MessageGroupView
                key={group.key}
                group={group}
                myId={myId}
                counterpartName={counterpartName}
                onRetry={onRetry}
                offers={offers}
              />
            ))}
          </>
        )}
      </div>
    </div>
  );
}

// timeAgoLabel renders the run's single timestamp via the shared ladder.

// --- Composer bar (S8, E6) ------------------------------------------------------

// One row: the Make-an-Offer affordance (outline sm, adaptive label — D-09)
// · the flex-1 single-line Input · the default icon send Button. Enter
// submits via implicit form submit; the destructive message-429 alert mounts
// in the single slot directly above the composer row. The input clears
// immediately on submit — rapid sends are independent REST calls (the input
// never blocks).
function Composer({
  alert,
  onSend,
  offerAffordance,
}: {
  alert: string | null;
  onSend: (body: string) => void;
  offerAffordance: ReactNode;
}) {
  const [input, setInput] = useState("");
  return (
    <div className="border-t border-border px-4 py-3">
      {alert && (
        <Alert variant="destructive" className="mb-2">
          <AlertDescription>{alert}</AlertDescription>
        </Alert>
      )}
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const body = input;
          setInput(""); // the input clears immediately on submit (E6)
          onSend(body);
        }}
      >
        {/* The D-09 affordance slot: visible only while the listing is
            AVAILABLE and no offer mutation is pending (E8 — a superseding
            offer cannot race its predecessor's resolution). */}
        {offerAffordance}
        <Input
          aria-label="Message"
          placeholder="Message…"
          value={input}
          maxLength={2000}
          onChange={(event) => setInput(event.target.value)}
          className="flex-1"
        />
        <Button
          type="submit"
          size="icon"
          aria-label="Send message"
          disabled={!input.trim()}
        >
          <Send aria-hidden="true" />
        </Button>
      </form>
    </div>
  );
}

export function ChatRoomPage() {
  const params = useParams();
  const roomId = params.roomId ?? "";
  const queryClient = useQueryClient();
  const myId = useSession((s) => s.user?.id ?? null);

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

  // Live fan-out wiring (CHAT-02): the membership join is the ONLY
  // client->server business event. (Re-)emit on connect and on room change —
  // a reconnect is a NEW connection, so the active room must re-join before
  // the server's presence snapshot and message fan-out reach this client.
  const connected = useSocketConnected();
  useEffect(() => {
    if (!connected) return;
    socket.emit("chat:join", { roomId });
  }, [roomId, connected]);

  const room = useChatRoom(roomId);
  const messages = useChatMessages(roomId);

  // 404 parity selects the gone state from either door (room detail or
  // history); every other failure is retryable.
  const gone =
    (room.error instanceof ChatApiError && room.error.status === 404) ||
    (messages.error instanceof ChatApiError && messages.error.status === 404);

  // The REST-first send lifecycle (E6): optimistic entry -> mutateAsync ->
  // the ack firms it (append dedupes the echo by server id; the optimistic
  // twin retires) -> failure flags the entry for the retry ring. 429 mounts
  // the rate-limit alert; a thrown fetch (network down) mounts the standard
  // network copy — other server failures leave the feedback on the bubble.
  const [composerAlert, setComposerAlert] = useState<string | null>(null);
  const postMessage = usePostMessage(roomId);

  function runSend(body: string, tempId: string): void {
    postMessage.mutate(body, {
      onSuccess: (server) => {
        appendMessageToCache(queryClient, server);
        removeOutgoingMessage(queryClient, roomId, tempId);
      },
      onError: (error) => {
        markOutgoingFailed(queryClient, roomId, tempId);
        if (error instanceof ChatApiError && error.status === 429) {
          setComposerAlert(MESSAGE_RATE_LIMIT_COPY);
        } else if (!(error instanceof ChatApiError)) {
          setComposerAlert(NETWORK_ERROR_COPY);
        }
      },
    });
  }

  function sendMessage(body: string): void {
    const trimmed = body.trim();
    if (!trimmed) return;
    setComposerAlert(null);
    const tempId = nextTempId();
    pushOutgoingMessage(queryClient, roomId, {
      tempId,
      body: trimmed,
      status: "sending",
    });
    runSend(trimmed, tempId);
  }

  function retryMessage(entry: OutgoingMessage): void {
    setComposerAlert(null);
    markOutgoingSending(queryClient, roomId, entry.tempId);
    runSend(entry.body, entry.tempId);
  }

  const counterpartName = room.data?.counterpart.displayName ?? "Student";
  const outgoing = useOutgoingMessages(roomId);

  // S-report (06-04): the room's report-counterpart entry point. The open
  // USER-report state query (D-08 server truth — the same
  // ["reports","state",targetType,targetId] pattern as the detail triggers)
  // keys on counterpart.id (already on the Phase 5 chat wire — no widening
  // needed); the room surface requires auth, so there is no visitor branch.
  // A failed state read degrades silently to the enabled control — a
  // duplicate submit re-dedupes server-side (the idempotent 200 ack).
  const counterpartId = room.data?.counterpart.id ?? "";
  const counterpartReport = useQuery({
    queryKey: ["reports", "state", "USER", counterpartId],
    enabled: counterpartId !== "" && myId !== null,
    queryFn: () => fetchOpenReportState("USER", counterpartId),
  });
  const counterpartReported = counterpartReport.data?.open ?? false;
  const [reportDialogOpen, setReportDialogOpen] = useState(false);

  // The make/counter offer flow (CHAT-03, 05-07 Task 2): one dialog for both
  // entry points — the composer affordance and a card's Counter action — with
  // the adaptive title. Errors mount INSIDE the dialog (E8): the dialog stays
  // open and the amount is preserved; the caller closes on success only.
  const makeOffer = useMakeOffer(roomId);
  const [amountDialog, setAmountDialog] = useState<{
    open: boolean;
    title: OfferDialogTitle;
  }>({ open: false, title: "Make an offer" });
  const [dialogError, setDialogError] = useState<string | null>(null);

  function openOfferDialog(title: OfferDialogTitle): void {
    setDialogError(null);
    setAmountDialog({ open: true, title });
  }

  function submitOffer(amountPaise: number): void {
    setDialogError(null);
    makeOffer.mutate(
      { amount: amountPaise },
      {
        onSuccess: () => {
          setAmountDialog((prev) => ({ ...prev, open: false }));
        },
        onError: (error) => {
          // The dialog stays open, the amount preserved (E8): the 429 mounts
          // its fixed copy, other server failures the verbatim message, a
          // thrown fetch the standard network alert.
          if (error instanceof ChatApiError && error.status === 429) {
            setDialogError(OFFER_RATE_LIMIT_COPY);
          } else if (error instanceof ChatApiError) {
            setDialogError(error.message);
          } else {
            setDialogError(NETWORK_ERROR_COPY);
          }
        },
      },
    );
  }

  // The resolution wiring (CHAT-03, 05-07 Task 3): accept opens the phase's
  // ONLY confirmation dialog (E9); decline runs directly (recoverable); the
  // resolution alert (server message verbatim, fallback constant) mounts in
  // the room-level slot per E7 — the card stays mounted and the SAME
  // invalidation in the hooks re-renders server truth (409 self-correction).
  const acceptOffer = useAcceptOffer(roomId);
  const declineOffer = useDeclineOffer(roomId);
  const [pendingAccept, setPendingAccept] = useState<Extract<
    Message,
    { kind: "OFFER" }
  > | null>(null);
  const [offerAlert, setOfferAlert] = useState<string | null>(null);

  function offerErrorMessage(error: unknown): string {
    return error instanceof ChatApiError
      ? error.message
      : OFFER_CONFLICT_FALLBACK;
  }

  function handleAccept(offerId: string): void {
    const offerMessage = findOfferMessage(messages.data, offerId);
    if (!offerMessage) return;
    setOfferAlert(null);
    setPendingAccept(offerMessage);
  }

  function confirmAccept(): void {
    if (!pendingAccept) return;
    acceptOffer.mutate(
      { offerId: pendingAccept.offer.id },
      {
        // E7: a failed accept mounts the server message (verbatim, fallback
        // constant) in the room-level slot — the card stays mounted and the
        // hook's shared invalidation re-renders current truth.
        onError: (error) => setOfferAlert(offerErrorMessage(error)),
        // The dialog closes on ANY resolution (E9); the success re-render
        // comes from the hooks' invalidation.
        onSettled: () => setPendingAccept(null),
      },
    );
  }

  function handleDecline(offerId: string): void {
    setOfferAlert(null);
    declineOffer.mutate(
      { offerId },
      {
        onError: (error) => setOfferAlert(offerErrorMessage(error)),
      },
    );
  }

  // The room-wide offer surface (CHAT-03, 05-07): offerPending composes ALL
  // THREE offer mutations so every offer action across the room disables
  // while any runs (double-accept impossible); pendingAction marks the
  // in-flight resolution button with its busy label.
  const offerPending =
    makeOffer.isPending || acceptOffer.isPending || declineOffer.isPending;
  const pendingAction: PendingOfferAction | null =
    acceptOffer.isPending && acceptOffer.variables
      ? { offerId: acceptOffer.variables.offerId, action: "accept" }
      : declineOffer.isPending && declineOffer.variables
        ? { offerId: declineOffer.variables.offerId, action: "decline" }
        : null;
  const offers: OfferSurface = {
    listingStatus: room.data?.listing.status ?? null,
    offerPending,
    pendingAction,
    onAccept: handleAccept,
    onDecline: handleDecline,
    onCounter: (_offerId) => openOfferDialog("Counter offer"),
  };

  // D-09 affordance: outline sm beside the composer, label adaptive per the
  // live offer's author, HIDDEN when the listing status ≠ AVAILABLE (D-04 —
  // both parties) and while any offer mutation is pending (E8).
  const liveOffer = useMemo(
    () => findLiveOffer(messages.data),
    [messages.data],
  );
  const offerLabel =
    liveOffer && liveOffer.senderId !== myId
      ? "Counter offer"
      : "Make an offer";
  const offerAffordance =
    room.data?.listing.status === "AVAILABLE" && !offerPending ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="flex-none"
        onClick={() => openOfferDialog(offerLabel)}
      >
        {offerLabel}
      </Button>
    ) : null;

  return (
    // Full-height column under the h-14 shell: header pinned -> banner ->
    // list (the scroll container) -> composer bar pinned.
    <main data-slot="chat-room" className="flex min-h-0 flex-1 flex-col">
      <RoomHeader
        room={room.data ?? null}
        pending={room.isPending}
        counterpartReported={counterpartReported}
        onReportCounterpart={() => setReportDialogOpen(true)}
      />
      <ConnectionBanner />
      {gone ? (
        <GoneState />
      ) : room.isError ? (
        // WR-03 heading derivation (the ChatsHubPage idiom): the parsed
        // server message rides the ErrorState heading VERBATIM when present;
        // a message equal to the combined sentinel (or a non-Error) routes to
        // the fixed cause — API codes never headline.
        <RoomError
          heading={
            room.error instanceof Error &&
            room.error.message !== NETWORK_ERROR_COPY
              ? room.error.message
              : NETWORK_ERROR_CAUSE
          }
          onRetry={() => void room.refetch()}
        />
      ) : (
        <>
          <MessageList
            messages={messages}
            outgoing={outgoing}
            myId={myId}
            counterpartName={counterpartName}
            onRetry={retryMessage}
            offers={offers}
          />
          {/* E7 room-level slot: a failed accept/decline mounts the server
              message (fallback constant) here — the card stays mounted and
              the hooks' shared invalidation re-renders server truth. */}
          {offerAlert && (
            <div className="px-4 pb-2">
              <Alert variant="destructive">
                <AlertDescription>{offerAlert}</AlertDescription>
              </Alert>
            </div>
          )}
          <Composer
            alert={composerAlert}
            onSend={sendMessage}
            offerAffordance={offerAffordance}
          />
          <OfferAmountDialog
            open={amountDialog.open}
            onOpenChange={(next) => {
              if (!next) setAmountDialog((prev) => ({ ...prev, open: false }));
            }}
            title={amountDialog.title}
            busy={makeOffer.isPending}
            error={dialogError}
            onSubmit={submitOffer}
          />
          <AcceptConfirmDialog
            open={pendingAccept !== null}
            onOpenChange={(next) => {
              if (!next) setPendingAccept(null);
            }}
            amount={pendingAccept?.offer.amount ?? 0}
            listingTitle={room.data?.listing.title ?? ""}
            buyerName={counterpartName}
            busy={acceptOffer.isPending}
            onConfirm={confirmAccept}
          />
          {/* S-report (06-04): the shared report dialog on the counterpart
              USER target — mount-per-open (a failed attempt never seeds the
              next open); the dialog's settle-time invalidation re-renders the
              header's Reported state from server truth. A failed POST keeps
              the room rendered (the alert mounts INSIDE the dialog — the
              room surface never blocks, E4). */}
          {reportDialogOpen && (
            <ReportDialog
              open
              onOpenChange={(next) => {
                if (!next) setReportDialogOpen(false);
              }}
              targetType="USER"
              targetId={counterpartId}
              title={`Report ${counterpartName}`}
            />
          )}
        </>
      )}
    </main>
  );
}
