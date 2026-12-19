import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import type { Character } from "../lib/types";
import { exportCharacter, readImport } from "../lib/store";
import { castLook } from "../lib/cast";
import { usePromptBuilder } from "../state";
import { useGame } from "@/shared/lib/game";
import { undoNote } from "@/shared/lib/modes";
import { usePick } from "@/shared/lib/usePick";
import type { ItemActs } from "@/shared/ui/item-actions";
import { MenuList, MenuRow, MenuSection, useMenuList } from "@/shared/ui/menu-list";
import { IconButton } from "@game-tools/ui/icon-button";

/** The characters, laid out like the game's main menu (shared/ui/menu-list.tsx): a thin vertical rule with text links
 *  beside it. New and import are in the list's title; a character's own actions (rename, duplicate, export, delete)
 *  are on its row while hovered, and what those don't offer (duplicate) in its right-click menu, as in every tool's
 *  lists. */
export function Sidebar() {
  const { importChars, setError } = usePick(usePromptBuilder, "importChars", "setError");
  const fileInput = useRef<HTMLInputElement>(null);
  const importFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    try {
      importChars(await readImport(files));
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };
  return (
    <>
      <MenuList name="prompt-builder">
        <Characters onImport={() => fileInput.current?.click()} />
      </MenuList>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        multiple
        hidden
        onChange={(e) => importFiles(e.target.files)}
      />
    </>
  );
}

function Characters({ onImport }: { onImport: () => void }) {
  const { chars, loaded, curId, loc, select, create, rename, remove } = usePick(
    usePromptBuilder,
    "chars",
    "loaded",
    "curId",
    "loc",
    "select",
    "create",
    "rename",
    "remove",
  );
  const manifest = useGame((s) => s.manifest);
  const { ask } = useMenuList();
  const [renaming, setRenaming] = useState<string | null>(null);
  const actsOf = (c: Character): ItemActs => ({
    rename: { label: "Rename", run: () => setRenaming(c.id) },
    duplicate: { label: "Duplicate", run: () => create(`${c.name} copy`, c) },
    download: { label: `Export as ${c.id}.json`, run: () => exportCharacter(c) },
    remove: {
      label: "Delete",
      run: () =>
        ask({
          title: `Delete "${c.name}"?`,
          message: `The character and all their presets. ${undoNote(loc)}`,
          run: () => remove(c.id),
        }),
    },
  });
  return (
    <MenuSection
      title="Characters"
      foldKey="characters"
      reset={loaded}
      add={{ label: "New character", disabled: !loaded, onAdd: (n) => create(n) }}
      actions={
        <IconButton
          icon={Upload}
          size="sm"
          tooltipSide="right"
          label="Import characters (<id>.json files)"
          disabled={!loaded}
          onClick={onImport}
        />
      }
    >
      {chars.map((c) => (
        // One shared layoutId: the bar slides to the selected character and takes on their color.
        <MenuRow
          key={c.id}
          label={c.name || c.id}
          active={c.id === curId}
          color={castLook(c.name, manifest).color}
          layoutId="char-marker"
          onClick={() => select(c.id)}
          rename={
            renaming === c.id
              ? {
                  value: c.name,
                  label: "Character name",
                  onCommit: (v) => {
                    if (v.trim() && v !== c.name) rename(c.id, v.trim());
                    setRenaming(null);
                  },
                  onCancel: () => setRenaming(null),
                }
              : null
          }
          acts={actsOf(c)}
        />
      ))}
    </MenuSection>
  );
}
