"""The editor's side of the XP Platformer: runs in the browser (Pyodide) next to Satoru's real game.

The game's own files (spiel/*.rpy) are loaded as they are, and so are its levels (level/<version>/<nr>.json), by the
game's own loader. So sizes, pictures, jumps, bosses, what a version can have and which level it uses are always the
game's. Everything here returns JSON."""

import io, json, math, re, sys, textwrap, types

DT = 1 / 60.0
WURZEL = "features/minigames/xp_platformer/"
xp = {}         # the game's namespace
spiel = None    # the game being played
dateien = {}    # path in the game's folder -> text, the levels as the editor has them right now


def lade(texte):
    """Runs every `init python in xp` block, in Ren'Py's order. texte: spiel/... and level/... -> text"""
    global xp, spiel, dateien
    dateien = dict(texte)
    modul = sys.modules["xp"] = types.ModuleType("xp")
    neu = modul.__dict__
    neu.update(python_object=object, renpy=types.SimpleNamespace(
        open_file=lambda name, encoding=None: io.StringIO(dateien[name[len(WURZEL):]]),
        loadable=lambda name: name[len(WURZEL):] in dateien))
    bloecke = []
    for datei in sorted(d for d in dateien if d.endswith(".rpy")):
        block = None
        for n, zeile in enumerate(dateien[datei].splitlines(True)):
            kopf = re.match(r"init (-?\d+) python in xp:", zeile)
            if kopf:
                block = []
                bloecke.append((int(kopf[1]), datei, n, block))
            elif block is not None:
                if zeile.strip() and zeile[0] not in " #":
                    block = None
                else:               # a comment at the very start says nothing about how far the block is indented
                    block.append("\n" if zeile[0] == "#" else zeile)
    for _, datei, n, block in sorted(bloecke, key=lambda b: b[:3]):
        exec(compile("\n" * (n + 1) + textwrap.dedent("".join(block)), datei, "exec"), neu)
    xp, spiel = neu, None


def level_datei(pfad, text=None):
    """A file in level/ was edited (or is gone: no text)."""
    if text is None:
        dateien.pop(pfad, None)
    else:
        dateien[pfad] = text


def anzahl(v):
    return len(xp["level_bosse"](v))


def kann(version, klasse):
    return klasse in xp and issubclass(xp["VERSIONEN"][version], xp[klasse])


def boss_von(v, nr):
    return xp["level_bosse"](v)[nr - 1]


def level_von(version, nr):
    """What's in the file this level comes from, and the game's level made of it."""
    v = xp["VERSIONEN"][version]
    daten = xp["level_lesen"](*xp["level_quellen"](v, nr)[0])
    return daten, xp["level_aus"](daten, v, boss_von(v, nr))


def endlos(look):
    """The look's background as it is at the very start, and after how many pixels each picture of it comes again. The game
    puts it together itself; only its two ways to repeat something say here how long that takes."""
    class Endlos(type(look)):
        def streifen(self, name, breit, weg, y=0):
            mal = 2 if self.GESPIEGELT else 1       # mirrored: the one after the next is the same again
            return [dict(bild=b[1], x=b[2] + k * breit, y=b[3], spiegel=b[4], alle=mal * breit)
                    for k in range(mal) for b in super().streifen(name, breit, k * breit, y)[:1]]

        def wolken(self, cam, uhr):
            return [dict(bild=b[1], x=b[2], y=b[3], spiegel=b[4], alle=xp["W"] + breit + pause)
                    for b, (_, breit, _, _, _, _, pause) in zip(super().wolken(cam, uhr), self.WOLKEN)]
    return Endlos().hintergrund(0, 0)


