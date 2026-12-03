import { REPO } from "../githubApi";
import type { DirHandle } from "../workspace";

/** For the synced folder: the picked folder must be a git clone of REPO (any remote URL form: https or ssh). Throws
 *  saying what's wrong otherwise. Here, not in sync.ts, so the login screen can check without loading git. */
export async function checkClone(d: DirHandle) {
  const git = await d.getDirectoryHandle(".git").catch(() => null);
  if (!git)
    throw new Error(
      `“${d.name}” isn't a git clone (it has no .git folder). Pick the folder you cloned ${REPO.owner}/${REPO.repo} into, or use it without GitHub.`,
    );
  const config = await (
    await git.getFileHandle("config").catch(() => null)
  )
    ?.getFile()
    .then((f) => f.text());
  const repo = new RegExp(`github\\.com[:/]${REPO.owner}/${REPO.repo}(\\.git)?\\s*$`, "im");
  if (!config || !repo.test(config))
    throw new Error(`“${d.name}” is a git clone, but not of ${REPO.owner}/${REPO.repo}.`);
}
