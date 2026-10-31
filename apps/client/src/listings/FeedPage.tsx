import {
  CATEGORY_LABELS,
  CONDITION_LABELS,
  categoryEnum,
  conditionEnum,
  feedResponseSchema,
  hostelEnum,
  type ListingCard as ListingCardData,
} from "@lnm/shared";
import { Popover } from "@base-ui/react/popover";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Button } from "@/button";
import { Card, CardContent } from "@/card";
import { Input } from "@/input";
import { Label } from "@/label";
import { Skeleton } from "@/skeleton";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { formatPrice, rupeesToPaise } from "../lib/priceFormat";
import { useFavoriteSlugs, useFavoriteToggle } from "../lib/useFavorites";
import { useRecentlyViewed } from "../stores/recentlyViewed";
import { useSession } from "../stores/session";
import { CompactCardStrip } from "./compactCardStrip";
import { ListingCard } from "./ListingCard";

// Feed page (UI-SPEC S2, DISC-01/02/04/05/07): the anonymous-capable browse
// surface — chip row (search + 9 category + 5 hostel + 4 condition chips + price
// popover + Clear all), my-hostel explainer, the client-side recently-viewed
// strip, search header, D-01 photo grid of D-02 lean cards, and load-more
// pagination. Every filter/search state is URL-addressable (D-04): params
// round-trip through useSearchParams and the ["listings", params] query key;
// chip/param changes push history so back-button walks states. Server state
// rides useInfiniteQuery over apiFetch (transport unchanged).

// Copywriting Contract rows (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const EMPTY_CAMPUS_BODY =
  "The marketplace is just getting started. Be the first to post something in under a minute.";
const EMPTY_RESULTS_BODY = "Try fewer filters or different keywords.";

// Untrusted URL params (T-03-08 trust boundary): each filter axis must parse
// against the shared enum/number contracts before it reaches the query key or the
// fetch — anything else is treated as absent. The server re-validates whatever it
// receives (feedQuerySchema at the edge), so this is defense-in-depth, not trust.
function enumParam(raw: string | null, options: readonly string[]): string {
  return raw && options.includes(raw) ? raw : "";
}

function priceParam(raw: string | null): string {
  return raw && /^\d+$/.test(raw) ? raw : "";
}

// Price-filter bounds are rupee STRINGS; formatPrice takes integer paise — the
// label path MUST convert first (a direct formatPrice call on the rupee number is
// off by 100x). "0" renders "₹0" here: "Free" is the listing-price copy, not a
// filter-bound label.
function priceBoundLabel(rupees: string): string {
  return Number(rupees) === 0 ? "₹0" : formatPrice(rupeesToPaise(rupees));
}

// First-load skeleton (UI-SPEC): 8 Card-shaped placeholders in the real grid
// positions — never a spinner-only page, never a flash of the empty state.
function SkeletonCard() {
  return (
    <Card size="sm" className="h-full pt-0" aria-hidden="true">
      <Skeleton className="aspect-square w-full rounded-t-xl" />
      <CardContent className="flex flex-col gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </CardContent>
    </Card>
  );
}

// Chip = Button size=sm rounded-full; inactive outline / active secondary
// (accent stays reserved for CTAs). Single-select per axis is the caller's job.
function FilterChip({
  label,
  active,
  onToggle,
}: {
  label: string;
  active: boolean;
  onToggle: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? "secondary" : "outline"}
      className="shrink-0 rounded-full"
      aria-pressed={active}
      onClick={onToggle}
    >
      {label}
    </Button>
  );
}