def katalog():
    """What the game's code says: it only changes with the code."""
    fenster, icon = xp["Fenster"], xp["Icon"]
    looks = {}
    for name, look in xp["LOOKS"].items():
        looks[name] = dict(
            name=look.NAME,
            fenster={str(n): look.bild("fenster_%s" % n) for n in fenster.MASSE},
            icon={str(n): look.bild("icon_%s" % n) for n in icon.MASSE},
            versatz=look.versatz(types.SimpleNamespace(ART="icon")), datei=look.DATEI, taskbar=look.bild("taskbar"),
            hintergrund=endlos(look))
    clippys = {}
    for name, c in xp["CLIPPYS"].items():
        clippys[name] = dict(bilder={pose: c.bild(pose + "_0") for pose in ("steh", "hoch", "fall", "ruf")},
                             links=c.groesse[0] / 2 + c.rand, oben=c.groesse[1] - c.pixel + c.rand, kopf=xp["KOPF"] + c.pixel + c.rand)
    return json.dumps(dict(
        W=xp["W"], H=xp["H"], BODEN=xp["BODEN"], KOPF=xp["KOPF"],
        masse=dict(fenster={str(k): v for k, v in fenster.MASSE.items()}, icon={str(k): v for k, v in icon.MASSE.items()}),
        looks=looks, clippys=clippys, welten=[name for name, look in xp["LOOKS"].items() if look.WELT != "xp"],
        bosse=[dict(name=k.__name__, titel=k.TITEL) for k in xp["boss_auswahl"]()],
        versionen=[dict(
            name=v.name, titel=v.titel, versuch=v.versuch, look=v.look, clippy=v.clippy, tore=kann(v.name, "Wechsel"),
            kann=v.kann, teile=[dict(art=art, bild=bild) for art, bild in xp["teile"](v)])
            for v in xp["VERSIONEN"].values()]))


def raster():
    """Every level of every version ("leben/2"): the files it could come from (the first one is the one it uses), and its
    boss with their room: how far from the end the boss wakes up, and if he's locked in there during the fight (since „starr“)."""
    return json.dumps({"%s/%d" % (v.name, n + 1): dict(
        quellen=["%s/%d" % q for q in xp["level_quellen"](v, n + 1)], boss=boss.__name__,
        raum=dict(weckt=boss.PLATZ[2], fest=kann(v.name, "Starrregeln")))
        for v in xp["VERSIONEN"].values() for n, boss in enumerate(xp["level_bosse"](v))})


## ── playing ──

def neues_spiel(version, nr):
    """The version itself, as in Ren'Py (pc_play), in this level."""
    v = xp["VERSIONEN"][version]
    xp["level_laden"](v)
    s = v()
    if nr != 1:
        s.zu_level(nr)
    return s


def starte(version, nr, x=None, hoch=0, auf="", an=None):
    """x and the rest: start there, just as Clippy would stand there on the board (Sicht). Without x: at the beginning."""
    global spiel
    if x is None:
        spiel = neues_spiel(version, nr)
        return
    s = Sicht(version, nr, x, hoch, auf.split(), an)
    if s.luft:
        s = am_naechsten(s, version, nr)
    spiel = neues_spiel(version, nr)
    spiel.neustart(s.x)
    da = {p.name: p for p in spiel.level.plattformen}
    for id in s.auf:                    # open for him although they start closed
        p = da[s.dinge[id].name]
        if getattr(p, "zu", False):
            p.oeffnen()
            p.seit = 9.0                # and long since
    if not s.an:
        return
    p, x = da[s.dinge[s.an].name], s.x
    if s.hin:                           # he rode it here. Strg+Z finds it where it starts
        p.x += s.hin
        x -= s.hin
    spiel.y, spiel.am_boden, spiel.steht_auf, spiel.sicher_bei = s.y, True, p, (x, s.y, p)
    if s.kopf:
        spiel.verkehrt = spiel.sicher_verkehrt = True


