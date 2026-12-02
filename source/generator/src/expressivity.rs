use serde::{Serialize, Serializer};
use serde_json::{Value, json};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Form { Agape, Philia, Storge, Eros, Philautia }

const FORMS: [(Form, &str, &str); 5] = [
    (Form::Agape, "Agape", "Care for another’s good"),
    (Form::Philia, "Philia", "Love between friends"),
    (Form::Storge, "Storge", "Family affection"),
    (Form::Eros, "Eros", "Longing for union"),
    (Form::Philautia, "Philautia", "Love directed toward oneself"),
];

#[derive(Serialize)]
struct Point { x: f64, y: f64 }

impl Form {
    fn point(self, half_units: u8) -> Point {
        // SVG y increases downward. Agape is at the top of the pentagon.
        let angle = std::f64::consts::TAU * self as usize as f64 / FORMS.len() as f64;
        let radius = 50.0 * f64::from(half_units);
        let coordinate = |value: f64| (100.0 * radius * value).round() / 100.0;
        Point { x: coordinate(angle.sin()), y: coordinate(-angle.cos()) }
    }
}

pub struct Interpretation {
    form: Form,
    pub half_units: i8,
}

pub const DARK: Interpretation = Interpretation { form: Form::Agape, half_units: 2 };
pub const LIGHT: Interpretation = Interpretation { form: Form::Philautia, half_units: -1 };

impl Interpretation {
    fn radius_on(&self, form: Form) -> f64 {
        if self.form == form { f64::from(self.half_units.unsigned_abs()) / 2.0 } else { 0.0 }
    }

    fn marker(&self) -> Point {
        self.form.point(self.half_units.unsigned_abs())
    }
}

pub fn serialize_signed<S: Serializer>(score: &i8, serializer: S) -> Result<S::Ok, S::Error> {
    let sign = match score.cmp(&0) {
        std::cmp::Ordering::Less => "−",
        std::cmp::Ordering::Greater => "+",
        std::cmp::Ordering::Equal => "",
    };
    let radius = f64::from(score.unsigned_abs()) / 2.0;
    serializer.serialize_str(&format!("{sign}{radius}"))
}

pub struct Diagram {
    pub forms: Vec<Value>,
    pub outline: String,
    pub markers: Value,
}

pub fn diagram() -> Diagram {
    let mut forms = Vec::new();
    let mut vertices = Vec::new();
    for (form, name, meaning) in FORMS {
        let Point { x, y } = form.point(2);
        vertices.push(format!("{x},{y}"));
        forms.push(json!({
            "name": name, "meaning": meaning, "x": x, "y": y,
            "light_radius": LIGHT.radius_on(form).to_string(),
            "dark_radius": DARK.radius_on(form).to_string(),
        }));
    }
    Diagram {
        forms, outline: vertices.join(" "),
        markers: json!({ "light": LIGHT.marker(), "dark": DARK.marker() }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markers_follow_the_selected_spokes_outward_from_zero() {
        let dark = DARK.marker();
        assert_eq!((dark.x, dark.y), (0.0, -100.0));
        let light = LIGHT.marker();
        assert!((light.x.hypot(light.y) - 50.0).abs() < 0.01);
        let tip = Form::Philautia.point(2);
        assert!((light.x - tip.x / 2.0).abs() < 0.01);
        assert!((light.y - tip.y / 2.0).abs() < 0.01);
        assert_eq!(LIGHT.radius_on(Form::Philautia), 0.5);
        assert_eq!(DARK.radius_on(Form::Agape), 1.0);
        assert_eq!(LIGHT.radius_on(Form::Agape), 0.0);
    }
}
