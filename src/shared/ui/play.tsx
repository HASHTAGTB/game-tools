import { Play, RotateCcw, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import frameHtml from "@/shared/play/frame.html?raw";
import { canPlay, closePlay, heard, menuPicture, openPlay, usePlay } from "@/shared/lib/play";
import type { Location } from "@/shared/lib/workspace";
import { cn } from "@game-tools/ui/cn";
import { flyOutOf } from "@game-tools/ui/flair";
import { IconButton } from "@game-tools/ui/icon-button";
import { Toasts } from "@game-tools/ui/toasts";

/** The ▷ the view was opened with: it flies out of it and back into it. */
let opener: HTMLElement | null = null;

/** The top bar's Play button, in every tool: the real game, from the place the tool offers (a scene's line), else from
 *  its main menu. Only there when the game is on this computer. */
export function PlayButton({ loc }: { loc: Location | null }) {
  const label = usePlay((s) => s.offer?.label);
  if (!canPlay(loc)) return null;
  return (
    <IconButton
      icon={Play}
      size="sm"
      tooltipSide="bottom"
      label={label ?? "Play the game"}
      onPointerEnter={() => void menuPicture()}
      onClick={(e) => {
        opener = e.currentTarget;
        void openPlay();
      }}
    />
  );
}

/** The game's screen in the window: as big as it fits, 16:9. */
const SCREEN = "aspect-video w-[min(100vw,100vh*16/9)]";

/** The game over the whole window. Mounted once, in main.tsx, so it stays when the tool changes. What flies out of ▷ and
 *  back is only a picture (`Cover`, `Last`); the game appears under it once it has landed. The browser waits for a
 *  frame that appears, or changes size, in something that moves, and that would be seen. For the same reason the
 *  game's frame is never hidden, only see-through: closed, the game in it is kept for a while (lib/play.ts). */
export function PlayView() {
  const { open, start, loaded, game, phase, last, unsaved } = usePlay();
  const frame = useRef<HTMLIFrameElement>(null);
  const shown = phase === "playing";
  const { there, landed, view, dim } = useFlight(open);

  useEffect(() => {
    const on = (e: MessageEvent) => {
      const source = frame.current?.contentWindow;
      if (source && e.source === source && e.data?.play) heard(source, e.data);
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, []);

  // the keys go to the game; before it's there (and after it failed) Esc is the app's
  useEffect(() => {
    if (!open) return;
    (document.activeElement as HTMLElement | null)?.blur();
    if (shown) frame.current?.focus();
    const on = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") void closePlay();
    };
    addEventListener("keydown", on, true);
    return () => removeEventListener("keydown", on, true);
  }, [open, shown]);

  return (
    <>
      <div role="dialog" aria-label="Play" inert={!open} className="group/play">
        {/* also keeps clicks from the tool while the view is on its way */}
        <div
          ref={dim}
          className={cn("fixed inset-0 z-50 bg-ink opacity-0", !there && "invisible")}
        />
        <div
          className={cn(
            "fixed inset-0 z-50 grid place-items-center bg-ink",
            !landed && "pointer-events-none opacity-0",
          )}
        >
          {loaded && (
            <iframe
              key={game}
              ref={frame}
              srcDoc={frameHtml}
              title="The game"
              sandbox="allow-scripts"
              allow="autoplay *"
              className={SCREEN}
            />
          )}
        </div>
        <div
          ref={view}
          className={cn(
            "pointer-events-none fixed inset-0 z-50 will-change-transform",
            !there && "invisible",
          )}
        >
          {there && !last && <Cover key={start} gone={shown && landed} />}
          {there && last && <Last picture={last} />}
        </div>
        {there && (
          <span className="fixed top-3 right-3 z-50 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/play:opacity-100">
            <IconButton
              icon={RotateCcw}
              tooltipSide="bottom"
              label="Start again from the same place"
              onClick={() => void openPlay()}
            />
            <IconButton
              icon={X}
              tooltipSide="bottom"
              label="Close (Esc)"
              onClick={() => void closePlay()}
            />
          </span>
        )}
      </div>
      {/* not part of the view: it may only turn out once that's closed */}
      <Toasts
        className="fixed top-16 z-50"
        items={
          unsaved
            ? [
                {
                  id: "unsaved",
                  kind: "error",
                  text: `The game's last save isn't in the story folder yet, it's tried again with the next one. (${unsaved})`,
                  onDismiss: () => usePlay.setState({ unsaved: null }),
                },
              ]
            : []
        }
      />
    </>
  );
}

/** Flies the view out of ▷ and back into it. `there`: it's to be seen, also on its way back; `landed`: it fills the
 *  window. */
function useFlight(open: boolean) {
  const [there, setThere] = useState(open);
  const [landed, setLanded] = useState(false);
  const view = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  if (open && !there) setThere(true);
  if (!open && landed) setLanded(false);
  useLayoutEffect(() => {
    if (!there) return;
    let current = true;
    const from = opener?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, innerHeight / 2);
    void flyOutOf(view.current!, dim.current!, from, !open).then(() => {
      if (!current) return;
      if (open) setLanded(true);
      else setThere(false);
    });
    return () => {
      current = false;
    };
  }, [open, there]);
  return { there, landed, view, dim };
}

/** The game's last picture, which the view closes with. */
function Last({ picture }: { picture: ImageBitmap }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !picture.width) return; // (it's empty once it's drawn)
    el.width = picture.width;
    el.height = picture.height;
    el.getContext("bitmaprenderer")?.transferFromImageBitmap(picture);
  }, [picture]);
  return (
    <div className="absolute inset-0 grid place-items-center bg-ink">
      <canvas ref={canvas} className={SCREEN} />
    </div>
  );
}

/** What's over the game until it's there: the picture it will start with, a little dark, and what takes the time once
 *  that's more than a moment; or what went wrong. */
function Cover({ gone }: { gone: boolean }) {
  const { phase, message, still, menu } = usePlay();
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-0 grid place-items-center bg-ink",
        // back at once when it starts again, away softly
        gone && "opacity-0 transition-opacity duration-200 motion-reduce:transition-none",
      )}
    >
      {phase === "error" ? (
        <p
          role="alert"
          className="pointer-events-auto max-h-[80vh] max-w-3xl select-text overflow-auto whitespace-pre-wrap px-8 font-talk text-base text-coral"
        >
          {message}
        </p>
      ) : (
        <Waiting picture={still ?? (menu && <img src={menu} alt="" className="h-full w-full" />)}>
          {message}
        </Waiting>
      )}
    </div>
  );
}

const Waiting = ({ picture, children }: { picture: ReactNode; children: string }) => (
  <div className={cn("relative overflow-hidden", SCREEN)}>
    {picture}
    <div className="absolute inset-0 z-10 bg-ink/40" />
    <div className="absolute inset-x-0 bottom-0 z-10 h-[3px] overflow-hidden bg-bone/20">
      <div className="play-run h-full w-1/3 bg-bone" />
    </div>
    <p
      role="status"
      className="absolute left-4 top-4 z-10 rounded-md bg-ink/85 px-3 py-1 font-talk text-base text-bone transition-opacity delay-1500 duration-200 starting:opacity-0"
    >
      {children}
    </p>
  </div>
);
