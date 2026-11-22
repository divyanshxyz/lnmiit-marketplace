import type { ListingCard as ListingCardData } from "@lnm/shared";
import type { ListingStatus } from "@lnm/shared";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { renderListings } from "../test/listings-ui";
import { ListingCard } from "./ListingCard";

// D-02 lean-card anatomy against the 10-UI-SPEC §3 contract (rendered through
// the renderListings harness — the card needs a router for its Link). Phase 10
// re-pins, never neuters (standing rule 1): every pre-change behavioral
// assertion survives — stamp class lists, span-not-button, top-2 left-2, the
// relative wrapper, img:first-child on bare payloads, heart classes, aria-pressed,
// tap behavior, link href, title attr, Free-at-zero, no-stamp-for-AVAILABLE/
// absent — extended with the re-anatomy pins (mono price, merged meta row,
// quiet negotiable, photo-count chip, stamp ink set, hover surface-step,
// SOLD dimming), the critique P1 wrapping policy (unbreakable suffix run,
// uniform sub-lg time-ago line), and the critique P1 cover states
// (skeleton-toned until load, error-swapped to the fallback). The cover link
// 03-02 deferred is completed here (03-07 Task 2).

const BASE: ListingCardData = {
  slug: "hero-sprint-pro-ab12cd34",
  title: "Hero Sprint pro cycle",
  price: 150000, // paise → ₹1,500
  condition: "GOOD",
  negotiable: true,
  hostel: "BH1",
  coverPublicId: "listings/fixture-cover",
  createdAt: new Date().toISOString(), // "just now"
};

beforeAll(() => {
  vi.stubEnv("VITE_CLOUDINARY_CLOUD_NAME", "test-cloud");
});

afterEach(cleanup);

