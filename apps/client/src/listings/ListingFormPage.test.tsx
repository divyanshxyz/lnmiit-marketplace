import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderListings } from "../test/listings-ui";
import { EMPTY_LISTING_FIELDS, useListingDraft } from "../stores/listingDraft";
import { ListingFormPage } from "./ListingFormPage";

// The sell form's first dedicated suite (18-02 Task 2): MINIMAL copy-bearing
// pins only (research Open Question 1) — the PageHeader masthead heading role,
// the unified discard-dialog footer, and the EditConflictState re-house. The
// visual-only surface (masthead size, EmptyState geometry, dialog treatment)
// stays unpinned per the resolved recommendation. Transport: apiFetch rides
// the stubbed global fetch (Phase 2 test idiom).

afterEach(() => {
  cleanup();
  useListingDraft.getState().clearDraft();
  vi.unstubAllGlobals();
});

describe("ListingFormPage — PageHeader masthead", () => {
  it("renders the masthead as the page's h1 with accessible name 'Post a listing' on create", () => {
    renderListings(<ListingFormPage mode="create" />);
    const heading = screen.getByRole("heading", { name: "Post a listing" });
    expect(heading.tagName).toBe("H1");
  });
});

describe("ListingFormPage — discard dialog (unified footer)", () => {
  it("opens with the contract copy and 'Keep editing' dispatches back to the form", async () => {
    // A draft with content mounts the restored-draft Alert that owns the
    // discard affordance.
    useListingDraft.getState().setDraft({
      fields: { ...EMPTY_LISTING_FIELDS, title: "Half-typed cycle" },
    });
    const user = userEvent.setup();
    renderListings(<ListingFormPage mode="create" />);
    expect(
      await screen.findByText("Draft restored — picked up where you left off."),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByText("Discard draft?")).toBeTruthy();
    expect(
      screen.getByText("Your saved details and uploaded photos will be lost."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep editing" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Discard draft" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    // Dispatched back to the form: dialog closed, draft intact.
    expect(screen.queryByText("Discard draft?")).toBeNull();
    expect(
      screen.getByText("Draft restored — picked up where you left off."),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Post a listing" }),
    ).toBeTruthy();
  });
});

describe("ListingFormPage — EditConflictState (EmptyState re-house)", () => {
  it("renders the split conflict copy and the 'Back to feed' CTA when the listing is gone", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: { code: "NOT_FOUND", message: "Listing not found." },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderListings(<ListingFormPage mode="edit" slug="gone-listing" />);
    expect(
      await screen.findByRole("heading", {
        name: "This listing is no longer available.",
      }),
    ).toBeTruthy();
    expect(screen.getByText("It may have been deleted.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to feed" })).toBeTruthy();
  });
});

// 20-02 Task 1 (MOTION-02): the discard pair carries the locked enter/exit
// recipe. jsdom performs no layout — the class list IS the contract. Additive
// pin; zero existing assertions touched.
describe("ListingFormPage — MOTION-02 discard dialog choreography (20-02)", () => {
  it("the discard pair carries the locked enter/exit recipe", async () => {
    useListingDraft.getState().setDraft({
      fields: { ...EMPTY_LISTING_FIELDS, title: "Half-typed cycle" },
    });
    const user = userEvent.setup();
    renderListings(<ListingFormPage mode="create" />);
    await screen.findByText("Draft restored — picked up where you left off.");
    await user.click(screen.getByRole("button", { name: "Discard" }));
    const dialog = screen.getByRole("dialog");
    const popupClasses = dialog.className;
    for (const cls of [
      "duration-(--motion-enter)",
      "ease-(--ease-standard)",
      "data-open:animate-in",
      "data-open:fade-in",
      "data-open:slide-in-from-bottom-2",
      "data-closed:animate-out",
      "data-closed:fade-out",
      "data-closed:slide-out-to-bottom-2",
      "data-closed:duration-(--motion-exit)",
    ]) {
      expect(popupClasses).toContain(cls);
    }
    const backdropClasses =
      (document.querySelector(`[class*="${["bg", "-black/50"].join("")}"]`)
        ?.className as string) ?? "";
    for (const cls of [
      "duration-(--motion-enter)",
      "ease-(--ease-standard)",
      "data-open:animate-in",
      "data-open:fade-in",
      "data-closed:animate-out",
      "data-closed:fade-out",
      "data-closed:duration-(--motion-exit)",
    ]) {
      expect(backdropClasses).toContain(cls);
    }
  });
});

// 20-03 Task 2 (MOTION-04): the sell-form submit carries aria-busy while the
// POST is in flight (isSubmitting || uploading) and omits it at rest. Additive
// case; zero existing assertions touched.
describe("ListingFormPage — MOTION-04 submit aria-busy (20-03)", () => {
  it("the submit button carries aria-busy while posting and omits it at rest", async () => {
    const user = userEvent.setup();
    useListingDraft.getState().setDraft({
      fields: {
        ...EMPTY_LISTING_FIELDS,
        title: "Hero Sprint pro cycle",
        description: "Well used cycle.",
        category: "CYCLES",
        price: "1200",
        condition: "GOOD",
        hostel: "BH1",
      },
      imagePublicIds: ["listings/testimg1"],
    });
    const fetchMock = vi.fn(
      () => new Promise<Response>(() => {}), // never resolves — busy while asserting
    );
    vi.stubGlobal("fetch", fetchMock);
    renderListings(<ListingFormPage mode="create" />);
    await screen.findByRole("heading", { name: "Post a listing" });
    const submit = screen.getByRole("button", { name: "Post listing" });
    expect(submit.hasAttribute("aria-busy")).toBe(false);
    await user.click(submit);
    const busy = screen.getByRole("button", { name: "Posting…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
  });
});
