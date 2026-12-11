import {
  Layers,
  Moon,
  PencilLine,
  Star,
  Sun,
  Sunrise,
  Sunset,
  type LucideIcon,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import type { AssetImage } from "@/shared/lib/assetUrl";
import type { ThumbImage } from "@/shared/lib/thumbs";
import type { Manifest } from "@/shared/lib/manifest";
import { parseClock, phaseAt, sunOf, useSunTable, type Phase } from "@/shared/lib/sun";
import { cn } from "@game-tools/ui/cn";
import { Chip } from "@game-tools/ui/chip";
import { IconButton } from "@game-tools/ui/icon-button";
import { SearchField } from "@game-tools/ui/search-field";
import { Segmented } from "@game-tools/ui/segmented";
import {
  closestVersion,
  extrasAt,
  findVersion,
  timesOf,
  versionLabel,
  type BgVersion,
  type Place,
} from "../../../lib/bgPlaces";
import {
  placeName,
  setPlaceMeta,
  usePlaceMeta,
  usePlaces,
  type PlaceMeta,
} from "../../../lib/bgNames";
import type { Stage } from "../../../lib/stage";
import { noteBackground, useNeededNames } from "../../../lib/needed";
import { peekAt } from "../../../lib/ui";
import { useSceneIndex, useScenes } from "../../../state";
import { CardRow, Hint, UseTyped } from "./parts";
import { tabStop } from "./keys";
import { ThumbImg, useLazyThumb } from "./thumb";

/** The background card's picker: one tile per place (its versions switched in the bar under the grid), the starred
 *  places and the ones this scene and its chapter already use first, a search, a filter per folder and filters for
 *  starred and renamed places. Hovering a tile shows it in the preview, and a star and a pencil on it (names and stars
 *  live in `.game-tools/backgrounds.json`, see `bgNames`). Shelves and grid scroll as one gallery. */

export const PHASE_ICON: Record<Phase, LucideIcon> = {
  morning: Sunrise,
  day: Sun,
  evening: Sunset,
  night: Moon,
};

/** The scene's chapter's other scenes' backgrounds, the latest first (scenes by path, as the list orders them). */
function useChapterBackgrounds(): string[] {
  const path = useScenes((s) => s.path);
  const files = useSceneIndex((i) => i.files);
  return useMemo(() => {
    if (!files || !path) return [];
    const chapter = files[path]?.info.chapter;
    if (!chapter) return [];
    const others = Object.entries(files)
      .filter(([p, f]) => p !== path && f.info.chapter === chapter)
      .sort(([, a], [, b]) => (b.info.title || "").localeCompare(a.info.title || ""));
    return [...new Set(others.flatMap(([, f]) => [...f.uses.backgrounds].reverse()))];
  }, [files, path]);
}

type Filters = {
  words: string[];
  folders: ReadonlySet<string>;
  onlyFav: boolean;
  onlyRenamed: boolean;
};

/** The places the search and the filters let through. */
function filterPlaces(places: Place[], meta: Record<string, PlaceMeta>, f: Filters) {
  const matches = (p: Place, w: string) =>
    p.label.toLowerCase().includes(w) ||
    !!meta[p.id]?.name?.toLowerCase().includes(w) ||
    p.versions.some((v) => v.name.includes(w));
  return places.filter(
    (p) =>
      (!f.folders.size || f.folders.has(p.folder)) &&
      (!f.onlyFav || meta[p.id]?.fav) &&
      (!f.onlyRenamed || meta[p.id]?.name) &&
      f.words.every((w) => matches(p, w)),
  );
}

type Found = NonNullable<ReturnType<typeof findVersion>>;

/** A tile per place: the picked version in its place, else the one closest to the picked version (`like`). */
const placeItems = (places: Place[], cur: Found | null, like: BgVersion | null): Item[] =>
  places.map((p) => ({
    place: p,
    version: cur?.place === p ? cur.version : closestVersion(p, like),
    exact: false,
  }));

/** The time at the card's line asks for a version this place has, other than the picked one. */
function suggestionFor(cur: Found | null, want: Phase | null) {
  if (!cur || !want || cur.version.phase === want) return null;
  const { versions } = cur.place;
  return (
    versions.find((v) => v.phase === want && v.extras === cur.version.extras) ??
    versions.find((v) => v.phase === want)
  );
}

/** Folders with how many versions each ("main" first). */
function folderCounts(places: Place[]): [string, number][] {
  const n = new Map<string, number>();
  for (const p of places) n.set(p.folder, (n.get(p.folder) ?? 0) + p.versions.length);
  const order = (f: string) => (f === "main" ? "" : f);
  return [...n].sort(([a], [b]) => order(a).localeCompare(order(b)));
}

export function BgPicker({
  image,
  onPick,
  m,
  stage,
  inScene,
}: {
  image: string;
  onPick: (image: string) => void;
  m: Manifest | null;
  stage: Stage;
  /** backgrounds this scene uses (in order) */
  inScene: string[];
}) {
  const { places, meta } = useSortedPlaces(m);
  const { opened, unknown } = useNoFileYet(inScene, image, m);
  const [query, setQuery] = useState("");
  const chips = useFilterChips();
  const folders_ = chips.picked;
  const chapter = useChapterBackgrounds();
  const cur = findVersion(places, image);
  const sun = sunOf(useSunTable(), stage.date);

  const folders = useMemo(() => folderCounts(places), [places]);

  const { words, shown, filtering, favs, renamed } = galleryOf(places, meta, query, chips);

  // the version a tile shows: the picked one in its place, else the one closest to the picked version
  const like = cur?.version ?? null;
  const pick = useTilePick(onPick);

  const want = phaseOf(stage.time, sun);

  const known = (n: string) => knownBg(n, m, unknown);
  // a name of its own goes into `.game-tools/needed.json`, so it stays offered after the line moves on to another
  const pickNew = (n: string) => {
    setQuery("");
    noteBackground(m, n);
    onPick(n);
  };
  // Enter in the search: the first match, else the typed name
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !query.trim()) return;
    e.preventDefault();
    const first = placeItems(shown.slice(0, 1), cur, like)[0]?.version.name;
    pickNew(first ?? query.trim());
  };
  const grid = { image, m, meta, onPick: pick };
  const pickBlack = () => onPick("black");

  return (
    <>
      <div className="flex flex-col gap-2">
        <SearchField
          value={query}
          onValueChange={setQuery}
          onKeyDown={onSearchKey}
          placeholder="Type a place: hallway, rooftop, night…"
          data-card-search
          aria-label="Search backgrounds"
        />
        <UseTyped query={query} known={known} what="a background" onUse={pickNew} />
        <FilterChips {...chips} folders={folders} favs={favs.length} renamed={renamed} />
      </div>

      <div className="bx-scroll bx-gallery flex flex-col gap-3.5">
        {!filtering && (
          <Shelves
            favs={placeItems(favs, cur, like)}
            scene={shelf(places, opened.inScene)}
            chapter={shelf(
              places,
              chapter.filter((n) => !opened.inScene.includes(n)),
            )}
            grid={grid}
          />
        )}
        <NoFileRow names={unknown} image={image} onPick={onPick} />
        <AllPlaces
          label={filtering ? "Matches" : "All places"}
          items={placeItems(shown, cur, like)}
          grid={grid}
          black={blackFits(folders_, words) ? pickBlack : null}
          empty={words.length ? `No place matches "${query}".` : "No place matches these filters."}
        />
      </div>

      <VersionBar
        cur={cur}
        name={cur ? placeName(cur.place, meta) : ""}
        onPick={onPick}
        hint={
          <TimeHint
            time={stage.time}
            want={want}
            suggestion={suggestionFor(cur, want)}
            onPick={onPick}
          />
        }
      />
    </>
  );
}

