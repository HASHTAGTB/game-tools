import { UNKNOWN_COLOR } from "./colors";
import { useGame } from "./game";
import { normalizeRoster, ROSTER_PATH, withGame } from "./roster";
import { readJson } from "./workspace";

/** The four of us, by the names git knows us by (lower case), and the character each one writes: an author's badge
 *  takes that character's colour, as every tool shows it. */
const WRITES: Record<string, string> = {
  hashtagtb: "rin",
  agentthefirst: "timo",
  prototipe: "takaya",
  prototyp24: "takaya", // PROTOTiPE's other git name
  mrkarmatv: "kaishi",
};

/** Author name → badge colour (grey for anyone else), from the roster and the game as they are now. */
export async function authorColors(): Promise<(author: string) => string> {
  await useGame.getState().fresh();
  const file = normalizeRoster(
    await readJson<Parameters<typeof normalizeRoster>[0]>(ROSTER_PATH).catch(() => null),
  );
  const roster = withGame(file.characters, useGame.getState().manifest?.characters);
  const colorOf = new Map(roster.map((c) => [c.id, c.color]));
  return (author) => colorOf.get(WRITES[author.toLowerCase()] ?? "") ?? UNKNOWN_COLOR;
}
