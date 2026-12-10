export type ExtraOverride = { optionId: string; delta: number; label?: string };

export type CatalogOverlay = {
  packageId: string;
  pricePerNight?: number | null;
  image?: string | null;
  extras?: ExtraOverride[];
  guestRating?: number | null;
  guestCount?: number;
};

import type { StayFacts } from "./stay-listing.ts";

let rows: CatalogOverlay[] = [];
let facts: StayFacts[] = [];
const listeners = new Set<() => void>();

export function catalogOverlays() {
  return rows;
}

export function overlayFor(packageId: string) {
  return rows.find((row) => row.packageId === packageId) ?? null;
}

export function setCatalogOverlays(next: CatalogOverlay[]) {
  rows = next;
  for (const listener of listeners) listener();
}

export function stayFacts() {
  return facts;
}

export function factsFor(packageId: string) {
  return facts.find((row) => row.packageId === packageId) ?? null;
}

export function setStayFacts(next: StayFacts[]) {
  facts = next;
  for (const listener of listeners) listener();
}

export function subscribeCatalog(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
