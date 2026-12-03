import { getConfig } from "./githubApi";
import { keyedFile } from "./keyedFile";
import { recentErrors } from "./errorLog";
import { getLocation, TOOLS_DIR } from "./workspace";

/** Bug reports and feature ideas, filed from the top bar for the tools' developer: `.game-tools/feedback.json`,
 *  `{ version: 1, reports: { id: Report } }`. Ids start with the time, so the file lists them oldest first. Done ones
 *  are deleted in the file by hand. */
export type ReportKind = "bug" | "idea";
export type Report = {
  kind: ReportKind;
  text: string;
  /** ISO time it was filed */
  at: string;
  /** GitHub login of whoever filed it (none: not signed in) */
  by?: string;
  /** the last errors the page ran into before a bug was filed */
  errors?: string[];
  /** GitHub login → +1 (want it) or -1 (don't) */
  votes?: Record<string, 1 | -1>;
};

export const FEEDBACK_PATH = `${TOOLS_DIR}/feedback.json`;

export const useFeedback = keyedFile<Report>(FEEDBACK_PATH, "reports", (r) => ({
  ...r,
  text: r.text.trim(),
}));

/** The GitHub account working here, when the tools save to GitHub (null otherwise: no name, no votes). */
export async function signedInLogin(): Promise<string | null> {
  const loc = await getLocation().catch(() => null);
  if (loc?.mode !== "github" && loc?.mode !== "folder-github") return null;
  return (await getConfig().catch(() => null))?.login || null;
}

const newId = () =>
  `${new Date().toISOString().replaceAll(/\D/g, "").slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`;

export async function fileReport(kind: ReportKind, text: string) {
  const by = await signedInLogin();
  const errors = kind === "bug" ? recentErrors() : [];
  await useFeedback.getState().save(newId(), {
    kind,
    text,
    at: new Date().toISOString(),
    ...(by && { by }),
    ...(errors.length > 0 && { errors }),
  });
}

/** Set `login`'s vote on a report; the same vote again takes it back. */
export const vote = (id: string, login: string, v: 1 | -1) =>
  useFeedback.getState().save(id, (r) => {
    if (!r) return null;
    const votes = { ...r.votes };
    if (votes[login] === v) delete votes[login];
    else votes[login] = v;
    return { ...r, votes };
  });

export const score = (r: Report) => Object.values(r.votes ?? {}).reduce<number>((a, b) => a + b, 0);
