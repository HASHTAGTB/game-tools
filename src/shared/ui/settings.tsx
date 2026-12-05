import { Settings as SettingsIcon } from "lucide-react";
import { useState } from "react";
import { IconButton } from "@game-tools/ui/icon-button";
import { Popover, PopoverTitle } from "@game-tools/ui/popover";
import { Segmented } from "@game-tools/ui/segmented";
import { setSetting, useSettings, useSettingsOwner } from "../lib/settings";

/** The settings popup in the top bar: how the tools behave for whoever is working here (`lib/settings.ts`). */
export function SettingsButton() {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="w-96"
      trigger={<IconButton icon={SettingsIcon} size="sm" label="Settings" tooltipSide="bottom" />}
    >
      {open && <SettingsPanel />}
    </Popover>
  );
}

function SettingsPanel() {
  const s = useSettings();
  const login = useSettingsOwner();
  return (
    <>
      <PopoverTitle>Settings</PopoverTitle>
      <div className="flex flex-col gap-1.5">
        <span className="font-sans text-sm font-semibold text-paper">Missing sprites</span>
        <Segmented
          label="Missing sprites"
          value={s.missingSprites}
          onChange={(v) => void setSetting("missingSprites", v)}
          options={[
            { value: "placeholder", label: "Placeholder" },
            { value: "fallback", label: "Fallback sprite" },
          ]}
        />
        <p className="font-talk text-xs leading-snug text-bone">
          {s.missingSprites === "placeholder"
            ? "A look with no image shows as a tinted figure with the name."
            : "A look with no image shows the same outfit with a neutral face or the plain pose, else the character's fallback sprite (set in the show card, under Adjust face box)."}
        </p>
      </div>
      <p className="mt-4 font-talk text-[11px] text-taupe">
        {login ? `Saved for ${login}.` : "Saved for this folder (not signed in to GitHub)."}
      </p>
    </>
  );
}
