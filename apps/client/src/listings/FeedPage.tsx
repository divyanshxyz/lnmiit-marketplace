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
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Search, ShieldCheck, SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { cn } from "cn";
import { Alert, AlertDescription } from "@/alert";
import { Button } from "@/button";
import { Card, CardContent } from "@/card";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { FirstRunFeedIllustration } from "@/components/illustrations/FirstRunFeedIllustration";
import { Input } from "@/input";
import { Label } from "@/label";
import { Skeleton } from "@/skeleton";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { formatPrice, rupeesToPaise } from "../lib/priceFormat";
import { useFavoriteSlugs, useFavoriteToggle } from "../lib/useFavorites";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { useIsOffline } from "../lib/useOffline";
import { useRecentlyViewed } from "../stores/recentlyViewed";
import { useSession } from "../stores/session";
import { CompactCardStrip } from "./compactCardStrip";
import { ListingCard } from "./ListingCard";

// Feed page (UI-SPEC S2, DISC-01/02/04/05/07; restyled per 10-UI-SPEC §2 —
// UI-05/UI-15): the anonymous-capable browse surface — the PageHeader
// "Marketplace" masthead (the my-hostel explainer rides its meta slot when
// shown), chip row (search + 9 category + 5 hostel + 4 condition chips + price
// popover + Clear all), the client-side recently-viewed strip, search header,
// D-01 photo grid of D-02 lean cards, and load-more pagination. Every
// filter/search state is URL-addressable (D-04): params round-trip through
// useSearchParams and the ["listings", params] query key; chip/param changes
// push history so back-button walks states. Server state rides
// useInfiniteQuery over apiFetch (transport unchanged).

// Copywriting Contract rows (binding). NETWORK_ERROR_COPY is split into
// cause + next step (10-UI-SPEC §Copywriting Contract error-state row): the
// page-level feed failure re-houses into ErrorState with the heading/body
// rendered separately; the row-level favorites-snapshot Alert keeps the
// combined constant (Alert = row/panel scope, ErrorState = page scope).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const NETWORK_ERROR_CAUSE = "Can't reach the marketplace";
const NETWORK_ERROR_NEXT_STEP = "Check your connection and try again.";
const EMPTY_CAMPUS_BODY =
  "The marketplace is just getting started. Be the first to post something in under a minute.";
const EMPTY_RESULTS_BODY = "Try fewer filters or different keywords.";
// STATES-03 stale-data label (19-03; the 19-CONTEXT byte lock — em dash U+2014,
// no period, no action verb): the muted list-surface truth shown while offline
// AND the query holds rendered data. Text-only row at the 14px label rung
// (never text-xs); the isSuccess gate keeps it off skeletons/errors by
// construction; it clears when the reconnect refetch lands fresh data. It
// co-exists with the shell OfflineBanner by design (two inks: warning strip
// vs muted row).
const OFFLINE_LABEL = "Offline — showing saved data";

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

// STATES-01 no-results echo (19-05): the filtered-empty heading echoes the
// ACTIVE filters, composed at render from the ALREADY-PARSED filter state ONLY —
// the same rawQ/hostel/category vars that key the feed query (T-19-05 mitigation
// + Pitfall 5: never draft.value, never searchParams.get inside here; rawQ is
// the committed ≥2-trimmed-char value, hostel/category are enum-whitelisted at
// parse time). Fixed axis order query → hostel → category; absent parts drop
// with their connectives; hostel values render raw (the shared hostelEnum
// BH1/BH2/BH3/BH4/GH); the category label comes from the shared CATEGORY_LABELS
// map — never re-typed. When NONE of the three echo axes is set (condition/
// price-only filters included) the fallback heading stays byte-identical.
// React's JSX escaping renders the curly-quoted q safely — string composition
// only, never HTML.
function echoHeading(rawQ: string, hostel: string, category: string): string {
  if (!rawQ && !hostel && !category) return "Nothing matches your filters";
  let heading = "No results";
  if (rawQ) heading += ` for “${rawQ}”`;
  if (hostel) heading += ` in ${hostel}`;
  if (category) {
    heading += ` — ${
      CATEGORY_LABELS[category as keyof typeof CATEGORY_LABELS]
    }`;
  }
  return heading;
}

