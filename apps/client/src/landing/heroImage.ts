// The HERO_IMAGE asset seam (21-03): the capture-pending join between the
// landing's reserved hero frame and the real feed capture. The imagery plan
// (21-05) fills all three fields from the Cloudinary upload response — src
// the ABSOLUTE delivery URL, width/height the REAL capture dimensions (the
// img's width/height attributes; zero CLS inside the reserved frame).
//
// The empty fields are the designed deferred-capture state (21-RESEARCH
// Pattern 5 / the UI-SPEC's loading row): the landing renders the
// contract-conformant reserved frame with the muted wash filling it, and a
// truthy src mounts the fade img instead — later-fillable with zero
// architectural change. The populated happy path is proven by plan 05's pins
// against real capture values; the landing suite (21-03) proves both states
// mechanically by mutating/restoring these fields around its cases.
export const HERO_IMAGE = { src: "", width: 0, height: 0 };
