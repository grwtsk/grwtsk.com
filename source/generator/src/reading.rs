//! Keep the independent reading examples testable without embedding them in the site.
use super::{templates, typing};
use anyhow::Result;
use serde::Serialize;
use serde_json::json;

const DARK_SYLLABLES: &str = "A doc·tor tried to kill me. I bled so.";
const LIGHT_SYLLABLES: &str = "A doc·tor tried to put out my light. How it poured from me.";

#[derive(Serialize)]
struct SpeechFeatures {
    syllables: usize,
    onset_clusters: usize,
    place_changes: usize,
    total: usize,
    per_syllable: String,
}

impl SpeechFeatures {
    // The cluster and boundary annotations describe the author's two English readings.
    fn new(syllables: usize, onset_clusters: usize, place_changes: usize) -> Self {
        let total = syllables + onset_clusters + place_changes;
        let per_syllable = format!("{:.2}", total as f64 / syllables as f64);
        Self {
            syllables,
            onset_clusters,
            place_changes,
            total,
            per_syllable,
        }
    }
}

fn recommended_mode(light: (usize, u32), dark: (usize, u32)) -> &'static str {
    let (light_speech, light_typing) = light;
    let (dark_speech, dark_typing) = dark;
    if dark_speech <= light_speech && dark_typing <= light_typing && dark != light {
        "dark"
    } else {
        "light"
    }
}

#[test]
fn recommendation_uses_both_model_totals() {
    let light = (20, 107);
    for dark in [(14, 63), (20, 63), (14, 107)] {
        assert_eq!(recommended_mode(light, dark), "dark");
    }
    for dark in [(20, 107), (14, 108), (21, 63), (21, 108)] {
        assert_eq!(recommended_mode(light, dark), "light");
    }
}

#[test]
fn reading_comparison_renders_in_isolation() -> Result<()> {
    let mut env = templates()?;
    env.add_template(
        "appearance.html",
        include_str!("../templates/appearance.html"),
    )?;
    env.add_template(
        "preferences.html",
        include_str!("../templates/preferences.html"),
    )?;
    env.add_template("meaning.html", include_str!("../templates/meaning.html"))?;
    env.add_template(
        "communication.html",
        include_str!("../templates/communication.html"),
    )?;
    env.add_template(
        "comparison.html",
        include_str!("../templates/comparison.html"),
    )?;
    let dark = typing::measure(DARK_SYLLABLES)?;
    let light = typing::measure(LIGHT_SYLLABLES)?;
    let light_speech = SpeechFeatures::new(light.typing.pauses, 2, 4);
    let dark_speech = SpeechFeatures::new(dark.typing.pauses, 2, 2);
    let recommendation = recommended_mode(
        (light_speech.total, light.typing.score),
        (dark_speech.total, dark.typing.score),
    );
    let values = json!({
        "home_words": dark.words, "light_home_words": light.words,
        "light_speech": light_speech, "dark_speech": dark_speech,
        "dark_typing": dark.typing, "light_typing": light.typing,
        "recommended_mode": recommendation,
    });
    let comparison = env.render_str(
        r#"{% macro external_link(url, label) %}{{ label }}{% endmacro %}
           {% include "comparison.html" %}"#,
        values,
    )?;
    assert!(comparison.contains("<td>107</td><td>63</td>"));
    assert_eq!(recommendation, "dark");
    Ok(())
}
