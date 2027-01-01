//! Vorticity on the moving sphere. Work from one frozen MAC grid and one
//! scalar potential for both evaluations of the midpoint rule.
mod face_sample;
mod stencil;

use face_sample::sample;
use std::slice;
use stencil::Stencil;

type Vec3 = [f64; 3];
type Grid = [f64; 4096];

#[repr(C)]
pub struct Field {
    faces: [Grid; 3],
    potential: Grid,
}

#[repr(C)]
pub struct Node {
    normal: Vec3,
    weight: f64,
    strength: f64,
}

// Use the browser's very same elementary functions as the scalar solver.
// Even a one-ulp change can alter a subsequent encounter between buds.
#[link(wasm_import_module = "math")]
extern "C" {
    fn hypot(x: f64, y: f64, z: f64) -> f64;
    fn sin(x: f64) -> f64;
    fn cos(x: f64) -> f64;
}

#[inline]
fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn project(node: &mut Node, field: &Field, radius: f64, h: f64) {
    let mut p = node.normal.map(|x| radius * x);
    let mut curl = [0.; 3];
    for i in 0..3 {
        let (j, k) = ((i + 1) % 3, (i + 2) % 3);
        let center = p[i];
        p[i] = center - h;
        let low = sample(&field.faces, p, h);
        p[i] = center + h;
        let high = sample(&field.faces, p, h);
        p[i] = center;
        curl[k] += high[j] - low[j];
        curl[j] -= high[k] - low[k];
    }
    node.strength = node.weight * dot(curl, node.normal) / (2. * h);
}

struct Surface<'a> {
    nodes: &'a [Node],
    weights: &'a [f64],
    field: &'a Field,
    radius: f64,
    h: f64,
    inv_c2: f64,
}

impl Surface<'_> {
    fn rotation(&self, p: Vec3) -> Option<Vec3> {
        let at = Stencil::new(p.map(|x| x / self.h + 7.5));
        let twice = 2. * (at.sample(&self.field.potential) * self.inv_c2);
        let clock = ((1. + twice) / (1. - twice)).sqrt();
        if !clock.is_finite() || clock <= 0. {
            return None;
        }
        let mut curl = [0.; 3];
        let mut radial = 0.;
        for node in self.nodes {
            let t = dot(node.normal, p) / self.radius;
            // Derivative of the zonal kernel for the nonconstant modes.
            let (mut prev, mut value, mut sum, mut normal) = (0., 1., 1.5, 0.);
            for (i, &weight) in self.weights.iter().enumerate() {
                let l = (i + 2) as f64;
                let next = ((2. * l - 1.) * t * value - l * prev) / (l - 1.);
                prev = value;
                value = next;
                sum += weight * value;
                normal -= weight * prev;
            }
            radial += node.strength * normal;
            let factor = node.strength * sum;
            for k in 0..3 {
                curl[k] += factor * node.normal[k];
            }
        }
        Some(std::array::from_fn(|k| {
            clock * (curl[k] + radial * p[k] / self.radius)
        }))
    }

    fn rotate(&self, p: Vec3, curl: Vec3, dt: f64) -> Vec3 {
        let speed = unsafe { hypot(curl[0], curl[1], curl[2]) };
        if speed == 0. {
            return p;
        }
        let axis = curl.map(|v| v / speed);
        let angle = speed * dt;
        let (c, s) = unsafe { (cos(angle), sin(angle)) };
        let along = (1. - c) * dot(axis, p);
        let rotated: Vec3 = std::array::from_fn(|i| {
            let (j, k) = ((i + 1) % 3, (i + 2) % 3);
            c * p[i] + s * (axis[j] * p[k] - axis[k] * p[j]) + along * axis[i]
        });
        let scale = self.radius / unsafe { hypot(rotated[0], rotated[1], rotated[2]) };
        rotated.map(|v| scale * v)
    }
}

/// # Safety
/// JS provides a Field, count three-component positions, the quadrature
/// nodes and degree-1 weights as consecutive double-precision arrays.
#[no_mangle]
pub unsafe extern "C" fn sphere(
    field: &Field,
    roots: *mut Vec3,
    count: usize,
    degree: usize,
    radius: f64,
    dt: f64,
    h: f64,
    inv_c2: f64,
) -> bool {
    let positions = slice::from_raw_parts_mut(roots, count);
    let grid = roots.add(count).cast::<Node>();
    let len = (degree + 1) * (2 * degree + 1);
    let nodes = slice::from_raw_parts_mut(grid, len);
    for node in &mut *nodes {
        project(node, field, radius, h);
    }
    let weights = slice::from_raw_parts(grid.add(len).cast(), degree - 1);
    let surface = Surface {
        nodes,
        weights,
        field,
        radius,
        h,
        inv_c2,
    };
    for p in positions {
        let Some(first) = surface.rotation(*p) else {
            return false;
        };
        let midpoint = surface.rotate(*p, first, dt / 2.);
        let Some(second) = surface.rotation(midpoint) else {
            return false;
        };
        *p = surface.rotate(*p, second, dt);
    }
    true
}
