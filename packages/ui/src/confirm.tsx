import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { cn } from "./cn";
import { Button } from "./button";
import { Rule } from "./heading";
import { bloomCls } from "./motion";
import { Popover, popoverCls } from "./popover";

/** Small "are you sure?" popover (window.confirm is unreliable inside webviews). */
export function Confirm({
  children,
  message,
  onConfirm,
  label = "Delete",
}: {
  children: ReactElement;
  message: string;
  onConfirm: () => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen} trigger={children} align="end" className="w-72">
      <p className="mb-3 text-bone">{message}</p>
      <div className="flex justify-end gap-3">
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button
          size="sm"
          variant="destructive"
          onClick={() => {
            setOpen(false);
            onConfirm();
          }}
        >
          {label}
        </Button>
      </div>
    </Popover>
  );
}

/** "Are you sure?" inside a popup that's already open: the first click arms it (showing `sure`), the second does it.
 *  It disarms itself after 3 s. */
export function ArmButton({
  children,
  sure,
  disabled,
  onConfirm,
}: {
  children: ReactNode;
  sure: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Button
      size="sm"
      variant="danger"
      disabled={disabled}
      className={cn(armed && "text-coral")}
      onClick={() => (armed ? onConfirm() : setArmed(true))}
    >
      {armed ? sure : children}
    </Button>
  );
}

/** What a ConfirmDialog asks: the question, what happens, and the deed. */
export type Ask = { title: string; message: ReactNode; label?: string; run: () => void };

/** "Are you sure?" as a dialog in the middle of the page, for actions started where a popover can't stay (a
 *  right-click menu, a row's hover button): open while `ask` is set. It keeps showing the last question while it
 *  closes. */
export function ConfirmDialog({ ask, onClose }: { ask: Ask | null; onClose: () => void }) {
  const last = useRef(ask);
  if (ask) last.current = ask;
  const a = last.current;
  return (
    <AlertDialog.Root
      open={!!ask}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-black/40 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <AlertDialog.Popup
          className={cn(
            popoverCls,
            "fixed left-1/2 top-1/3 z-50 w-96 -translate-x-1/2",
            bloomCls,
            "origin-center",
          )}
        >
          <div className="mb-3">
            <AlertDialog.Title className="font-sans text-lg text-paper">
              {a?.title}
            </AlertDialog.Title>
            <Rule color="var(--color-coral)" short />
          </div>
          <AlertDialog.Description className="mb-4 text-sm text-bone">
            {a?.message}
          </AlertDialog.Description>
          <div className="flex justify-end gap-3">
            <AlertDialog.Close
              render={
                <Button size="sm" variant="ghost">
                  Cancel
                </Button>
              }
            />
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                a?.run();
                onClose();
              }}
            >
              {a?.label ?? "Delete"}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

/** A ConfirmDialog with its state, for a list whose rows ask before deleting: `ask(question)` opens it; draw `dialog`
 *  next to the list. */
export function useAskDialog() {
  const [asking, setAsking] = useState<Ask | null>(null);
  return {
    ask: setAsking as (a: Ask) => void,
    dialog: <ConfirmDialog ask={asking} onClose={() => setAsking(null)} />,
  };
}
