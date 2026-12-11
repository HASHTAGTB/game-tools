import { useState } from "react";
import { useSaveStatus } from "@/shared/lib/saveEngine";
import { errorMessage, plural } from "@/shared/lib/utils";
import { Button } from "@game-tools/ui/button";
import { ArmButton } from "@game-tools/ui/confirm";
import { fieldCls } from "@game-tools/ui/field";
import { closeDiff, type DiffSession } from "./store";

/** Under the file list: the commit message, Save, and Discard all (GitHub Desktop's corner). Saving accepts the picks
 *  first, then closes the view; the sidebar shows how it goes. */
export function CommitBox({
  save,
  accept,
}: {
  save: NonNullable<DiffSession["save"]>;
  accept: () => Promise<void>;
}) {
  const { paths, unpushed } = useSaveStatus();
  const [message, setMessage] = useState(save.message);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const can = paths.length > 0 || unpushed;
  const run = async () => {
    if (!can || busy) return;
    setBusy(true);
    setErr("");
    try {
      await accept();
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
      return;
    }
    closeDiff();
    save.run(message);
  };
  return (
    <form
      id="diff-commit"
      className="flex flex-col gap-2 border-t border-ink-line/60 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run();
      }}
    >
      <label className="font-sans text-xs text-taupe" htmlFor="diff-message">
        {paths.length ? `Save ${plural(paths.length, "changed file")} as` : "Nothing to save"}
      </label>
      <input
        id="diff-message"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        disabled={!can}
        className={fieldCls}
      />
      {err && <p className="font-talk text-xs text-coral">{err}</p>}
      {save.behind && (
        <p className="font-talk text-xs text-taupe">
          Friends saved new changes too: they're mixed in when you save.
        </p>
      )}
      <Button type="submit" variant="primary" disabled={!can || busy} className="justify-between">
        Save
        <kbd className="font-talk text-xs text-ink-3">Ctrl+S</kbd>
      </Button>
      {paths.length > 0 && (
        <ArmButton
          sure="Really discard all?"
          disabled={busy}
          onConfirm={async () => {
            setBusy(true);
            setErr("");
            try {
              await save.discardAll();
            } catch (e) {
              setErr(errorMessage(e));
              return;
            } finally {
              setBusy(false);
            }
            closeDiff();
          }}
        >
          Discard all
        </ArmButton>
      )}
    </form>
  );
}