describe("ListingCard (D-02 lean anatomy, 10-UI-SPEC §3)", () => {
  it("renders image slot, price line, title, merged meta row, and time-ago from the fixture", () => {
    renderListings(<ListingCard listing={BASE} />);
    // Price-line re-pin (gazette bake, 2026-11-11 — supersedes the 10-UI-SPEC
    // §3 16px rung): the ONE ₹ format rides Geist Mono tabular figures at
    // 20px/600 — the original "₹1,500" pin survives verbatim (the <p>'s
    // direct text; the quiet negotiable suffix is its own span so the price
    // text never changes shape), and the suffix asserts separately below
    // (UI-02 — quiet text, never a badge).
    const price = screen.getByText("₹1,500");
    expect(price.className).toContain("font-mono");
    expect(price.className).toContain("tabular-nums");
    expect(price.className).toContain("text-xl");
    expect(price.className).toContain("font-semibold");
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    // Meta re-pin (gazette bake): the badge pair demotes to ONE quiet text
    // run — condition · hostel — so the fixture renders "Good · BH1".
    expect(screen.getByText("Good · BH1")).toBeTruthy();
    expect(screen.getByText("· Negotiable")).toBeTruthy();
    expect(screen.getByText("just now")).toBeTruthy();
    // Merged meta row (10-UI-SPEC §3 — the visible density delta): the text
    // run and the time-ago share ONE row container (v1's two stacked rows).
    expect(screen.getByText("Good · BH1").parentElement).toBe(
      screen.getByText("just now").parentElement,
    );
    // Adapt re-pin (critique P1): the negotiable suffix is ONE unbreakable
    // "· Negotiable" unit — the separating space lives OUTSIDE the span, so a
    // narrow 2-col card breaks before the suffix and the middot never orphans
    // onto the price line ("₹5,000 ·" / "Negotiable" is structurally
    // impossible now).
    const suffix = screen.getByText("· Negotiable");
    expect(suffix.className).toContain("whitespace-nowrap");
    expect(suffix.textContent).toBe("· Negotiable");
    // Time-ago re-pin (gazette bake): the quiet row rides the text-xs muted
    // rung and time-ago pins right in mono tabular figures; flex-wrap keeps
    // narrow 2-col cards honest (the critique-P1 uniform-wrap intent, carried
    // over — no more per-badge rung shifts).
    const timeSpan = screen.getByText("just now");
    for (const cls of ["font-mono", "tabular-nums"]) {
      expect(timeSpan.className).toContain(cls);
    }
    expect(timeSpan.parentElement!.className).toContain("text-xs");
    expect(timeSpan.parentElement!.className).toContain(
      "text-muted-foreground",
    );
    // Real cover: the deliveryUrl card preset img is the Card's first child
    // (BASE carries no stamp and no chip — the bare-payload structural rule).
    const img = document.querySelector(
      '[data-slot="card"] > img:first-child',
    ) as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe(
      "https://res.cloudinary.com/test-cloud/image/upload/f_auto,q_auto,w_400,h_400,c_fill/listings/fixture-cover",
    );
    expect(img?.className).toContain("aspect-square");
    expect(img?.className).toContain("object-cover");
    // Hover surface-step (UI-15): the Card root carries the group-hover accent
    // step riding the motion tokens — and NO scale-lift / shadow-bloom /
    // ring-bloom class survives the Phase 10 supersession of the ad-hoc hover
    // treatment (the Link lost its translate lift with it).
    const card = document.querySelector('[data-slot="card"]') as HTMLElement;
    expect(card.className).toContain("group-hover:bg-accent");
    expect(card.className).toContain("transition-colors");
    expect(card.className).toContain("duration-(--motion-fast)");
    expect(card.className).toContain("ease-(--ease-standard)");
    expect(card.className).not.toContain("translate-y");
    expect(card.className).not.toContain("scale-");
    expect(card.className).not.toContain("hover:ring");
    const link = screen.getByRole("link");
    expect(link.className).toContain("group");
    expect(link.className).not.toContain("translate-y");
    expect(link.className).not.toContain("transition-transform");
  });

  it("keeps the bg-muted + ImagePlus square for a null coverPublicId (the failed-load fallback shares it — cover states below)", () => {
    renderListings(<ListingCard listing={{ ...BASE, coverPublicId: null }} />);
    expect(
      document.querySelector('[data-slot="card"] .bg-muted'),
    ).not.toBeNull();
    expect(document.querySelector('[data-slot="card"] svg')).not.toBeNull();
    expect(document.querySelector('[data-slot="card"] img')).toBeNull();
  });

  it("omits the quiet negotiable suffix when the flag is false and shows it when true (UI-02)", () => {
    renderListings(<ListingCard listing={{ ...BASE, negotiable: false }} />);
    expect(screen.queryByText("· Negotiable")).toBeNull();
    cleanup();
    renderListings(<ListingCard listing={{ ...BASE, negotiable: true }} />);
    expect(screen.getByText("· Negotiable")).toBeTruthy();
  });

  it("renders Free for a zero price", () => {
    // negotiable false keeps the price line exactly "Free" — the Free-at-zero
    // pin verbatim (the ₹0 → Free formatPrice contract is unchanged).
    renderListings(
      <ListingCard listing={{ ...BASE, price: 0, negotiable: false }} />,
    );
    expect(screen.getByText("Free")).toBeTruthy();
  });

  it("is one link to /listings/{slug}", () => {
    renderListings(<ListingCard listing={BASE} />);
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe(
      "/listings/hero-sprint-pro-ab12cd34",
    );
  });

  it("carries the full title in the title attr", () => {
    renderListings(<ListingCard listing={BASE} />);
    expect(
      document.querySelector('[title="Hero Sprint pro cycle"]'),
    ).not.toBeNull();
  });

  it("renders no status ribbon, no description, no category chip (D-02 lockouts)", () => {
    renderListings(<ListingCard listing={BASE} />);
    expect(screen.queryByText("Available")).toBeNull();
    expect(screen.queryByText("Cycles")).toBeNull();
  });
});

