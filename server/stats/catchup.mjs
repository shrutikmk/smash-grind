// start.gg returns a player's sets newest-first. A cache can be missing
// a recent head and an older tail at the same time, with a stored run
// in between. Page numbers shift when new sets arrive, so this only
// describes one pass: peek every probed page before storing it.

export function planHistoryFill(totalPages, pageMissing) {
  const total = Math.max(0, Number(totalPages) || 0);
  const head = [];
  let page = 1;
  while (page <= total && pageMissing(page)) {
    head.push(page);
    page += 1;
  }
  if (page > total) return { head, tailFrom: null };
  if (!pageMissing(total)) return { head, tailFrom: null };
  let lo = page;
  let hi = total;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (pageMissing(mid)) hi = mid;
    else lo = mid;
  }
  return { head, tailFrom: hi };
}

export function splitSides(players, meIds) {
  const mine = new Set(meIds);
  const me = (players || []).find((player) => player && mine.has(player.id)) || null;
  const opp = (players || []).find((player) => player && !mine.has(player.id)) || null;
  return { me, opp };
}
