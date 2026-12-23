import { useId, useState } from "react";
import "./RouteSectionDisclosure.css";

export default function RouteSectionDisclosure({ title, children, heading: Heading = "h3" }) {
    const [expanded, setExpanded] = useState(true);
    const contentId = useId();

    return (
        <>
            <div className="route-section-heading">
                <Heading>{title}</Heading>
                <button
                    type="button"
                    className="route-section-toggle"
                    aria-label={`${expanded ? "Hide" : "Expand"} ${title}`}
                    aria-expanded={expanded}
                    aria-controls={contentId}
                    onClick={() => setExpanded(previous => !previous)}
                >
                    {expanded ? "Hide" : "Expand"}
                </button>
            </div>
            <div id={contentId} className="route-section-content" hidden={!expanded}>
                {children}
            </div>
        </>
    );
}
