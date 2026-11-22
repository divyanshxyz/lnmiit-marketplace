import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportDialog } from "./ReportDialog";

// ReportDialog suite (06-04 Task 3, SAFE-01 client half): the one dialog
// composition's behavior contract — empty-open/disabled-submit (E3), the
// chip toggle, reason-only + with-detail payloads, the 429 fixed copy and
// the server-error slot with state preserved, the busy-dismiss rule, and the
// five shared REPORT_REASON_LABELS (never a local label copy).
// Transport seam: apiFetch rides the stubbed global fetch (the sibling dialog
// tests' convention — one path+method responder per case). The dialog owns
// its submit mutation, so it mounts inside a real QueryClientProvider; the
// open/openChange props follow the mount-per-open caller contract (mounted
// only while open — `open` is always true here).

function jsonRes(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const DIALOG_PROPS = {
  targetType: "LISTING" as const,
  targetId: "listing-1",
  title: "Report listing",
};

/** Deferred response seam for controllable in-flight submits. */
function deferred() {
  let release!: (res: Response) => void;
  const promise = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function mountDialog(
  fetchMock: ReturnType<typeof vi.fn> = vi.fn(async () =>
    jsonRes({ ok: true }),
  ),
) {
  vi.stubGlobal("fetch", fetchMock);
  const onOpenChange = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ReportDialog open onOpenChange={onOpenChange} {...DIALOG_PROPS} />
    </QueryClientProvider>,
  );
  return { onOpenChange, fetchMock };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ReportDialog — composition + chip selection (E3)", () => {
  it("opens with no chip selected and 'Submit report' disabled (the dialog's only incomplete state)", () => {
    mountDialog();
    expect(screen.getByText("Report listing")).toBeTruthy();
    const submit = screen.getByRole("button", {
      name: "Submit report",
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    // No chip is pre-selected; the optional detail box opens empty.
    for (const label of [
      "Scam or fraud",
      "Spam",
      "Prohibited item",
      "Harassment",
      "Other",
    ]) {
      expect(
        screen
          .getByRole("button", { name: label })
          .getAttribute("aria-pressed"),
      ).toBe("false");
    }
    const detail = screen.getByPlaceholderText(
      "What happened? (optional)",
    ) as HTMLTextAreaElement;
    expect(detail.value).toBe("");
  });

  it("selecting a chip enables submit; tapping the active chip deselects and re-disables", async () => {
    const user = userEvent.setup();
    mountDialog();
    const submit = screen.getByRole("button", {
      name: "Submit report",
    }) as HTMLButtonElement;
    await user.click(screen.getByRole("button", { name: "Spam" }));
    expect(submit.disabled).toBe(false);
    expect(
      screen.getByRole("button", { name: "Spam" }).getAttribute("aria-pressed"),
    ).toBe("true");
    await user.click(screen.getByRole("button", { name: "Spam" }));
    expect(
      screen.getByRole("button", { name: "Spam" }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(submit.disabled).toBe(true);
  });

  it("renders exactly the five shared label-map chips (D-06 — never a local copy)", () => {
    mountDialog();
    // The closed five-value set from the shared REPORT_REASON_LABELS.
    for (const label of [
      "Scam or fraud",
      "Spam",
      "Prohibited item",
      "Harassment",
      "Other",
    ]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }
  });
});

describe("ReportDialog — submission (E3)", () => {
  it("submits reason-only ({ targetType, targetId, reason, detail: undefined }) and swaps the body to the thanks copy with Done", async () => {
    const user = userEvent.setup();
    const { fetchMock } = mountDialog();
    await user.click(screen.getByRole("button", { name: "Spam" }));
    await user.click(screen.getByRole("button", { name: "Submit report" }));
    expect(
      await screen.findByText(
        "Thanks — our moderators will review this report.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    const post = fetchMock.mock.calls.find(
      ([input, init]) =>
        String(input) === "/api/reports" && init?.method === "POST",
    );
    expect(post).toBeTruthy();
    expect(JSON.parse(String(post![1]?.body))).toEqual({
      targetType: "LISTING",
      targetId: "listing-1",
      reason: "SPAM",
      detail: undefined,
    });
  });

  it("rides a typed detail string in the payload", async () => {
    const user = userEvent.setup();
    const { fetchMock } = mountDialog();
    await user.type(
      screen.getByPlaceholderText("What happened? (optional)"),
      "He asked for my UPI PIN",
    );
    await user.click(screen.getByRole("button", { name: "Harassment" }));
    await user.click(screen.getByRole("button", { name: "Submit report" }));
    await screen.findByText("Thanks — our moderators will review this report.");
    const post = fetchMock.mock.calls.find(
      ([input, init]) =>
        String(input) === "/api/reports" && init?.method === "POST",
    );
    expect(JSON.parse(String(post![1]?.body))).toEqual({
      targetType: "LISTING",
      targetId: "listing-1",
      reason: "HARASSMENT",
      detail: "He asked for my UPI PIN",
    });
  });
});

describe("ReportDialog — in-dialog errors with state preserved (E3)", () => {
  it("mounts the exact fixed rate-limit copy on a 429 and stays open with the chip still selected", async () => {
    const user = userEvent.setup();
    mountDialog(
      vi.fn(async () =>
        jsonRes(
          {
            error: {
              code: "RATE_LIMITED",
              message: "Too many reports today.",
            },
          },
          429,
        ),
      ),
    );
    await user.click(screen.getByRole("button", { name: "Spam" }));
    await user.click(screen.getByRole("button", { name: "Submit report" }));
    // The fixed copy — the server's message never interpolates here.
    expect(
      await screen.findByText(
        "You're reporting too quickly. Try again in a moment.",
      ),
    ).toBeTruthy();
    // The dialog stays open with state preserved: title, the selected chip,
    // and a re-enabled submit (the tap retries).
    expect(screen.getByText("Report listing")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Spam" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      (
        screen.getByRole("button", {
          name: "Submit report",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("mounts the parsed server message on other failures (destructive alert) and preserves reason + detail", async () => {
    const user = userEvent.setup();
    mountDialog(
      vi.fn(async () =>
        jsonRes(
          { error: { code: "INTERNAL", message: "Something broke." } },
          500,
        ),
      ),
    );
    await user.click(screen.getByRole("button", { name: "Other" }));
    await user.type(
      screen.getByPlaceholderText("What happened? (optional)"),
      "Suspicious payment link",
    );
    await user.click(screen.getByRole("button", { name: "Submit report" }));
    expect(await screen.findByText("Something broke.")).toBeTruthy();
    // State preserved (component state, not remounted).
    expect(
      screen
        .getByRole("button", { name: "Other" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      (
        screen.getByPlaceholderText(
          "What happened? (optional)",
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("Suspicious payment link");
    expect(screen.getByText("Report listing")).toBeTruthy();
  });
});

describe("ReportDialog — busy + dismiss rule (E3)", () => {
  it("shows 'Submitting…' + Loader2 while in flight and the dismiss path is ignored while busy", async () => {
    const user = userEvent.setup();
    const pending = deferred();
    const { onOpenChange } = mountDialog(vi.fn(async () => pending.promise));
    await user.click(screen.getByRole("button", { name: "Spam" }));
    await user.click(screen.getByRole("button", { name: "Submit report" }));
    const busy = await screen.findByRole("button", { name: "Submitting…" });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(busy.querySelector("svg.animate-spin")).not.toBeNull();
    // The dismiss path is gated while busy: Discard disables, and Escape
    // never reaches onOpenChange (the ConfirmDeleteDialog mechanism).
    expect(
      (
        screen.getByRole("button", {
          name: "Discard report",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await user.keyboard("{Escape}");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("Report listing")).toBeTruthy();
    pending.release(jsonRes({ ok: true }));
    expect(
      await screen.findByText(
        "Thanks — our moderators will review this report.",
      ),
    ).toBeTruthy();
  });

  it("Discard report closes without submitting", async () => {
    const user = userEvent.setup();
    // Typed params so mock.calls carries the (input, init) tuple the
    // assertion destructures.
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        jsonRes({ ok: true }),
    );
    const { onOpenChange } = mountDialog(fetchMock);
    await user.click(screen.getByRole("button", { name: "Discard report" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input) === "/api/reports" && init?.method === "POST",
      ),
    ).toBe(false);
  });
});

// 20-02 Task 1 (MOTION-02): the report pair carries the locked enter/exit
// recipe. jsdom performs no layout — the class list IS the contract. Additive
// pin; zero existing assertions touched.
describe("ReportDialog — MOTION-02 choreography (20-02)", () => {
  it("the report pair carries the locked enter/exit recipe", () => {
    mountDialog();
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

// 20-03 Task 2 (MOTION-04): the report submit carries aria-busy while the POST
// runs and omits it at rest. Additive case.
describe("ReportDialog — MOTION-04 submit aria-busy (20-03)", () => {
  it("the submit button carries aria-busy while submitting and omits it at rest", async () => {
    const fetchMock = vi.fn(
      () => new Promise<Response>(() => {}), // never resolves — busy while asserting
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    mountDialog(fetchMock);
    const submit = screen.getByRole("button", { name: "Submit report" });
    expect(submit.hasAttribute("aria-busy")).toBe(false);
    await user.click(screen.getByText("Scam or fraud"));
    await user.click(screen.getByRole("button", { name: "Submit report" }));
    const busy = screen.getByRole("button", { name: "Submitting…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
  });
});