// D-06 status stamp (04-04), re-pinned to the 10-UI-SPEC §3 ink set: the stamp
// rides the Badge stamp variant (2px rounded-xs signature — pinned on every
// stamp), SOLD is the neutral fill, RESERVED the warning ink, ARCHIVED the
// muted ink, outline-ink stamps keep the legibility backdrop. The overlay
// renders ONLY for a present, non-AVAILABLE status — AVAILABLE and
// absent-status payloads render no overlay at all (feed zero churn), and the
// stamp is a non-interactive span nested inside the whole-card Link, top-2
// left-2 over the cover, labeled from the shared STATUS_LABELS map.
describe("ListingCard — D-06 status stamp (10-UI-SPEC ink set)", () => {
  it("renders no stamp for an AVAILABLE payload (cover stays the Card's first child)", () => {
    renderListings(<ListingCard listing={{ ...BASE, status: "AVAILABLE" }} />);
    expect(screen.queryByText("Sold")).toBeNull();
    expect(screen.queryByText("Reserved")).toBeNull();
    expect(screen.queryByText("Archived")).toBeNull();
    expect(
      document.querySelector('[data-slot="card"] > img:first-child'),
    ).not.toBeNull();
  });

  it("renders no stamp when status is absent (Phase 3 payloads unchanged)", () => {
    renderListings(<ListingCard listing={BASE} />);
    expect(screen.queryByText("Sold")).toBeNull();
    expect(screen.queryByText("Reserved")).toBeNull();
    expect(screen.queryByText("Archived")).toBeNull();
    expect(
      document.querySelector('[data-slot="card"] > img:first-child'),
    ).not.toBeNull();
  });

  it.each([
    ["SOLD", "Sold", ["bg-foreground", "text-background", "rounded-xs"]],
    [
      "RESERVED",
      "Reserved",
      // Hardening re-pin (audit P1): OPAQUE bg-background backdrop — the /80
      // translucency failed WCAG 1.4.3 in dark theme over bright cover photos
      // (2.40:1 / 1.60:1 worst-case computed from the tokens).
      ["text-warning", "bg-background", "rounded-xs"],
    ],
    [
      "ARCHIVED",
      "Archived",
      ["bg-background", "text-muted-foreground", "rounded-xs"],
    ],
  ])(
    "renders exactly one %s stamp: shared label, top-2 left-2, 10-UI-SPEC ink",
    (status, label, styleClasses) => {
      renderListings(
        <ListingCard listing={{ ...BASE, status: status as ListingStatus }} />,
      );
      const stamps = screen.getAllByText(label);
      expect(stamps).toHaveLength(1);
      const stamp = stamps[0]!;
      expect(stamp.className).toContain("absolute");
      expect(stamp.className).toContain("top-2");
      expect(stamp.className).toContain("left-2");
      for (const styleClass of styleClasses) {
        expect(stamp.className).toContain(styleClass);
      }
      // Inside the relative cover wrapper (which wraps the cover img).
      expect(stamp.parentElement?.className).toContain("relative");
      expect(
        stamp.parentElement?.querySelector("img:first-child"),
      ).not.toBeNull();
      // Non-interactive: a span, never a button.
      expect(stamp.tagName).toBe("SPAN");
      expect(screen.queryByRole("button", { name: label })).toBeNull();
    },
  );
});

// stampAllStatuses opt-in (UI-08/09, 18-UI-SPEC §1): my-listings and saved
// pass the prop so EVERY payload status stamps — AVAILABLE joins the map on
// the D-05 live ink (text-success over the opaque bg-background backdrop,
// rounded-xs stamp signature, top-2 left-2 — the §Color corner reconciliation
// keeps the heart at top-2 right-2). Without the prop the gate is
// byte-identical to the D-05 feed rule — AVAILABLE never stamps (the
// default-false pins above stand unmodified) — and the moderatorRemoved
// tombstone still suppresses the lifecycle stamp under the opt-in (one
// stamp, not two).
describe("ListingCard — stampAllStatuses opt-in (UI-08/09)", () => {
  it("stamps an AVAILABLE payload with the success-ink stamp at top-2 left-2 when the prop is passed — a span, never a button", () => {
    renderListings(
      <ListingCard
        listing={{ ...BASE, status: "AVAILABLE" }}
        stampAllStatuses
      />,
    );
    const stamps = screen.getAllByText("Available");
    expect(stamps).toHaveLength(1);
    const stamp = stamps[0]!;
    for (const cls of [
      "text-success",
      "bg-background",
      "rounded-xs",
      "absolute",
      "top-2",
      "left-2",
    ]) {
      expect(stamp.className).toContain(cls);
    }
    // Inside the relative cover wrapper (which wraps the cover img).
    expect(stamp.parentElement?.className).toContain("relative");
    expect(
      stamp.parentElement?.querySelector("img:first-child"),
    ).not.toBeNull();
    // Non-interactive: a span, never a button.
    expect(stamp.tagName).toBe("SPAN");
    expect(screen.queryByRole("button", { name: "Available" })).toBeNull();
  });

  it("renders no stamp for an AVAILABLE payload without the prop — the default gate stays byte-identical to the D-05 feed rule", () => {
    renderListings(<ListingCard listing={{ ...BASE, status: "AVAILABLE" }} />);
    expect(screen.queryByText("Available")).toBeNull();
    expect(
      document.querySelector('[data-slot="card"] > img:first-child'),
    ).not.toBeNull();
  });

  it("the moderatorRemoved tombstone still suppresses the lifecycle stamp under the opt-in — one stamp, not two", () => {
    renderListings(
      <ListingCard
        listing={{ ...BASE, status: "AVAILABLE", moderatorRemoved: true }}
        stampAllStatuses
      />,
    );
    expect(screen.getByText("Taken down")).toBeTruthy();
    expect(screen.queryByText("Available")).toBeNull();
  });
});