/** The grid of every place (or the ones that match). */
function AllPlaces({
  label,
  items,
  grid,
  black,
  empty,
}: {
  label: string;
  items: Item[];
  grid: GridProps;
  black: (() => void) | null;
  empty: string;
}) {
  return (
    <CardRow label={label} aside={<span className="font-talk text-xs">{items.length} places</span>}>
      {items.length ? (
        <Grid items={items} {...grid} black={black} />
      ) : (
        <p className="font-talk text-sm text-taupe">{empty}</p>
      )}
    </CardRow>
  );
}

/** A name the game has (or that the scene already uses). */
const knownBg = (n: string, m: Manifest | null, unknown: string[]) =>
  n === "black" || !!m?.backgrounds.includes(n) || unknown.includes(n);

/** The plain black tile shows with no folder picked and a search it matches. */
const blackFits = (folders: ReadonlySet<string>, words: string[]) =>
  !folders.size && words.every((w) => "black".includes(w));

/** What a tile's click does: the same function every render, so the tiles (memo) don't all draw again. */
function useTilePick(onPick: (image: string) => void) {
  const latest = useRef(onPick);
  latest.current = onPick;
  return useCallback((v: BgVersion) => {
    peekAt(null);
    latest.current(v.name);
  }, []);
}

/** What the gallery shows for a search and the filter chips. */
function galleryOf(
  places: Place[],
  meta: Record<string, PlaceMeta>,
  query: string,
  chips: { picked: ReadonlySet<string>; onlyFav: boolean; onlyRenamed: boolean },
) {
  const { picked, onlyFav, onlyRenamed } = chips;
  const words = query
    .toLowerCase()
    .trim()
    .split(/[\s_]+/)
    .filter(Boolean);
  return {
    words,
    shown: filterPlaces(places, meta, { words, folders: picked, onlyFav, onlyRenamed }),
    filtering: !!words.length || !!picked.size || onlyFav || onlyRenamed,
    favs: places.filter((p) => meta[p.id]?.fav),
    renamed: places.filter((p) => meta[p.id]?.name).length,
  };
}

