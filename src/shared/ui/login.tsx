import { Check, Cloud, HardDrive, type LucideIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { folderSupported, GIT_PROXY, STATIC } from "@/shared/lib/env";
import { checkClone } from "@/shared/lib/git/clone";
import { connect, forgetToken, getConfig, REPO } from "@/shared/lib/githubApi";
import { finishSignIn, proxyInfo, startSignIn } from "@/shared/lib/githubLogin";
import { cn, errorMessage } from "@/shared/lib/utils";
import {
  enterMode,
  getLocation,
  pickFolder,
  reconnectFolder,
  rememberedFolder,
  type DirHandle,
  type StaticMode,
} from "@/shared/lib/workspace";
import { Button } from "./button";
import { fieldCls } from "./field";
import { Rule } from "./heading";
import { m, spring } from "./motion";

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

function LoginScreen({
  onDone,
  initialMode,
  initialErr,
}: {
  onDone: () => void;
  initialMode?: StaticMode;
  initialErr?: string;
}) {
  /** Whether the proxy answers (null: still asking). */
  const [proxyUp, setProxyUp] = useState<boolean | null>(GIT_PROXY ? null : false);
  /** Why a way can't be used right now; "" when it can. */
  const blocked = (id: StaticMode) =>
    id === "github"
      ? ""
      : !folderSupported
        ? "Needs Chrome or Edge."
        : id === "folder-github" && proxyUp === false
          ? "The backup isn't reachable right now."
          : "";
  /** The best way that works here. */
  const best: StaticMode = !blocked("folder-github")
    ? "folder-github"
    : !folderSupported
      ? "github"
      : "folder";

  const [mode, setMode] = useState<StaticMode>(initialMode ?? best);
  const [remembered, setRemembered] = useState<{ handle: DirHandle; permitted: boolean } | null>(
    null,
  );
  /** The folder step of the synced folder: the remembered one, or one picked now. */
  const [picked, setPicked] = useState<DirHandle | null>(null);
  const [login, setLogin] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(initialErr ?? "");
  /** Whether the proxy has the GitHub App set up (null: still asking), and whether to paste a token instead. */
  const [canSignIn, setCanSignIn] = useState<boolean | null>(null);
  const [paste, setPaste] = useState(false);
  const [help, setHelp] = useState(false);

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
  // the answer came and the way shown first doesn't work: move to the one that does
  const moveOffBlocked = useEffectEvent(() => {
    if (blocked(mode)) setMode(best);
  });
  useEffect(() => {
    if (proxyUp !== null) moveOffBlocked();
  }, [proxyUp]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    } // keep a sign-in error on arrival
    setErr("");
    setPicked(null);
  }, [mode]);

  const run = async (fn: () => Promise<boolean | void>) => {
    setErr("");
    setBusy(true);
    try {
      if ((await fn()) !== false) onDone();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  /** Folder buttons (must run from the click: the browser asks for access). */
  const useRemembered = async (): Promise<DirHandle> => {
    if (!remembered!.permitted) await reconnectFolder();
    return remembered!.handle;
  };
  type How = () => Promise<DirHandle | null>;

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
      setPicked(d);
      return false;
    });
  /** The GitHub modes: connect with a pasted token first, if one was typed. */
  const enterWithGitHub = async (m: StaticMode, d?: DirHandle) => {
    if (token.trim()) setLogin((await connect(token)).login);
    await enterMode(m, d);
  };
  const startSynced = () => run(() => enterWithGitHub("folder-github", picked!));
  const startGitHub = () => run(() => enterWithGitHub("github"));
  const forget = () =>
    run(async () => {
      await forgetToken();
      setLogin("");
      return false;
    });
  const signIn = () =>
    run(async () => {
      await startSignIn(mode);
      return false;
    });

  const connected = !!login && !token;
  /** The token field is the way in (no GitHub App on the proxy, or picked): then a button below uses what's typed. */
  const pasting = paste || canSignIn === false;
  /** Signed in, or a token typed: the next step may start. */
  const hasAccount = connected || (pasting && !!token.trim());
  const link = "text-caramel underline underline-offset-2 hover:text-paper";

  const folderButtons = (go: (how: How) => void, primary: boolean) => (
    <>
      {remembered && (
        <Button
          variant={primary ? "primary" : "default"}
          onClick={() => go(useRemembered)}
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

  const accountStep = connected ? (
    <span className="text-bone">
      Signed in as <b className="font-semibold text-paper">{login}</b>
      <button onClick={() => setLogin("")} className={cn(link, "ml-3 text-sm")}>
        Not you?
      </button>
      <button onClick={forget} className={cn(link, "ml-3 text-sm")}>
        Forget
      </button>
    </span>
  ) : canSignIn === null ? (
    <span className="text-taupe">Looking…</span>
  ) : !pasting ? (
    <>
      <Button variant="primary" onClick={signIn} disabled={busy}>
        {busy ? "Opening GitHub…" : "Sign in with GitHub"}
      </Button>
      <button onClick={() => setPaste(true)} className={cn(link, "text-sm")}>
        Use a token
      </button>
    </>
  ) : (
    <div className="min-w-0 flex-1 space-y-1.5">
      <TokenField value={token} onChange={setToken} busy={busy} />
      {canSignIn && (
        <button
          onClick={() => {
            setPaste(false);
            setToken("");
          }}
          className={cn(link, "text-sm")}
        >
          Sign in with GitHub instead
        </button>
      )}
    </div>
  );

  const others = ORDER.filter((id) => id !== best).map((id) => CHOICES[id]);
  const card = (c: Choice, big: boolean) => (
    <ChoiceCard
      key={c.id}
      c={c}
      big={big}
      best={c.id === best}
      on={mode === c.id}
      off={blocked(c.id)}
      onPick={() => setMode(c.id)}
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
          {mode === "folder" && (
            <div className="flex flex-wrap items-center gap-3">
              {folderSupported ? folderButtons(folderOnly, true) : <NeedsChromium />}
            </div>
          )}

          {mode === "folder-github" &&
            (!GIT_PROXY ? (
              <p className="text-coral">
                This site has no sync proxy set up yet (proxy/README.md in game-tools).
              </p>
            ) : (
              <div className="space-y-4">
                <Step n={1} done={connected}>
                  {accountStep}
                </Step>
                <Step n={2} done={!!picked} dim={!hasAccount}>
                  {picked ? (
                    <span className="text-bone">
                      Folder <b className="font-semibold text-paper">{picked.name}</b>
                      <button onClick={() => setPicked(null)} className={cn(link, "ml-3 text-sm")}>
                        Change
                      </button>
                    </span>
                  ) : (
                    <>
                      <span
                        className={cn(
                          "flex flex-wrap items-center gap-3",
                          !hasAccount && "pointer-events-none",
                        )}
                      >
                        {folderButtons(syncedFolder, true)}
                      </span>
                      <button onClick={() => setHelp((h) => !h)} className={cn(link, "text-sm")}>
                        No clone yet?
                      </button>
                      {help && (
                        <p className="basis-full text-sm text-taupe">
                          GitHub Desktop: File → Clone repository → {REPO.owner}/{REPO.repo}. Then
                          pick that folder.
                        </p>
                      )}
                    </>
                  )}
                </Step>
                <div className="flex justify-end">
                  <Button
                    variant="primary"
                    onClick={startSynced}
                    disabled={busy || !picked || !hasAccount}
                  >
                    {busy ? "Checking…" : "Open my story"}
                  </Button>
                </div>
              </div>
            ))}

          {mode === "github" && (
            <div className="space-y-4">
              <Step n={1} done={connected}>
                {accountStep}
              </Step>
              <div className="flex justify-end">
                <Button variant="primary" onClick={startGitHub} disabled={busy || !hasAccount}>
                  {busy ? "Connecting…" : "Open my story"}
                </Button>
              </div>
            </div>
          )}

          {err && <p className="mt-3 text-sm text-coral">{err}</p>}
        </div>
      </div>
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
