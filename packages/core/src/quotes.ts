/**
 * Where `quote` appears in `text` word for word, ignoring spacing and capitals.
 * The same match that lets a citation through is the one shown to reviewers.
 */
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  const words = quote.trim().split(/\s+/).filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (words.length === 0) return null;
  const match = new RegExp(words.join("\\s+"), "i").exec(text);
  return match && { start: match.index, end: match.index + match[0].length };
}

export const containsQuote = (text: string, quote: string): boolean => findQuote(text, quote) !== null;
