import {
  MODERATION_ACTION_LABELS,
  REPORT_REASON_LABELS,
  type AdminQueueRow,
} from "@lnm/shared";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ImagePlus, Loader2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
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
import { useSession } from "../stores/session";
import {
  banUser,
  dismissReport,
  fetchAdminQueue,
  takedownListing,
  AdminApiError,
} from "../lib/adminApi";
import { BanConfirmDialog, TakeDownConfirmDialog } from "./ModerationDialogs";

// S-admin moderation queue (SAFE-02 client half, 06-05; UI-SPEC §S-admin is the
// binding source): the /admin hub inside the AppShell. One divide-y list,
// newest-first (server order) — evidence-view rows for admins ONLY (the route's
// RequireAuth + role gate is UX-only; the server's router-level
// requireAuth()+requireAdmin stays authoritative, and a 403 from any admin API
// mounts this page's ErrorState heading — the parsed server copy verbatim).
//
// Rows carry the target block (LISTING: 48px thumb + truncated title + muted
// price — the title links ONLY while the listing is live; USER: 32px initials
// avatar + truncated name with the "Student" fallback), the report meta (reason
// Badge outline from the shared REPORT_REASON_LABELS, optional detail text that
// wraps FULLY — moderation evidence never truncates — and the reporter byline
// "Reported by {name} · {timeAgo}"; admins see who reported, the reported party
// never does, T-06-11).
//
// OPEN rows render the action row: Take down listing + Ban seller (LISTING) /
// Ban user (USER) — destructive sm — and Dismiss report (outline sm, NO
// confirmation). Ban is suppressed client-side when the target is the viewer,
// its row carries role ADMIN (Pitfall 2), or the seller id is UNRESOLVABLE —
// a member-seeded stale LISTING targetId (POST /api/reports accepts any
// non-empty id with no FK) maps to listing:null on the wire, and there is
// nothing to ban. The server re-checks all of it regardless (409). A target
// gone since reporting swaps Take down listing for the muted line "Listing no
// longer available" while Dismiss stays — and the stale-id case degrades the
// SAME way (the shared contract's promise, report.ts:73): the gone line
// renders, no Ban, and the row plus the rest of the queue render normally.
// Resolved rows render the action Badge (shared MODERATION_ACTION_LABELS) +
// the D-04 audit byline "by {adminName} · {timeAgo}" and NO action buttons.
//
// Restyle wave (18-05): the h1 re-housed into the PageHeader masthead; the
// page-scope queue failure (the 403 requireAdmin copy verbatim per D-02, else
// the fixed network cause) re-housed into ErrorState (the WR-03
// server-message convention, the 18-03/18-04 sibling precedent) with the ONE
// "Try again" re-firing the queue query; the empty re-housed into EmptyState
// WITHOUT an action (the good state keeps NO CTA — E5); a failed dialog-less
// dismiss STAYS the destructive Alert above the list (Alert = row/panel
// scope, ErrorState = page scope); resolved rows stamp their action on the
// D-13 stamp signature (variant "stamp", muted ink — the Area-2 stamp
// component, never a second treatment); the report-reason Badge stays a
// category chip (outline).
//
// Server-truth posture (the 04-04 rule extends to moderation): success closes
// the owning dialog and invalidates the queue + touched surfaces — rows, stamps,
// and 404 states flip from REST, NEVER an optimistic flip. No mutation uses the
// optimistic-cache-write hook. Per-row pending scope: while ONE row's mutation
// is in flight that row's actions all disable; other rows stay interactive.
// Irreversible actions get the friction point: the Take down/Ban confirm dialogs
// (ModerationDialogs — the ConfirmDeleteDialog composition verbatim); Dismiss
// runs directly.

// Copywriting Contract rows (binding). NETWORK_ERROR_COPY is split into
// cause/next-step for the ErrorState re-house (the FeedPage P10 precedent);
// the combined constant stays the WR-03 sentinel — the AdminApiError fallback
// and the dismiss-failure Alert keep it.
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const NETWORK_ERROR_CAUSE = "Can't reach the marketplace";
const NETWORK_ERROR_NEXT_STEP = "Check your connection and try again.";
const EMPTY_HEADING = "No open reports";
const EMPTY_BODY =
  "When members report listings or users, they'll show up here for review.";
