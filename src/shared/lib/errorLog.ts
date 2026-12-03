/** The last few errors this page ran into (uncaught errors, rejected promises, console.error), so a bug report can carry
 *  them. Kept in memory only: a reload starts empty. */

const KEEP = 5;
const MAX_LEN = 600;
const log: string[] = [];

const describe = (x: unknown): string =>
  x instanceof Error
    ? `${x.name}: ${x.message}${x.stack ? `\n${x.stack.split("\n").slice(1, 4).join("\n")}` : ""}`
    : typeof x === "string"
      ? x
      : (() => {
          try {
            return JSON.stringify(x);
          } catch {
            return String(x);
          }
        })();

function add(parts: unknown[]) {
  const time = new Date().toTimeString().slice(0, 8);
  const text = parts.map(describe).join(" ").slice(0, MAX_LEN);
  if (log.at(-1)?.endsWith(text)) return;
  log.push(`${time} ${text}`);
  if (log.length > KEEP) log.shift();
}

/** The errors so far, oldest first. */
export const recentErrors = () => [...log];

let installed = false;
/** Start listening (once, at startup). */
export function installErrorLog() {
  if (installed) return;
  installed = true;
  window.addEventListener("error", (e) => add([e.error ?? e.message]));
  window.addEventListener("unhandledrejection", (e) => add(["Unhandled:", e.reason]));
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    add(args);
    original(...args);
  };
}
