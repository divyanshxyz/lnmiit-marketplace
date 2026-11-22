import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select";

// The Select popup motion pin (MOTION-02 Select re-voice, 20-02 Task 2). The
// popup re-voices onto the locked tokens: fade + side-aware slide at
// --motion-enter, exit at --motion-exit; zoom utilities deleted (fade + small
// positional move only). Kept byte-identical: the fade pair, the five
// data-[side=*] slide classes (an anchored popup enters FROM the trigger —
// the spatially correct rise), and the trigger-anchored animate-none a11y
// idiom. jsdom performs no layout — the class list IS the contract.

afterEach(cleanup);

function mountSelect() {
  return render(
    <Select
      items={{ CYCLES: "Cycles", BOOKS: "Books" }}
      value={null}
      onValueChange={() => {}}
    >
      <SelectTrigger aria-label="Pick a category">
        <SelectValue placeholder="Pick a category" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="CYCLES">Cycles</SelectItem>
        <SelectItem value="BOOKS">Books</SelectItem>
      </SelectContent>
    </Select>,
  );
}

describe("Select popup — MOTION-02 re-voice (20-02)", () => {
  it("carries the token-bound choreography with zoom removed and idioms intact", async () => {
    const user = userEvent.setup();
    mountSelect();
    await user.click(screen.getByRole("combobox", { name: "Pick a category" }));
    // The popup element carries the data-slot seam; the listbox role lands on
    // an inner Base UI node.
    const popup = document.querySelector('[data-slot="select-content"]');
    expect(popup).not.toBeNull();
    const cls = (popup?.className as string) ?? "";
    // The locked token durations drive the enter/exit.
    expect(cls).toContain("duration-(--motion-enter)");
    expect(cls).toContain("ease-(--ease-standard)");
    expect(cls).toContain("data-closed:duration-(--motion-exit)");
    // The enter/exit state-machine classes.
    expect(cls).toContain("data-open:animate-in");
    expect(cls).toContain("data-open:fade-in-0");
    expect(cls).toContain("data-closed:animate-out");
    expect(cls).toContain("data-closed:fade-out-0");
    // The trigger-anchored a11y idiom survives byte-identically.
    expect(cls).toContain("data-[align-trigger=true]:animate-none");
    // All five side-aware slide classes survive byte-identically.
    for (const side of [
      "data-[side=bottom]:slide-in-from-top-2",
      "data-[side=inline-end]:slide-in-from-left-2",
      "data-[side=inline-start]:slide-in-from-right-2",
      "data-[side=left]:slide-in-from-right-2",
      "data-[side=right]:slide-in-from-left-2",
      "data-[side=top]:slide-in-from-bottom-2",
    ]) {
      expect(cls).toContain(side);
    }
    // Zoom is NOT in the locked recipe — both utilities deleted.
    expect(cls).not.toContain("zoom-in-95");
    expect(cls).not.toContain("zoom-out-95");
  });
});
