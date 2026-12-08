/** Characters shown for a player. A saved list replaces the inferred main. */
export function visibleCharacters(inferred, customized, saved) {
  const clean = (rows) => {
    const out = [];
    const seen = new Set();
    for (const row of rows || []) {
      const slug = String(row?.slug || "");
      if (!slug || slug === "unknown" || seen.has(slug)) continue;
      seen.add(slug);
      out.push({ slug, name: String(row?.name || slug) });
    }
    return out;
  };
  if (!customized) {
    const top = clean(inferred)[0];
    return top ? [top] : [];
  }
  return clean(saved);
}