// D-07 heart overlay (04-05): a 32px icon button rendered ONLY when
// onToggleSave is provided, as a SIBLING of the whole-card Link (a button
// nested in an anchor is invalid HTML) inside a relative wrapper, top-2
// right-2 — the top-left corner stays free for the D-06 stamp. Unsaved =
// stroke-only text-foreground; saved = the heart's accent fill
// (fill-primary text-primary); aria-pressed reflects saved; the title rides
// the aria-label only; aria-disabled (never native disabled — the audit P3
// hardening keeps it discoverable) while the snapshot loads or a toggle is in
// flight (E2/E14 — the card renders the state it is given).
describe("ListingCard — D-07 heart overlay (04-05)", () => {
  it("renders no heart when onToggleSave is absent — the card stays the bare Link", () => {
    const { container } = renderListings(<ListingCard listing={BASE} />);
    expect(
      screen.queryByRole("button", { name: `Save ${BASE.title}` }),
    ).toBeNull();
    expect(document.querySelector("[aria-pressed]")).toBeNull();
    // Root is the Link itself — no relative wrapper (zero-churn rule).
    expect(container.firstElementChild?.tagName).toBe("A");
  });

  it("renders the unsaved heart: sibling of the Link, 32px round backdrop, stroke-only, aria-pressed=false", () => {
    const { container } = renderListings(
      <ListingCard listing={BASE} onToggleSave={() => {}} />,
    );
    const heart = screen.getByRole("button", {
      name: `Save ${BASE.title}`,
    }) as HTMLButtonElement;
    expect(heart.getAttribute("aria-pressed")).toBe("false");
    expect(heart.disabled).toBe(false);
    // Sibling of the Link inside a relative wrapper — never nested in the anchor.
    expect(heart.closest("a")).toBeNull();
    const wrapper = heart.parentElement;
    expect(wrapper?.className).toContain("relative");
    expect(wrapper?.querySelector("a")).not.toBeNull();
    expect(container.firstElementChild?.tagName).toBe("DIV");
    for (const cls of [
      "size-8",
      "rounded-full",
      "bg-background/90",
      "backdrop-blur-sm",
      "top-2",
      "right-2",
    ]) {
      expect(heart.className).toContain(cls);
    }
    const icon = heart.querySelector("svg");
    expect(icon?.getAttribute("class")).toContain("text-foreground");
    expect(icon?.getAttribute("class")).not.toContain("fill-primary");
  });

  it("renders the saved heart with the accent fill and the 'Remove {title} from saved' name", () => {
    renderListings(
      <ListingCard listing={BASE} saved onToggleSave={() => {}} />,
    );
    const heart = screen.getByRole("button", {
      name: `Remove ${BASE.title} from saved`,
    });
    expect(heart.getAttribute("aria-pressed")).toBe("true");
    const icon = heart.querySelector("svg");
    expect(icon?.getAttribute("class")).toContain("fill-primary");
    expect(icon?.getAttribute("class")).toContain("text-primary");
    expect(
      screen.queryByRole("button", { name: `Save ${BASE.title}` }),
    ).toBeNull();
  });

  it("renders the state it is given and ignores taps while disabled (E2 disabled-unsaved form)", async () => {
    const onToggleSave = vi.fn();
    renderListings(
      <ListingCard listing={BASE} heartDisabled onToggleSave={onToggleSave} />,
    );
    const heart = screen.getByRole("button", {
      name: `Save ${BASE.title}`,
    }) as HTMLButtonElement;
    // Hardening re-pin (audit P3): aria-disabled, never native disabled — the
    // control stays focusable/discoverable while the snapshot loads/errors.
    expect(heart.disabled).toBe(false);
    expect(heart.getAttribute("aria-disabled")).toBe("true");
    expect(heart.getAttribute("aria-pressed")).toBe("false");
    // The behavioral pin survives verbatim: the tap gate is the same
    // heartDisabled flag — a click while disabled never toggles.
    await userEvent.click(heart);
    expect(onToggleSave).not.toHaveBeenCalled();
  });

  it("taps call onToggleSave", async () => {
    const onToggleSave = vi.fn();
    renderListings(<ListingCard listing={BASE} onToggleSave={onToggleSave} />);
    await userEvent.click(
      screen.getByRole("button", { name: `Save ${BASE.title}` }),
    );
    expect(onToggleSave).toHaveBeenCalledTimes(1);
  });

  it("heart and D-06 stamp render on opposite corners without nesting violations", () => {
    renderListings(
      <ListingCard
        listing={{ ...BASE, status: "SOLD" as ListingStatus }}
        saved
        onToggleSave={() => {}}
      />,
    );
    // Stamp: top-2 left-2, non-interactive span inside the Link.
    const stamp = screen.getByText("Sold");
    expect(stamp.className).toContain("left-2");
    expect(stamp.closest("a")).not.toBeNull();
    // Heart: top-2 right-2, interactive button OUTSIDE the Link.
    const heart = screen.getByRole("button", {
      name: `Remove ${BASE.title} from saved`,
    });
    expect(heart.className).toContain("right-2");
    expect(heart.closest("a")).toBeNull();
  });
});

