// A8: batch is the ENTRY year; the display format is {entry}–{entry+4 last two digits}
// ("2023–27" … "2026–30"). Shared by the profile completion form and the badge row.
export function batchLabel(entry: number): string {
  return `${entry}–${String(entry + 4).slice(-2)}`;
}
