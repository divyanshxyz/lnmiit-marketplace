import type { ListingCard as ListingCardData } from "@lnm/shared";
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