// D-09 "Taken down" stamp (06-05), re-pinned to the stamp variant: the
// moderatorRemoved marker from the widened /mine read owns the single stamp —
// the SOLD neutral fill (border-transparent bg-foreground text-background on
// the 2px stamp signature, stamps stay neutral, red stays actions-only), label
// from the shared MODERATION_ACTION_LABELS map. The lifecycle status stamp is
// SUPPRESSED on marker rows (a tombstone has no status — one stamp, not two);
// an absent marker renders the structurally identical pre-phase card (the
// D-06 conditional-render rule verbatim).
describe("ListingCard — D-09 Taken-down stamp (06-05)", () => {
  it("renders the single 'Taken down' stamp with the neutral fill on a moderatorRemoved payload — status suppressed even when present", () => {
    renderListings(
      <ListingCard
        listing={{ ...BASE, status: "SOLD", moderatorRemoved: true }}
      />,
    );
    const stamps = screen.getAllByText("Taken down");
    expect(stamps).toHaveLength(1);
    const stamp = stamps[0]!;
    for (const cls of [
      "border-transparent",
      "bg-foreground",
      "text-background",
      "rounded-xs",
      "absolute",
      "top-2",
      "left-2",
    ]) {
      expect(stamp.className).toContain(cls);
    }
    // Inside the relative cover wrapper (which wraps the cover img).
    expect(stamp.parentElement?.className).toContain("relative");
    expect(
      stamp.parentElement?.querySelector("img:first-child"),
    ).not.toBeNull();
    // The lifecycle status stamp is suppressed — ONE stamp, not two.
    expect(screen.queryByText("Sold")).toBeNull();
    // Non-interactive: a span, never a button.
    expect(stamp.tagName).toBe("SPAN");
    expect(screen.queryByRole("button", { name: "Taken down" })).toBeNull();
  });

  it("renders no Taken-down stamp when the marker is absent — live and status-stamped payloads unchanged", () => {
    renderListings(<ListingCard listing={BASE} />);
    expect(screen.queryByText("Taken down")).toBeNull();
    expect(
      document.querySelector('[data-slot="card"] > img:first-child'),
    ).not.toBeNull();
    cleanup();
    renderListings(<ListingCard listing={{ ...BASE, status: "SOLD" }} />);
    expect(screen.queryByText("Taken down")).toBeNull();
    expect(screen.getByText("Sold")).toBeTruthy();
  });
});

