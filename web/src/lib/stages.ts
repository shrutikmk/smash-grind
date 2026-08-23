import { LEGAL_STAGE_IDS } from "../data/stages";
import { scheduleStoreFlush } from "./diskStore";

const PREFIX = "smash-grind.stages";

function orderKey(slug: string): string {
  return `${PREFIX}.${slug}.order`;
}

function sanitizeOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...LEGAL_STAGE_IDS];
  const allowed = new Set(LEGAL_STAGE_IDS);
  const seen = new Set<string>();
  const next: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !allowed.has(item) || seen.has(item)) continue;
    seen.add(item);
    next.push(item);
  }
  for (const id of LEGAL_STAGE_IDS) {
    if (!seen.has(id)) next.push(id);
  }
  return next;
}

export function getStageOrder(slug: string): string[] {
  try {
    const raw = localStorage.getItem(orderKey(slug));
    if (!raw) return [...LEGAL_STAGE_IDS];
    return sanitizeOrder(JSON.parse(raw) as unknown);
  } catch {
    return [...LEGAL_STAGE_IDS];
  }
}

export function setStageOrder(slug: string, order: string[]): void {
  const next = sanitizeOrder(order);
  if (next.every((id, index) => id === LEGAL_STAGE_IDS[index])) {
    localStorage.removeItem(orderKey(slug));
  } else {
    localStorage.setItem(orderKey(slug), JSON.stringify(next));
  }
  scheduleStoreFlush(slug);
}

export function moveStage(order: string[], fromId: string, toId: string): string[] {
  if (fromId === toId) return order;
  const from = order.indexOf(fromId);
  const to = order.indexOf(toId);
  if (from < 0 || to < 0) return order;
  const next = [...order];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function shiftStage(order: string[], id: string, delta: -1 | 1): string[] {
  const index = order.indexOf(id);
  if (index < 0) return order;
  const target = index + delta;
  if (target < 0 || target >= order.length) return order;
  return moveStage(order, id, order[target]);
}

export function stageOrderIsDefault(order: string[]): boolean {
  return order.length === LEGAL_STAGE_IDS.length && order.every((id, index) => id === LEGAL_STAGE_IDS[index]);
}