def am_naechsten(s, version, nr):
    """There's nothing to stand on here: in front of the hole, or upside down under the closest window."""
    if not s.kopf:
        return Sicht(version, nr, s.level.loch(s.x)[0] - 60, 0, (), "")
    da = {id: p for id, p in s.dinge.items() if s.lagen(p.x + p.breite / 2.0) == {True} and not getattr(p, "zu", False)}
    if not da:
        return Sicht(version, nr, s.x, 0, (), "")
    id = min(da, key=lambda id: abs(da[id].x + da[id].breite / 2.0 - s.x))
    return Sicht(version, nr, da[id].x + da[id].breite / 2.0, 0, (), "^" + id)


def von_vorn():
    """The game's own R."""
    spiel.von_vorn()


def bild(schritte, lauf, sprung, uhr):
    """`schritte` steps on, then what there is to see. The jump key counts for the first step only."""
    for n in range(schritte):
        spiel.schritt(DT, lauf, bool(sprung) and n == 0)
    return json.dumps(dict(malen=spiel.malen(uhr), x=spiel.x, y=spiel.y, popup=bool(spiel.popup)))


def zum_boss():
    if spiel.gegner and not spiel.popup:
        spiel.zum_boss()


def popup(was, x, y):
    """The window in front of the game (statistics) gets the mouse and keys."""
    p = spiel.popup
    if p and was == "maus":
        p.maus(x, y)
    elif p and was == "klick":
        p.klick(x, y)
    elif p and was == "taste":
        p.taste(x)


## ── what can be reached ──

class Weg:
    """How far a jump carries: worked out once with the game's own numbers, per version."""

    def __init__(self, v):
        mal = 60.0 if "fps" in v.bugs else 1.0      # the first versions count per picture, not per second
        self.speed, self.kraft, self.g = v.speed * mal, v.sprungkraft * mal, v.schwerkraft * mal

    def hoechstens(self, kraft):
        return kraft * kraft / (2 * self.g)

    def weit(self, kraft, dy):
        """How far to the side he is when he comes down `dy` higher than he started. None: he doesn't get that high."""
        rest = kraft * kraft - 2 * self.g * dy
        return None if rest < 0 else self.speed * (kraft + math.sqrt(rest)) / self.g


def absprung(p, weg):
    """Every way off a thing: (from x, to x, height, strength)."""
    FUSS = xp["FUSS"]
    weit = getattr(p, "weit", 0)
    rv = [(p.x - FUSS, p.x + p.breite + weit + FUSS, p.hoch, weg.kraft)]
    if isinstance(p, xp["XFenster"]):
        rv.append((p.x + p.breite - p.X_AB, p.x + p.breite + weit + FUSS, p.hoch, weg.kraft * xp["FEDERT_MIT"]))
    if isinstance(p, xp["Minen"]):
        rv.append((p.x - FUSS, p.x + p.breite + FUSS, p.hoch, float(p.WUCHT)))
    return rv


def boden(level):
    """The pieces of taskbar between the holes, as (from, to)."""
    rv, ab = [], 0
    for von, bis in sorted(getattr(level, "loecher", [])):
        if von > ab:
            rv.append((ab, von))
        ab = max(ab, bis)
    return rv + ([(ab, level.ende)] if ab < level.ende else [])


