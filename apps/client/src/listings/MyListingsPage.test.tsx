import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderListings } from "../test/listings-ui";
import { MyListingsPage } from "./MyListingsPage";

// UI-SPEC S5 contract, checkable: the owner grid (Edit/Delete rows OUTSIDE the
// whole-card link), Edit -> /listings/:slug/edit, delete sharing the S3 dialog
// with the verbatim copy and removing the card only after a successful DELETE,
// failure keeping the card, and the empty state with the exact copy + CTA.
// Transport: apiFetch rides the stubbed global fetch (Phase 2 test idiom).

const SLUG_A = "hero-sprint-pro-ab12cd34";
const SLUG_B = "cuddle-mattress-ef56ab78";

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const ERROR_BODY = {
  error: { code: "NOT_FOUND", message: "Listing not found." },
};

const CARD_A = {
  slug: SLUG_A,
  title: "Hero Sprint pro cycle",
  price: 150000,
  condition: "GOOD",
  negotiable: true,
  hostel: "BH1",
  coverPublicId: null,
  createdAt: "2026-10-30T10:00:00.000Z",
};

const CARD_B = {
  ...CARD_A,
  slug: SLUG_B,
  title: "Cuddle mattress 6x3",
  price: 0,
  condition: "FAIR",
  negotiable: false,
  hostel: "GH",
};

/** Mount the hub at its real route; the edit route renders a probe so the Edit
 * navigation target is assertable. `mineItems` backs the mutable /mine payload. */
function mountMine(mineItems: unknown[], deleteStatus = 200) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/listings/mine" && init?.method !== "DELETE") {
        return jsonRes({ items: [...mineItems], nextCursor: null });
      }
      if (init?.method === "DELETE" && path === `/api/listings/${SLUG_B}`) {
        if (deleteStatus === 200) {
          const index = mineItems.findIndex(
            (item) => (item as { slug: string }).slug === SLUG_B,
          );
          if (index >= 0) mineItems.splice(index, 1);
          return jsonRes({ ok: true });
        }
        return jsonRes(ERROR_BODY, deleteStatus);
      }
      return jsonRes(ERROR_BODY, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  const render = renderListings(
    <Routes>
      <Route path="/my-listings" element={<MyListingsPage />} />
      <Route
        path="/listings/:slug/edit"
        element={<p data-testid="edit-probe">edit</p>}
      />
    </Routes>,
    { route: "/my-listings", session: "authenticated" },
  );
  return { fetchMock, ...render };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MyListingsPage — owner grid (S5)", () => {
  it("renders the caller's listings with Edit/Delete owner rows", async () => {
    mountMine([CARD_A, CARD_B]);
    expect(await screen.findByText("Hero Sprint pro cycle")).toBeTruthy();
    expect(screen.getByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(2);
  });

  it("Edit navigates to /listings/:slug/edit", async () => {
    mountMine([CARD_A]);
    await screen.findByText("Hero Sprint pro cycle");
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(await screen.findByTestId("edit-probe")).toBeTruthy();
  });
});

describe("MyListingsPage — delete (shared S3 dialog)", () => {
  it("opens the confirm dialog with the contract copy and removes the card after a successful DELETE", async () => {
    const mineItems: unknown[] = [CARD_A, CARD_B];
    const { fetchMock } = mountMine(mineItems);
    await screen.findByText("Cuddle mattress 6x3");
    const user = userEvent.setup();
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    await user.click(deleteButtons[deleteButtons.length - 1]!); // CARD_B's row
    expect(screen.getByText("Delete this listing?")).toBeTruthy();
    expect(
      screen.getByText(
        `“${CARD_B.title}” will be removed from the marketplace. This can't be undone.`,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep listing" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Delete listing" }));
    // DELETE fired, then the ["my-listings"] refetch drops the card.
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input) === `/api/listings/${SLUG_B}` &&
            init?.method === "DELETE",
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(screen.queryByText("Cuddle mattress 6x3")).toBeNull(),
    );
    // The surviving card stays.
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
  });

  it("keeps the card and mounts the destructive alert on a failed DELETE", async () => {
    const mineItems: unknown[] = [CARD_A, CARD_B];
    mountMine(mineItems, 500);
    await screen.findByText("Cuddle mattress 6x3");
    const user = userEvent.setup();
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    await user.click(deleteButtons[deleteButtons.length - 1]!);
    await user.click(screen.getByRole("button", { name: "Delete listing" }));
    expect(await screen.findByText("Listing not found.")).toBeTruthy();
    // Never optimistic — both cards are still on the page.
    expect(screen.getByText("Cuddle mattress 6x3")).toBeTruthy();
    expect(screen.getByText("Hero Sprint pro cycle")).toBeTruthy();
  });
});

describe("MyListingsPage — empty and error states", () => {
  it("renders the S5 empty state copy verbatim with the Post a listing CTA", async () => {
    mountMine([]);
    expect(
      await screen.findByText("You haven't posted anything yet"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Something in your room you no longer use? Post it in under a minute.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Post a listing" })).toBeTruthy();
  });

  it("renders the destructive network alert with Try again on fetch failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/listings/mine") {
          return jsonRes(ERROR_BODY, 500);
        }
        return jsonRes(ERROR_BODY, 404);
      }),
    );
    renderListings(
      <Routes>
        <Route path="/my-listings" element={<MyListingsPage />} />
      </Routes>,
      { route: "/my-listings", session: "authenticated" },
    );
    expect(await screen.findByText("Listing not found.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
