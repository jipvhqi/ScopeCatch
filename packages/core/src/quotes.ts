const normalize = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** True if `quote` appears in `text` word for word, ignoring spacing and capitals. */
export function containsQuote(text: string, quote: string): boolean {
  return normalize(quote) !== "" && normalize(text).includes(normalize(quote));
}