/** Every place, sorted by what the tiles say, so a renamed place moves to its new name. */
function useSortedPlaces(m: Manifest | null) {
  const all = usePlaces(m);
  const meta = usePlaceMeta((s) => s.items);
  useEffect(() => usePlaceMeta.ensure(), []);
  const places = useMemo(
    () =>
      [...all].sort(
        (a, b) => placeName(a, meta).localeCompare(placeName(b, meta)) || a.id.localeCompare(b.id),
      ),
    [all, meta],
  );
  return { places, meta };
}

/** Backgrounds with no file yet: the ones this scene uses and the ones named in `.game-tools/needed.json`. */
function NoFileRow({
  names,
  image,
  onPick,
}: {
  names: string[];
  image: string;
  onPick: (image: string) => void;
}) {
  if (!names.length) return null;
  return (
    <CardRow label="No file yet">
      <Segmented
        label="No file yet"
        value={image}
        onChange={onPick}
        options={names.map((n) => ({ value: n, missing: true }))}
      />
    </CardRow>
  );
}

/** The scene's own backgrounds as they were when the card opened (`opened`: picking one mustn't reshuffle the rows
 *  above the grid, the old pick leaving "no file yet", the new one joining "In this scene"), and the background names
 *  with no file: the scene's (when the game's files are known) and the ones in `.game-tools/needed.json`. */
function useNoFileYet(inScene: string[], image: string, m: Manifest | null) {
  const [opened] = useState(() => ({ inScene, image }));
  const needed = useNeededNames().backgrounds;
  const names = [...opened.inScene, opened.image, image];
  const unknown = [
    ...new Set([
      ...names.filter((n) => n && n !== "black" && !!m?.media && !m.backgrounds.includes(n)),
      ...needed.filter((n) => !m?.backgrounds.includes(n)),
    ]),
  ];
  return { opened, unknown };
}

/** The part of the day at a line's time, or null without a time. */
function phaseOf(time: string | null, sun: ReturnType<typeof sunOf>) {
  const minutes = parseClock(time);
  return minutes === null ? null : phaseAt(sun, minutes);
}

/** Offers the version for the time at the card's line. */
function TimeHint({
  time,
  want,
  suggestion,
  onPick,
}: {
  time: string | undefined | null;
  want: Phase | null;
  suggestion?: BgVersion | null;
  onPick: (image: string) => void;
}) {
  if (!suggestion || !want) return null;
  return (
    <Hint icon={PHASE_ICON[want]} action={`Use ${want}`} onAction={() => onPick(suggestion.name)}>
      It's {time} here, and this place has {want === "evening" ? "an" : "a"} {want} version.
    </Hint>
  );
}