// First-load skeleton (UI-SPEC): 8 Card-shaped placeholders in the real grid
// positions — never a spinner-only page, never a flash of the empty state.
// Mirrors the re-anatomized card (10-UI-SPEC §3 Skeleton row, price rung
// stepped to h-5 by the gazette bake): default-size Card (16px content
// padding — the card is off size="sm"), the cover square, then the three body
// bars in the card's order — price h-5 w-1/3, title h-4 w-3/4, meta h-3 w-1/2.
function SkeletonCard() {
  return (
    <Card className="h-full pt-0" aria-hidden="true">
      <Skeleton className="aspect-square w-full rounded-t-xl" />
      <CardContent className="flex flex-col gap-2">
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </CardContent>
    </Card>
  );
}

// Chip = Button size=sm rounded-lg; inactive outline / active default — the
// accent fill is the 09 accent list's "active filter-chip fill" realized
// (10-UI-SPEC §2: the v1 secondary fill is superseded; aria-pressed and the
// shrink-0 classes stay frozen). Single-select per axis is the caller's job.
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
      variant={active ? "default" : "outline"}
      className="shrink-0 rounded-lg"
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
  // LAND-07 (21-01): the feed's document title — the passive hook assigns it
  // AFTER the shell's pre-paint neutral reset (the order-safe mechanism), so
  // the cold boot at /browse shows this title, never the default (the
  // no-clobber pin).
  useDocumentTitle("Browse listings — LNMIIT Marketplace");
  // STATES-03 (19-03): the ONE offline source (19-02's hook) — gates the
  // stale-data label below together with the feed query's isSuccess.
  const isOffline = useIsOffline();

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
    placeholderData: keepPreviousData,
  });

  const items = useMemo(
    () => feed.data?.pages.flatMap((page) => page.items) ?? [],
    [feed.data],
  );

  // Favorites (FAV-01, 04-05): one light ids snapshot drives every feed heart;
  // the shared toggle mutation is the phase's only optimistic surface (hearts —
  // status is never optimistic). E2/E14: hearts render unsaved and ignore taps
  // while the snapshot loads or has failed, and a card's own toggle is in
  // flight — no save races the snapshot, no double-toggle. Anonymous visitors
  // keep tappable hearts: their taps redirect (Phase 3 D-03), they never fetch.
  const favoriteSlugs = useFavoriteSlugs();
  const favoriteToggle = useFavoriteToggle();
  const savedSlugsSet = useMemo(
    () => new Set(favoriteSlugs.data ?? []),
    [favoriteSlugs.data],
  );
  // The snapshot gate (E2) is global — no save races the snapshot. The toggle
  // gate went PER-CARD (critique P2): the mutation's variables carry the
  // in-flight slug, so one round-trip dims its own heart only — the old global
  // isPending grays out all 22 hearts for one toggle, which read as breakage.
  const heartsDisabled = favoriteSlugs.isLoading || favoriteSlugs.isError;
  const inFlightHeartSlug = favoriteToggle.isPending
    ? (favoriteToggle.variables?.slug ?? null)
    : null;

  function toggleSave(item: ListingCardData) {
    if (status === "authenticated") {
      favoriteToggle.reset();
      favoriteToggle.mutate({
        slug: item.slug,
        saved: savedSlugsSet.has(item.slug),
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
  const isPriceInvalid = Boolean(
    draftMin && draftMax && Number(draftMin) > Number(draftMax),
  );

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

  // Mobile filters collapsible state
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Keyboard shortcut '/' to focus search input
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        event.key === "/" &&
        !(
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement
        )
      ) {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const activeFacetCount =
    (hostel !== "" ? 1 : 0) +
    (condition !== "" ? 1 : 0) +
    (priceActive ? 1 : 0);
  const hasRefinements = activeFacetCount > 0;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pt-8 pb-16 sm:px-6 sm:pt-10 sm:pb-20">
      {/* Masthead */}
      <header data-slot="page-header" className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h1 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            Marketplace
          </h1>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            The LNM Institute of Information Technology · Jaipur
          </span>
        </div>
        {showExplainer && (
          <p className="text-sm text-muted-foreground">
            Listings from your hostel ({user.hostel}) appear first.
          </p>
        )}
      </header>
      <div aria-hidden="true" className="mt-4 border-b border-border" />

      {/* Unauthenticated visitor orientation banner */}
      {status !== "authenticated" && (
        <div className="mt-4 flex flex-col items-start justify-between gap-3 rounded-xl border border-border bg-card/60 p-4 text-card-foreground sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground">
              <ShieldCheck className="size-4" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-0.5">
              <p className="text-sm font-medium">
                Campus-Exclusive Marketplace
              </p>
              <p className="text-xs text-muted-foreground">
                All listings belong to verified LNMIIT students &amp; faculty.
                Inspect items on campus and settle directly via cash or UPI.
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="shrink-0"
            onClick={() => navigate("/auth")}
          >
            Sign in with institute email
          </Button>
        </div>
      )}

      {/* Search */}
      <div className="relative mt-4 w-full">
        <Search
          className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          ref={searchInputRef}
          type="text"
          value={searchInput}
          onChange={(event) =>
            setDraft({ value: event.target.value, basedOn: rawQ })
          }
          onKeyDown={(event) => {
            if (event.key === "Escape" && searchInput) {
              event.preventDefault();
              clearSearch();
            }
          }}
          placeholder="Search listings"
          aria-label="Search listings"
          maxLength={100}
          aria-describedby={
            searchInput.trim().length === 1 ? "search-helper-cue" : undefined
          }
          className="h-11 w-full rounded-lg pr-12 pl-10 text-sm"
        />
        <div className="absolute top-1/2 right-3 flex -translate-y-1/2 items-center gap-1">
          {searchInput ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="after:absolute after:-inset-2 after:content-['']"
              aria-label="Clear search"
              onClick={clearSearch}
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          ) : (
            <kbd className="pointer-events-none hidden rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline-block">
              /
            </kbd>
          )}
        </div>
      </div>

      {/* Search helper for 1-char draft */}
      {searchInput.trim().length === 1 && (
        <p
          id="search-helper-cue"
          role="status"
          className="mt-2 pl-1 text-xs text-muted-foreground"
        >
          Type at least 2 characters to search
        </p>
      )}

      {/* Facets band */}
      <div className="mt-4 border-b border-border">
        {/* Tier 1: Categories row */}
        <div
          role="group"
          aria-label="Category filters"
          className="flex [scrollbar-width:none] flex-nowrap items-center gap-2 overflow-x-auto py-3 [&::-webkit-scrollbar]:hidden"
        >
          <span
            className="shrink-0 text-xs font-medium text-muted-foreground"
            aria-hidden="true"
          >
            Category
          </span>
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
        </div>

        {/* Mobile Filter Summary Bar (visible on <sm only) */}
        <div className="flex items-center justify-between gap-2 pb-3 sm:hidden">
          <Button
            type="button"
            variant={hasRefinements ? "secondary" : "outline"}
            size="sm"
            className="gap-2 rounded-lg"
            onClick={() => setMobileFiltersOpen((prev) => !prev)}
            aria-expanded={mobileFiltersOpen}
            aria-controls="refinement-facets"
            aria-label={
              activeFacetCount > 0
                ? `Filters, ${activeFacetCount} active`
                : undefined
            }
          >
            <SlidersHorizontal className="size-4" aria-hidden="true" />
            <span>Filters</span>
            {activeFacetCount > 0 && (
              <span
                aria-hidden="true"
                className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-muted px-1 font-mono text-[11px] leading-none font-medium text-foreground"
              >
                {activeFacetCount}
              </span>
            )}
          </Button>
          {hasAnyParam && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-xs text-muted-foreground transition-colors duration-(--motion-fast) ease-(--ease-standard) hover:text-foreground"
              onClick={clearAllFilters}
            >
              Clear all
            </Button>
          )}
        </div>

        {/* Tier 2: Refinement facets (Hostels, Conditions, Price, Clear all) */}
        <div
          id="refinement-facets"
          className={cn(
            "pb-3 text-xs",
            mobileFiltersOpen
              ? "flex flex-col gap-3 pt-1"
              : "hidden sm:flex sm:flex-wrap sm:items-center sm:gap-x-3 sm:gap-y-2 sm:pt-1",
          )}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3 sm:gap-y-2">
            {/* Hostels Group */}
            <div
              role="group"
              aria-label="Hostel filters"
              className="flex flex-wrap items-center gap-1.5"
            >
              <span
                className="mr-1 text-xs font-medium text-muted-foreground"
                aria-hidden="true"
              >
                Hostel
              </span>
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
            </div>

            <div className="hidden h-4 w-px bg-border sm:block" />

            {/* Condition Group */}
            <div
              role="group"
              aria-label="Condition filters"
              className="flex flex-wrap items-center gap-1.5"
            >
              <span
                className="mr-1 text-xs font-medium text-muted-foreground"
                aria-hidden="true"
              >
                Condition
              </span>
              {conditionEnum.options.map((value) => (
                <FilterChip
                  key={value}
                  label={CONDITION_LABELS[value]}
                  active={condition === value}
                  onToggle={() =>
                    setParams({
                      condition: condition === value ? "" : value,
                    })
                  }
                />
              ))}
            </div>

            <div className="hidden h-4 w-px bg-border sm:block" />

            {/* Price Popover */}
            <Popover.Root open={priceOpen} onOpenChange={handlePriceOpenChange}>
              <Popover.Trigger
                render={
                  <Button
                    type="button"
                    size="sm"
                    variant={priceActive ? "default" : "outline"}
                    className="shrink-0 rounded-lg"
                    aria-pressed={priceActive}
                  />
                }
              >
                {priceLabel}
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Positioner align="start" sideOffset={8}>
                  <Popover.Popup className="w-64 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-md outline-none">
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (!isPriceInvalid) applyPrice();
                      }}
                      className="flex flex-col gap-3"
                    >
                      <div className="flex flex-col gap-1.5">
                        <Label
                          htmlFor="price-min"
                          className="text-xs font-medium"
                        >
                          Min
                        </Label>
                        <div className="relative">
                          <span
                            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-xs text-muted-foreground"
                            aria-hidden="true"
                          >
                            ₹
                          </span>
                          <Input
                            id="price-min"
                            type="number"
                            inputMode="numeric"
                            min={0}
                            maxLength={8}
                            value={draftMin}
                            onChange={(event) =>
                              setDraftMin(
                                event.target.value
                                  .replace(/\D/g, "")
                                  .slice(0, 8),
                              )
                            }
                            aria-invalid={isPriceInvalid}
                            aria-describedby={
                              isPriceInvalid ? "price-range-error" : undefined
                            }
                            className="pl-7 text-xs"
                          />
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label
                          htmlFor="price-max"
                          className="text-xs font-medium"
                        >
                          Max
                        </Label>
                        <div className="relative">
                          <span
                            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-xs text-muted-foreground"
                            aria-hidden="true"
                          >
                            ₹
                          </span>
                          <Input
                            id="price-max"
                            type="number"
                            inputMode="numeric"
                            min={0}
                            maxLength={8}
                            value={draftMax}
                            onChange={(event) =>
                              setDraftMax(
                                event.target.value
                                  .replace(/\D/g, "")
                                  .slice(0, 8),
                              )
                            }
                            aria-invalid={isPriceInvalid}
                            aria-describedby={
                              isPriceInvalid ? "price-range-error" : undefined
                            }
                            className="pl-7 text-xs"
                          />
                        </div>
                      </div>
                      {isPriceInvalid && (
                        <p
                          id="price-range-error"
                          role="alert"
                          className="text-xs text-destructive"
                        >
                          Min price cannot exceed Max
                        </p>
                      )}
                      <div className="flex justify-end gap-2 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={clearPrice}
                        >
                          Clear
                        </Button>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={isPriceInvalid}
                        >
                          Apply
                        </Button>
                      </div>
                    </form>
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          </div>

          {hasAnyParam && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="shrink-0 self-start text-muted-foreground transition-colors duration-(--motion-fast) ease-(--ease-standard) hover:text-foreground sm:self-auto"
              onClick={clearAllFilters}
            >
              Clear all
            </Button>
          )}
        </div>
      </div>

      {/* (2) Recently-viewed strip (DISC-07) — client-side store; absent at
          zero, most-recent-first, capped at 12 by the store itself. */}
      <CompactCardStrip heading="Recently viewed" items={recentlyViewed} />

      {/* (3) Search header — only when q is active; 0 results renders the
          results-empty state instead of the count. The stack breathes at
          gap-1 (10-UI-SPEC §2) and the count line is mono tabular (the
          figures rule: "12 listings" renders in Geist Mono). */}
      {rawQ && (
        <div
          className="mt-6 flex flex-col gap-1"
          aria-live="polite"
          aria-atomic="true"
        >
          <h2 className="font-heading text-xl font-semibold text-balance break-words">
            Results for “{rawQ}”
          </h2>
          {items.length > 0 && (
            <p className="font-mono text-sm text-muted-foreground tabular-nums">
              {items.length} {items.length === 1 ? "listing" : "listings"}
            </p>
          )}
        </div>
      )}

      {/* (3.5) Favorites-snapshot failure (E2, 04-05): the destructive Alert
          mounts above the grid and Try again re-fires the favorites query —
          the grid itself is unaffected, hearts stay disabled-unsaved. */}
      {favoriteSlugs.isError && (
        <div className="mt-6">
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
        </div>
      )}

      {/* (4) Grid + documented states */}
      {feed.isPending ? (
        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-6 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, index) => (
            <SkeletonCard key={index} />
          ))}
        </div>
      ) : feed.isError ? (
        // Page-scope failure (10-UI-SPEC §2 States row + §Copywriting
        // Contract): ErrorState with the split cause/next-step copy and the
        // ONE "Try again" — the favorites-snapshot failure below stays the
        // destructive Alert (row/panel scope; grid unaffected).
        <div className="mt-6">
          <ErrorState
            heading={NETWORK_ERROR_CAUSE}
            body={NETWORK_ERROR_NEXT_STEP}
            action={
              <Button type="button" onClick={() => feed.refetch()}>
                Try again
              </Button>
            }
          />
        </div>
      ) : (
        <>
          {/* STATES-03 stale-data label (19-03): ONE mount at the data-region
              top covering ALL success sub-branches (grid, filtered empty,
              campus empty — a saved empty result is still saved data; the
              planner decision adopting 19-RESEARCH Open Question 2). The
              isSuccess gate excludes skeletons/errors by construction; the
              label clears when the reconnect refetch lands fresh data. */}
          {isOffline && feed.isSuccess && (
            <p role="status" className="text-sm text-muted-foreground">
              {OFFLINE_LABEL}
            </p>
          )}
          {items.length === 0 ? (
            hasAnyParam ? (
              // No results (19-05 STATES-01): the ACTIVE-FILTER ECHO heading —
              // composed at render from the already-parsed filter state via
              // echoHeading (fixed order query → hostel → category; the
              // byte-identical fallback when none of the three axes is set) —
              // re-housed into the EmptyState geometry with exactly one
              // recovery CTA. Body + CTA ride byte-identically; NO
              // illustration here (the STATES-05 budget is the first-run feed
              // only). The echo h2 wraps via EmptyState's break-words (WR-02,
              // 19 fix leg): the URL-carried q has NO length bound (the
              // T-03-08 axis parsers never whitelisted q — the ≤100 cap is
              // typed-input only), so a hand-edited unbroken value would
              // otherwise force horizontal overflow; the wrap happens inside
              // the geometry (the 19-UI-SPEC backstop row).
              <div className="mt-6">
                <EmptyState
                  heading={echoHeading(rawQ, hostel, category)}
                  body={EMPTY_RESULTS_BODY}
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      onClick={clearAllFilters}
                    >
                      Clear all filters
                    </Button>
                  }
                />
              </div>
            ) : (
              // Campus empty (locked copy) re-housed into EmptyState — the
              // 19-05 first-run feed gains illustration 3 of 3 above the
              // byte-identical copy; the CTA branch is the session rule
              // verbatim — authenticated defaults to "Post a listing",
              // visitors get the outline "Sign in to post".
              <div className="mt-6">
                <EmptyState
                  heading="No listings yet"
                  body={EMPTY_CAMPUS_BODY}
                  illustration={<FirstRunFeedIllustration />}
                  action={
                    status === "authenticated" ? (
                      <Button
                        type="button"
                        onClick={() => navigate("/listings/new")}
                      >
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
                    )
                  }
                />
              </div>
            )
          ) : (
            <>
              {!rawQ && (
                <div className="flex items-baseline justify-between gap-4 pt-6 pb-4">
                  <h2 className="font-heading text-xl font-semibold tracking-tight">
                    Active listings
                  </h2>
                  <p className="font-mono text-xs text-muted-foreground tabular-nums">
                    {items.length} {items.length === 1 ? "listing" : "listings"}
                  </p>
                </div>
              )}
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-6 lg:grid-cols-4">
                {items.map((item) => (
                  <ListingCard
                    key={item.slug}
                    listing={item}
                    saved={savedSlugsSet.has(item.slug)}
                    heartDisabled={
                      heartsDisabled || inFlightHeartSlug === item.slug
                    }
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
                <div className="flex flex-col items-center gap-2 pt-8">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => feed.fetchNextPage()}
                    disabled={feed.isFetchingNextPage}
                  >
                    {feed.isFetchingNextPage ? "Loading…" : "Load more"}
                  </Button>
                  {feed.isFetchNextPageError && (
                    <p
                      role="alert"
                      className="text-center text-xs text-destructive"
                    >
                      Failed to load more listings. Tap Load more to retry.
                    </p>
                  )}
                </div>
              ) : (
                <p className="pt-8 text-center text-xs text-muted-foreground">
                  You&apos;ve reached the end
                </p>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}