def erreichbar(level, weg):
    """The names of the things he can land on, the ground pieces he gets to, and every jump he can make."""
    FUSS = xp["FUSS"]
    stuecke = boden(level)
    da, gehen, spruenge = set(), {0} if stuecke and stuecke[0][0] < 180 else set(), []
    offen = [("boden", n) for n in gehen]
    bugs = [p for p in level.plattformen if type(p).__name__ == "BugIcon"]
    def landet(ab, bis, hoch, kraft, links, rechts, ziel):
        w = weg.weit(kraft, ziel - hoch)
        return w is not None and ab - w < rechts and links < bis + w
    while offen:
        art, was = offen.pop()
        if art == "boden":
            wege = [(stuecke[was][0], stuecke[was][1], 0, weg.kraft)]
        else:
            wege = absprung(was, weg)
            if was in bugs:             # upside down he goes on to the next one, and that one lets him down again
                wege += [w for b in bugs for w in absprung(b, weg)]
        for ab, bis, hoch, kraft in wege:
            spruenge.append((ab, bis, hoch, kraft))
            for p in level.plattformen:
                if p.name not in da and (not getattr(p, "zu", False) or p.name in {q.folgt for q in level.fenster if q.name in da and getattr(q, "folgt", None)}):
                    if landet(ab, bis, hoch, kraft, p.x - FUSS, p.x + p.breite + FUSS + getattr(p, "weit", 0), p.hoch):
                        da.add(p.name)
                        offen.append(("ding", p))
                        ## a window that opens can now be landed on from everywhere he has been
                        if getattr(p, "folgt", None):
                            offen += [("boden", n) for n in gehen] + [("ding", q) for q in level.plattformen if q.name in da and q is not p]
            for n, (links, rechts) in enumerate(stuecke):
                if n not in gehen and landet(ab, bis, hoch, kraft, links, rechts, 0):
                    gehen.add(n)
                    offen.append(("boden", n))
    return da, gehen, stuecke, spruenge


## ── Clippy put down somewhere: where one move takes him ──
##
## Counted picture by picture like the game does, but for every way to steer at once: the x he can be at are ranges that
## get a step wider with every picture, and what he lands on is cut out of them. Upside down everything is the same with
## the heights turned around ("u": up is always away from what he stands on).

class Flug:
    """One way off the thing he stands on, with everything it can lead to."""

    def __init__(self, art, x, u, kraft, flaechen, kopf=False, ab=None):
        self.art, self.x, self.u, self.kraft, self.flaechen, self.kopf = art, x, u, kraft, flaechen, kopf
        self.ab = x if ab is None else ab       # Kopieren: where the ride began
        self.bilder, self.ziele, self.boden, self.dateien = [], {}, [], set()
        self.kanten = {}                        # where the things he comes down on begin and end by then


def ohne(bereiche, links, rechts):
    """The ranges without this one, and what of them was in it."""
    rest, drin = [], []
    for a, b in bereiche:
        if b <= links or a >= rechts:
            rest.append((a, b))
            continue
        drin.append((max(a, links), min(b, rechts)))
        rest += [(p, q) for p, q in ((a, links), (rechts, b)) if q > p]
    return rest, drin


def breiter(bereiche, um, ende):
    return zusammen([(max(60.0, a - um), min(ende - 60.0, b + um)) for a, b in bereiche])


def zusammen(bereiche):
    """The same ranges, with those that overlap made one."""
    rv = []
    for a, b in sorted(bereiche):
        if rv and a <= rv[-1][1]:
            rv[-1] = (rv[-1][0], max(b, rv[-1][1]))
        else:
            rv.append((a, b))
    return rv