function useFilterChips() {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [onlyFav, setOnlyFav] = useState(false);
  const [onlyRenamed, setOnlyRenamed] = useState(false);
  return { picked, setPicked, onlyFav, setOnlyFav, onlyRenamed, setOnlyRenamed };
}

/** A filter per folder (none: all), and filters for starred and renamed places. */
function FilterChips({
  folders,
  picked,
  setPicked,
  favs,
  renamed,
  onlyFav,
  setOnlyFav,
  onlyRenamed,
  setOnlyRenamed,
}: {
  folders: [string, number][];
  picked: ReadonlySet<string>;
  setPicked: Dispatch<SetStateAction<ReadonlySet<string>>>;
  favs: number;
  renamed: number;
  onlyFav: boolean;
  setOnlyFav: Dispatch<SetStateAction<boolean>>;
  onlyRenamed: boolean;
  setOnlyRenamed: Dispatch<SetStateAction<boolean>>;
}) {
  const total = folders.reduce((a, [, n]) => a + n, 0);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Chip
        color="var(--color-caramel)"
        pressed={!picked.size}
        onClick={() => setPicked(new Set())}
      >
        All <span className="opacity-70">{total.toLocaleString("en")}</span>
      </Chip>
      {folders.map(([f, n]) => (
        <Chip
          key={f}
          color="var(--color-caramel)"
          pressed={picked.has(f)}
          onClick={() =>
            setPicked((v) => {
              const x = new Set(v);
              if (!x.delete(f)) x.add(f);
              return x;
            })
          }
        >
          {f} <span className="opacity-70">{n.toLocaleString("en")}</span>
        </Chip>
      ))}
      <Chip color="var(--color-caramel)" pressed={onlyFav} onClick={() => setOnlyFav((v) => !v)}>
        <Star className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />
        Favorites <span className="opacity-70">{favs}</span>
      </Chip>
      <Chip
        color="var(--color-caramel)"
        pressed={onlyRenamed}
        onClick={() => setOnlyRenamed((v) => !v)}
      >
        <PencilLine className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />
        Renamed <span className="opacity-70">{renamed}</span>
      </Chip>
    </div>
  );
}

/** Up to 12 of these backgrounds, as exact tiles. */
const shelf = (places: Place[], names: string[]): Item[] =>
  names
    .map((n) => findVersion(places, n))
    .filter((x) => !!x)
    .slice(0, 12)
    .map((x) => ({ place: x.place, version: x.version, exact: true }));

type GridProps = Pick<Parameters<typeof Grid>[0], "image" | "m" | "meta" | "onPick">;

/** Above the grid while nothing filters it: favorites, this scene's backgrounds, the chapter's. */
function Shelves({
  favs,
  scene,
  chapter,
  grid,
}: {
  favs: Item[];
  scene: Item[];
  chapter: Item[];
  grid: GridProps;
}) {
  const rows: [string, Item[]][] = [
    ["Favorites", favs],
    ["In this scene", scene],
    ["Earlier in this chapter", chapter],
  ];
  return rows.map(
    ([label, items]) =>
      items.length > 0 && (
        <CardRow key={label} label={label}>
          <Grid small items={items} {...grid} />
        </CardRow>
      ),
  );
}

type Item = { place: Place; version: BgVersion; exact: boolean };

