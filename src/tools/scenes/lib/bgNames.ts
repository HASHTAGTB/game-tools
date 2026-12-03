import type { Manifest } from "@/shared/lib/manifest";
import { TOOLS_DIR } from "@/shared/lib/workspace";
import { findVersion, placesOf, versionLabel, type Place } from "./bgPlaces";
import { keyedFile } from "@/shared/lib/keyedFile";

/** Names and favorites for background places, only in the tool (the game keeps its file names): `house_03` can show
 *  as "Satoru's House" everywhere the tool would write "House 03". One entry per place, so every time of day and
 *  variant of it shares the name and the star. */

export type PlaceMeta = { name?: string; fav?: true };

const BACKGROUNDS_PATH = `${TOOLS_DIR}/backgrounds.json`;
/** `{ version: 1, places: { place id: { name?, fav? } } }`, keyed by `Place.id` */
export const usePlaceMeta = keyedFile<PlaceMeta>(BACKGROUNDS_PATH, "places");

/** Changes one place's entry; an entry with neither a name nor the star is removed. */
export function setPlaceMeta(id: string, patch: { name?: string; fav?: boolean }) {
  const old = usePlaceMeta.getState().items[id] ?? {};
  const name = ("name" in patch ? patch.name : old.name)?.trim() || undefined;
  const fav = ("fav" in patch ? patch.fav : old.fav) || undefined;
  const next: PlaceMeta = { ...(name && { name }), ...(fav && { fav: true as const }) };
  return usePlaceMeta.getState().save(id, name || fav ? next : null);
}

/** What the tool calls a place: its given name, else the one made from the file name. */
export const placeName = (p: Place, meta: Record<string, PlaceMeta>) => meta[p.id]?.name || p.label;

const placesCache = new WeakMap<object, Place[]>();
/** The game's places (`placesOf`), worked out once per manifest. */
export function usePlaces(m: Manifest | null) {
  if (!m) return [];
  let p = placesCache.get(m);
  if (!p) placesCache.set(m, (p = placesOf(m)));
  return p;
}

/** A background as the cards write it: "Satoru's House · night" when its place has a name, else null (the cards keep
 *  the file name). */
export function bgTitle(
  places: Place[],
  meta: Record<string, PlaceMeta>,
  image: string,
): string | null {
  const f = findVersion(places, image);
  const name = f && meta[f.place.id]?.name;
  if (!f || !name) return null;
  return f.version.key ? `${name} · ${versionLabel(f.version)}` : name;
}