def fliegen(f, weg, level, genau, tor, dateien):
    """Fills f: per picture (u, ranges), and what he comes down on: id -> (picture, ranges)."""
    KOPF, um = xp["KOPF"], weg.speed * DT
    u, v, bereiche = float(f.u), float(f.kraft), [(f.x, f.x)]
    f.bilder.append((u, bereiche))
    nah = [q for q in f.flaechen if q[1] < f.x + weg.speed * 3 and q[2] > f.x - weg.speed * 3]
    tief = -(xp["BODEN"] + 60 + KOPF) if f.kopf else -72.0
    for n in range(1, 400):
        vorher = u
        u += (v - weg.g * DT / 2 if genau else v - weg.g * DT) * DT
        v -= weg.g * DT
        if f.kopf and u > -KOPF:                    # his head is on the taskbar
            u, v = float(-KOPF), min(v, 0.0)
        alt, bereiche = bereiche, breiter(bereiche, um, level.ende)
        if tor and not f.kopf and u < tor.hoch and any(b <= tor.x - 60 for _, b in alt):    # this window is in the way until it's open
            wand = tor.x - 60.0
            bereiche = [(a, min(b, wand) if a <= wand else b) for a, b in bereiche]
        if v <= 0:
            for id, links, rechts, hoch in nah:
                if vorher >= hoch >= u:
                    bereiche, drin = ohne(bereiche, links, rechts)
                    if drin and id not in f.ziele:
                        f.ziele[id] = (n, hoch, drin)
                        f.kanten[id] = (links + xp["FUSS"], rechts - xp["FUSS"])
            if not f.kopf and u <= 0:
                for a, b in boden(level):
                    _, drin = ohne(bereiche, a, b)
                    f.boden += drin
                f.bilder.append((0.0, bereiche))
                break
        f.bilder.append((u, bereiche))
        y = -u - KOPF if f.kopf else u
        for id, d in dateien:
            if id not in f.dateien and y - xp["Datei"].H < d.hoch < y + KOPF and any(a - 60 < d.x < b + 60 for a, b in bereiche):
                f.dateien.add(id)
        if not bereiche or u < tief:
            break
    return f