/** `black`: a plain black tile first (picks "black"), or null for none. */
function Grid({
  items,
  image,
  m,
  meta,
  onPick,
  small,
  black = null,
}: {
  items: Item[];
  image: string;
  m: Manifest | null;
  meta: Record<string, PlaceMeta>;
  onPick: (v: BgVersion) => void;
  small?: boolean;
  black?: (() => void) | null;
}) {
  const anyPicked =
    image === "black" ||
    items.some(
      (i) =>
        i.version.name === image || (!i.exact && i.place.versions.some((v) => v.name === image)),
    );
  const limit = useGrowing(items.length);
  return (
    <div
      data-grid
      className={cn("bx-grid", small && "bx-grid-sm")}
      onPointerLeave={() => peekAt(null)}
    >
      {black && (
        <button
          type="button"
          data-tile
          tabIndex={tabStop(image === "black", 0, anyPicked)}
          className={cn("bx-tile", image === "black" && "bx-tile-on")}
          onClick={black}
          onPointerEnter={() => peekAt({ stage: { background: "black", sprites: [] } })}
          onFocus={() => peekAt({ stage: { background: "black", sprites: [] } })}
        >
          <span className="bx-th" style={{ background: "#000" }} />
          <span className="bx-tile-name">black</span>
        </button>
      )}
      {items.slice(0, limit).map((it, i) => {
        const picked = it.exact
          ? it.version.name === image
          : it.place.versions.some((v) => v.name === image);
        return (
          <Tile
            key={`${it.place.id}:${it.exact ? it.version.name : ""}`}
            item={it}
            picked={picked}
            tab={tabStop(picked, black ? i + 1 : i, anyPicked)}
            file={m?.imageFiles[it.version.name] ?? null}
            meta={meta[it.place.id]}
            onPick={onPick}
          />
        );
      })}
    </div>
  );
}

/** How many of `n` tiles to draw: a first screenful right away, the rest a chunk per frame after, so opening the card
 *  (and its morph) doesn't wait for 800 tiles. */
function useGrowing(n: number) {
  const [limit, setLimit] = useState(48);
  useEffect(() => {
    if (limit >= n) return;
    const f = requestAnimationFrame(() => setLimit((l) => l + 96));
    return () => cancelAnimationFrame(f);
  }, [limit, n]);
  return limit;
}

/** A place's tile. Hovered or focused it shows a star (favorite) and a pencil (rename: Enter or leaving the field
 *  keeps the name, Esc drops it, an empty name goes back to the file's). A starred or renamed place keeps a small mark
 *  at the right of its name. */
const Tile = memo(function Tile({
  item: { place, version, exact },
  picked,
  tab,
  file,
  meta,
  onPick,
}: {
  item: Item;
  picked: boolean;
  tab: number;
  file: string | null;
  meta: PlaceMeta | undefined;
  onPick: (v: BgVersion) => void;
}) {
  const { ref, thumb } = useLazyThumb(file);
  const [hot, setHot] = useState(false);
  const [editing, setEditing] = useState(false);
  const peek = (img: ThumbImage | null) => {
    // only with an image in hand: on GitHub a missing thumbnail would mean downloading the full image
    // the Preview draws a background at its own size (like the game), so the thumbnail stands in at the original's
    if (img && file)
      peekAt({
        stage: { background: version.name, sprites: [] },
        images: { [file]: fullSize(img) },
      });
  };
  const name = meta?.name || place.label;
  return (
    <div
      className={cn("bx-tile-wrap", editing && "bx-tile-editing", !exact && "bx-tile-has-dots")}
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => setHot(false)}
      onFocus={() => setHot(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setHot(false);
      }}
    >
      <button
        ref={ref}
        type="button"
        data-tile
        tabIndex={tab}
        className={cn("bx-tile", picked && "bx-tile-on")}
        title={meta?.name ? undefined : version.name}
        onClick={() => onPick(version)}
        onPointerEnter={() => peek(thumb.img)}
        onFocus={() => peek(thumb.img)}
      >
        <ThumbImg thumb={thumb} file={file} />
        <TileName place={place} version={version} exact={exact} meta={meta} />
        {!exact && <TileDots place={place} />}
      </button>
      {hot && !editing && <TileActs place={place} meta={meta} onRename={() => setEditing(true)} />}
      {editing && <RenameField place={place} name={name} onDone={() => setEditing(false)} />}
    </div>
  );
});

/** The name line: a layer piece's mark, the name (an exact tile: and its version), the renamed and starred marks. */
function TileName({
  place,
  version,
  exact,
  meta,
}: {
  place: Place;
  version: BgVersion;
  exact: boolean;
  meta: PlaceMeta | undefined;
}) {
  return (
    <span className="bx-tile-name">
      <span className="bx-tile-label">
        {place.layer && (
          <Layers
            className="mr-1 inline h-3 w-3 align-[-1px] text-caramel"
            aria-label="Layer piece"
          />
        )}
        {meta?.name || place.label}
        {exact && version.key && <span className="text-taupe"> · {versionLabel(version)}</span>}
      </span>
      {meta?.name && <PencilLine className="bx-tile-mark" aria-label="Renamed" />}
      {meta?.fav && <Star className="bx-tile-mark bx-tile-fav" aria-label="Favorite" />}
    </span>
  );
}

