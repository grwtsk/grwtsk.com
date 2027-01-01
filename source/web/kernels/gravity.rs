//! Single-call mutual-gravity tree. Keep arithmetic and traversal order in
//! sync with mutual-gravity.js so changing backends cannot perturb the orbit.

use std::{mem::size_of, slice};

type Vector = [f64; 3];
// Symmetric tensor in the order xx, yy, zz, xy, yz, zx.
type Tensor = [f64; 6];

#[derive(Clone, Copy, Default)]
struct Mass {
    position: Vector,
    weight: f64,
    acceleration: Vector,
}

struct Particle {
    mass: Mass,
    slot: usize,
}

#[derive(Default)]
struct Cell {
    mass: Mass,
    radius: f64,
    moment: Tensor,
    tide: Tensor,
    start: usize,
    end: usize,
    left: usize,
    right: usize,
}

struct Tree<'a> {
    particles: &'a mut [Particle],
    cells: &'a mut [Cell],
    next: usize,
    strength: f64,
    eps2: f64,
    opening2: f64,
    leaf_size: usize,
}

// Both halves of a pair use one force calculation. Each half is added in
// place, in the same order it would be visited in the unaccelerated solver.
#[inline]
fn pair(a: &mut Mass, b: &mut Mass, delta: Vector, f: f64) {
    let (fa, fb) = (b.weight * f, a.weight * f);
    for k in 0..3 {
        a.acceleration[k] += fa * delta[k];
        b.acceleration[k] -= fb * delta[k];
    }
}

#[inline]
fn displacement(a: &Mass, b: &Mass) -> (Vector, f64) {
    let [x, y, z] = std::array::from_fn(|k| b.position[k] - a.position[k]);
    ([x, y, z], x * x + y * y + z * z)
}

fn tide(t: &mut Tensor, f: f64, q: f64, [x, y, z]: Vector) {
    t[0] += f * (q * x * x - 1.);
    t[1] += f * (q * y * y - 1.);
    t[2] += f * (q * z * z - 1.);
    t[3] += f * q * x * y;
    t[4] += f * q * y * z;
    t[5] += f * q * z * x;
}

// Keep the center and tidal terms of the second-order potential together.
fn distant(i: &mut Cell, j: &mut Cell, delta: Vector, r2: f64, strength: f64) {
    let [x, y, z] = delta;
    let f = strength / (r2 * r2.sqrt());
    let q = 3. / r2;
    let [a, b, c, d, e, g] = std::array::from_fn(|k| i.moment[k] + j.moment[k]);
    let u = a * x + d * y + g * z;
    let v = d * x + b * y + e * z;
    let w = g * x + e * y + c * z;
    let scale = 1. + 0.5 * q * (5. * (u * x + v * y + w * z) / r2 - a - b - c);
    let corrected = [scale * x - q * u, scale * y - q * v, scale * z - q * w];
    pair(&mut i.mass, &mut j.mass, corrected, f);
    tide(&mut i.tide, f * j.mass.weight, q, delta);
    tide(&mut j.tide, f * i.mass.weight, q, delta);
}

fn inherit(parent: &Cell, child: &mut Mass) {
    let ([x, y, z], _) = displacement(&parent.mass, child);
    let [a, b, c, d, e, g] = parent.tide;
    let [ax, ay, az] = parent.mass.acceleration;
    child.acceleration[0] += ax + a * x + d * y + g * z;
    child.acceleration[1] += ay + d * x + b * y + e * z;
    child.acceleration[2] += az + g * x + e * y + c * z;
}

