import {
  Handshake,
  MapPin,
  Search,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import { Card, CardContent } from "@/card";

// S-safety (SAFE-04/D-14/D-15, 06-04 Task 2): the public safety-tips page —
// static in-repo content, ZERO fetch/state/data branches (D-14: generic tips
// only, no named campus spots, no CMS; E9: the page renders with the shell
// immediately and cannot fail — the only failure mode is the router itself).
// Single column max-w-lg (the create-form reading rhythm), 24px section
// gaps; four Card p-4 tip cards stacked with 16px gaps, each a decorative
// lucide icon (size-5 text-muted-foreground, aria-hidden), a 14px/600 label,
// and a 16px/400 body — then the closing report-prompt line (text only, no
// link: Report lives in context, there is no member report hub).
// Discoverability (D-15): the two risk-moment links (room header + detail
// seller strip) and the direct URL — deliberately NO shell nav item.

// Copywriting Contract rows (binding) — fixed contract copy, no interpolation.
const SAFETY_INTRO_COPY = "A few habits keep every campus deal safe.";
const SAFETY_CLOSING_COPY =
  "See something suspicious? Use Report on any listing or chat — moderators review every report.";

interface SafetyTip {
  Icon: LucideIcon;
  label: string;
  body: string;
}

const SAFETY_TIPS: SafetyTip[] = [
  {
    Icon: MapPin,
    label: "Meet in a public spot",
    body: "Choose a busy, well-lit public place for the handover, and bring a friend along for higher-value items.",
  },
  {
    Icon: Search,
    label: "Inspect before you pay",
    body: "Check the item works and matches the listing before any money changes hands.",
  },
  {
    Icon: ShieldAlert,
    label: "Never share OTPs or UPI details",
    body: "No genuine deal needs your OTP, PIN, or UPI credentials — anyone asking for them is running a scam.",
  },
  {
    Icon: Handshake,
    label: "Keep deals in person",
    body: "Settle payment and handover face to face. Chat exists to arrange the meetup — the marketplace never processes payments.",
  },
];

export function SafetyPage() {
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-6">
      <div className="flex flex-col gap-6">
        <h1 className="font-heading text-xl font-semibold">Safety</h1>
        <p className="text-sm text-muted-foreground">{SAFETY_INTRO_COPY}</p>
        <div className="flex flex-col gap-4">
          {SAFETY_TIPS.map(({ Icon, label, body }) => (
            <Card key={label}>
              <CardContent className="flex flex-col gap-2">
                <Icon
                  aria-hidden="true"
                  className="size-5 text-muted-foreground"
                />
                <p className="text-sm font-semibold">{label}</p>
                <p className="text-base">{body}</p>
              </CardContent>
            </Card>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">{SAFETY_CLOSING_COPY}</p>
      </div>
    </main>
  );
}
