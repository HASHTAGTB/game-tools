/** Where the game puts things on its screen, read from its .rpy files, in Ren'Py pixels: the screen size, the textbox,
 *  the namebox, the choice buttons, the phone, the fonts (only for how much room text takes) and the text speed. The
 *  visual editor draws the stage in these units, so a position there is a position in the game.
 *
 *    gui.rpy                      gui.init(w, h), `define gui.*`
 *    core/gui/say.rpy             the say_window / namebox / say_label / say_dialogue / choice_* styles
 *    options.rpy                  `default preferences.text_cps`
 *    features/phone/10_config.rpy PHONE_H, PHONE_W, PHONE_MARGIN, PHONE_POSITIONS
 *
 *  Only plain values are read (numbers, strings, tuples, `gui.x`, `Borders(…)`, `gui.text_properties("k")`,
 *  `gui.button_properties("k")`); anything else keeps the Ren'Py default written below. */

type Pad = { l: number; t: number; r: number; b: number };
export type TextStyle = {
  /** CSS family and weight of the game's font file ("fonts/Nunito-Bold.ttf" → Nunito 700) */
  family: string;
  weight: number;
  size: number;
  /** distance between lines, like Ren'Py works it out from the font (ascent + descent, each rounded up) */
  line: number;
  color: string;
  /** the first outline: its width and colour (0: none) */
  outline: number;
  outlineColor: string;
  xalign: number;
};
export type GameLayout = {
  w: number;
  h: number;
  /** the say window: its box on screen and its padding (the text starts at x + pad.l, y + pad.t) */
  textbox: { x: number; y: number; w: number; h: number; pad: Pad };
  /** the say window's colour, for whoever has none of their own */
  plainBox: string;
  dialogue: TextStyle;
  /** the namebox: left edge, bottom edge (yanchor 1.0), smallest width, padding around the name */
  namebox: { x: number; bottom: number; minW: number; pad: Pad };
  name: TextStyle;
  /** the choice screen: buttons stacked around `y` (yanchor 0.5), centred */
  choice: { y: number; spacing: number; w: number; pad: Pad; text: TextStyle; hover: string };
  /** the phone's frame on screen and the positions it can stand at */
  phone: { w: number; h: number; at: Record<string, { x: number; y: number }>; default: string };
  /** characters per second at the game's default text speed */
  cps: number;
};

type Val = number | string | null | Val[] | Pad;

/** Ascent and descent per 1 px of font size (hhea/typo metrics of the game's fonts). Ren'Py rounds each up. */
const METRICS: Record<string, [number, number]> = {
  Nunito: [1.011, 0.353],
  "Josefin Sans": [0.75, 0.25],
  Inter: [0.969, 0.242],
};
const WEIGHTS: Record<string, number> = {
  thin: 100,
  extralight: 200,
  light: 300,
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
  black: 900,
};

/** "fonts/JosefinSans-Bold.ttf" → Josefin Sans, 700 */
function fontOf(file: string) {
  const stem = file
    .split("/")
    .pop()!
    .replace(/\.\w+$/, "");
  const [name, style = "Regular"] = stem.split("-");
  return {
    family: name.replaceAll(/([a-z])([A-Z])/g, "$1 $2"),
    weight: WEIGHTS[style.toLowerCase()] ?? 400,
  };
}
const lineOf = (family: string, size: number) => {
  const [a, d] = METRICS[family] ?? [0.95, 0.3];
  return Math.ceil(a * size) + Math.ceil(d * size);
};

const strip = (s: string) =>
  s
    .split("\n")
    .map((l) => {
      let q: string | null = null;
      for (let i = 0; i < l.length; i++) {
        const c = l[i];
        if (q) {
          if (c === q && l[i - 1] !== "\\") q = null;
        } else if (c === '"' || c === "'") q = c;
        else if (c === "#") return l.slice(0, i);
      }
      return l;
    })
    .join("\n");

