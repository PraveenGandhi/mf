const SVG_NS = 'http://www.w3.org/2000/svg';

/** Trend indicator matching the Go app's mdi-trending-up/down on percent badges. */
export function trendIcon(up: boolean): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(SVG_NS, 'path');
  line.setAttribute('d', up ? 'M3 17l6-6 4 4 8-8' : 'M3 7l6 6 4-4 8 8');
  const head = document.createElementNS(SVG_NS, 'path');
  head.setAttribute('d', up ? 'M15 7h6v6' : 'M15 17h6v-6');
  svg.append(line, head);
  return svg;
}
