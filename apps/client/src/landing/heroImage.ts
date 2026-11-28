// The HERO_IMAGE asset (21-05): the real feed capture, uploaded to the
// Cloudinary "site" folder (distinct from the listings namespace the signature
// route and the purge/sweep workers own) and pinned here from the upload
// response — src the ABSOLUTE delivery URL, width/height the REAL capture
// dimensions (2880x1800, the 2x-DPR 1440x900 viewport capture). The in-page
// src rides the browser-grade automatic format/quality negotiation (browser
// Accept negotiation is fine for the in-page hero); the crawler-facing
// og:image hand-authors the deterministic 1200x630 crop instead (RESEARCH
// Pitfall 4) — see index.html.
//
// The capture itself: the seeded feed (/browse) from the running dev server,
// reviewed per the deterministic capture-review checklist (nothing personal,
// no error states, no debug overlays, no HealthCard, populated volume) before
// upload; the perceptual judgment is the phase-boundary human backstop.
// The plan-03 reserved frame + wash contract below is unchanged: a truthy src
// mounts the fade img with these dimension attributes (zero CLS inside the
// reserved frame); the landing suite (21-03/21-05) pins the populated state
// against these real values unmocked.
export const HERO_IMAGE = {
  src: "https://res.cloudinary.com/eja6wua5/image/upload/f_auto,q_auto/v1795854196/site/mn3zhdmd9sv5ugb7m6zn.png",
  width: 2880,
  height: 1800,
};
