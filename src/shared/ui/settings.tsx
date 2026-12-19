import { Settings as SettingsIcon } from "lucide-react";
import { useState } from "react";
import { IconButton } from "@game-tools/ui/icon-button";
import { Popover, PopoverTitle } from "@game-tools/ui/popover";
import { Segmented } from "@game-tools/ui/segmented";
import { setSetting, useSettings, useSettingsOwner } from "../lib/settings";
import { SearchSettings } from "./search-settings";

/** The settings popup in the top bar: how the tools behave for whoever is working here (`lib/settings.ts`). */
export function SettingsButton() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("scenes");
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      // the Search tab's two columns (sources, filters) need the room
      className={tab === "search" ? "w-[min(44rem,calc(100vw-2rem))]" : "w-96"}
      trigger={<IconButton icon={SettingsIcon} size="sm" label="Settings" tooltipSide="bottom" />}
    >
      {open && <SettingsPanel tab={tab} setTab={setTab} />}
    </Popover>
  );
}

type Tab = "scenes" | "search";

function SettingsPanel({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const login = useSettingsOwner();
  return (
    <>
      <PopoverTitle>Settings</PopoverTitle>
      <Segmented
        label="Settings for"
        value={tab}
        onChange={setTab}
        options={[
          { value: "scenes", label: "Scenes" },
          { value: "search", label: "Search" },
        ]}
      />
      <div className="mt-4">{tab === "scenes" ? <SceneSettings /> : <SearchSettings />}</div>
      <p className="mt-4 font-talk text-[11px] text-taupe">
        {login ? `Saved for ${login}.` : "Saved for this folder (not signed in to GitHub)."}
      </p>
    </>
  );
}

function SceneSettings() {
  const s = useSettings();
  return (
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
  );
}
