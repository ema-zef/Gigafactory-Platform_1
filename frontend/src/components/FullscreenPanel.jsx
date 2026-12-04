import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./FullscreenPanel.css";

export default function FullscreenPanel({ title, children, showTitle = true }) {
  const [expanded, setExpanded] = useState(false);
  const headingId = useId();
  const panel = useRef(null);
  const opener = useRef(null);
  useEffect(() => {
    if (!expanded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const background = [...document.body.children].filter(element => element !== panel.current);
    const previousInert = background.map(element => element.inert);
    background.forEach(element => { element.inert = true; });
    panel.current?.querySelector("button")?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      background.forEach((element, index) => { element.inert = previousInert[index]; });
    };
  }, [expanded]);
  function close() {
    setExpanded(false);
    requestAnimationFrame(() => opener.current?.focus());
  }
  const content = <section ref={panel} className={expanded ? "matrix-view matrix-view-expanded" : "matrix-view"}
    role={expanded ? "dialog" : undefined} aria-modal={expanded ? true : undefined}
    aria-labelledby={headingId} onKeyDown={event => {
      if (!expanded) return;
      if (event.key === "Escape") { event.stopPropagation(); close(); }
      if (event.key === "Tab") {
        const controls = [...panel.current.querySelectorAll('button:not(:disabled), select, input, a[href], [tabindex="0"]')];
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}>
    <div className={`matrix-view-heading${showTitle ? "" : " matrix-view-heading-no-title"}`}>
      <h3 id={headingId} className={showTitle ? undefined : "matrix-view-sr-only"}>{title}</h3>
      <button type="button" ref={expanded ? undefined : opener} onClick={() => expanded ? close() : setExpanded(true)}>
        {expanded ? "Exit full screen" : `Full screen ${title.includes("Map") ? "map" : "matrix"}`}
      </button>
    </div>
    {children(expanded)}
  </section>;
  return expanded ? createPortal(content, document.body) : content;
}