export function FeedPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const status = useSession((s) => s.status);
  const user = useSession((s) => s.user);

  // Parsed filter state (D-04 URL contract): values are shared-enum keys; min/max
  // are numeric rupee strings.
  const rawQ = searchParams.get("q") ?? "";
  const category = enumParam(
    searchParams.get("category"),
    categoryEnum.options,
  );
  const hostel = enumParam(searchParams.get("hostel"), hostelEnum.options);
  const condition = enumParam(
    searchParams.get("condition"),
    conditionEnum.options,
  );
  const min = priceParam(searchParams.get("min"));
  const max = priceParam(searchParams.get("max"));
  // Raw presence (even an unsanitizable param) keeps the UI in filtered mode so
  // "Clear all" stays reachable to escape hand-edited URLs.
  const hasAnyParam = [
    "q",
    "category",
    "hostel",
    "condition",
    "min",
    "max",
  ].some((key) => (searchParams.get(key) ?? "") !== "");

  // One searchParams writer — a multi-axis commit (price Apply, Clear all) must be
  // a SINGLE history push, never one entry per param.
  const setParams = useCallback(
    (entries: Record<string, string>) => {
      const next = new URLSearchParams(searchParams);
      for (const [key, value] of Object.entries(entries)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      setSearchParams(next); // default push — back-button walks filter states (D-04)
    },
    [searchParams, setSearchParams],
  );

  // Debounced search commit (T-03-09): 300ms before the q param changes. The
  // visible input is a DRAFT of the committed q param, kept together with the q
  // it started from — an external q change (back/forward, Clear all) renders the
  // committed value instead of the stale draft, so no state-sync effect is needed.
  // The committed q is empty or >=2 trimmed chars — a 1-char trimmed input never
  // reaches the API (Open Question 4 resolution, 03-RESEARCH.md).
  const [draft, setDraft] = useState<{ value: string; basedOn: string } | null>(
    null,
  );
  const searchInput = draft && draft.basedOn === rawQ ? draft.value : rawQ;
  const commitQ = useCallback(
    (value: string) => {
      if (value === rawQ) return; // already committed — never push duplicate history
      setParams({ q: value });
    },
    [rawQ, setParams],
  );
  useEffect(() => {
    if (searchInput === rawQ) return; // the draft IS the committed value — nothing pending
    const trimmed = searchInput.trim();
    const timer = setTimeout(() => {
      commitQ(trimmed.length >= 2 ? trimmed : "");
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, rawQ, commitQ]);

  function clearSearch() {
    setDraft(null);
    commitQ("");
  }

  // The feed: one infinite query keyed off the parsed params (Pattern 5).
  const feed = useInfiniteQuery({
    queryKey: ["listings", { q: rawQ, category, hostel, condition, min, max }],
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const usp = new URLSearchParams();
      if (rawQ) usp.set("q", rawQ);
      if (category) usp.set("category", category);
      if (hostel) usp.set("hostel", hostel);
      if (condition) usp.set("condition", condition);
      if (min) usp.set("min", min);
      if (max) usp.set("max", max);
      if (pageParam) usp.set("cursor", pageParam);
      const query = usp.toString();
      const res = await apiFetch(
        query ? `/api/listings?${query}` : "/api/listings",
      );
      if (!res.ok) {
        throw new Error(
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return feedResponseSchema.parse(await res.json());
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const items = useMemo(
    () => feed.data?.pages.flatMap((page) => page.items) ?? [],
    [feed.data],
  );

  // Favorites (FAV-01, 04-05): one light ids snapshot drives every feed heart;
  // the shared toggle mutation is the phase's only optimistic surface (hearts —
  // status is never optimistic). E2/E14: hearts render unsaved and ignore taps
  // while the snapshot loads or has failed, and while any toggle is in flight —
  // no save races the snapshot, no double-toggle. Anonymous visitors keep
  // tappable hearts: their taps redirect (Phase 3 D-03), they never fetch.
  const favoriteSlugs = useFavoriteSlugs();
  const favoriteToggle = useFavoriteToggle();
  const savedSlugs = favoriteSlugs.data ?? [];
  const heartsDisabled =
    favoriteToggle.isPending ||
    favoriteSlugs.isLoading ||
    favoriteSlugs.isError;

  function toggleSave(item: ListingCardData) {
    if (status === "authenticated") {
      favoriteToggle.reset();
      favoriteToggle.mutate({
        slug: item.slug,
        saved: savedSlugs.includes(item.slug),
        // Feed payloads omit status (D-05: AVAILABLE-only) — synthesize the
        // saved shape for the items-cache insert; the onSettled invalidation
        // re-renders server truth immediately after.
        card: {
          ...item,
          status: item.status ?? "AVAILABLE",
          savedAt: new Date().toISOString(),
        },
      });
    } else if (status === "needs-profile") {
      navigate("/auth/profile");
    } else {
      navigate("/auth"); // Phase 3 D-03 visitor rule
    }
  }

  // My-hostel explainer (DISC-05): only when authenticated AND no filter/search
  // is active; hidden for anonymous visitors.
  const showExplainer =
    status === "authenticated" &&
    user !== null &&
    user.hostel !== null &&
    !hasAnyParam;

  // Recently-viewed strip (DISC-07): the client-side store snapshot — no fetch.
  // CompactCardStrip renders nothing at zero, so no placeholder ever shows.
  const recentlyViewed = useRecentlyViewed((s) => s.items);

  // Price chip + popover state (drafts sync from the active params on open).
  const priceActive = min !== "" || max !== "";
  const [priceOpen, setPriceOpen] = useState(false);
  const [draftMin, setDraftMin] = useState(min);
  const [draftMax, setDraftMax] = useState(max);

  function handlePriceOpenChange(open: boolean) {
    setPriceOpen(open);
    if (open) {
      setDraftMin(min);
      setDraftMax(max);
    }
  }

  function applyPrice() {
    const nextMin = draftMin.trim();
    const nextMax = draftMax.trim();
    setParams({
      min: /^\d+$/.test(nextMin) ? nextMin : "",
      max: /^\d+$/.test(nextMax) ? nextMax : "",
    });
    setPriceOpen(false);
  }

  function clearPrice() {
    setDraftMin("");
    setDraftMax("");
    setParams({ min: "", max: "" });
    setPriceOpen(false);
  }

  function clearAllFilters() {
    // Any live search draft inerts itself: with q cleared, the draft's basedOn
    // no longer matches and the input renders the committed (empty) value.
    setParams({
      q: "",
      category: "",
      hostel: "",
      condition: "",
      min: "",
      max: "",
    });
  }

  const priceLabel = priceActive
    ? `${min ? priceBoundLabel(min) : ""}–${max ? priceBoundLabel(max) : ""}`
    : "Price";

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="flex flex-col gap-4">
        {/* (1) Filter/search chip row (D-04) — one horizontally scrollable row. */}
        <div className="flex [scrollbar-width:none] flex-nowrap items-center gap-2 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden">
          <div className="relative min-w-48 shrink-0">
            <Search
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <Input
              type="text"
              value={searchInput}
              onChange={(event) =>
                setDraft({ value: event.target.value, basedOn: rawQ })
              }
              placeholder="Search listings"
              aria-label="Search listings"
              className="pr-8 pl-8"
            />
            {rawQ && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="absolute top-1/2 right-1 -translate-y-1/2"
                aria-label="Clear search"
                onClick={clearSearch}
              >
                <X />
              </Button>
            )}
          </div>
          {categoryEnum.options.map((value) => (
            <FilterChip
              key={value}
              label={CATEGORY_LABELS[value]}
              active={category === value}
              onToggle={() =>
                setParams({ category: category === value ? "" : value })
              }
            />
          ))}
          {hostelEnum.options.map((value) => (
            <FilterChip
              key={value}
              label={value}
              active={hostel === value}
              onToggle={() =>
                setParams({ hostel: hostel === value ? "" : value })
              }
            />
          ))}
          {conditionEnum.options.map((value) => (
            <FilterChip
              key={value}
              label={CONDITION_LABELS[value]}
              active={condition === value}
              onToggle={() =>
                setParams({ condition: condition === value ? "" : value })
              }
            />
          ))}
          <Popover.Root open={priceOpen} onOpenChange={handlePriceOpenChange}>
            <Popover.Trigger
              render={
                <Button
                  type="button"
                  size="sm"
                  variant={priceActive ? "secondary" : "outline"}
                  className="shrink-0 rounded-full"
                  aria-pressed={priceActive}
                />
              }
            >
              {priceLabel}
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Positioner align="start" sideOffset={8}>
                <Popover.Popup className="bg-card text-card-foreground ring-foreground/10 flex w-64 flex-col gap-3 rounded-xl p-4 ring-1">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="price-min">Min</Label>
                    <div className="relative">
                      <span
                        className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm"
                        aria-hidden="true"
                      >
                        ₹
                      </span>
                      <Input
                        id="price-min"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={draftMin}
                        onChange={(event) => setDraftMin(event.target.value)}
                        className="pl-6"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="price-max">Max</Label>
                    <div className="relative">
                      <span
                        className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm"
                        aria-hidden="true"
                      >
                        ₹
                      </span>
                      <Input
                        id="price-max"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={draftMax}
                        onChange={(event) => setDraftMax(event.target.value)}
                        className="pl-6"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={clearPrice}
                    >
                      Clear
                    </Button>
                    <Button type="button" size="sm" onClick={applyPrice}>
                      Apply
                    </Button>
                  </div>
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
          {hasAnyParam && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="shrink-0"
              onClick={clearAllFilters}
            >
              Clear all
            </Button>
          )}
        </div>

        {/* (2) My-hostel explainer (DISC-05). */}
        {showExplainer && (
          <p className="text-muted-foreground text-sm">
            Listings from your hostel ({user.hostel}) appear first.
          </p>
        )}

        {/* (3) Recently-viewed strip (DISC-07) — client-side store; absent at
            zero, most-recent-first, capped at 12 by the store itself. */}
        <CompactCardStrip heading="Recently viewed" items={recentlyViewed} />

        {/* (4) Search header — only when q is active; 0 results renders the
            results-empty state instead of the count. */}
        {rawQ && (
          <div className="flex flex-col gap-0.5">
            <h2 className="font-heading text-xl font-semibold">
              Results for “{rawQ}”
            </h2>
            {items.length > 0 && (
              <p className="text-muted-foreground text-sm">
                {items.length} {items.length === 1 ? "listing" : "listings"}
              </p>
            )}
          </div>
        )}

        {/* (4.5) Favorites-snapshot failure (E2, 04-05): the destructive Alert
            mounts above the grid and Try again re-fires the favorites query —
            the grid itself is unaffected, hearts stay disabled-unsaved. */}
        {favoriteSlugs.isError && (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{NETWORK_ERROR_COPY}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => void favoriteSlugs.refetch()}
              >
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {/* (5) Grid + documented states. */}
        {feed.isPending ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        ) : feed.isError ? (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{NETWORK_ERROR_COPY}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => feed.refetch()}
              >
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        ) : items.length === 0 ? (
          hasAnyParam ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <h2 className="font-heading text-xl font-semibold">
                Nothing matches your filters
              </h2>
              <p className="text-muted-foreground text-sm">
                {EMPTY_RESULTS_BODY}
              </p>
              <Button type="button" variant="outline" onClick={clearAllFilters}>
                Clear all filters
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <h2 className="font-heading text-xl font-semibold">
                No listings yet
              </h2>
              <p className="text-muted-foreground max-w-sm text-sm">
                {EMPTY_CAMPUS_BODY}
              </p>
              {status === "authenticated" ? (
                <Button type="button" onClick={() => navigate("/listings/new")}>
                  Post a listing
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigate("/auth")}
                >
                  Sign in to post
                </Button>
              )}
            </div>
          )
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {items.map((item) => (
                <ListingCard
                  key={item.slug}
                  listing={item}
                  saved={savedSlugs.includes(item.slug)}
                  heartDisabled={heartsDisabled}
                  onToggleSave={() => toggleSave(item)}
                />
              ))}
              {/* load-more skeletons append while the next page fetches. */}
              {feed.isFetchingNextPage &&
                Array.from({ length: 4 }, (_, index) => (
                  <SkeletonCard key={`more-${index}`} />
                ))}
            </div>
            {feed.hasNextPage ? (
              <div className="flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => feed.fetchNextPage()}
                  disabled={feed.isFetchingNextPage}
                >
                  {feed.isFetchingNextPage ? "Loading…" : "Load more"}
                </Button>
              </div>
            ) : (
              <p className="text-muted-foreground text-center text-sm">
                You&apos;ve reached the end
              </p>
            )}
          </>
        )}
      </div>
    </main>
  );
}