class Sicht:
    """The level as he sees it from one place. auf: windows that are open now although they start closed.
    an: he stays on this one ("^" in front: under it, "": the taskbar) if it's there. None: whatever is at this height."""

    def __init__(self, version, nr, x, hoch, auf, an):
        daten, level = level_von(version, nr)
        self.level, self.v = level, xp["VERSIONEN"][version]
        self.dinge = dict(zip([d["id"] for d in sorted(daten["dinge"], key=lambda d: d["x"])], level.plattformen))
        self.namen = {p.name: id for id, p in self.dinge.items()}
        self.x, self.auf = max(60.0, min(level.ende - 60.0, float(x))), set(auf) & set(self.dinge)
        self.an, self.kopf, self.luft, self.hin = None, False, False, 0.0
        self.stellen(float(hoch), an)
        if self.an:
            self.auf.add(self.an)
            self.mitfahren(self.dinge[self.an])
        self.fluege = [] if self.luft else self.wege(daten)

    def ueber(self, p):
        """Can he be on it (or under it) here? Kopieren: anywhere it goes."""
        return p.x - xp["FUSS"] < self.x < p.x + p.breite + getattr(p, "weit", 0) + xp["FUSS"]

    def mitfahren(self, p):
        """Behind the place where Kopieren starts he has ridden it here. He stands left of its X then."""
        ueber = self.x - (p.x + p.breite)
        if getattr(p, "weit", 0) and ueber > 0:
            self.hin = min(float(p.weit), ueber + p.X_AB + xp["FUSS"])
            p.x += self.hin

    def lagen(self, x):
        """Which way up he can be here (True: upside down). Every bug icon turns him over, so between the first and the second he
        always is, and only at the icons themselves it's both."""
        if not kann(self.v.name, "KopfueberVersion"):
            return {False}
        bugs = [p for p in self.dinge.values() if type(p).__name__ == "BugIcon"]
        if any(p.x - xp["FUSS"] < x < p.x + p.breite + xp["FUSS"] for p in bugs):
            return {False, True}
        return {sum(p.x < x for p in bugs) % 2 == 1}

    def stellen(self, hoch, an):
        kopf, id = (an or "")[:1] == "^", (an or "").lstrip("^")
        if id in self.dinge and self.ueber(self.dinge[id]):
            self.an, self.kopf = id, kopf
        elif an != "" or boden_weg(self.level, self.x):
            lagen, da = self.lagen(self.x), [(id, p) for id, p in self.dinge.items() if self.ueber(p)]
            orte = []
            if False in lagen:
                orte += [(hoch - p.hoch, id, False) for id, p in da if p.hoch <= hoch + 45]
                if not boden_weg(self.level, self.x):
                    orte.append((hoch, None, False))
            if True in lagen:                           # pointing at the window itself is good enough too
                orte += [(p.unten - hoch, id, True) for id, p in da if p.hoch >= hoch - 45]
            if not orte:
                self.luft, self.kopf = True, True in lagen
                self.y = max(0.0, hoch - xp["KOPF"] / 2)
                return
            _, self.an, self.kopf = min(orte, key=lambda o: abs(o[0]))
        p = self.dinge.get(self.an)
        self.y = 0.0 if not p else float(p.unten - xp["KOPF"]) if self.kopf else float(p.hoch)

    def flaechen(self, kopf, ohne=None, dazu=None, um=0.0):
        FUSS, rv = xp["FUSS"], []
        for id, p in self.dinge.items():
            if id != ohne and (id == dazu or id in self.auf or not getattr(p, "zu", False)):
                hin = um if id == self.an else 0.0
                rv.append((id, p.x - FUSS + hin, p.x + p.breite + FUSS + hin, float(-p.unten if kopf else p.hoch)))
        return sorted(rv, key=lambda q: -q[3])

    def wege(self, daten):
        """Every way off what he stands on: [Flug]"""
        weg, p, kopf = Weg(self.v), self.dinge.get(self.an), self.kopf
        u = -(self.y + xp["KOPF"]) if kopf else self.y
        rv, offen = [], set()                       # offen: windows closed on the way, so what's behind them can be had
        if p and type(p).__name__ == "BugIcon" and kann(self.v.name, "KopfueberVersion"):
            if kopf:                                # he falls down again
                rv.append(Flug("bug", self.x, self.y, 0.0, self.flaechen(False)))
            else:
                rv.append(Flug("bug", self.x, -(self.y + xp["KOPF"]), 0.0, self.flaechen(True, self.an), True))
        else:
            rv.append(Flug("sprung", self.x, u, weg.kraft, self.flaechen(kopf), kopf))
            fenster = isinstance(p, xp["XFenster"])
            if fenster and not kopf and p.trifft_x(self.x):
                rv.append(Flug("x", self.x, u, weg.kraft * xp["FEDERT_MIT"], self.flaechen(False, self.an, self.namen.get(p.folgt))))
            if isinstance(p, xp["Minen"]) and not kopf:
                rv.append(Flug("knall", self.x, u, float(p.WUCHT), self.flaechen(False, self.an)))
            rest = p.weit - self.hin if isinstance(p, xp["Kopieren"]) else 0
            halte = math.ceil(rest / 160.0)         # he can get off anywhere on the way: tried every few steps
            for n in range(1, halte + 1):
                um = rest * n / halte
                rv.append(Flug("fahrt", self.x + um, u, weg.kraft, self.flaechen(kopf, um=um), kopf, self.x))
        genau, tor = kann(self.v.name, "Kreuzregeln"), self.tor()
        for f in rv:
            dateien = [(d["id"], b) for d, b in zip(daten["dateien"], getattr(self.level, "dateien", []))
                       if not b.hinter or (f.art in ("x", "knall") and self.namen[b.hinter] == self.an)]
            fliegen(f, weg, self.level, genau, tor, dateien)
        return rv

    def landeplaetze(self):
        """Every stretch he can come down on: (from, to, height, False), or hang under: (from, to, height, True)."""
        rv = {}
        for f in self.fluege:
            if f.boden:
                rv.setdefault((0.0, False), []).extend(f.boden)
            for id, (_, u, drin) in f.ziele.items():
                links, rechts = f.kanten[id]            # his feet may stand out over the edge, the line doesn't
                rv.setdefault((-u if f.kopf else u, f.kopf), []).extend(
                    (max(links, min(a, rechts - 12)), min(rechts, max(b, links + 12))) for a, b in drin)
        return [(a, b) + wo for wo, teile in rv.items() for a, b in zusammen(teile)]

    def tor(self):
        """The window that opens the next world, while he's still in front of it."""
        if not kann(self.v.name, "Wechsel"):
            return None
        grenzen = [ab for ab, _ in self.level.welten if ab > 0]
        for ab, bis in zip(grenzen, grenzen[1:] + [self.level.ende]):
            p = next((p for p in self.level.plattformen if ab <= p.x < bis and p.bild == "fenster_1"), None)
            if p and self.x <= p.x - 60:
                return p