impl Tree<'_> {
    fn build(&mut self, start: usize, end: usize) -> usize {
        let i = self.next;
        self.next += 1;
        let group = &mut self.particles[start..end];
        let cell = &mut self.cells[i];
        *cell = Cell {
            start,
            end,
            ..Cell::default()
        };
        let mut min = [f64::INFINITY; 3];
        let mut max = [f64::NEG_INFINITY; 3];
        for Particle { mass, .. } in group.iter() {
            cell.mass.weight += mass.weight;
            for k in 0..3 {
                let x = mass.position[k];
                cell.mass.position[k] += mass.weight * x;
                if min[k] > x {
                    min[k] = x;
                }
                if max[k] < x {
                    max[k] = x;
                }
            }
        }
        for x in &mut cell.mass.position {
            *x /= cell.mass.weight;
        }
        let mut max_r2 = 0.;
        for Particle { mass, .. } in group.iter() {
            let w = mass.weight / cell.mass.weight;
            let ([x, y, z], r2) = displacement(&cell.mass, mass);
            if r2 > max_r2 {
                max_r2 = r2;
            }
            cell.moment[0] += w * x * x;
            cell.moment[1] += w * y * y;
            cell.moment[2] += w * z * z;
            cell.moment[3] += w * x * y;
            cell.moment[4] += w * y * z;
            cell.moment[5] += w * z * x;
        }
        cell.radius = max_r2.sqrt();
        let [dx, dy, dz] = std::array::from_fn(|k| max[k] - min[k]);
        if group.len() <= self.leaf_size || (dx == 0. && dy == 0. && dz == 0.) {
            return i;
        }
        let axis = if dx >= dy && dx >= dz {
            0
        } else if dy >= dz {
            1
        } else {
            2
        };
        let midpoint = (min[axis] + max[axis]) / 2.;
        let mut cut = 0;
        for j in 0..group.len() {
            if group[j].mass.position[axis] < midpoint {
                group.swap(j, cut);
                cut += 1;
            }
        }
        if cut == 0 || cut == group.len() {
            cut = group.len() / 2;
        }
        self.cells[i].left = self.build(start, start + cut);
        self.cells[i].right = self.build(start + cut, end);
        i
    }

    fn interact(&mut self, a: usize, b: usize) {
        let left = &self.cells[a];
        let right = &self.cells[b];
        let (al, ar) = (left.left, left.right);
        let (bl, br) = (right.left, right.right);
        if a == b && al != 0 {
            self.interact(al, al);
            self.interact(al, ar);
            self.interact(ar, ar);
            return;
        }
        if a != b {
            let (delta, r2) = displacement(&left.mass, &right.mass);
            let r = left.radius + right.radius;
            if r * r < self.opening2 * r2 {
                // Preorder puts every cell in the left subtree before the right.
                let (l, r) = self.cells.split_at_mut(b);
                distant(&mut l[a], &mut r[0], delta, r2 + self.eps2, self.strength);
                return;
            }
            if al != 0 && (bl == 0 || left.radius >= right.radius) {
                self.interact(al, b);
                self.interact(ar, b);
                return;
            }
            if bl != 0 {
                self.interact(a, bl);
                self.interact(a, br);
                return;
            }
        }
        for i in left.start..left.end {
            let start = if a == b { i + 1 } else { right.start };
            let (l, r) = self.particles.split_at_mut(start);
            // The left particle is disjoint from this entire run. Keep
            // its three running sums local, still adding each pair in order.
            let mut p = l[i].mass;
            for particle in &mut r[..right.end - start] {
                let q = &mut particle.mass;
                let (delta, r2) = displacement(&p, q);
                let d2 = r2 + self.eps2;
                pair(&mut p, q, delta, self.strength / (d2 * d2.sqrt()));
            }
            l[i].mass.acceleration = p.acceleration;
        }
    }

    fn scatter(&mut self, result: &mut [Vector]) {
        for i in 0..self.next {
            let (before, rest) = self.cells.split_at_mut(i + 1);
            let cell = &before[i];
            if cell.left == 0 {
                for p in &mut self.particles[cell.start..cell.end] {
                    inherit(cell, &mut p.mass);
                    result[p.slot] = p.mass.acceleration;
                }
            } else {
                for index in [cell.left, cell.right] {
                    let child = &mut rest[index - i - 1];
                    inherit(cell, &mut child.mass);
                    for k in 0..6 {
                        child.tide[k] += cell.tide[k];
                    }
                }
            }
        }
    }
}

// Per particle the JS caller reserves 24 bytes of positions (reused for
// results), 8 bytes of weights and 416 bytes of tree scratch. No allocator
// or per-step memory growth. A binary tree has at most 2*n-1 cells.
const _: () = assert!(size_of::<Particle>() + 2 * size_of::<Cell>() <= 416);

