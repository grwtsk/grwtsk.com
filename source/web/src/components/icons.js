// Every control has a native button and a nonvisual name. All SVG paths
// are local constants. No score or imported memory enters the markup.
const paths = {
  play: '<path fill="currentColor" stroke="none" d="M7 3.65Q7 2.7 7.95 3.25L21 11.37Q22 12 21 12.63L7.95 20.75Q7 21.3 7 20.35Z"/>',
  pause: '<path stroke-width="4" stroke-linecap="butt" d="M8 4v16M16 4v16"/>',
  previous: '<path d="M5 5v14"/><path fill="currentColor" stroke="none" d="M19 4 6 12l13 8Z"/>',
  next: '<path d="M19 5v14"/><path fill="currentColor" stroke="none" d="M5 4l13 8-13 8Z"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3Z M15.5 8.5a5 5 0 0 1 0 7 M18 5.5a9 9 0 0 1 0 13"/>',
  muted: '<path d="M3 9h4l5-4v14l-5-4H3Z M16 10l5 5m0-5-5 5"/>',
  invert:
    '<circle cx="12" cy="12" r="8.5"/><path fill="currentColor" stroke="none" d="M12 3.5a8.5 8.5 0 0 1 0 17Z"/>',
  fullscreen: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  exit: '<path d="M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5"/>',
  save: '<path d="M12 3v12m-5-5 5 5 5-5 M4 16v4h16v-4"/>',
  layers: '<path d="m2 8 10-5 10 5-10 5Z M2 12l10 5 10-5M2 16l10 5 10-5"/>',
  locus:
    '<path d="M12 4 4.5 17h15ZM12 4v9m-7.5 4 7.5-4 7.5 4"/>' +
    [
      [12, 4],
      [12, 13],
      [4.5, 17],
      [19.5, 17],
    ]
      .map(([x, y]) => '<circle cx="' + x + '" cy="' + y + '" r="2.1" fill="var(--paper)"/>')
      .join(''),
  orbit:
    '<g transform="rotate(-33 12 12)"><ellipse cx="12" cy="12" rx="10.5" ry="5.5"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="8" r="1.8" fill="currentColor"/></g>',
  wave: '<path d="M2 12h2m3-4v8m3-12v16m4-14v12m3-9v6m3-3h2"/>',
  projection: '<ellipse cx="12" cy="12" rx="10" ry="4.5"/><ellipse cx="12" cy="12" rx="4.5" ry="10"/>',
  retry: '<path d="M4 10a8 8 0 1 1 .4 6M4 4v6h6"/>',
  knot:
    '<g stroke-width=".58">' +
    Array.from(
      { length: 12 },
      (_, i) => '<ellipse cx="12" cy="12" rx="11" ry="4.5" transform="rotate(' + i * 15 + ' 12 12)"/>',
    ).join('') +
    '</g>',
};
export function icon(key) {
  return (
    '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    paths[key] +
    '</svg>'
  );
}
export function button(action, label, key = action) {
  return (
    '<button type="button" data-action="' + action + '" aria-label="' + label + '">' + icon(key) + '</button>'
  );
}
export function setIcon(element, key, label) {
  if (element.getAttribute('aria-label') === label) return;
  element.setAttribute('aria-label', label);
  element.innerHTML = icon(key);
}