const GONE_LISTING_COPY = "Listing no longer available";
// STATES-03 stale-data label (19-03; the 19-CONTEXT byte lock — em dash
// U+2014, no period, no action verb): the muted list-surface truth shown
// while offline AND the query holds rendered data. Text-only row at the
// 14px label rung (never text-xs); the isSuccess gate keeps it off
// skeletons/errors by construction; it clears when the reconnect refetch
// lands fresh data. Co-exists with the shell OfflineBanner by design (two
// inks: warning strip vs muted row).
const OFFLINE_LABEL = "Offline — showing saved data";

/** Initials for the avatar circle — the seller-card pattern
 * (ListingDetailPage.initialsOf; a local copy keeps the queue self-contained). */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0]?.charAt(0) ?? "";
  const last =
    words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

// First-load skeleton — 5 row-shaped placeholders in real list positions
// (48px/32px square + two text bars): never a spinner-only page, never a flash
// of the empty state (UI-SPEC E5).
function RowSkeleton({ sizeClass }: { sizeClass: string }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3" aria-hidden="true">
      <Skeleton className={`${sizeClass} flex-none rounded-md`} />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </div>
  );
}

/** The ban suppression rule (Pitfall 2, UI half): no Ban button for a target
 * that IS the viewer or whose row carries role ADMIN. LISTING rows carry no
 * seller role on the wire (the target block is null there) — the role clause
 * only ever fires on USER rows; the server re-checks BOTH regardless (409).
 *
 * The null clause (CR-03): a stale LISTING target — a member-seeded targetId
 * matching no Listing row, which the queue maps to listing:null (report.ts:73
 * promises the queue degrades on it) — has NO resolvable seller to ban, so Ban
 * is suppressed and the whole-app crash the old non-null assertion invited is
 * unreachable by construction. The gone-but-resolvable case (listing present,
 * live:false) is untouched: it still renders "Ban seller". */
function banSuppressed(row: AdminQueueRow, viewerId: string | null): boolean {
  const targetId =
    row.targetType === "USER" ? row.targetId : (row.listing?.sellerId ?? null);
  if (targetId === null) return true;
  if (targetId !== null && targetId === viewerId) return true;
  return row.user?.role === "ADMIN";
}