/// # Safety
/// The three buffers must be disjoint, aligned and sized as described above.
#[no_mangle]
pub unsafe extern "C" fn solve(
    xyz: *mut Vector,
    weights: *const f64,
    scratch: *mut u8,
    n: usize,
    strength: f64,
    eps2: f64,
    opening2: f64,
    leaf_size: usize,
) -> bool {
    let result = slice::from_raw_parts_mut(xyz, n);
    let weights = slice::from_raw_parts(weights, n);
    let particles = slice::from_raw_parts_mut(scratch.cast::<Particle>(), n);
    let cells =
        slice::from_raw_parts_mut(scratch.add(n * size_of::<Particle>()).cast::<Cell>(), 2 * n);
    for (slot, particle) in particles.iter_mut().enumerate() {
        let position = result[slot];
        let weight = weights[slot];
        let [x, y, z] = position;
        if weight <= 0. || !(weight + x + y + z).is_finite() {
            return false;
        }
        particle.slot = slot;
        particle.mass = Mass {
            position,
            weight,
            acceleration: [0.; 3],
        };
    }
    let mut tree = Tree {
        particles,
        cells,
        next: 0,
        strength,
        eps2,
        opening2,
        leaf_size,
    };
    tree.build(0, n);
    tree.interact(0, 0);
    tree.scatter(result);
    true
}

// The contact pass runs after the fluid exchange has updated velocities.
// Keep its broad phase, pair order and alternating sweeps as in accretion.js.
struct Probe {
    radius: f64,
    reach: f64,
    grid: [i32; 3],
    bucket: usize,
}

// The collapsed cloud can put many buds into a single hash cell. Keep
// each bucket contiguous so a scan for nearby buds reads in order.
struct Candidate {
    xyz: Vector,
    reach: f64,
    index: usize,
}

#[derive(Clone, Copy, Default)]
struct Bucket {
    start: usize,
    end: usize,
}

struct Contact {
    i: usize,
    j: usize,
    normal: Vector,
    limit: f64,
    first: f64,
    second: f64,
}

#[inline]
fn hash([x, y, z]: [i32; 3], mask: usize) -> usize {
    // Store adjacent z buckets together for each scan through the dense
    // cloud. A full 16³ tile needs 12 bits. Smaller tables mix all axes.
    // The exact grid comparison below rejects aliases from distant tiles.
    let h = if mask >= 4095 {
        (x << 8) | ((y & 15) << 4) | (z & 15)
    } else {
        x.wrapping_mul(73856093) ^ y.wrapping_mul(19349663) ^ z.wrapping_mul(83492791)
    };
    h as usize & mask
}

#[inline]
fn dot(a: Vector, b: Vector) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

#[inline]
fn difference(a: Vector, b: Vector) -> Vector {
    std::array::from_fn(|k| a[k] - b[k])
}

fn impulses(pairs: &[Contact], velocity: &mut [Vector]) {
    for pass in 0..8 {
        let mut peak = 0.;
        for p in 0..pairs.len() {
            let pair = &pairs[if pass & 1 == 0 {
                p
            } else {
                pairs.len() - p - 1
            }];
            let (i, j) = (pair.i, pair.j);
            let closing = dot(difference(velocity[i], velocity[j]), pair.normal) - pair.limit;
            if closing <= 0. {
                continue;
            }
            if closing > peak {
                peak = closing;
            }
            let (a, b) = (closing * pair.first, closing * pair.second);
            for k in 0..3 {
                velocity[i][k] -= a * pair.normal[k];
                velocity[j][k] += b * pair.normal[k];
            }
        }
        if peak < 1e-9 {
            break;
        }
    }
}

const _: () = assert!(
    size_of::<Probe>() == 32
        && size_of::<Contact>() == 56
        && size_of::<Candidate>() == 40
        && size_of::<Bucket>() == 8
);

