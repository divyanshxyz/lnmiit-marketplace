import type { ListingCard as ListingCardData } from "@lnm/shared";
import type { ListingStatus } from "@lnm/shared";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { renderListings } from "../test/listings-ui";
import { ListingCard } from "./ListingCard";

// D-02 lean-card anatomy against the UI-SPEC contract (rendered through the
// renderListings harness — the card needs a router for its Link). The cover
// link 03-02 deferred is completed here (03-07 Task 2): a non-null
// coverPublicId renders the deliveryUrl card-preset img as the Card's first
// child; null keeps the bg-muted + ImagePlus defensive square.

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

describe("ListingCard (D-02 lean anatomy)", () => {
  it("renders image slot, price, title, badges, and time-ago from the fixture", () => {
    renderListings(<ListingCard listing={BASE} />);
    expect(screen.getByText("₹1,500")).toBeTruthy();
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.getByText("BH1")).toBeTruthy();
    expect(screen.getByText("Good")).toBeTruthy();
    expect(screen.getByText("Negotiable")).toBeTruthy();
    expect(screen.getByText("just now")).toBeTruthy();
    // Real cover: the deliveryUrl card preset img is the Card's first child.
    const img = document.querySelector(
      '[data-slot="card"] > img:first-child',
    ) as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe(
      "https://res.cloudinary.com/test-cloud/image/upload/f_auto,q_auto,w_400,h_400,c_fill/listings/fixture-cover",
    );
    expect(img?.className).toContain("aspect-square");
    expect(img?.className).toContain("object-cover");
  });

  it("keeps the bg-muted + ImagePlus square ONLY for a null coverPublicId", () => {
    renderListings(<ListingCard listing={{ ...BASE, coverPublicId: null }} />);
    expect(
      document.querySelector('[data-slot="card"] .bg-muted'),
    ).not.toBeNull();
    expect(document.querySelector('[data-slot="card"] svg')).not.toBeNull();
    expect(document.querySelector('[data-slot="card"] img')).toBeNull();
  });

  it("omits the Negotiable badge when the flag is false and shows it when true", () => {
    renderListings(<ListingCard listing={{ ...BASE, negotiable: false }} />);
    expect(screen.queryByText("Negotiable")).toBeNull();
    cleanup();
    renderListings(<ListingCard listing={{ ...BASE, negotiable: true }} />);
    expect(screen.getByText("Negotiable")).toBeTruthy();
  });

  it("renders Free for a zero price", () => {
    renderListings(<ListingCard listing={{ ...BASE, price: 0 }} />);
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

// D-06 status stamp (04-04): the overlay renders ONLY for a present,
// non-AVAILABLE status — AVAILABLE and absent-status payloads render no
// overlay at all (feed zero churn), and the stamp is a non-interactive span
// nested inside the whole-card Link, top-2 left-2 over the cover, labeled
// from the shared STATUS_LABELS map.
describe("ListingCard — D-06 status stamp", () => {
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
    ["SOLD", "Sold", ["bg-foreground", "text-background"]],
    ["RESERVED", "Reserved", ["backdrop-blur-sm"]],
    ["ARCHIVED", "Archived", ["backdrop-blur-sm", "text-muted-foreground"]],
  ])(
    "renders exactly one %s stamp: shared label, top-2 left-2, UI-SPEC style",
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
