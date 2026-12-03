/** Comparing the tools' JSON files by what they mean, not line by line: a changed event title is one change, an added
 *  event another, and so is a new order of the events. Lists of things with an `id` are matched by id; anything
 *  else counts as one value. Merging builds valid JSON back from the side picked for each change. */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
/** A value that isn't there (a key or an item one side doesn't have). */
export type Maybe = Json | undefined;

/** Where a change is: object keys and, in lists of things with ids, `#id`. A list's order is `[…, "@order"]`. */
export type JPath = string[];
export const ORDER = "@order";

export type JChange = {
  path: JPath;
  a: Maybe;
  b: Maybe;
  /** Only with a base: what it was. */
  o?: Maybe;
  /** Taken without asking: only that side changed it. Null: both did, differently. Undefined: no base. */
  auto?: "a" | "b" | null;
  /** For `@order`: the ids in each side's order. */
  order?: { a: string[]; b: string[]; o?: string[] };
};

const isObj = (v: Maybe): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const hasId = (v: Json) => isObj(v) && typeof v.id === "string";
/** A list of things with ids (an empty list counts, if the other side's is one). */
const idList = (v: Maybe): v is Obj[] => Array.isArray(v) && v.every(hasId);
const ids = (l: Obj[]) => l.map((x) => x.id as string);
const byId = (l: Obj[] | undefined) => new Map((l ?? []).map((x) => [x.id as string, x]));

function same(p: Maybe, q: Maybe): boolean {
  if (p === q) return true;
  if (p === undefined || q === undefined || typeof p !== typeof q || p === null || q === null)
    return false;
  if (Array.isArray(p) || Array.isArray(q)) {
    return (
      Array.isArray(p) &&
      Array.isArray(q) &&
      p.length === q.length &&
      p.every((x, i) => same(x, q[i]))
    );
  }
  if (typeof p !== "object") return false;
  const kp = Object.keys(p),
    kq = Object.keys(q as Obj);
  return kp.length === kq.length && kp.every((k) => k in (q as Obj) && same(p[k], (q as Obj)[k]));
}

/** Keys in order: `first`'s, then the others' in theirs, each after the key before it there. */
function keyOrder(first: string[], ...more: string[][]) {
  const out = [...first];
  for (const list of more)
    list.forEach((k, i) => {
      if (out.includes(k)) return;
      const before = list
        .slice(0, i)
        .reverse()
        .find((p) => out.includes(p));
      out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, k);
    });
  return out;
}

/** Who changed it, from the base: only `a` → take `a`, only `b` → take `b`, both → ask. */
const autoOf = (o: string | Maybe, x: string | Maybe, y: string | Maybe, eq = same) =>
  eq(o, x) ? "b" : eq(o, y) ? "a" : null;

/** One diff: where the changes go, and whether there is a base. */
type Diff = { out: JChange[]; three: boolean };

/** Both sides (and the base, if there is one) are objects: compared key by key. */
const objects = (d: Diff, o: Maybe, x: Maybe, y: Maybe) =>
  isObj(x) && isObj(y) && (!d.three || o === undefined || isObj(o));
/** Both sides (and the base) are lists of things with ids, not both empty: compared item by item. */
const lists = (d: Diff, o: Maybe, x: Maybe, y: Maybe) =>
  idList(x) && idList(y) && (!d.three || o === undefined || idList(o)) && !!(x.length || y.length);
/** Nothing to show: the same on both sides, or (with a base) neither changed it. */
const unchanged = (d: Diff, o: Maybe, x: Maybe, y: Maybe) =>
  same(x, y) || (d.three && same(o, x) && same(o, y));

function walk(d: Diff, path: JPath, o: Maybe, x: Maybe, y: Maybe) {
  if (unchanged(d, o, x, y)) return;
  if (objects(d, o, x, y)) return walkObj(d, path, isObj(o) ? o : undefined, x as Obj, y as Obj);
  if (lists(d, o, x, y))
    return walkList(d, path, idList(o) ? o : undefined, x as Obj[], y as Obj[]);
  if (!d.three) d.out.push({ path, a: x, b: y });
  else d.out.push({ path, a: x, b: y, o, auto: autoOf(o, x, y) });
}

