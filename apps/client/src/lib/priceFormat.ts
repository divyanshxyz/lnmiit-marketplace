// Price rendering (UI-SPEC Copywriting Contract, binding): listing prices are
// INTEGER PAISE end-to-end (schema: "integer paise — never float") and render as
// "₹" + en-IN grouping with no decimals; 0 renders "Free".
//
// BOUNDARY (documented per plan): the FEED's min/max filter params are RUPEE
// strings (feedQuerySchema takes rupees; the server converts ×100 before SQL).
// rupeesToPaise backs the form-submit path (03-08) and the price-chip label path,
// which must convert rupees → paise BEFORE formatPrice — a direct formatPrice call
// on a rupee number is off by 100x. Pure utils — batchLabel style, no dependencies.
export function formatPrice(paise: number): string {
  if (paise === 0) return "Free";
  return `₹${new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0,
  }).format(paise / 100)}`;
}

/** "149.5" → 14950 (rupees entered → integer paise stored). */
export function rupeesToPaise(input: string): number {
  return Math.round(Number(input) * 100);
}
