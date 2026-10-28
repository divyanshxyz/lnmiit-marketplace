import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App";

// Render smoke (SC3 client side): no jsdom needed — server-render the component and
// assert the loading state. The import itself proves @lnm/shared resolves from the
// client workspace; any resolution error throws before the assertion.
describe("App", () => {
  it("renders the loading state and resolves @lnm/shared imports", () => {
    const html = renderToString(<App />);
    expect(html).toContain("loading");
  });
});
