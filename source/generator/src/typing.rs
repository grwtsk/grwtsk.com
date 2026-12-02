use anyhow::{Context, Result};
use serde::Serialize;

#[derive(Serialize)]
pub struct TypingEffort {
    pub score: u32,
    pub travel: String,
    pub pauses: usize,
}

pub struct Reading {
    pub words: String,
    pub typing: TypingEffort,
}

type Point = (f64, f64);
const LEFT_MIDDLE: usize = 0;
const LEFT_INDEX: usize = 1;
const RIGHT_INDEX: usize = 2;
const RIGHT_MIDDLE: usize = 3;

// Key centers in units of one key pitch, with Q at (0, 0).
const ROWS: [(&[u8], f64); 3] = [
    (b"qwertyuiop", 0.0),
    (b"asdfghjkl;", 0.25),
    (b"zxcvbnm,./", 0.75),
];
const HOME: [Point; 4] = [(2.25, 1.0), (3.25, 1.0), (6.25, 1.0), (7.25, 1.0)];
const LEFT_SHIFT: Point = (-0.875, 2.0);
const RIGHT_SHIFT: Point = (11.625, 2.0);

fn key_position(key: u8) -> Option<(usize, Point)> {
    if key == b' ' {
        // The right index presses the spacebar directly below its home key, J.
        return Some((RIGHT_INDEX, (6.25, 3.0)));
    }
    for (row, (keys, offset)) in ROWS.iter().enumerate() {
        if let Some(column) = keys.iter().position(|&candidate| candidate == key) {
            let finger = match column {
                0..=2 => LEFT_MIDDLE,
                3..=4 => LEFT_INDEX,
                5..=6 => RIGHT_INDEX,
                _ => RIGHT_MIDDLE,
            };
            return Some((finger, (column as f64 + offset, row as f64)));
        }
    }
    None
}

fn move_to(finger: &mut Point, key: Point) -> f64 {
    let distance = (key.0 - finger.0).hypot(key.1 - finger.1);
    *finger = key;
    distance
}

pub fn measure(syllabified: &str) -> Result<Reading> {
    // The author separates syllables inside a word with a middle dot.
    // Spaces and punctuation separate runs of letters but take no pause themselves.
    let pauses = syllabified
        .split(|c: char| !c.is_ascii_alphabetic())
        .filter(|syllable| !syllable.is_empty())
        .count();
    let words = syllabified.replace('·', "");
    let mut fingers = HOME;
    let mut travel = 0.0;
    for key in words.bytes() {
        let (finger, target) = key_position(key.to_ascii_lowercase()).with_context(|| {
            format!("unsupported US QWERTY key in homepage text (byte {key:#04x})")
        })?;
        if key.is_ascii_uppercase() {
            let (shift_finger, shift) = if finger <= LEFT_INDEX {
                (RIGHT_MIDDLE, RIGHT_SHIFT)
            } else {
                (LEFT_MIDDLE, LEFT_SHIFT)
            };
            travel += move_to(&mut fingers[shift_finger], shift);
        }
        travel += move_to(&mut fingers[finger], target);
    }
    let score = (travel + pauses as f64).round() as u32;
    Ok(Reading {
        words,
        typing: TypingEffort {
            score,
            travel: format!("{travel:.1}"),
            pauses,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn articulation_pauses_do_not_reset_finger_positions() {
        let reading = measure("f·f j j.").unwrap();
        assert_eq!(reading.words, "ff j j.");
        assert_eq!(reading.typing.pauses, 4);
        // Four J-to-spacebar or spacebar-to-J moves (8 pitches) and K to period (1.80).
        assert_eq!(reading.typing.travel, "9.8");
        assert_eq!(reading.typing.score, 14);
    }

    #[test]
    fn each_capital_uses_the_other_hands_shift() {
        assert_eq!(measure("f").unwrap().typing.travel, "0.0");
        assert_eq!(measure("F").unwrap().typing.travel, "4.5");
        assert_eq!(measure("J").unwrap().typing.travel, "3.3");
        assert!(measure("F!").is_err());
    }
}
