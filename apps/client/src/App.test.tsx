import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App";

// Render smoke (SC3 client side): no jsdom needed — server-render the component and
// assert the boot splash (02-05: App is the routed shell; while the initial session
// check is in flight it renders the full-screen Skeleton splash, never a logged-out
// UI). The import itself proves @lnm/shared resolves from the client workspace; any
// resolution error throws before the assertion.
describe("App", () => {
  it("renders the boot splash and resolves @lnm/shared imports", () => {
    const html = renderToString(<App />);
    expect(html).toContain('data-slot="skeleton"');
  });
});