/** Splits `a, (b, c), d` at the top-level commas. */
function args(s: string) {
  const out: string[] = [];
  let depth = 0,
    q: string | null = null,
    cur = "";
  for (const c of s) {
    if (q) {
      if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && !depth) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** A plain value as written in the game; undefined when it's anything else. */
const WORDS: Record<string, Val> = { None: null, True: 1, False: 0 };

function value(src: string, gui: Record<string, Val>): Val | undefined {
  const s = src.trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return +s;
  if (/^(["']).*\1$/.test(s)) return s.slice(1, -1);
  if (Object.hasOwn(WORDS, s)) return WORDS[s];
  let m = /^gui\.(\w+)$/.exec(s);
  if (m) return gui[m[1]];
  if ((m = /^Borders\((.*)\)$/.exec(s))) return borders(args(m[1]).map((a) => value(a, gui)));
  if ((m = /^[([](.*)[)\]]$/.exec(s))) {
    const items = args(m[1]).map((a) => value(a, gui));
    return items.some((i) => i === undefined) ? undefined : (items as Val[]);
  }
  return undefined;
}

/** `Borders(l, t, r, b)`: the missing ones are 0; undefined without a left. */
function borders([l, t, r, b]: (Val | undefined)[]): Val | undefined {
  if (typeof l !== "number") return undefined;
  return { l, t: +(t ?? 0), r: +(r ?? 0), b: +(b ?? 0) };
}

/** Every `define gui.x = …` (and gui.init) in order, later ones seeing earlier ones. */
function readGui(...files: string[]) {
  const gui: Record<string, Val> = {};
  let size: [number, number] | null = null;
  for (const f of files) {
    for (const line of strip(f).split("\n")) {
      const init = /^\s*gui\.init\(\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(line);
      if (init) size = [+init[1], +init[2]];
      const m = /^\s*define\s+gui\.(\w+)\s*=\s*(.+?)\s*$/.exec(line);
      if (m) {
        const v = value(m[2], gui);
        if (v !== undefined) gui[m[1]] = v;
      }
    }
  }
  return { gui, size };
}

type Style = { parent: string | null; props: Record<string, Val>; text?: string; button?: string };

/** `style a is b:` blocks and their `prop value` lines. */
function readStyles(rpy: string, gui: Record<string, Val>) {
  const styles: Record<string, Style> = {};
  let cur: Style | null = null;
  for (const line of strip(rpy).split("\n")) {
    const head = /^style\s+(\w+)(?:\s+is\s+(\w+))?\s*(:)?\s*$/.exec(line);
    if (head) {
      const s: Style = (styles[head[1]] ??= { parent: null, props: {} });
      if (head[2]) s.parent = head[2];
      cur = head[3] ? s : null;
    } else if (!/^\s/.test(line)) {
      if (line.trim()) cur = null;
    } else if (cur) styleLine(cur, line.trim(), gui);
  }
  return styles;
}

/** One line in a style's block: `properties gui.text_properties("kind")`, or a property and its value. */
function styleLine(cur: Style, t: string, gui: Record<string, Val>) {
  const props = /^properties\s+gui\.(text|button)_properties\(\s*(?:"(\w*)")?\s*(?:,.*)?\)$/.exec(
    t,
  );
  if (props) {
    cur[props[1] as "text" | "button"] = props[2] ?? "";
    return;
  }
  const m = /^(\w+)\s+(.+)$/.exec(t);
  const v = m ? value(m[2], gui) : undefined;
  if (m && v !== undefined) cur.props[m[1]] = v;
}

/** What gui.button_properties("kind") stands for: the size and the borders (as padding). */
function buttonProps(gui: Record<string, Val>, k: string, out: Record<string, Val>) {
  if (gui[`${k}_width`] != null) out.xsize = gui[`${k}_width`];
  if (gui[`${k}_height`] != null) out.ysize = gui[`${k}_height`];
  const b = gui[`${k}_borders`] ?? gui.button_borders;
  if (b) out.padding = b;
}

const TEXT_PROPS = ["font", "size", "color", "idle_color", "hover_color", "xalign", "outlines"];

/** What gui.text_properties("kind") stands for ("": the plain text's). */
function textProps(gui: Record<string, Val>, kind: string, out: Record<string, Val>) {
  const k = kind ? `${kind}_text` : "text";
  for (const p of TEXT_PROPS) {
    const v = gui[`${k}_${p}`];
    if (v != null) out[p] = v;
  }
}

const num = (v: Val | undefined, d: number) => (typeof v === "number" ? v : d);
const str = (v: Val | undefined, d: string) => (typeof v === "string" ? v : d);
/** Ren'Py's padding: (all), (x, y) or (left, top, right, bottom); a Borders' own padding. */
function pad(v: Val | undefined, d: Pad): Pad {
  if (v && typeof v === "object" && !Array.isArray(v)) return v;
  if (typeof v === "number") return { l: v, t: v, r: v, b: v };
  if (Array.isArray(v) && v.every((x) => typeof x === "number")) {
    const n = v;
    if (n.length === 2) return { l: n[0], t: n[1], r: n[0], b: n[1] };
    if (n.length === 4) return { l: n[0], t: n[1], r: n[2], b: n[3] };
  }
  return d;
}

export function parseLayout(files: {
  gui: string;
  say: string;
  options: string;
  phone: string;
  baseStyles?: string;
}): GameLayout {
  const { gui, size } = readGui(files.gui, files.say);
  const [W, H] = size ?? [1920, 1080];
  const styles = readStyles(`${files.baseStyles ?? ""}\n${files.say}`, gui);

  /** A style's properties with what it inherits (and what gui.*_properties("kind") stand for). */
  const resolve = (name: string, seen = new Set<string>()): Record<string, Val> => {
    const s = styles[name];
    if (!s || seen.has(name)) return {};
    seen.add(name);
    const out: Record<string, Val> = { ...(s.parent ? resolve(s.parent, seen) : {}) };
    if (s.button !== undefined) buttonProps(gui, s.button, out);
    if (s.text !== undefined) textProps(gui, s.text, out);
    return { ...out, ...s.props };
  };

  const base = {
    font: str(gui.text_font, "fonts/Nunito-Bold.ttf"),
    size: num(gui.text_size, 33),
    color: str(gui.text_color, "#ffffff"),
  };
  const textStyle = (p: Record<string, Val>): TextStyle => {
    const font = fontOf(str(p.font, base.font));
    const sz = num(p.size, base.size);
    const o = Array.isArray(p.outlines) && Array.isArray(p.outlines[0]) ? p.outlines[0] : null;
    return {
      ...font,
      size: sz,
      line: lineOf(font.family, sz) + num(p.line_spacing, 0),
      color: str(p.idle_color, str(p.color, base.color)),
      outline: o ? num(o[0], 0) : 0,
      outlineColor: o ? str(o[1], "#000000") : "#000000",
      xalign: num(p.xalign, 0),
    };
  };

  // the say window: say_window if the game has one (characters' window_style derive from it), else Ren'Py's window
  const win = resolve(styles.say_window ? "say_window" : "window");
  const tw = num(win.xsize, W),
    th = num(win.ysize, num(gui.textbox_height, 278));
  const textbox = {
    w: tw,
    h: th,
    x: win.xpos !== undefined ? num(win.xpos, 0) : Math.round((W - tw) * num(win.xalign, 0.5)),
    y:
      win.ypos !== undefined
        ? num(win.ypos, 0)
        : Math.round((H - th) * num(win.yalign, num(gui.textbox_yalign, 1))),
    pad: pad(win.padding, { l: 0, t: 0, r: 0, b: 0 }),
  };

  const nb = resolve("namebox");
  const nbH = num(nb.ysize, 0);
  const namebox = {
    x: num(nb.xpos, num(gui.name_xpos, 0)),
    bottom: num(nb.ypos, textbox.y) + (nbH && num(nb.yanchor, 0) === 0 ? nbH : 0),
    minW: num(nb.xminimum, 0),
    pad: pad(nb.padding, pad(gui.namebox_borders, { l: 5, t: 5, r: 5, b: 5 })),
  };

  const cv = resolve("choice_vbox"),
    cb = resolve("choice_button"),
    ct = resolve("choice_button_text");
  const choiceText = textStyle(ct);
  const choice = {
    y: num(cv.ypos, H / 2),
    spacing: num(cv.spacing, num(gui.choice_spacing, 0)),
    w: num(cb.xsize, 790),
    pad: pad(cb.padding, { l: 150, t: 8, r: 150, b: 8 }),
    text: { ...choiceText, xalign: num(ct.xalign, 0.5) },
    hover: str(ct.hover_color, "#ffffff"),
  };

  // the phone: PHONE_H, PHONE_W = int(round(673 * PHONE_Z)), PHONE_Z = PHONE_H / PHONE_SRC_H
  const ph = strip(files.phone);
  const pnum = (re: RegExp, d: number) => {
    const m = re.exec(ph);
    return m ? +m[1] : d;
  };
  const pH = pnum(/^define PHONE_H\s*=\s*(\d+)/m, 785);
  const srcH = pnum(/^define PHONE_SRC_H\s*=\s*(\d+)/m, 1400);
  const pW = Math.round(
    (pnum(/^define PHONE_W\s*=\s*int\(round\((\d+)\s*\*\s*PHONE_Z\)\)/m, 673) * pH) / srcH,
  );
  const margin = pnum(/^define PHONE_MARGIN\s*=\s*(\d+)/m, 36);
  const top = pnum(/"right"\s*:\s*\([^,]+,\s*(\d+)\)/, 8);
  const phone = {
    w: pW,
    h: pH,
    default: /"pos"\s*:\s*"(\w+)"/.exec(ph)?.[1] ?? "right",
    at: {
      right: { x: W - pW - margin, y: top },
      left: { x: margin, y: top },
      center: { x: Math.floor((W - pW) / 2), y: top },
    },
  };

  const cps = /^\s*default\s+preferences\.text_cps\s*=\s*(\d+)/m.exec(strip(files.options));

  // its background: `background make_textbox_bg("#faf5efe6")` (colour + how solid)
  const plain =
    /^style say_window\b.*\n(?:[ \t]+.*\n|\s*\n)*?[ \t]+background\s+make_textbox_bg\("(#[\da-f]{6})/im;

  return {
    w: W,
    h: H,
    textbox,
    plainBox: plain.exec(strip(files.say))?.[1] ?? DEFAULT_LAYOUT.plainBox,
    dialogue: textStyle(resolve("say_dialogue")),
    namebox,
    name: textStyle({
      font: gui.name_text_font,
      size: gui.name_text_size,
      ...resolve("say_label"),
    }),
    choice,
    phone,
    cps: cps ? +cps[1] : 40,
  };
}

/** Before the game's files are read (or without a game): what this game's files say, as read on 2026-11-29. */
export const DEFAULT_LAYOUT: GameLayout = {
  w: 1920,
  h: 1080,
  textbox: { x: 240, y: 802, w: 1440, h: 278, pad: { l: 60, t: 40, r: 60, b: 60 } },
  plainBox: "#faf5ef",
  dialogue: {
    family: "Nunito",
    weight: 700,
    size: 40,
    line: 56,
    color: "#ffffff",
    outline: 3,
    outlineColor: "#2f2924",
    xalign: 0,
  },
  namebox: { x: 300, bottom: 807, minW: 150, pad: { l: 20, t: 15, r: 20, b: 5 } },
  name: {
    family: "Josefin Sans",
    weight: 700,
    size: 38,
    line: 39,
    color: "#ffffff",
    outline: 0,
    outlineColor: "#000000",
    xalign: 0.5,
  },
  choice: {
    y: 405,
    spacing: 33,
    w: 1185,
    pad: { l: 150, t: 8, r: 150, b: 8 },
    hover: "#ffffff",
    text: {
      family: "Nunito",
      weight: 700,
      size: 40,
      line: 56,
      color: "#888888",
      outline: 0,
      outlineColor: "#000000",
      xalign: 0.5,
    },
  },
  phone: {
    w: 377,
    h: 785,
    default: "right",
    at: { right: { x: 1507, y: 8 }, left: { x: 36, y: 8 }, center: { x: 771, y: 8 } },
  },
  cps: 45,
};
