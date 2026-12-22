const FRACTIONS: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };

/** Read a whole quantity, never a suffix such as the denominator in 1/2 kg. */
export function guessQty(text: string, unit: string): number | null {
  const match = text.trim().toLowerCase().match(
    /^(?:(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)|(\d+)?\s*([½¼¾⅓⅔])|(\d*[.,]\d+|\d+))\s*(.*)$/,
  );
  if (!match) return null;
  const [, whole, numerator, denominator, integer, glyph, decimal, rest] = match;
  const n = numerator ? Number(whole ?? 0) + Number(numerator) / Number(denominator)
    : glyph ? Number(integer ?? 0) + FRACTIONS[glyph] : Number(decimal.replace(",", "."));
  if (!Number.isFinite(n) || /^[\d/.,½¼¾⅓⅔–-]/.test(rest)) return null;
  const measure = rest.match(/^(kg|g|ml|l|cups?|tbsp|tablespoons?|tsp|teaspoons?)\b/)?.[1];
  if (!measure) return unit === "g" || unit === "ml" ? null : n;
  if (measure === "kg" || measure === "g") return unit === "g" ? n * (measure === "kg" ? 1000 : 1) : null;
  if (unit !== "ml") return null;
  if (measure === "ml" || measure === "l") return measure === "l" ? n * 1000 : n;
  return n * (measure.startsWith("cup") ? 250 : measure.startsWith("tbsp") || measure.startsWith("table") ? 15 : 5);
}
