import { useNavigate } from "react-router-dom";
import { Button } from "@/button";
import { EmptyState } from "./EmptyState";
import { NotFoundIllustration } from "./illustrations/NotFoundIllustration";

// Copywriting Contract rows (19-UI-SPEC): the 404's fixed strings in
// noticeboard voice. These are plain string constants (the MyListingsPage
// idiom — the rendered apostrophe is the copy table's ASCII one and the em
// dash is U+2014). The unmatched URL is NEVER rendered (the T-19-04
// mitigation): no location read for display anywhere on this page — fixed
// strings only, so a hostile deep link can never reflect into the 404.

const NOT_FOUND_HEADING = "Nothing pinned here";
const NOT_FOUND_BODY =
  "There's nothing at this address — the link may be old or mistyped.";

// The designed 404 (STATES-04): composes the ONE EmptyState geometry
// (data-slot="empty-state" is the pinning seam — no second empty-state
// component is minted) with the compass illustration above the heading and
// exactly ONE default-variant recovery CTA navigating to /browse (21-01
// LAND-07 re-target: the recovery destination is the member feed, never the
// marketing page — the label stays byte-identical). The catch-all
// route in App.tsx renders it inside AppShell, so the shell nav stays
// reachable above it; /listings/<bad-slug> keeps the detail page's own
// designed gone state — neither state absorbs the other. No icon row, no
// extra CTAs — the page rides EmptyState's frozen py-16 geometry.
export function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <EmptyState
      illustration={<NotFoundIllustration />}
      heading={NOT_FOUND_HEADING}
      body={NOT_FOUND_BODY}
      action={
        <Button type="button" onClick={() => navigate("/browse")}>
          Back to the feed
        </Button>
      }
    />
  );
}
