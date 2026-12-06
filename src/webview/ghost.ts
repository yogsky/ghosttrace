/** The Ghosttrace mascot: an original SVG ghost that changes mood. Built with the DOM API only (no innerHTML). */

export type Mood = "idle" | "think" | "happy" | "dizzy" | "peek";

const NS = "http://www.w3.org/2000/svg";

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
  ...children: SVGElement[]
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

const DARK = "#2E1065";
const LENS = "#4C1D95";

/** `react` replays a short hop, used when a step just changed something. */
export function ghost(mood: Mood, size = 48, react = false): SVGSVGElement {
  const stroke = (cls: string, d: string, width = "3.5"): SVGPathElement =>
    svgEl("path", { class: cls, d, fill: "none", stroke: DARK, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round" });

  const body = svgEl(
    "g",
    { class: "g-float" },
    svgEl("path", {
      d: "M-52 200 V114 C-52 74 -28 54 0 54 C28 54 52 74 52 114 V200 C43 190 35 190 26 200 C17 190 9 190 0 200 C-9 190 -17 190 -26 200 C-35 190 -43 190 -52 200 Z",
      fill: "#F5F3FF",
      stroke: "#8B5CF6",
      "stroke-width": "4",
      "stroke-linejoin": "round",
    }),
    // glasses
    svgEl("circle", { cx: "-19", cy: "108", r: "15", fill: "#fff", "fill-opacity": "0.7", stroke: LENS, "stroke-width": "3.5" }),
    svgEl("circle", { cx: "19", cy: "108", r: "15", fill: "#fff", "fill-opacity": "0.7", stroke: LENS, "stroke-width": "3.5" }),
    svgEl("path", { d: "M-4 106 Q0 102 4 106", fill: "none", stroke: LENS, "stroke-width": "3.5", "stroke-linecap": "round" }),
    // eyes (which ones show depends on the mood, see styles.css)
    svgEl("g", { class: "g-pupils" },
      svgEl("circle", { class: "g-pupil", cx: "-17", cy: "109", r: "5", fill: DARK }),
      svgEl("circle", { class: "g-pupil", cx: "21", cy: "109", r: "5", fill: DARK }),
      svgEl("circle", { class: "g-shine", cx: "-15.5", cy: "107", r: "1.8", fill: "#fff" }),
      svgEl("circle", { class: "g-shine", cx: "22.5", cy: "107", r: "1.8", fill: "#fff" }),
    ),
    stroke("g-happy", "M-26 111 Q-19 101 -12 111 M12 111 Q19 101 26 111"),
    stroke("g-dizzy", "M-24 102 L-14 114 M-14 102 L-24 114 M14 102 L24 114 M24 102 L14 114", "3"),
    // mouths
    stroke("g-m g-m-smile", "M-9 138 Q0 147 9 138"),
    svgEl("ellipse", { class: "g-m g-m-o", cx: "0", cy: "141", rx: "4.5", ry: "5.5", fill: DARK }),
    svgEl("path", { class: "g-m g-m-big", d: "M-12 135 Q0 156 12 135 Z", fill: DARK, stroke: DARK, "stroke-width": "2", "stroke-linejoin": "round" }),
    stroke("g-m g-m-wob", "M-11 144 Q-6 137 -1 144 T10 144"),
    svgEl("ellipse", { cx: "-34", cy: "130", rx: "6", ry: "3.5", fill: "#F472B6", opacity: "0.55" }),
    svgEl("ellipse", { cx: "34", cy: "130", rx: "6", ry: "3.5", fill: "#F472B6", opacity: "0.55" }),
    // sparkles (happy only)
    svgEl("path", { class: "g-sparkle", d: "M50 58 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3 Z", fill: "#FBBF24" }),
    svgEl("path", { class: "g-sparkle g-sparkle-2", d: "M-52 70 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 Z", fill: "#F472B6" }),
  );

  const root = svgEl(
    "svg",
    {
      class: `ghost mood-${mood}${react ? " ghost-react" : ""}`,
      viewBox: "0 0 120 166",
      width: String(size),
      height: String(Math.round((size * 166) / 120)),
      role: "img",
      "aria-label": "Ghosttrace mascot",
    },
    svgEl("ellipse", { class: "g-shadow", cx: "60", cy: "158", rx: "36", ry: "4.5", fill: "#8B5CF6", opacity: "0.2" }),
    svgEl("g", { transform: "translate(60,-44)" }, body),
  );
  return root;
}
