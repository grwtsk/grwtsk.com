import { Vector3 } from 'three';

const ns = 'http://www.w3.org/2000/svg';
const number = new Intl.NumberFormat('en-US');

function label(drawing, corner, heading) {
  const element = document.createElement('div');
  element.className = 'annotation ' + corner;
  const title = document.createElement('span');
  title.textContent = heading;
  const value = document.createElement('strong');
  const detail = document.createElement('span');
  element.append(title, value, detail);
  drawing.append(element);
  return {
    element,
    write(first, second) {
      if (value.textContent !== first) value.textContent = first;
      if (detail.textContent !== second) detail.textContent = second;
    },
  };
}

// Leader endpoints use the very same perspective transformation as the wires.
// On narrow sheets the leader leaves vertically to keep the text clear.
function leader(svg, label, point, sign) {
  const line = document.createElementNS(ns, 'polyline');
  svg.append(line);
  const vertex = new Vector3();
  return ({ width, height }, camera) => {
    const box = label.element;
    vertex.fromArray(point).project(camera);
    const x = (1 + vertex.x) * width / 2, y = (1 - vertex.y) * height / 2;
    if (x < 0 || x > width || y < 0 || y > height || !box.offsetWidth) {
      line.removeAttribute('points');
      return;
    }
    const vertical = width < height;
    const startX = box.offsetLeft + box.offsetWidth / 2 + (vertical ? 0 : sign * (box.offsetWidth / 2 + 9));
    const startY = box.offsetTop + box.offsetHeight / 2 - (vertical ? sign * (box.offsetHeight / 2 + 9) : 0);
    const elbowX = vertical ? startX : startX + 0.55 * (x - startX);
    const elbowY = vertical ? startY + 0.55 * (y - startY) : startY;
    line.setAttribute('points', [startX, startY, elbowX, elbowY, x, y].join(' '));
  };
}

export function annotate(drawing, trace, field) {
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  drawing.append(svg);
  const growth = label(drawing, 'upper left', 'Generation');
  const pairs = label(drawing, 'lower right', field.collisions == null ? 'Targets' : 'Collisions');
  const roots = label(drawing, 'lower left', field.heights ? 'Zeta roots' : 'Roots');
  roots.write(number.format(trace.roots), field.heights ? 'γ₁ ≈ ' + field.heights[0].toFixed(5) : 'Initial nodes');
  const rootLeader = leader(svg, roots, trace.nodes[0].position, 1);

  // Use a surviving point near the upper boundary. Keep its identity fixed
  // through orbit and replay, without jumping from one target to another.
  let target;
  for (const entry of trace.targets) {
    if (entry.death === Infinity && (!target || entry.position[1] > target.position[1])) target = entry;
  }
  let targetLeader;
  if (target) {
    const prime = label(drawing, 'upper right', target.label == null ? 'Target' : 'Prime target');
    const count = target.eligible?.length ?? trace.roots;
    prime.write(target.label == null ? 'Active' : 'p = ' + target.label, count + (count === 1 ? ' eligible root' : ' eligible roots'));
    targetLeader = leader(svg, prime, target.position, -1);
  }

  let previous;
  return (frame, camera, cut) => {
    const generation = Math.floor(cut.time);
    if (previous !== generation) {
      previous = generation;
      growth.write(generation + ' / ' + trace.duration, number.format(trace.roots + cut.complete) + ' nodes');
      const active = number.format(trace.targets.length - cut.consumed);
      if (field.collisions == null) pairs.write(active, 'Active');
      else pairs.write(number.format(field.collisions) + ' pairs', active + ' active targets');
    }
    rootLeader(frame, camera);
    targetLeader?.(frame, camera);
  };
}