// Photo-count chip (UI-01, 10-UI-SPEC §3): the server-derived imageCount
// renders ONLY when > 1 — a "1" chip is noise, an absent field (stale payload)
// renders none. Count numeral only (font-mono text-xs), no word, no invented
// total; the aria-hidden Images icon rides inside the chip, bottom-2 right-2
// over the cover.
describe("ListingCard — photo-count chip (UI-01, 10-UI-SPEC §3)", () => {
  it("renders the chip when imageCount is 2: bottom-right numeral in mono + aria-hidden Images icon", () => {
    renderListings(<ListingCard listing={{ ...BASE, imageCount: 2 }} />);
    const numeral = screen.getByText("2");
    expect(numeral.className).toContain("font-mono");
    expect(numeral.className).toContain("text-xs");
    const chip = numeral.parentElement as HTMLElement;
    for (const cls of [
      "absolute",
      "bottom-2",
      "right-2",
      "rounded-full",
      "bg-background",
      // Polish re-pin (critique P2): the Card's own hairline — a tone-only
      // pill vanishes on a same-tone photo; flat depth is a border's job.
      "ring-1",
      "ring-foreground/10",
    ]) {
      expect(chip.className).toContain(cls);
    }
    const icon = chip.querySelector("svg");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(icon?.getAttribute("class")).toContain("size-3.5");
  });

  it.each([
    ["imageCount 1 (a '1' chip is noise)", { imageCount: 1 }],
    ["an absent field (stale payload)", {}],
  ])("renders no chip for %s", (_name, overrides) => {
    renderListings(<ListingCard listing={{ ...BASE, ...overrides }} />);
    expect(screen.queryByText("1")).toBeNull();
    // No overlay wrapper: the bare payload keeps the img as the Card's first
    // child (the zero-churn rule — no chip, no wrapper).
    expect(
      document.querySelector('[data-slot="card"] > img:first-child'),
    ).not.toBeNull();
  });

  it("chip-only payload (imageCount 3, no status) renders the relative wrapper — zero-churn covers the chip", () => {
    renderListings(<ListingCard listing={{ ...BASE, imageCount: 3 }} />);
    const numeral = screen.getByText("3");
    const wrapper = numeral.closest(".relative");
    expect(wrapper).not.toBeNull();
    expect(wrapper?.querySelector("img:first-child")).not.toBeNull();
    // The bare-payload structural rule is updated, not deleted: with the
    // wrapper present the img is nested, not the Card's direct first child.
    expect(
      document.querySelector('[data-slot="card"] > img:first-child'),
    ).toBeNull();
  });
});

// SOLD dimming (UI-03): a SOLD (or moderator-removed) listing's cover img dims
// to opacity-60 — opacity only, transform-free; the stamp is a sibling overlay
// and stays full-contrast. RESERVED/ARCHIVED covers stay undimmed.
describe("ListingCard — SOLD dimming (UI-03)", () => {
  it.each([
    ["SOLD", { status: "SOLD" as ListingStatus }, "Sold"],
    ["Taken down", { moderatorRemoved: true }, "Taken down"],
  ])(
    "dims the LOADED cover img to opacity-60 on a %s payload — the unloaded cover keeps the bury (review WR-01 re-pin)",
    (_name, overrides, label) => {
      renderListings(<ListingCard listing={{ ...BASE, ...overrides }} />);
      const img = document.querySelector("img");
      // Unloaded: the buried triple survives the dim (the dim override is
      // scoped to the loaded branch — 20-UI-SPEC MOTION-07).
      expect(img?.className).toContain("opacity-0");
      expect(img?.className).toContain("animate-pulse");
      expect(img?.className).not.toContain("opacity-60");
      fireEvent.load(img as HTMLImageElement);
      // Loaded: the dim applies on the same opacity transition.
      expect(img?.className).toContain("opacity-60");
      // The stamp is a sibling overlay — full contrast (no opacity utility).
      const stamp = screen.getByText(label);
      expect(stamp.className).not.toContain("opacity-60");
    },
  );

  it.each([
    ["RESERVED", { status: "RESERVED" as ListingStatus }],
    ["ARCHIVED", { status: "ARCHIVED" as ListingStatus }],
  ])("keeps the %s cover undimmed", (_name, overrides) => {
    renderListings(<ListingCard listing={{ ...BASE, ...overrides }} />);
    const img = document.querySelector("img");
    expect(img?.className).not.toContain("opacity-60");
  });
});