/** A dot per time of day the place has, and how many more versions. */
function TileDots({ place }: { place: Place }) {
  const phases = [...new Set(place.versions.map((v) => v.phase))];
  return (
    <span className="bx-tile-dots">
      {phases.map((p) => (
        <i key={p ?? "none"} className={`bx-dot-${p ?? "none"}`} title={p ?? "no time"} />
      ))}
      {place.versions.length > phases.length && (
        <span>+{place.versions.length - phases.length}</span>
      )}
    </span>
  );
}

/** On a hovered tile: star and rename. */
function TileActs({
  place,
  meta,
  onRename,
}: {
  place: Place;
  meta: PlaceMeta | undefined;
  onRename: () => void;
}) {
  const fav = !!meta?.fav;
  return (
    <span className="bx-tile-acts">
      <IconButton
        icon={Star}
        size="sm"
        tabIndex={-1}
        label={fav ? "Remove from favorites" : "Favorite"}
        pressed={fav}
        className={cn(fav && "text-caramel")}
        onClick={() => void setPlaceMeta(place.id, { fav: !fav })}
      />
      <IconButton icon={PencilLine} size="sm" tabIndex={-1} label="Rename" onClick={onRename} />
    </span>
  );
}

/** The name line as a field: Enter or leaving it keeps the name (the file's own name, or nothing, removes it). */
function RenameField({ place, name, onDone }: { place: Place; name: string; onDone: () => void }) {
  const [text, setText] = useState(name);
  const done = useRef(false);
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    const t = text.trim();
    if (keep && t !== name) void setPlaceMeta(place.id, { name: t === place.label ? "" : t });
    onDone();
  };
  return (
    <input
      autoFocus
      value={text}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      aria-label={`Name for ${place.label}`}
      placeholder={place.label}
      className="bx-tile-edit"
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        }
        // marked as handled, so the card stays open
        if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        }
      }}
    />
  );
}

/** The picked place's versions: its time words, then what else differs at that time (lights, curtains …), and the
 *  hint when the clock asks for another one. Always there at the same height, so picking a place moves nothing. */
function VersionBar({
  cur,
  name,
  hint,
  onPick,
}: {
  cur: { place: Place; version: BgVersion } | null;
  name: string;
  hint: ReactNode;
  onPick: (name: string) => void;
}) {
  const timeLabel = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : "No time");
  if (!cur)
    return (
      <CardRow label="Versions">
        <div className="flex min-h-10 flex-wrap items-center gap-2">
          <span className="font-talk text-sm text-taupe">
            Pick a place to switch its time and lights here.
          </span>
          {hint}
        </div>
      </CardRow>
    );
  const { place, version } = cur;
  const times = timesOf(place);
  const here = extrasAt(place, version.time);
  const one = times.length <= 1 && here.length <= 1;
  return (
    <CardRow label={`${name}: versions`}>
      <div className="flex min-h-10 flex-wrap items-center gap-2">
        {one && <span className="font-talk text-sm text-taupe">This place has one version.</span>}
        {times.length > 1 && (
          <Segmented
            label="Time"
            value={version.time}
            onChange={(t) =>
              onPick(closestVersion({ ...place, versions: extrasAt(place, t) }, version).name)
            }
            options={times.map((t) => ({ value: t, label: timeLabel(t) }))}
          />
        )}
        {here.length > 1 && (
          <Segmented
            label="Version"
            value={version.name}
            onChange={onPick}
            options={here.map((v) => ({ value: v.name, label: v.extras || "plain" }))}
          />
        )}
        {hint && <div className="ml-auto">{hint}</div>}
      </div>
    </CardRow>
  );
}

/** A thumbnail with the size of the image it was made from (the index's `src_w`/`src_h`), else as wide as the screen. */
function fullSize(img: ThumbImage): AssetImage {
  const src = img.src ?? { w: 1920, h: Math.round((1920 * img.h) / (img.w || 1)) };
  return { url: img.url, w: src.w, h: src.h };
}
