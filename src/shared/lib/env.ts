/** "1" in the GitHub Pages build: no local server, so file access goes through the browser. */
export const STATIC = import.meta.env.VITE_STATIC === "1";

/** File System Access API (pick a folder, read and write files in it). Chromium browsers only. */
export const folderSupported = typeof window !== "undefined" && "showDirectoryPicker" in window;

/** The proxy git and Git LFS go through from the browser (github.com doesn't answer web pages itself): the Cloudflare
 *  Worker in proxy/ (its URL comes in as VITE_GIT_PROXY when the Pages site is built), or on this machine the same
 *  proxy inside the Vite server (`pnpm dev` / `pnpm start`). Empty: the folder can't be synced with GitHub. */
export const GIT_PROXY: string =
  import.meta.env.VITE_GIT_PROXY ||
  (typeof location !== "undefined" && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
    ? `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/git-proxy`
    : "");