// Cover loading/error states (critique P1 — the feed's dominant element was
// its most fragile): the img IS the skeleton — bg-muted + animate-pulse until
// onLoad drops them (the reduced-motion kill-switch zeroes the pulse
// tree-wide) — and onError swaps the img for the bg-muted + ImagePlus
// fallback, so an unavailable photo renders the null-cover square instead of
// the browser's broken-image glyph. The MOTION-07 fade: the img buries at opacity-0 over the
// pulsing muted square until load (or the cache-hit consult) reveals it (the strip's opacity-0→100 fade is the
// detector's buried-raster rule), the img stays the Card's first child
// (zero-churn untouched), and the aspect-square box reserves the cell so the
// grid never shifts while bytes are in flight. State rides the src string, so
// a reused instance renders a fresh cover honestly.
describe("ListingCard — cover loading/error states (critique P1)", () => {
  it("renders the cover as a skeleton-toned img before load — bg-muted + animate-pulse, still the Card's first child", () => {
    renderListings(<ListingCard listing={BASE} />);
    const img = document.querySelector(
      '[data-slot="card"] > img:first-child',
    ) as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.className).toContain("bg-muted");
    expect(img?.className).toContain("animate-pulse");
  });

  it("drops the skeleton classes once the cover loads", () => {
    renderListings(<ListingCard listing={BASE} />);
    const img = document.querySelector(
      '[data-slot="card"] > img:first-child',
    ) as HTMLImageElement;
    fireEvent.load(img);
    expect(img.className).not.toContain("bg-muted");
    expect(img.className).not.toContain("animate-pulse");
    // The photo keeps its anatomy — the box never shifted.
    expect(img.className).toContain("aspect-square");
    expect(img.className).toContain("object-cover");
  });

  it("swaps a failed cover for the bg-muted + ImagePlus fallback — never the browser broken-image glyph", () => {
    renderListings(<ListingCard listing={BASE} />);
    const img = document.querySelector(
      '[data-slot="card"] > img:first-child',
    ) as HTMLImageElement;
    fireEvent.error(img);
    expect(document.querySelector('[data-slot="card"] img')).toBeNull();
    expect(
      document.querySelector('[data-slot="card"] .bg-muted'),
    ).not.toBeNull();
    expect(document.querySelector('[data-slot="card"] svg')).not.toBeNull();
  });

  it("keeps the SOLD dim morph on the loaded cover — the skeleton stays buried while unloaded (review WR-01 re-pin)", () => {
    renderListings(<ListingCard listing={{ ...BASE, status: "SOLD" }} />);
    const img = document.querySelector("img") as HTMLImageElement;
    // Unloaded: the buried triple (the dim does not pre-apply).
    expect(img.className).toContain("opacity-0");
    expect(img.className).toContain("animate-pulse");
    fireEvent.load(img);
    // Loaded: the dim morph applies on the same opacity transition.
    expect(img.className).toContain("opacity-60");
    expect(img.className).not.toContain("animate-pulse");
  });
});