def boden_weg(level, x):
    return any(von < x < bis for von, bis in getattr(level, "loecher", []))


sicht_jetzt = None

def sicht(version, nr, x, hoch, auf, an=None):
    """Clippy put down here: where he is then, and everything one move takes him to. auf: ids with a space between."""
    global sicht_jetzt
    s = sicht_jetzt = Sicht(version, nr, x, hoch, auf.split(), an)
    return json.dumps(dict(
        x=s.x, hoch=s.y, an=("^" if s.an and s.kopf else "") + (s.an or ""), hin=s.hin, kopf=s.kopf, luft=s.luft,
        auf=" ".join(sorted(s.auf)), landen=s.landeplaetze(),
        ziele=sorted({id for f in s.fluege for id in f.ziele}), dateien=sorted({id for f in s.fluege for id in f.dateien}),
        boden=[b for f in s.fluege for b in f.boden]))


def weg_zu(id, x):
    """The way to one of them that comes down closest to x (id "": the ground). None if there is none."""
    s, best = sicht_jetzt, None
    for f in s.fluege if s else ():
        n, hoch, drin = f.ziele.get(id, (0, 0, ())) if id else (len(f.bilder) - 1, 0.0, f.boden)
        for a, b in drin:
            rand = min(20.0, (b - a) / 2)           # not on the very edge
            ziel = max(a + rand, min(b - rand, float(x)))
            if best is None or abs(ziel - x) < best[0] - 1:
                best = (abs(ziel - x), f, n, hoch, ziel)
    if not best:
        return "null"
    _, f, n, hoch, ziel = best
    um, wo, punkte = Weg(s.v).speed * DT, ziel, [(ziel, hoch)]
    ## backwards from there: he falls straight as long as he can, and steers only as much as he has to
    for u, bereiche in reversed(f.bilder[:n]):
        wo = min((max(a, min(b, wo)) for a, b in bereiche), key=lambda w: abs(w - wo)) if bereiche else wo
        punkte.append((wo, u))
    punkte = [(round(px, 1), round(-u - xp["KOPF"] if f.kopf else u, 1)) for px, u in reversed(punkte)]
    p = s.dinge.get(s.an)
    auf = s.auf | ({s.namen[p.folgt]} if f.art == "x" and p.folgt else set()) | ({id} if id else set())
    fahrt = dict(id=s.an, hin=s.hin + punkte[0][0] - f.ab) if p and getattr(p, "weit", 0) else None
    return json.dumps(dict(art=f.art, ab=f.ab, fahrt=fahrt, punkte=punkte, kopf=f.kopf, an=("^" if f.kopf else "") + id, auf=" ".join(sorted(auf - {""}))))


## ── checks ──

def verboten(v, daten):
    """What's in the file although this version doesn't have it yet: [(what, ids, x)]"""
    da = set(xp["teile"](v))
    rv = [("this window or icon", [d["id"]], d["x"]) for d in daten["dinge"] if (d["art"], d["bild"]) not in da]
    rv += [("windows that open another one", [d["id"]], d["x"]) for d in daten["dinge"] if "x" not in v.kann and (d.get("folgt") or d.get("offen") is False)]
    rv += [("files", [d["id"]], d["x"]) for d in daten["dateien"] if "dateien" not in v.kann]
    rv += [("holes", [], l[0]) for l in daten["loecher"] if "loecher" not in v.kann]
    return rv + [("other worlds", [], w[0]) for w in daten["welten"] if "welten" not in v.kann]