function walkObj(d: Diff, path: JPath, o: Obj | undefined, x: Obj, y: Obj) {
  for (const k of keyOrder(Object.keys(x), Object.keys(y), Object.keys(o ?? {})))
    walk(d, [...path, k], o?.[k], x[k], y[k]);
}

function walkList(d: Diff, path: JPath, o: Obj[] | undefined, x: Obj[], y: Obj[]) {
  const mx = byId(x),
    my = byId(y),
    mo = byId(o);
  for (const id of keyOrder(ids(x), ids(y), ids(o ?? [])))
    walk(d, [...path, `#${id}`], mo.get(id), mx.get(id), my.get(id));
  // order: of the items both sides still have
  const both = (l: Obj[]) => ids(l).filter((id) => mx.has(id) && my.has(id));
  const ox = both(x),
    oy = both(y);
  if (ox.join("\n") === oy.join("\n")) return;
  const order = { a: ox, b: oy, ...(o ? { o: both(o) } : {}) };
  const at = [...path, ORDER];
  if (!d.three) return void d.out.push({ path: at, a: undefined, b: undefined, order });
  const text = (l: string[]) => l.join("\n");
  d.out.push({
    path: at,
    a: undefined,
    b: undefined,
    order,
    auto: autoOf(text(order.o ?? []), text(ox), text(oy), (p, q) => p === q),
  });
}

/** The changes between `a` and `b`. With `base` (`three`), each says which side changed it. */
export function diffJson(a: Maybe, b: Maybe, three = false, base?: Maybe): JChange[] {
  const d: Diff = { out: [], three };
  walk(d, [], base, a, b);
  return d.out;
}

type JPick = "a" | "b" | "both";
export const pathKey = (p: JPath) => JSON.stringify(p);

/** `a` and `b` put together: each change from the side picked for it (by `pathKey`); what's the same is kept. Keys
 *  and items keep `b`'s order (`a`'s where it was picked), so picking `b` everywhere gives `b` back. */
export function buildJson(a: Maybe, b: Maybe, picks: Map<string, JPick>): Maybe {
  return build(picks, [], a, b);
}

function build(picks: Map<string, JPick>, path: JPath, x: Maybe, y: Maybe): Maybe {
  const pick = picks.get(pathKey(path));
  if (pick !== undefined) return picked(pick, x, y);
  if (same(x, y)) return y;
  if (isObj(x) && isObj(y)) return buildObj(picks, path, x, y);
  if (idList(x) && idList(y)) return buildList(picks, path, x, y);
  return y;
}

/** The side picked; "both" for two lists: `a`'s items, then `b`'s it doesn't have. */
function picked(pick: JPick, x: Maybe, y: Maybe): Maybe {
  if (pick === "both" && Array.isArray(x) && Array.isArray(y))
    return [...x, ...y.filter((v) => !x.some((w) => same(v, w)))];
  return pick === "a" ? x : y;
}

function buildObj(picks: Map<string, JPick>, path: JPath, x: Obj, y: Obj): Obj {
  const out: Obj = {};
  for (const k of keyOrder(Object.keys(y), Object.keys(x))) {
    const v = build(picks, [...path, k], x[k], y[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function buildList(picks: Map<string, JPick>, path: JPath, x: Obj[], y: Obj[]): Json[] {
  const mx = byId(x),
    my = byId(y);
  const lead = picks.get(pathKey([...path, ORDER])) === "a" ? ids(x) : ids(y);
  return keyOrder(lead, ids(y), ids(x)).flatMap((id) => {
    const v = build(picks, [...path, `#${id}`], mx.get(id), my.get(id));
    return v === undefined ? [] : [v];
  });
}