export function AdminQueuePage() {
  const queryClient = useQueryClient();
  const sessionUser = useSession((s) => s.user);

  // STATES-03 (19-03): the ONE offline source (19-02's hook) — gates the
  // stale-data label below together with the queue query's isSuccess.
  const isOffline = useIsOffline();

  const queue = useQuery({
    queryKey: ["admin", "reports"],
    queryFn: fetchAdminQueue,
    placeholderData: keepPreviousData,
  });

  // Mount-per-open dialog state (the 06-04 ReportDialog rule): the state
  // carries the tapped row's action payload; closing flips it null so a
  // failed attempt never seeds the next open.
  const [pendingTakedown, setPendingTakedown] = useState<{
    reportId: string;
    listingId: string;
    title: string;
  } | null>(null);
  const [pendingBan, setPendingBan] = useState<{
    reportId: string;
    userId: string;
    name: string;
  } | null>(null);

  // The server-truth invalidation set: the queue itself, every listing surface
  // (detail 404 state, feed, seller hub stamps, saved rows), and the member
  // report-state keys so "Reported" triggers re-arm from REST (the 06-04
  // ['reports','state',…] contract). Success ONLY — never an optimistic flip.
  function invalidateModerationSurfaces(): void {
    void queryClient.invalidateQueries({ queryKey: ["admin", "reports"] });
    void queryClient.invalidateQueries({ queryKey: ["listing"] });
    void queryClient.invalidateQueries({ queryKey: ["listings"] });
    void queryClient.invalidateQueries({ queryKey: ["my-listings"] });
    void queryClient.invalidateQueries({ queryKey: ["favorites"] });
    void queryClient.invalidateQueries({ queryKey: ["reports"] });
  }

  const takedownMutation = useMutation({
    mutationFn: async ({
      listingId,
    }: {
      reportId: string;
      listingId: string;
    }) => {
      await takedownListing(listingId);
    },
    onSuccess: () => {
      setPendingTakedown(null);
      invalidateModerationSurfaces();
    },
    // onError: the dialog STAYS open with the destructive alert inside —
    // server message verbatim (AdminApiError carries the parsed copy).
  });

  const banMutation = useMutation({
    mutationFn: async ({ userId }: { reportId: string; userId: string }) => {
      await banUser(userId);
    },
    onSuccess: () => {
      setPendingBan(null);
      invalidateModerationSurfaces();
    },
  });

  const dismissMutation = useMutation({
    mutationFn: async (reportId: string) => {
      await dismissReport(reportId);
    },
    onSuccess: invalidateModerationSurfaces,
    // No dialog to close; the page alert slot below names the failure and
    // the row stays OPEN until the invalidated refetch says otherwise.
  });

  const rows = queue.data ?? [];
  // WR-03 server-message convention (the P10/18-03/18-04 sibling precedent):
  // the parsed server message renders verbatim in the ErrorState heading when
  // present (all !ok responses ride AdminApiError — the 403 requireAdmin copy
  // verbatim per D-02); the fixed cause renders otherwise (a raw thrown fetch
  // falls back to the combined sentinel, so the comparison routes it to the
  // cause).
  const queueError =
    queue.error instanceof AdminApiError
      ? queue.error.message
      : NETWORK_ERROR_COPY;
  const queryErrorHeading =
    queue.isError && queueError !== NETWORK_ERROR_COPY
      ? queueError
      : NETWORK_ERROR_CAUSE;
  // The mutation-failure Alert keeps the row/panel scope rule (ErrorState
  // replaces the page only — the MyListingsPage precedent): a failed
  // dialog-less dismiss renders the destructive Alert above the list, NO
  // "Try again" (the affordance belongs to the query failure's ErrorState).
  const pageError = dismissMutation.isError
    ? dismissMutation.error instanceof AdminApiError
      ? dismissMutation.error.message
      : NETWORK_ERROR_COPY
    : null;

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6">
      <div className="flex flex-col gap-4">
        {/* PageHeader masthead (18-05): title only — no meta/actions slots. */}
        <PageHeader title="Moderation" />

        {pageError && (
          <Alert variant="destructive">
            <AlertDescription>{pageError}</AlertDescription>
          </Alert>
        )}

        {queue.isPending ? (
          // First load: row-shaped skeletons in real list positions.
          <div className="divide-y divide-border">
            {[0, 1, 2, 3, 4].map((index) => (
              <RowSkeleton
                key={index}
                sizeClass={index % 2 === 0 ? "size-12" : "size-8"}
              />
            ))}
          </div>
        ) : queue.isError ? (
          // Page-scope queue failure (the 18-03/18-04 sibling precedent):
          // re-housed into ErrorState — the parsed server message verbatim in
          // the heading slot when present (the 403 requireAdmin copy), the
          // fixed cause otherwise; body = the next-step sentence; the ONE
          // "Try again" re-fires the queue query. No rows render from stale
          // data.
          <div className="mt-6">
            <ErrorState
              heading={queryErrorHeading}
              body={NETWORK_ERROR_NEXT_STEP}
              action={
                <Button type="button" onClick={() => void queue.refetch()}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : (
          <>
            {/* STATES-03 stale-data label (19-03): ONE mount at the
                data-region top; the isSuccess gate excludes skeletons/errors
                by construction and the label clears when the reconnect
                refetch lands fresh data. */}
            {isOffline && queue.isSuccess && (
              <p role="status" className="text-sm text-muted-foreground">
                {OFFLINE_LABEL}
              </p>
            )}
            {rows.length === 0 ? (
              // Empty queue — the good state; NO CTA (UI-SPEC E5). Re-housed
              // into the EmptyState geometry (18-05) rendered WITHOUT an
              // action — the absent action renders no button shell.
              <div className="mt-6">
                <EmptyState heading={EMPTY_HEADING} body={EMPTY_BODY} />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {rows.map((row) => {
                  // Per-row pending scope: THIS row's actions all disable while
                  // its mutation is in flight; other rows stay interactive (E6).
                  const rowPending =
                    (takedownMutation.isPending &&
                      takedownMutation.variables?.reportId === row.id) ||
                    (banMutation.isPending &&
                      banMutation.variables?.reportId === row.id) ||
                    (dismissMutation.isPending &&
                      dismissMutation.variables === row.id);
                  const open = row.status === "OPEN";
                  const reporterName = row.reporterName ?? "Student";
                  return (
                    <div key={row.id} className="flex flex-col gap-2 px-4 py-3">
                      {/* Target block — LISTING thumb or USER initials. */}
                      {row.targetType === "LISTING" && row.listing ? (
                        <div className="flex items-center gap-3">
                          {row.listing.coverPublicId ? (
                            <img
                              src={deliveryUrl(
                                row.listing.coverPublicId,
                                "card",
                              )}
                              alt=""
                              className="size-12 flex-none rounded-md object-cover"
                            />
                          ) : (
                            <div className="flex size-12 flex-none items-center justify-center rounded-md bg-muted text-muted-foreground">
                              <ImagePlus aria-hidden="true" />
                            </div>
                          )}
                          <div className="flex min-w-0 flex-col">
                            {/* The title links ONLY while the listing is live —
                            a tombstoned/deleted target renders plain text. */}
                            {row.listing.live ? (
                              <Link
                                to={`/listings/${row.listing.slug}`}
                                className="w-fit truncate text-sm font-semibold hover:underline"
                                title={row.listing.title}
                              >
                                {row.listing.title}
                              </Link>
                            ) : (
                              <span
                                className="truncate text-sm font-semibold"
                                title={row.listing.title}
                              >
                                {row.listing.title}
                              </span>
                            )}
                            <span className="text-sm text-muted-foreground">
                              {formatPrice(row.listing.price)}
                            </span>
                          </div>
                        </div>
                      ) : row.user ? (
                        <div className="flex items-center gap-3">
                          <div
                            className="flex size-8 flex-none items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground"
                            aria-hidden="true"
                          >
                            {initialsOf(row.user.displayName ?? "Student")}
                          </div>
                          <span
                            className="truncate text-sm font-semibold"
                            title={row.user.displayName ?? "Student"}
                          >
                            {row.user.displayName ?? "Student"}
                          </span>
                        </div>
                      ) : null}

                      {/* Report meta — reason badge, optional detail (wraps FULLY:
                      moderation evidence never truncates), reporter byline. */}
                      <div className="flex flex-col gap-1">
                        <Badge variant="outline" className="w-fit">
                          {REPORT_REASON_LABELS[row.reason]}
                        </Badge>
                        {row.detail && (
                          <p className="text-sm break-words">{row.detail}</p>
                        )}
                        <p className="text-sm text-muted-foreground">
                          Reported by {reporterName} · {timeAgo(row.createdAt)}
                        </p>
                      </div>

                      {open ? (
                        <div className="flex flex-wrap gap-2">
                          {row.targetType === "LISTING" ? (
                            row.listing?.live ? (
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                disabled={rowPending}
                                onClick={() => {
                                  takedownMutation.reset();
                                  setPendingTakedown({
                                    reportId: row.id,
                                    listingId: row.targetId,
                                    // Belt-and-braces: this button only renders
                                    // when the listing is present AND live, so the
                                    // fallback is unreachable — but a click
                                    // handler must be structurally incapable of a
                                    // TypeError on wire data.
                                    title: row.listing?.title ?? "",
                                  });
                                }}
                              >
                                Take down listing
                              </Button>
                            ) : (
                              // Gone since reporting (tombstoned/deleted) — or a
                              // member-seeded stale targetId with no Listing row
                              // (listing null on the wire) — the SAME muted degrade
                              // line; the row degrades, never breaks; Dismiss stays
                              // below.
                              <span className="self-center text-sm text-muted-foreground">
                                {GONE_LISTING_COPY}
                              </span>
                            )
                          ) : null}
                          {!banSuppressed(row, sessionUser?.id ?? null) && (
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              disabled={rowPending}
                              onClick={() => {
                                banMutation.reset();
                                setPendingBan({
                                  reportId: row.id,
                                  userId:
                                    row.targetType === "USER"
                                      ? row.targetId
                                      : // Belt-and-braces: suppression (the null
                                        // clause in banSuppressed) already keeps
                                        // this branch off listing:null rows, but a
                                        // click handler must be structurally
                                        // incapable of a TypeError on wire data.
                                        (row.listing?.sellerId ?? ""),
                                  // LISTING rows carry no seller name on the wire —
                                  // the {name} Student fallback (UI-SPEC E6).
                                  name: row.user?.displayName ?? "Student",
                                });
                              }}
                            >
                              {row.targetType === "USER"
                                ? "Ban user"
                                : "Ban seller"}
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={rowPending}
                            aria-busy={
                              (dismissMutation.isPending &&
                                dismissMutation.variables === row.id) ||
                              undefined
                            }
                            onClick={() => {
                              // No confirmation — dismiss is the frictionless
                              // outcome; busy label while in flight.
                              dismissMutation.reset();
                              dismissMutation.mutate(row.id);
                            }}
                          >
                            {dismissMutation.isPending &&
                            dismissMutation.variables === row.id ? (
                              <>
                                <Loader2
                                  aria-hidden="true"
                                  className="animate-spin"
                                />
                                Dismissing…
                              </>
                            ) : (
                              "Dismiss report"
                            )}
                          </Button>
                        </div>
                      ) : (
                        // Resolved: the action Badge + the D-04 audit byline, and
                        // NO action buttons. The action Badge rides the D-13
                        // stamp signature (18-05): variant "stamp" + muted ink —
                        // the Area-2 stamp component reused, labels verbatim from
                        // the shared map; the reason Badge above stays a category
                        // chip (outline).
                        row.resolution && (
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge
                              variant="stamp"
                              className="text-muted-foreground"
                            >
                              {MODERATION_ACTION_LABELS[row.resolution.action]}
                            </Badge>
                            <span className="text-sm text-muted-foreground">
                              by {row.resolution.adminName ?? "Student"} ·{" "}
                              {timeAgo(row.resolution.createdAt)}
                            </span>
                          </div>
                        )
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Mount-per-open confirm dialogs (the ConfirmDeleteDialog composition
          verbatim; failures keep the dialog open with the alert inside). */}
      {pendingTakedown && (
        <TakeDownConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setPendingTakedown(null);
          }}
          listingTitle={pendingTakedown.title}
          busy={takedownMutation.isPending}
          error={
            takedownMutation.isError &&
            pendingTakedown.reportId === takedownMutation.variables?.reportId
              ? takedownMutation.error instanceof Error
                ? takedownMutation.error.message
                : NETWORK_ERROR_COPY
              : null
          }
          onConfirm={() =>
            takedownMutation.mutate({
              reportId: pendingTakedown.reportId,
              listingId: pendingTakedown.listingId,
            })
          }
        />
      )}
      {pendingBan && (
        <BanConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setPendingBan(null);
          }}
          userName={pendingBan.name}
          busy={banMutation.isPending}
          error={
            banMutation.isError &&
            pendingBan.reportId === banMutation.variables?.reportId
              ? banMutation.error instanceof Error
                ? banMutation.error.message
                : NETWORK_ERROR_COPY
              : null
          }
          onConfirm={() =>
            banMutation.mutate({
              reportId: pendingBan.reportId,
              userId: pendingBan.userId,
            })
          }
        />
      )}
    </main>
  );
}
