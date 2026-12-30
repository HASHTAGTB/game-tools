import { Settings as SettingsIcon } from "lucide-react";
import { useState } from "react";
import { IconButton } from "@game-tools/ui/icon-button";
import { Popover, PopoverTitle } from "@game-tools/ui/popover";
import { Segmented } from "@game-tools/ui/segmented";
import { CACHE_CHOICES, KEEP_CHOICES, usePlaySettings } from "../lib/playSettings";
import { setSetting, useSettings, useSettingsOwner } from "../lib/settings";
import { SearchSettings } from "./search-settings";

/** The settings popup in the top bar: how the tools behave for whoever is working here (`lib/settings.ts`). `play`: the
 *  game can be played here. */
export function SettingsButton({ play }: { play: boolean }) {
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
      {open && <SettingsPanel tab={tab} setTab={setTab} play={play} />}
    </Popover>
  );
}

type Tab = "scenes" | "search" | "play";
const TABS = { scenes: SceneSettings, search: SearchSettings, play: PlaySettings };

function SettingsPanel(props: { tab: Tab; setTab: (t: Tab) => void; play: boolean }) {
  const { tab, setTab, play } = props;
  const Content = TABS[tab];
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
          ...(play ? [{ value: "play" as const, label: "Play" }] : []),
        ]}
      />
      <div className="mt-4">
        <Content />
      </div>
      <p className="mt-4 font-talk text-[11px] text-taupe">
        {tab === "play"
          ? "Saved for this computer (in this browser)."
          : login
            ? `Saved for ${login}.`
            : "Saved for this folder (not signed in to GitHub)."}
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

function PlaySettings() {
  const { keep, cache } = usePlaySettings();
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-start gap-1.5">
        <span className="font-sans text-sm font-semibold text-paper">Keep a closed game</span>
        <Segmented
          label="Keep a closed game"
          value={String(keep)}
          onChange={(v) => usePlaySettings.setState({ keep: v === "null" ? null : Number(v) })}
          options={KEEP_CHOICES.map((k) => ({
            value: String(k),
            label: k === null ? "No limit" : `${k} min`,
          }))}
        />
        <p className="font-talk text-xs leading-snug text-bone">
          While it's kept, Play opens right away. It takes about 500 MB of memory.
        </p>
      </div>
      <div className="flex flex-col items-start gap-1.5">
        <span className="font-sans text-sm font-semibold text-paper">Image cache</span>
        <Segmented
          label="Image cache"
          value={String(cache)}
          onChange={(v) => usePlaySettings.setState({ cache: Number(v) })}
          options={CACHE_CHOICES.map((c) => ({
            value: String(c),
            label: c < 1024 ? `${c} MB` : `${c / 1024} GB`,
          }))}
        />
        <p className="font-talk text-xs leading-snug text-bone">
          How much graphics memory the game's images may fill. Applies the next time you press Play.
        </p>
      </div>
    </div>
  );
}
