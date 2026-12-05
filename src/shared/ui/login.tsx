import { Check, Cloud, HardDrive, type LucideIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { folderSupported, GIT_PROXY, STATIC } from "@/shared/lib/env";
import { checkClone } from "@/shared/lib/git/clone";
import { connect, forgetToken, getConfig, REPO } from "@/shared/lib/githubApi";
import { finishSignIn, proxyInfo, startSignIn } from "@/shared/lib/githubLogin";
import { cn } from "@game-tools/ui/cn";
import { errorMessage } from "@/shared/lib/utils";
import {
  enterMode,
  getLocation,
  pickFolder,
  reconnectFolder,
  rememberedFolder,
  type DirHandle,
  type StaticMode,
} from "@/shared/lib/workspace";
import { Button } from "@game-tools/ui/button";
import { fieldCls } from "@game-tools/ui/field";
import { Rule } from "@game-tools/ui/heading";
import { m, spring } from "@game-tools/ui/motion";

/** The online version starts here until it knows where the story is. The dev server (`pnpm dev`) always has its
 *  folder, so it never shows this. */
export function LoginGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<"checking" | "login" | "in">(STATIC ? "checking" : "in");
  /** Back from GitHub's sign-in page: the mode it started from, or what went wrong. */
  const [back, setBack] = useState<{ mode?: StaticMode; err?: string }>({});
  useEffect(() => {
    if (!STATIC) return;
    void (async () => {
      try {
        const r = await finishSignIn();
        if (r) {
          await connect(r.signedIn);
          if (r.mode === "github") {
            await enterMode("github");
            setPhase("in");
            return;
          }
          setBack({ mode: r.mode });
          setPhase("login");
          return;
        }
      } catch (e) {
        setBack({ err: errorMessage(e) });
        setPhase("login");
        return;
      }
      getLocation().then(
        (l) => setPhase(l.ready ? "in" : "login"),
        () => setPhase("login"),
      );
    })();
  }, []);
  if (phase === "in") return children;
  if (phase === "checking") return <div className="h-screen bg-ink" />;
  return (
    <LoginScreen onDone={() => setPhase("in")} initialMode={back.mode} initialErr={back.err} />
  );
}

type Choice = { id: StaticMode; title: string; line: string; icons: LucideIcon[] };
const CHOICES: Record<StaticMode, Choice> = {
  "folder-github": {
    id: "folder-github",
    title: "Computer + online backup",
    line: "Saved on this computer, backed up online.",
    icons: [HardDrive, Cloud],
  },
  github: {
    id: "github",
    title: "Online only",
    line: "For browsers that can't open folders.",
    icons: [Cloud],
  },
  folder: {
    id: "folder",
    title: "This computer only",
    line: "For when the online backup is down.",
    icons: [HardDrive],
  },
};
const ORDER: StaticMode[] = ["folder-github", "github", "folder"];

/** Why a way can't be used right now; "" when it can. */
function blockedWhy(id: StaticMode, proxyUp: boolean | null) {
  if (id === "github") return "";
  if (!folderSupported) return "Needs Chrome or Edge.";
  return id === "folder-github" && proxyUp === false ? "The backup isn't reachable right now." : "";
}

/** The best way that works here. */
function bestMode(proxyUp: boolean | null): StaticMode {
  if (!blockedWhy("folder-github", proxyUp)) return "folder-github";
  return folderSupported ? "folder" : "github";
}

type How = () => Promise<DirHandle | null>;

/** What the login screen's buttons do. Each runs with the screen busy; one that doesn't return false is the way in. */
function loginActions(x: {
  onDone: () => void;
  setErr: (e: string) => void;
  setBusy: (b: boolean) => void;
  remembered: { handle: DirHandle; permitted: boolean } | null;
  picked: DirHandle | null;
  setPicked: (d: DirHandle | null) => void;
  token: string;
  setLogin: (l: string) => void;
  mode: StaticMode;
}) {
  const run = async (fn: () => Promise<boolean | void>) => {
    x.setErr("");
    x.setBusy(true);
    try {
      if ((await fn()) !== false) x.onDone();
    } catch (e) {
      x.setErr(errorMessage(e));
    } finally {
      x.setBusy(false);
    }
  };

  /** Folder buttons (must run from the click: the browser asks for access). */
  const useRemembered = async (): Promise<DirHandle> => {
    if (!x.remembered!.permitted) await reconnectFolder();
    return x.remembered!.handle;
  };

  const folderOnly = (how: How) =>
    run(async () => {
      const d = await how();
      if (!d) return false;
      await enterMode("folder", d);
    });

  const syncedFolder = (how: How) =>
    run(async () => {
      const d = await how();
      if (!d) return false;
      await checkClone(d);
      x.setPicked(d);
      return false;
    });
  /** The GitHub modes: connect with a pasted token first, if one was typed. */
  const enterWithGitHub = async (m: StaticMode, d?: DirHandle) => {
    if (x.token.trim()) x.setLogin((await connect(x.token)).login);
    await enterMode(m, d);
  };
  const startSynced = () => run(() => enterWithGitHub("folder-github", x.picked!));
  const startGitHub = () => run(() => enterWithGitHub("github"));
  const forget = () =>
    run(async () => {
      await forgetToken();
      x.setLogin("");
      return false;
    });
  const signIn = () =>
    run(async () => {
      await startSignIn(x.mode);
      return false;
    });
  return { useRemembered, folderOnly, syncedFolder, startSynced, startGitHub, forget, signIn };
}

