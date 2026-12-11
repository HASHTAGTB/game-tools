import "./boxes.css";

/** How long the card is up at least when a page opens (its crawl is done by then), in ms. */
export const CARD_MIN = 750;
/** How long the card takes to go (see .bx-title.bx-out), in ms. */
export const CARD_OUT = 320;

/** A page's opening title card (a scene, a thread read as a page): a small line on top, the title crawling in letter
 *  by letter, a rule and a line under it. It only fades and moves (opacity, transform), which the browser keeps playing
 *  while the page behind it is built, so it has to be on screen before the build starts. */
export function TitleCard({
  top,
  title,
  line,
  out,
}: {
  top: string;
  title: string;
  line: string;
  out: boolean;
}) {
  // oxlint-disable-next-line typescript/no-misused-spread -- code points are what the title animates
  const letters = [...title];
  const step = Math.min(26, 360 / Math.max(1, letters.length));
  return (
    <div className={out ? "bx-title bx-out" : "bx-title"} aria-hidden>
      {top && <div className="bx-title-ch">{top}</div>}
      <h2>
        {letters.map((c, i) => (
          <span key={i} style={{ animationDelay: `${60 + Math.round(i * step)}ms` }}>
            {c}
          </span>
        ))}
      </h2>
      <div className="bx-title-rule" />
      {line && <p>{line}</p>}
    </div>
  );
}