/// # Safety
/// Caller provides aligned memory for 13 doubles, a probe, a candidate and a sort index
/// per bud, followed by sufficient space for pair and bucket storage.
#[no_mangle]
pub unsafe extern "C" fn contacts(
    base: *mut f64,
    n: usize,
    count: usize,
    capacity: usize,
    buckets: usize,
    dt: f64,
    diameter_unit: f64,
    time_unit: f64,
) -> bool {
    let rest = slice::from_raw_parts(base.cast::<Vector>(), count);
    let xyz = slice::from_raw_parts(base.add(3 * n).cast::<Vector>(), count);
    let mass = slice::from_raw_parts(base.add(6 * n), count);
    let diameter = slice::from_raw_parts(base.add(7 * n), count);
    let stretch = slice::from_raw_parts(base.add(8 * n), count);
    let lapse = slice::from_raw_parts(base.add(9 * n), count);
    let velocity = slice::from_raw_parts_mut(base.add(10 * n).cast::<Vector>(), count);
    let probe_ptr = base.add(13 * n).cast::<Probe>();
    let probes = slice::from_raw_parts_mut(probe_ptr, count);
    let candidate_ptr = probe_ptr.add(n).cast::<Candidate>();
    let candidates = slice::from_raw_parts_mut(candidate_ptr, count);
    let pair_ptr = candidate_ptr.add(n).cast::<Contact>();
    let pairs = slice::from_raw_parts_mut(pair_ptr, capacity);
    let order_ptr = pair_ptr.add(capacity).cast::<usize>();
    let order = slice::from_raw_parts_mut(order_ptr, count);
    let head = slice::from_raw_parts_mut(order_ptr.add(n).cast::<Bucket>(), buckets);
    let cell = 2. * diameter_unit;
    let grid = |p: Vector| p.map(|x| (x / cell).floor() as i32);

    head.fill(Bucket::default());
    for i in 0..count {
        let radius = 0.5 * diameter_unit * diameter[i] / stretch[i];
        let reach = radius + dt * dot(velocity[i], velocity[i]).sqrt();
        let location = grid(xyz[i]);
        let bucket = hash(location, buckets - 1);
        head[bucket].end += 1;
        probes[i] = Probe {
            radius,
            reach,
            grid: location,
            bucket,
        };
        order[i] = i;
    }
    // Tie-break by insertion order to match the stable JavaScript sort.
    order.sort_unstable_by(|&i, &j| probes[i].reach.total_cmp(&probes[j].reach).then(i.cmp(&j)));
    // Count first, then fill each range backwards in reach order. The
    // active suffix matches the original newest-first linked list,
    // including ties and hash aliases. This preserves impulse order.
    let mut cursor = 0;
    for bucket in head.iter_mut() {
        cursor += bucket.end;
        bucket.start = cursor;
        bucket.end = cursor;
    }
    let mut end = 0;
    for (rank, &i) in order.iter().enumerate() {
        let span = probes[i].reach + probes[order[rank.saturating_sub(1)]].reach;
        let [sx, sy, sz] = grid(xyz[i].map(|x| x - span));
        let [ex, ey, ez] = grid(xyz[i].map(|x| x + span));
        for x in sx..=ex {
            for y in sy..=ey {
                for z in sz..=ez {
                    let range = head[hash([x, y, z], buckets - 1)];
                    for entry in &candidates[range.start..range.end] {
                        let offset = difference(entry.xyz, xyz[i]);
                        let r2 = dot(offset, offset);
                        let max = probes[i].reach + entry.reach;
                        if r2 > max * max || r2 == 0. {
                            continue;
                        }
                        let j = entry.index;
                        if probes[j].grid != [x, y, z] {
                            continue;
                        }
                        let d = r2.sqrt();
                        let mut gap = d - probes[i].radius - probes[j].radius;
                        if gap < 0. {
                            let initial = difference(rest[i], rest[j]);
                            gap = gap.max(d - dot(initial, initial).sqrt());
                        }
                        let speed = dot(difference(velocity[i], velocity[j]), offset) / d;
                        let travel = dt * 0.5 * (lapse[i] / stretch[i] + lapse[j] / stretch[j]);
                        if gap > 0. && speed * travel < gap {
                            continue;
                        }
                        // No velocity is written until the pair list is complete.
                        // The caller can grow storage and retry without rollback.
                        if end == capacity {
                            return false;
                        }
                        let total = mass[i] + mass[j];
                        pairs[end] = Contact {
                            i,
                            j,
                            normal: offset.map(|x| x / d),
                            limit: gap
                                / if gap < 0. {
                                    travel.max(time_unit)
                                } else {
                                    travel
                                },
                            first: mass[j] / total,
                            second: mass[i] / total,
                        };
                        end += 1;
                    }
                }
            }
        }
        let bucket = &mut head[probes[i].bucket];
        bucket.start -= 1;
        candidates[bucket.start] = Candidate {
            xyz: xyz[i],
            reach: probes[i].reach,
            index: i,
        };
    }
    impulses(&pairs[..end], velocity);
    true
}