function accountState(login: string, token: string, paste: boolean, canSignIn: boolean | null) {
  const connected = !!login && !token;
  /** The token field is the way in (no GitHub App on the proxy, or picked): then a button below uses what's typed. */
  const pasting = paste || canSignIn === false;
  /** Signed in, or a token typed: the next step may start. */
  const hasAccount = connected || (pasting && !!token.trim());
  return { connected, pasting, hasAccount };
}

/** What the login screen asks for once: the proxy (null: still asking; `canSignIn`: it has the GitHub App set up),
 *  the remembered folder, who's signed in. */
function useLoginInfo() {
  const [proxyUp, setProxyUp] = useState<boolean | null>(GIT_PROXY ? null : false);
  const [canSignIn, setCanSignIn] = useState<boolean | null>(null);
  const [remembered, setRemembered] = useState<{ handle: DirHandle; permitted: boolean } | null>(
    null,
  );
  const [login, setLogin] = useState("");
  useEffect(() => {
    rememberedFolder()
      .then(setRemembered)
      .catch(() => {});
    getConfig()
      .then((c) => setLogin(c?.login ?? ""))
      .catch(() => {});
    void proxyInfo().then((i) => {
      setProxyUp(i.up);
      setCanSignIn(!!i.clientId);
    });
  }, []);
  return { proxyUp, canSignIn, remembered, login, setLogin };
}

/** Runs `fn` when `dep` changes, not on the first render. */
function useAfterFirst(fn: () => void, dep: unknown) {
  const first = useRef(true);
  const run = useEffectEvent(fn);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    run();
  }, [dep]);
}

/** The login screen's state and what its buttons do. */
function useLogin(onDone: () => void, initialMode?: StaticMode, initialErr?: string) {
  const { proxyUp, canSignIn, remembered, login, setLogin } = useLoginInfo();
  const blocked = (id: StaticMode) => blockedWhy(id, proxyUp);
  const best = bestMode(proxyUp);

  const [mode, setMode] = useState<StaticMode>(initialMode ?? best);
  /** The folder step of the synced folder: the remembered one, or one picked now. */
  const [picked, setPicked] = useState<DirHandle | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(initialErr ?? "");
  /** Whether to paste a token instead of signing in. */
  const [paste, setPaste] = useState(false);

  // the answer came and the way shown first doesn't work: move to the one that does
  const moveOffBlocked = useEffectEvent(() => {
    if (blocked(mode)) setMode(best);
  });
  useEffect(() => {
    if (proxyUp !== null) moveOffBlocked();
  }, [proxyUp]);
  useAfterFirst(() => {
    setErr("");
    setPicked(null);
  }, mode); // keep a sign-in error on arrival

  const actions = loginActions({
    onDone,
    setErr,
    setBusy,
    remembered,
    picked,
    setPicked,
    token,
    setLogin,
    mode,
  });

  const account = accountState(login, token, paste, canSignIn);

  return {
    blocked,
    best,
    mode,
    setMode,
    remembered,
    picked,
    setPicked,
    login,
    setLogin,
    token,
    setToken,
    busy,
    err,
    canSignIn,
    setPaste,
    ...actions,
    ...account,
  };
}

type Login = ReturnType<typeof useLogin>;

const LINK = "text-caramel underline underline-offset-2 hover:text-paper";