// 20-04 Task 2 (MOTION-07, TDD RED→GREEN): the cover gains the lazy-reveal
// fade — the unloaded state becomes the bg-muted + animate-pulse + opacity-0
// triple (the pulse keyframes override the declared opacity-0, so the muted
// square stays visibly pulsing), the loaded state opacity-100 (or opacity-60
// when dimmed — cn-ordered so the dim wins the merge), riding the token
// transition classes transition-[opacity] duration-(--motion-base)
// ease-(--ease-standard). The buried-raster rule: the loaded detector also
// consults img.complete && img.naturalWidth > 0 at commit phase through a
// callback ref — a cache-hit image completes before React attaches handlers
// and would otherwise stay buried at opacity-0 (complete alone is
// insufficient: it is also true for broken images). jsdom never fetches, so
// the cache-hit case stubs the prototype fields the consult reads (mirroring
// the real field mutation) and restores them after. Additive cases; zero
// existing assertions touched.
describe("ListingCard — MOTION-07 cover fade (20-04)", () => {
  it("renders the unloaded class triple and the token transition classes before load", () => {
    renderListings(<ListingCard listing={BASE} />);
    const img = document.querySelector(
      '[data-slot="card"] > img:first-child',
    ) as HTMLImageElement | null;
    expect(img).not.toBeNull();
    for (const cls of ["bg-muted", "animate-pulse", "opacity-0"]) {
      expect(img?.className).toContain(cls);
    }
    expect(img?.className).toContain("transition-[opacity]");
    expect(img?.className).toContain("duration-(--motion-base)");
    expect(img?.className).toContain("ease-(--ease-standard)");
  });

  it("fades the cover to opacity-100 when the load fires", () => {
    renderListings(<ListingCard listing={BASE} />);
    const img = document.querySelector(
      '[data-slot="card"] > img:first-child',
    ) as HTMLImageElement;
    fireEvent.load(img);
    expect(img.className).toContain("opacity-100");
    expect(img.className).not.toContain("opacity-0");
    // The transition classes ride in every state — the dim morph uses them too.
    expect(img.className).toContain("transition-[opacity]");
    expect(img.className).toContain("duration-(--motion-base)");
    expect(img.className).toContain("ease-(--ease-standard)");
    // The photo keeps its anatomy — the box never shifted.
    expect(img.className).toContain("aspect-square");
    expect(img.className).toContain("object-cover");
  });

  it("reveals a cache-hit cover through the mount-time buried-raster consult — no load event fired", () => {
    const proto = HTMLImageElement.prototype as unknown as Record<
      string,
      PropertyDescriptor
    >;
    const savedComplete = Object.getOwnPropertyDescriptor(proto, "complete");
    const savedNaturalWidth = Object.getOwnPropertyDescriptor(
      proto,
      "naturalWidth",
    );
    Object.defineProperty(proto, "complete", {
      value: true,
      configurable: true,
    });
    Object.defineProperty(proto, "naturalWidth", {
      value: 640,
      configurable: true,
    });
    try {
      renderListings(<ListingCard listing={BASE} />);
      const img = document.querySelector(
        '[data-slot="card"] > img:first-child',
      ) as HTMLImageElement | null;
      expect(img?.className).toContain("opacity-100");
      expect(img?.className).not.toContain("opacity-0");
      expect(img?.className).not.toContain("bg-muted");
      expect(img?.className).not.toContain("animate-pulse");
    } finally {
      if (savedComplete) {
        Object.defineProperty(proto, "complete", savedComplete);
      }
      if (savedNaturalWidth) {
        Object.defineProperty(proto, "naturalWidth", savedNaturalWidth);
      }
    }
  });

  it("the SOLD stamp dim rides the same opacity transition — the bury survives while unloaded, the dim applies once loaded (review WR-01 re-pin)", () => {
    renderListings(<ListingCard listing={{ ...BASE, status: "SOLD" }} />);
    const img = document.querySelector("img") as HTMLImageElement;
    // Unloaded+dimmed: the buried-skeleton triple SURVIVES the dim — the dim
    // override is scoped to the loaded branch (20-UI-SPEC MOTION-07 locks the
    // unloaded state as bg-muted animate-pulse opacity-0 in every row state).
    expect(img.className).toContain("opacity-0");
    expect(img.className).toContain("animate-pulse");
    expect(img.className).toContain("bg-muted");
    expect(img.className).not.toContain("opacity-60");
    fireEvent.load(img);
    // Loaded+dimmed: the dim morph applies (60% on the same opacity transition).
    expect(img.className).toContain("opacity-60");
    expect(img.className).toContain("transition-[opacity]");
  });

  it("keeps the error path byte-unchanged — the fallback square with the ImagePlus icon, no fade state flip", () => {
    renderListings(<ListingCard listing={BASE} />);
    const img = document.querySelector(
      '[data-slot="card"] > img:first-child',
    ) as HTMLImageElement;
    fireEvent.error(img);
    expect(document.querySelector('[data-slot="card"] img')).toBeNull();
    expect(
      document.querySelector('[data-slot="card"] .bg-muted'),
    ).not.toBeNull();
    expect(document.querySelector('[data-slot="card"] svg')).not.toBeNull();
  });
});