def pruefen(version, nr):
    """What's wrong with a level: [level, message, ids it's about, x to go to]"""
    rv = []
    def sag(wie, was, ids=(), x=None):
        rv.append(dict(level=wie, message=was, ids=list(ids), x=x))
    v = xp["VERSIONEN"][version]
    daten, level = level_von(version, nr)
    for was, ids, x in verboten(v, daten):
        sag("error", "“%s” doesn't have %s yet." % (v.titel, was), ids, x)
    if any(r["level"] == "error" for r in rv):
        return json.dumps(rv)
    try:
        probe = neues_spiel(version, nr)
        probe.schritt(DT, 1, False)
        probe.malen(0.0)
    except Exception as e:
        sag("error", "The game can't run this level: %s: %s" % (type(e).__name__, e))
        return json.dumps(rv)

    weg = Weg(v)
    dinge = sorted(daten["dinge"], key=lambda d: d["x"])
    ids = {p.name: d["id"] for d, p in zip(dinge, level.plattformen)}
    name = lambda p: "%s at %d" % (type(p).__name__ if type(p).__name__ != "XFenster" else "Window", p.x)
    bugs = [p.x for p in level.plattformen if type(p).__name__ == "BugIcon"]
    kopf = lambda x: len(bugs) > 1 and bugs[0] <= x <= bugs[-1] + 400       # upside down other rules count
    if len(bugs) == 1:
        sag("warning", "Only one bug icon: he can't turn back.", [ids[p.name] for p in level.plattformen if p.x == bugs[0]], bugs[0])
    da, gehen, stuecke, wege = erreichbar(level, weg)
    for p in level.plattformen:
        if p.name not in da and not kopf(p.x):
            zu = getattr(p, "zu", False) and not any(getattr(q, "folgt", None) == p.name for q in level.fenster)
            sag("warning", "%s %s." % (name(p), "never opens: no window's X opens it" if zu else "can't be reached"), [ids[p.name]], p.x)
    if not any(ab < level.boss_ab < bis or (n in gehen and ab >= level.boss_ab) for n, (ab, bis) in enumerate(stuecke) if n in gehen):
        sag("error", "The boss room can't be reached.", x=level.boss_ab)
    KOPF, B, H = xp["KOPF"], xp["Datei"].B, xp["Datei"].H
    for d, f in zip(daten["dateien"], getattr(level, "dateien", [])):
        if kopf(f.x):
            continue
        dran = False
        for ab, bis, hoch, kraft in wege:           # his head has to get to the bottom of the sheet
            w = weg.weit(kraft, max(f.hoch - KOPF + 1, 0) - hoch) if f.hoch - KOPF + 1 > hoch else weg.weit(kraft, 0)
            if w is not None and ab - w - 60 < f.x < bis + w + 60:
                dran = True
                break
        if not dran:
            sag("warning", "File at %d can't be reached." % f.x, [d["id"]], f.x)
    if kann(version, "Standby"):
        weit = probe.WACH * weg.speed
        for _, lampen in probe.muede:
            rechts = lampen[0].x + lampen[0].breite
            for p in sorted(lampen[1:], key=lambda p: p.x):
                if p.x - rechts > weit and not kopf(p.x) and not kopf(rechts):
                    sag("warning", "%d px without a lamp: he falls asleep after %d." % (p.x - rechts, weit), [ids[p.name]], p.x)
                rechts = max(rechts, p.x + p.breite + getattr(p, "weit", 0))
    raum = level.ende - max(xp["W"], level.platz[2])
    for p in level.plattformen if kann(version, "Starrregeln") else ():
        if p.x < raum < p.x + p.breite + getattr(p, "weit", 0):
            sag("warning", "%s is half in the boss room." % name(p), [ids[p.name]], p.x)
    for von, bis in getattr(level, "loecher", []):
        if bis > raum:
            sag("warning", "This hole goes into the boss room.", x=von)
    return json.dumps(rv)
