import type { ComponentType } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useSession } from "../stores/session";

// 21-01 RED: the landing module is minted in the adjacent GREEN commit. The
// caught dynamic import (the 16-02 new-module idiom) keeps this suite
// LOADABLE in RED — a static import would fail the suite at load (INVALID_RED
// load failure) and a literal specifier would fail typecheck (TS2307). The
// specifier is composed at runtime with the Vite-sanctioned @vite-ignore
// annotation so import-analysis cannot statically resolve (and reject the
// transform on) the not-yet-minted module; the runtime import rejects, the
// catch records the absence, and every pin fails on its planned assertion
// instead. GREEN re-pins to the plain static import.
const LANDING_SPEC = ["./", "LandingPage"].join("");
let LandingPage: ComponentType | null = null;
try {
  ({ LandingPage } = await import(/* @vite-ignore */ LANDING_SPEC));
} catch {
  LandingPage = null;
}

const LANDING_HEADLINE = "The campus marketplace, verified.";
const LANDING_TITLE = "LNMIIT Marketplace — the campus marketplace, verified";

// The landing renders ZERO queries — session states are seeded directly on
// the store (no fetch mock; the App boot splash owns "loading", so the
// landing never renders in that state and no branch skeleton exists).
function seedSession(status: "authenticated" | "needs-profile" | "anonymous") {
  useSession.setState({
    status,
    user:
      status === "anonymous"
        ? null
        : {
            id: "u1",
            email: "student@lnmiit.ac.in",
            displayName: "Test Student",
            hostel: "BH1",
            batch: 2023,
            role: "STUDENT",
          },
  });
}

function renderLanding() {
  return render(
    <MemoryRouter>{LandingPage ? <LandingPage /> : null}</MemoryRouter>,
  );
}

// Session-branch CTA shapes (LAND-05) + the landing title pin, asserted with
// queryAllByRole/ bare querySelector reads so RED stays a bare AssertionError
// (the 17-02/19-05 TAP-parseability lessons).
describe("LandingPage (21-01 LAND-05/LAND-07)", () => {
  beforeEach(() => {
    // jsdom persists document.title across cases — reset so the title pin
    // observes the mechanism, not the previous case.
    document.title = "";
  });

  afterEach(() => {
    cleanup();
  });

  it("the authenticated session renders exactly one primary CTA, Open the marketplace, pointing at /browse", () => {
    seedSession("authenticated");
    renderLanding();
    const open = screen.queryAllByRole("link", {
      name: "Open the marketplace",
    });
    expect(open).toHaveLength(1);
    expect(open[0]?.getAttribute("href")).toBe("/browse");
    // No join pitch for a signed-in member.
    expect(
      screen.queryAllByRole("link", { name: "Join the marketplace" }),
    ).toHaveLength(0);
    // The hero copy track leads: the headline h1 sits in the landing main.
    expect(document.querySelector("main h1")?.textContent ?? "").toBe(
      LANDING_HEADLINE,
    );
  });

  it("the needs-profile session renders the identical signed-in CTA variant", () => {
    seedSession("needs-profile");
    renderLanding();
    const open = screen.queryAllByRole("link", {
      name: "Open the marketplace",
    });
    expect(open).toHaveLength(1);
    expect(open[0]?.getAttribute("href")).toBe("/browse");
    expect(
      screen.queryAllByRole("link", { name: "Join the marketplace" }),
    ).toHaveLength(0);
  });

  it("the anonymous session renders the join/browse CTA pair pointing at /auth and /browse", () => {
    seedSession("anonymous");
    renderLanding();
    const join = screen.queryAllByRole("link", {
      name: "Join the marketplace",
    });
    expect(join).toHaveLength(1);
    expect(join[0]?.getAttribute("href")).toBe("/auth");
    const browse = screen.queryAllByRole("link", { name: "Browse listings" });
    expect(browse).toHaveLength(1);
    expect(browse[0]?.getAttribute("href")).toBe("/browse");
  });

  it("the landing sets its document title to the landing title constant", () => {
    seedSession("anonymous");
    renderLanding();
    expect(document.title).toBe(LANDING_TITLE);
  });
});
