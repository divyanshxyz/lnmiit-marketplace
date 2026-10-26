# LNMIIT Marketplace

## What This Is

A production-grade, peer-to-peer campus classifieds web application (OLX-style) exclusively for students and faculty of The LNM Institute of Information Technology. Members list items with photos, discover them through search and filters, negotiate over real-time chat, and mark items sold — all within a verified @lnmiit.ac.in campus community. Runs entirely on zero-cost free-tier infrastructure.

## Core Value

Students can effortlessly discover relevant items listed by verified campus peers — the browse/search/filter loop is the heart of the product; everything else supports it.

## Business Context

- **Customer**: LNMIIT students and faculty (~3–4K campus members), free to use
- **Revenue model**: None — community service and portfolio-grade engineering showcase (both goals weighted equally)
- **Success metric**: Daily activity — listings posted and browsed daily in week one after launch
- **Strategy notes**: —

## Requirements

### Validated

(None yet — ship to validate)

### Active

- [ ] Campus-gated authentication: OTP-verified signup strictly limited to @lnmiit.ac.in emails; JWT access + refresh token rotation via HTTP-only cookies
- [ ] User profiles with hostel badge (BH1–BH4, GH) and graduation batch
- [ ] Listing engine: multi-image uploads (Cloudinary), category/hostel/price filtering, cursor-based pagination, full-text search
- [ ] Item status state machine: AVAILABLE → RESERVED → SOLD → ARCHIVED
- [ ] Favorites/wishlist: save listings, view saved-items page
- [ ] Reports + admin moderation: report listings/users; minimal admin dashboard to review and take down content
- [ ] Real-time bargaining chat: 1-on-1 rooms per listing, online presence indicators, "Make an Offer" action cards
- [ ] Async worker pipeline (BullMQ): OTP/transactional emails (Nodemailer), expired-listing auto-archival, Cloudinary orphan image cleanup

### Out of Scope

- Reputation/ratings — deferred to v2; reports + admin moderation cover launch trust needs
- Payments/escrow — campus deals are in-person (cash/UPI); payment rails add legal and complexity burden
- Mobile apps — responsive web first
- AWS integrations — free tier is 12-months-only; Cloudinary + Upstash + Neon cover all needs card-free
- MongoDB data layer — decided against; data is relational and Postgres FTS covers search

## Context

- Greenfield build; dual goal: real campus adoption AND portfolio-grade showcase — engineering quality is a first-class requirement, not overhead
- Semester-bound: usable v1 within ~2–3 months
- Windows dev machine, Git Bash shell
- Discovery-first prioritization: chat bargaining exists in v1 but is polish after the discovery loop is airtight
- No credit card available → every service must be a card-free free tier (Neon, Upstash, Cloudinary, Vercel, Render, Resend qualify; Oracle Cloud Always Free does not)

## Constraints

- **Tech stack**: React (Vite) + Tailwind CSS + TanStack Query + Zustand + React Hook Form/Zod + socket.io-client frontend; Node.js/Express REST + Socket.io backend; PostgreSQL (Neon) + Prisma; Upstash Redis + BullMQ; Cloudinary media — fixed spec
- **Budget**: Zero-cost free tiers only, no credit card — governs host and service choices
- **Timeline**: Semester-bound, ~2–3 months to usable v1
- **Performance**: Upstash free tier caps Redis at 500K commands/month — minimize command polling; backend + worker run in a single Node process
- **Architecture**: Controller-Service-Repository pattern; Zod validation on all API inputs; centralized Express error-handling middleware
- **Security**: Campus-gated (@lnmiit.ac.in only); JWT rotation via HTTP-only cookies; signed direct Cloudinary uploads validated server-side

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| PostgreSQL + Prisma (Neon) over MongoDB + Mongoose | Relational data (users ↔ listings ↔ offers ↔ chats); ACID transactions for status state machine; native full-text search (tsvector + GIN); end-to-end types with Zod | — Pending |
| Cloudinary signed direct browser uploads (no Multer/streamifier) | Zero server bandwidth, fewer moving parts; server validates returned public_id | — Pending |
| Skip AWS free tier entirely | 12-month-only trial, IAM/credential surface; existing services cover needs | — Pending |
| Host-agnostic backend until deployment | No credit card for Oracle Always Free; Render free sleeps (drops Socket.io) — decide with real constraints at deploy time | — Pending |
| Resend (or Gmail SMTP) for OTP/transactional email | Card-free free tier; avoids SES sandbox approval | — Pending |
| Discovery-first prioritization | Browse/search/filter loop is the core value; real-time chat is secondary polish in v1 | — Pending |
| Reputation/ratings deferred to v2 | Favorites + reports/admin cover v1 trust needs at lower complexity | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd:complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-10-26 after initialization*
