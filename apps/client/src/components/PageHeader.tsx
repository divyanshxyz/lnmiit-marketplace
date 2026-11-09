import type { ReactNode } from "react";

// 10-UI-SPEC §Surface Contracts §6 "L2 composition components (minted)": the
// PageHeader masthead — the feed/detail page-title vehicle (UI-05 consumes it
// as the feed masthead: title "Marketplace", the my-hostel explainer riding
// the meta slot; plan 10-04 wires that consumer). Contract class-for-class:
// a `flex flex-col gap-1` header root, a `flex flex-wrap items-end
// justify-between gap-4` title row holding the Fraunces 28px/600 h1
// (`font-heading text-[28px] leading-[1.2] font-semibold` — the 09 spec's
// "page titles" display size) plus the optional right-aligned actions slot,
// and an optional `text-sm text-muted-foreground` meta line under the row.
// Conditional-render house rule: absent slots render NO wrapper shell — the
// actions node joins the title row only when passed, and the meta line exists
// only when meta is passed. Single export (react-refresh/only-export-
// components is warn tree-wide and lint runs --max-warnings 0);
// data-slot="page-header" is the pinning seam. Zero icons, zero
// illustrations — Phase 12's STATES-05 budget owns state furniture.

interface PageHeaderProps {
  /** The masthead title — rendered as the page's h1 landmark. */
  title: string;
  /** Optional meta line under the title row (e.g. the my-hostel explainer). */
  meta?: ReactNode;
  /** Optional actions slot, right-aligned in the title row. */
  actions?: ReactNode;
}

export function PageHeader({ title, meta, actions }: PageHeaderProps) {
  return (
    <header data-slot="page-header" className="flex flex-col gap-1">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-heading text-[28px] leading-[1.2] font-semibold">
          {title}
        </h1>
        {actions != null ? actions : null}
      </div>
      {meta != null ? (
        <p className="text-sm text-muted-foreground">{meta}</p>
      ) : null}
    </header>
  );
}
