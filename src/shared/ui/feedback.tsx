import { Bug, Lightbulb, MessageSquareWarning, ThumbsDown, ThumbsUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  fileReport,
  FEEDBACK_PATH,
  score,
  signedInLogin,
  useFeedback,
  vote,
  type Report,
  type ReportKind,
} from "@/shared/lib/feedback";
import { cn } from "@game-tools/ui/cn";
import { Button } from "@game-tools/ui/button";
import { textareaCls } from "@game-tools/ui/field";
import { IconButton } from "@game-tools/ui/icon-button";
import { Popover, PopoverTitle } from "@game-tools/ui/popover";
import { Segmented } from "@game-tools/ui/segmented";

const KINDS = [
  {
    value: "bug" as const,
    label: (
      <>
        <Bug className="h-3.5 w-3.5" /> Bug
      </>
    ),
  },
  {
    value: "idea" as const,
    label: (
      <>
        <Lightbulb className="h-3.5 w-3.5" /> Idea
      </>
    ),
  },
];

const PLACEHOLDER: Record<ReportKind, string> = {
  bug: "What happened, and what did you expect? Where (tool, scene, chapter)?",
  idea: "What would you like the tools to do?",
};

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });

/** The top bar's report button, next to Shortcuts: file a bug or an idea into .game-tools/feedback.json, and see and
 *  vote on what's filed (votes need a GitHub sign-in, so they have a name). */
export function FeedbackButton() {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="w-[28rem]"
      trigger={
        <IconButton
          icon={MessageSquareWarning}
          size="sm"
          label="Report a bug or idea"
          tooltipSide="bottom"
        />
      }
    >
      {open && <FeedbackPanel />}
    </Popover>
  );
}

function FeedbackPanel() {
  const [kind, setKind] = useState<ReportKind>("bug");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const items = useFeedback((s) => s.items);

  useEffect(() => {
    // fresh each time it opens: others' reports and votes may have come in with a pull
    void useFeedback.getState().load();
    void signedInLogin().then(setLogin);
  }, []);

  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await fileReport(kind, text);
      setText("");
      setNote(kind === "bug" ? "Bug filed. Thanks!" : "Idea filed. Thanks!");
    } catch (e) {
      setNote(`Couldn't save: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const list = useMemo(
    () =>
      Object.entries(items).sort(([a, ra], [b, rb]) => score(rb) - score(ra) || b.localeCompare(a)),
    [items],
  );

  return (
    <>
      <PopoverTitle>Report a bug or idea</PopoverTitle>
      <Segmented value={kind} options={KINDS} onChange={setKind} label="Kind" className="mb-2" />
      <textarea
        autoFocus
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setNote(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void send();
          }
        }}
        placeholder={PLACEHOLDER[kind]}
        className={cn(textareaCls, "field-sizing-content min-h-20 max-h-60 w-full py-2")}
      />
      <div className="mt-2 flex items-center gap-2">
        <p className="flex-1 font-talk text-xs text-taupe">
          {note ??
            (login
              ? `Filed as ${login}${kind === "bug" ? ", with recent errors" : ""}.`
              : `Saved to ${FEEDBACK_PATH}.`)}
        </p>
        <Button
          variant="primary"
          size="sm"
          disabled={!text.trim() || busy}
          onClick={() => void send()}
          title="Ctrl+Enter"
        >
          Send
        </Button>
      </div>

      {list.length > 0 && (
        <div className="mt-4 border-t border-ink-line pt-3">
          <p className="mb-2 font-sans text-sm text-bone">
            Filed so far <span className="text-taupe">({list.length})</span>
            {!login && (
              <span className="ml-2 font-talk text-xs text-taupe">Sign in with GitHub to vote</span>
            )}
          </p>
          <ul className="-mx-2 max-h-72 overflow-y-auto">
            {list.map(([id, r]) => (
              <ReportRow key={id} id={id} r={r} login={login} />
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function ReportRow({ id, r, login }: { id: string; r: Report; login: string | null }) {
  const mine = login ? r.votes?.[login] : undefined;
  const ups = Object.values(r.votes ?? {}).filter((v) => v > 0).length;
  const downs = Object.values(r.votes ?? {}).filter((v) => v < 0).length;
  const Kind = r.kind === "bug" ? Bug : Lightbulb;
  return (
    <li className="group flex gap-2 rounded-md px-2 py-1.5 hover:bg-paper/8">
      <Kind
        className={cn(
          "mt-0.5 h-3.5 w-3.5 shrink-0",
          r.kind === "bug" ? "text-coral" : "text-caramel",
        )}
        aria-label={r.kind === "bug" ? "Bug" : "Idea"}
      />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-3 whitespace-pre-line font-talk text-sm leading-snug text-paper">
          {r.text}
        </p>
        <p className="font-talk text-xs text-taupe">
          {r.by ?? "someone"} · {day(r.at)}
        </p>
      </div>
      <div className="flex shrink-0 items-start gap-0.5">
        <VoteButton
          up
          count={ups}
          on={mine === 1}
          disabled={!login}
          onClick={() => login && void vote(id, login, 1)}
        />
        <VoteButton
          count={downs}
          on={mine === -1}
          disabled={!login}
          onClick={() => login && void vote(id, login, -1)}
        />
      </div>
    </li>
  );
}

function VoteButton({
  up,
  count,
  on,
  disabled,
  onClick,
}: {
  up?: boolean;
  count: number;
  on: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const Icon = up ? ThumbsUp : ThumbsDown;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={up ? "Want this" : "Don't want this"}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-md px-1.5 font-talk text-xs transition-[color,background-color,opacity,scale] active:scale-90 disabled:cursor-default",
        on
          ? "bg-caramel/20 text-paper"
          : "text-taupe enabled:hover:bg-ink-2 enabled:hover:text-paper",
        // nobody voted this way and you can't (or didn't): only on hover, so the list stays calm
        !on && count === 0 && "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
      )}
    >
      <Icon className="h-3 w-3" />
      {count > 0 && count}
    </button>
  );
}
