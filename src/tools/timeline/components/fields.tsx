import type { ReactNode } from "react";
import { Chip } from "@game-tools/ui/chip";
import { Field, TextInput } from "@game-tools/ui/field";
import { visible } from "../lib/colors";

type ChipOption = { id: string; name: string; color: string };

/** Pick any number of characters or threads. Picked ones are filled with their color. */
export function ChipPicker({
  options,
  value,
  onChange,
  empty,
}: {
  options: ChipOption[];
  value: string[];
  onChange: (v: string[]) => void;
  empty?: ReactNode;
}) {
  if (!options.length) return <p className="font-talk text-sm text-taupe">{empty}</p>;
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <Chip
            key={o.id}
            color={visible(o.color)}
            pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== o.id) : [...value, o.id])}
          >
            {o.name}
          </Chip>
        );
      })}
    </div>
  );
}

/** Other names for a character, thread or entry, comma-separated: [[links]] in notes find it by these too. */
export function AliasField({
  value,
  onChange,
  example,
}: {
  value: string[] | undefined;
  onChange: (aliases: string[] | undefined) => void;
  /** Shown while it's empty ("Rin Takeda"). */
  example: string;
}) {
  return (
    <Field
      label="Also called"
      hint="Other names [[links]] in notes use. Separate them with commas."
    >
      <TextInput
        value={(value ?? []).join(", ")}
        placeholder={example}
        onChange={(v) => {
          const names = v
            .split(",")
            .map((n) => n.trim())
            .filter(Boolean);
          onChange(names.length ? names : undefined);
        }}
      />
    </Field>
  );
}