function LoginScreen({
  onDone,
  initialMode,
  initialErr,
}: {
  onDone: () => void;
  initialMode?: StaticMode;
  initialErr?: string;
}) {
  const l = useLogin(onDone, initialMode, initialErr);
  const { best, mode } = l;
  const others = ORDER.filter((id) => id !== best).map((id) => CHOICES[id]);
  const card = (c: Choice, big: boolean) => (
    <ChoiceCard
      key={c.id}
      c={c}
      big={big}
      best={c.id === best}
      on={mode === c.id}
      off={l.blocked(c.id)}
      onPick={() => l.setMode(c.id)}
    />
  );

  return (
    <div className="grid min-h-screen justify-items-center bg-ink px-6 pt-[14vh] pb-12">
      <div className="w-full max-w-3xl">
        <h1 className="font-sans text-4xl font-light text-paper">Game tools</h1>
        <Rule color="var(--color-caramel)" />
        <p className="mt-7 mb-4 font-talk text-lg text-bone">Where should your story live?</p>

        <div className="grid gap-3 md:grid-cols-[1.4fr_1fr] md:grid-rows-2">
          <div className="grid md:row-span-2">{card(CHOICES[best], true)}</div>
          {others.map((c) => card(c, false))}
        </div>

        <div className="mt-7 border-t border-ink-line pt-6 font-talk text-base">
          {mode === "folder" && <FolderPanel l={l} />}
          {mode === "folder-github" && <SyncedPanel l={l} />}
          {mode === "github" && <GitHubPanel l={l} />}
          {l.err && <p className="mt-3 text-sm text-coral">{l.err}</p>}
        </div>
      </div>
    </div>
  );
}

function FolderPanel({ l }: { l: Login }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {folderSupported ? <FolderButtons l={l} go={l.folderOnly} primary /> : <NeedsChromium />}
    </div>
  );
}

function SyncedPanel({ l }: { l: Login }) {
  if (!GIT_PROXY)
    return (
      <p className="text-coral">
        This site has no sync proxy set up yet (proxy/README.md in game-tools).
      </p>
    );
  return (
    <div className="space-y-4">
      <Step n={1} done={l.connected}>
        <AccountStep l={l} />
      </Step>
      <Step n={2} done={!!l.picked} dim={!l.hasAccount}>
        <FolderStep l={l} />
      </Step>
      <div className="flex justify-end">
        <Button
          variant="primary"
          onClick={l.startSynced}
          disabled={l.busy || !l.picked || !l.hasAccount}
        >
          {l.busy ? "Checking…" : "Open my story"}
        </Button>
      </div>
    </div>
  );
}

function GitHubPanel({ l }: { l: Login }) {
  return (
    <div className="space-y-4">
      <Step n={1} done={l.connected}>
        <AccountStep l={l} />
      </Step>
      <div className="flex justify-end">
        <Button variant="primary" onClick={l.startGitHub} disabled={l.busy || !l.hasAccount}>
          {l.busy ? "Connecting…" : "Open my story"}
        </Button>
      </div>
    </div>
  );
}

/** Continue with the remembered folder, or pick one. */
function FolderButtons({ l, go, primary }: { l: Login; go: (how: How) => void; primary: boolean }) {
  const { remembered, busy } = l;
  return (
    <>
      {remembered && (
        <Button
          variant={primary ? "primary" : "default"}
          onClick={() => go(l.useRemembered)}
          disabled={busy}
        >
          Continue with {remembered.handle.name}
        </Button>
      )}
      <Button
        variant={primary && !remembered ? "primary" : "default"}
        onClick={() => go(pickFolder)}
        disabled={busy}
      >
        {remembered ? "Pick another…" : "Pick the folder…"}
      </Button>
    </>
  );
}

/** Step 2 of the synced folder: the folder picked, or the buttons to pick it. */
function FolderStep({ l }: { l: Login }) {
  const [help, setHelp] = useState(false);
  if (l.picked)
    return (
      <span className="text-bone">
        Folder <b className="font-semibold text-paper">{l.picked.name}</b>
        <button onClick={() => l.setPicked(null)} className={cn(LINK, "ml-3 text-sm")}>
          Change
        </button>
      </span>
    );
  return (
    <>
      <span
        className={cn("flex flex-wrap items-center gap-3", !l.hasAccount && "pointer-events-none")}
      >
        <FolderButtons l={l} go={l.syncedFolder} primary />
      </span>
      <button onClick={() => setHelp((h) => !h)} className={cn(LINK, "text-sm")}>
        No clone yet?
      </button>
      {help && (
        <p className="basis-full text-sm text-taupe">
          GitHub Desktop: File → Clone repository → {REPO.owner}/{REPO.repo}. Then pick that folder.
        </p>
      )}
    </>
  );
}

/** Step 1 of the GitHub modes: who's signed in, or how to sign in. */
function AccountStep({ l }: { l: Login }) {
  if (l.connected)
    return (
      <span className="text-bone">
        Signed in as <b className="font-semibold text-paper">{l.login}</b>
        <button onClick={() => l.setLogin("")} className={cn(LINK, "ml-3 text-sm")}>
          Not you?
        </button>
        <button onClick={l.forget} className={cn(LINK, "ml-3 text-sm")}>
          Forget
        </button>
      </span>
    );
  if (l.canSignIn === null) return <span className="text-taupe">Looking…</span>;
  if (!l.pasting)
    return (
      <>
        <Button variant="primary" onClick={l.signIn} disabled={l.busy}>
          {l.busy ? "Opening GitHub…" : "Sign in with GitHub"}
        </Button>
        <button onClick={() => l.setPaste(true)} className={cn(LINK, "text-sm")}>
          Use a token
        </button>
      </>
    );
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <TokenField value={l.token} onChange={l.setToken} busy={l.busy} />
      {l.canSignIn && (
        <button
          onClick={() => {
            l.setPaste(false);
            l.setToken("");
          }}
          className={cn(LINK, "text-sm")}
        >
          Sign in with GitHub instead
        </button>
      )}
    </div>
  );
}

/** One way to work: the best one is the big card, the others small. The selection ring slides between them. */
function ChoiceCard({
  c,
  big,
  best,
  on,
  off,
  onPick,
}: {
  c: Choice;
  big: boolean;
  best: boolean;
  on: boolean;
  off: string;
  onPick: () => void;
}) {
  return (
    <button
      onClick={onPick}
      disabled={!!off}
      aria-pressed={on}
      className={cn(
        "relative flex flex-col items-start rounded-lg border text-left transition-colors disabled:cursor-default disabled:opacity-45",
        big ? "justify-between gap-8 p-6" : "gap-3 p-4",
        best ? "border-caramel/60 bg-caramel/10" : "border-ink-line hover:bg-ink-2",
      )}
    >
      {on && (
        <m.span
          layoutId="login-pick"
          transition={spring.bouncy}
          aria-hidden
          className="pointer-events-none absolute -inset-px rounded-lg border-2 border-paper"
        />
      )}
      <span className="flex w-full items-start gap-3">
        <span
          className={cn(
            "flex items-center gap-1.5",
            best ? "text-caramel" : "text-bone",
            big ? "[&>svg]:size-7" : "[&>svg]:size-5",
          )}
        >
          {c.icons.map((I, i) => (
            <I key={i} strokeWidth={1.75} />
          ))}
        </span>
        {best && (
          <span className="ml-auto rounded-full bg-caramel px-2.5 py-0.5 font-sans text-sm text-ink">
            Best choice
          </span>
        )}
      </span>
      <span>
        <span className={cn("block font-sans font-light text-paper", big ? "text-2xl" : "text-lg")}>
          {c.title}
        </span>
        <span className={cn("mt-1 block text-taupe", big ? "text-base" : "text-sm")}>
          {off || c.line}
        </span>
      </span>
    </button>
  );
}

function Step({
  n,
  done,
  dim,
  children,
}: {
  n: number;
  done: boolean;
  dim?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={cn("flex items-start gap-3 transition-opacity", dim && "opacity-45")}>
      <span
        className={cn(
          "mt-1 grid size-6 shrink-0 place-items-center rounded-full font-sans text-sm",
          done ? "bg-caramel text-ink" : "border border-ink-line text-taupe",
        )}
      >
        {done ? <Check className="size-3.5" strokeWidth={3} /> : n}
      </span>
      <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
        {children}
      </div>
    </div>
  );
}

const NeedsChromium = () => (
  <p className="text-coral">
    Needs Chrome, Edge or another Chromium browser (they can open folders).
  </p>
);

const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new";
const CLASSIC_TOKEN_URL =
  "https://github.com/settings/tokens/new?scopes=repo&description=game-tools";

function TokenField({
  value,
  onChange,
  busy,
}: {
  value: string;
  onChange: (v: string) => void;
  busy: boolean;
}) {
  const a = "text-caramel underline underline-offset-2 hover:text-paper";
  return (
    <div className="space-y-1.5">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        type="password"
        autoComplete="off"
        placeholder="github_pat_…"
        aria-label="GitHub token"
        disabled={busy}
        className={fieldCls}
      />
      <p className="text-sm text-taupe">
        Make a{" "}
        <a href={TOKEN_URL} target="_blank" rel="noreferrer" className={a}>
          token
        </a>{" "}
        for {REPO.owner}/{REPO.repo} with Contents: Read and write (or a{" "}
        <a href={CLASSIC_TOKEN_URL} target="_blank" rel="noreferrer" className={a}>
          classic one
        </a>{" "}
        with repo). It stays in this browser.
      </p>
    </div>
  );
}
