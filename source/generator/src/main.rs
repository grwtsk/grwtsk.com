use anyhow::{Context, Result, bail, ensure};
use chrono::{DateTime, FixedOffset};
use minijinja::{Environment, UndefinedBehavior, Value as TemplateValue};
use serde::{Deserialize, Deserializer, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::{collections::BTreeSet, env, fs, path::{Path, PathBuf}, process::Command};
use url::Url;

mod expressivity;
mod typing;

const ORIGIN: &str = "https://grwtsk.com";
const REPO: &str = "https://github.com/grwtsk/grwtsk.com/blob/main/source/data/articles";
const SITE_TITLE: &str = "GRWTSK";
const DARK_SYLLABLES: &str = "A doc·tor tried to kill me. I bled so.";
const LIGHT_SYLLABLES: &str = "A doc·tor tried to put out my light. How it poured from me.";
// The editorial speaking analysis counts syllables, onset clusters and placement changes.
const DARK_SPEAKING: u32 = 10 + 2 + 2;
const LIGHT_SPEAKING: u32 = 14 + 2 + 4;
const HOME_DESCRIPTION: &str = "A personal statement from GRWTSK.";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Parsed {
    protocol: u32,
    metadata: Value,
    html: String,
    plain_text: String,
    headings: Vec<Heading>,
    links: Vec<Link>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Heading { level: u32, text: String, line: u32 }

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Link { kind: String, label: String, url: String }

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ArticleMeta {
    title: String,
    slug: String,
    description: String,
    author: String,
    language: String,
    written_at: String,
    written_zone: Option<String>,
    published_at: Option<String>,
    modified_at: Option<String>,
    category: String,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    citations: Vec<String>,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Status { Written, Sent }

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StatusMeta {
    status: Status,
    #[serde(default)]
    sends: Vec<Send>,
    tracked_thread: Option<TrackedThread>,
}

// The Markdown parser represents all YAML scalars as strings.
fn count<'de, D: Deserializer<'de>>(deserializer: D) -> std::result::Result<u64, D::Error> {
    String::deserialize(deserializer)?.parse().map_err(serde::de::Error::custom)
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct TrackedThread {
    #[serde(deserialize_with = "count")]
    sent_messages: u64,
    #[serde(deserialize_with = "count")]
    responses: u64,
    #[serde(deserialize_with = "count")]
    delivery_notices: u64,
    last_message_at: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Send {
    at: String,
    recipient: String,
    method: String,
    reference: Option<String>,
    public_record: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ResponseMeta {
    title: String,
    from: String,
    received_at: String,
    public_record: Option<String>,
}

#[derive(Serialize)]
struct Response {
    #[serde(flatten)]
    meta: ResponseMeta,
    repository_url: String,
    display_date: String,
    #[serde(skip)]
    received: DateTime<FixedOffset>,
}

#[derive(Serialize)]
struct Article {
    #[serde(flatten)]
    meta: ArticleMeta,
    #[serde(skip)]
    created: DateTime<FixedOffset>,
    display_date: String,
    permalink: String,
    canonical: String,
    status: &'static str,
    status_code: &'static str,
    tracked_thread: Option<TrackedThread>,
    sends: Vec<Send>,
    responses: Vec<Response>,
    html: String,
    headings: Vec<Heading>,
    links: Vec<Link>,
    word_count: usize,
}

fn parse(parser: &Path, path: &Path) -> Result<Parsed> {
    ensure!(path.symlink_metadata()?.file_type().is_file(), "not a regular file: {}", path.display());
    let output = Command::new(parser).arg(path).output()
        .with_context(|| format!("executing parser for {}", path.display()))?;
    ensure!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    let parsed: Parsed = serde_json::from_slice(&output.stdout)
        .with_context(|| format!("invalid parser response for {}", path.display()))?;
    ensure!(parsed.protocol == 1, "unsupported parser protocol");
    Ok(parsed)
}

fn typed<T: DeserializeOwned>(value: Value, path: &Path) -> Result<T> {
    serde_json::from_value(value).with_context(|| format!("invalid metadata in {}", path.display()))
}

fn nonempty(value: &str, field: &str) -> Result<()> {
    ensure!(!value.trim().is_empty() && !value.chars().any(char::is_control), "invalid {field}");
    Ok(())
}

fn slug(value: &str) -> bool {
    !value.is_empty() && value.len() <= 120 && value.split('-').all(|word|
        !word.is_empty() && word.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()))
}

fn timestamp(value: &str) -> Result<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(value).with_context(|| format!("invalid RFC3339 timestamp: {value}"))
}

fn display_date(date: &DateTime<FixedOffset>) -> String {
    date.format("%B %-d, %Y · %H:%M:%S %:z").to_string()
}

// A fixed offset alone does not establish a named timezone. Use only an
// explicitly recorded label with a matching offset; otherwise show the offset.
fn written_display(date: &DateTime<FixedOffset>, zone: Option<&str>) -> Result<String> {
    let Some(zone) = zone else { return Ok(display_date(date)); };
    let seconds = match zone {
        "PST" => -8 * 3600,
        "PDT" => -7 * 3600,
        "UTC" => 0,
        _ => bail!("unsupported written_zone: {zone}; omit it to display the offset"),
    };
    ensure!(date.offset().local_minus_utc() == seconds, "written_zone does not match written_at offset");
    Ok(format!("{} {zone}", date.format("%B %-d, %Y · %H:%M:%S")))
}

fn public_url(value: &str) -> Result<()> {
    let url = Url::parse(value).with_context(|| format!("invalid public URL: {value}"))?;
    ensure!(matches!(url.scheme(), "http" | "https") && url.host_str().is_some()
        && url.username().is_empty() && url.password().is_none()
        && !value.chars().any(char::is_control), "invalid public URL: {value}");
    Ok(())
}

fn validate_optional_url(value: &Option<String>) -> Result<()> {
    if let Some(url) = value { public_url(url)?; }
    Ok(())
}

fn entries(dir: &Path) -> Result<Vec<fs::DirEntry>> {
    let mut values = fs::read_dir(dir)?.collect::<std::io::Result<Vec<_>>>()?;
    values.sort_by_key(|entry| entry.file_name());
    Ok(values)
}

fn responses(parser: &Path, dir: &Path, id: &str, created: &DateTime<FixedOffset>) -> Result<Vec<Response>> {
    let mut result = Vec::new();
    ensure!(dir.symlink_metadata()?.file_type().is_dir(), "in must be a directory");
    for entry in entries(dir)? {
        let name = entry.file_name().into_string().map_err(|_| anyhow::anyhow!("non-UTF8 response filename"))?;
        if name == ".gitkeep" { ensure!(entry.file_type()?.is_file(), "invalid .gitkeep"); continue; }
        let Some(stem) = name.strip_suffix(".md") else { bail!("unexpected response file: {name}"); };
        ensure!(slug(stem) && entry.file_type()?.is_file(), "invalid response filename: {name}");
        let doc = parse(parser, &entry.path())?;
        let meta: ResponseMeta = typed(doc.metadata, &entry.path())?;
        nonempty(&meta.title, "response title")?;
        nonempty(&meta.from, "responding party")?;
        validate_optional_url(&meta.public_record)?;
        let received = timestamp(&meta.received_at)?;
        ensure!(&received >= created, "response precedes article");
        result.push(Response {
            display_date: display_date(&received),
            repository_url: format!("{REPO}/{id}/in/{name}"),
            meta, received,
        });
    }
    result.sort_by(|a, b| a.received.cmp(&b.received).then_with(|| a.repository_url.cmp(&b.repository_url)));
    Ok(result)
}

fn load_article(parser: &Path, dir: &Path) -> Result<Article> {
    let id = dir.file_name().and_then(|n| n.to_str()).context("invalid article directory")?;
    ensure!(slug(id), "invalid article directory slug: {id}");
    let path = dir.join("article.md");
    let doc = parse(parser, &path)?;
    let meta: ArticleMeta = typed(doc.metadata, &path)?;
    ensure!(meta.slug == id, "article slug must match directory: {id}");
    for (value, field) in [(&meta.title, "title"), (&meta.description, "description"),
        (&meta.author, "author"), (&meta.category, "category")] { nonempty(value, field)?; }
    ensure!(!meta.language.is_empty() && meta.language.len() <= 63 &&
        meta.language.split('-').all(|s| !s.is_empty() && s.len() <= 8 && s.bytes().all(|b| b.is_ascii_alphanumeric())),
        "invalid language tag");
    for tag in &meta.tags { nonempty(tag, "tag")?; }
    for citation in &meta.citations { public_url(citation)?; }
    let created = timestamp(&meta.written_at)?;
    let published = meta.published_at.as_deref().map(timestamp).transpose()?;
    let modified = meta.modified_at.as_deref().map(timestamp).transpose()?;
    if let Some(date) = published { ensure!(date >= created, "publication precedes writing"); }
    if let Some(date) = modified { ensure!(date >= created, "modification precedes writing"); }
    ensure!(!doc.plain_text.trim().is_empty(), "empty article: {id}");
    let status_path = dir.join("status.md");
    let status_doc = parse(parser, &status_path)?;
    ensure!(status_doc.plain_text.trim().is_empty(), "status.md is metadata only");
    let state: StatusMeta = typed(status_doc.metadata, &status_path)?;
    if let Some(thread) = &state.tracked_thread {
        let last = timestamp(&thread.last_message_at)?;
        ensure!(last >= created, "last tracked message precedes writing");
    }
    let sent = !state.sends.is_empty() || state.tracked_thread.as_ref().is_some_and(|thread| thread.sent_messages > 0);
    ensure!((state.status == Status::Sent) == sent,
        "sent status requires a recipient dispatch or sent message in the tracked thread");
    let mut prior = created;
    for send in &state.sends {
        let at = timestamp(&send.at)?;
        ensure!(at >= prior, "send records must be chronological and follow writing");
        prior = at;
        nonempty(&send.recipient, "send recipient")?;
        nonempty(&send.method, "send method")?;
        if let Some(reference) = &send.reference { nonempty(reference, "send reference")?; }
        validate_optional_url(&send.public_record)?;
    }
    let responses = responses(parser, &dir.join("in"), id, &created)?;
    let permalink = format!("/articles/{id}/");
    let canonical = format!("{ORIGIN}{permalink}");
    Ok(Article {
        display_date: written_display(&created, meta.written_zone.as_deref())?,
        status: match state.status { Status::Written => "Written", Status::Sent => "Sent" },
        status_code: match state.status { Status::Written => "written", Status::Sent => "sent" },
        tracked_thread: state.tracked_thread, sends: state.sends,
        responses, meta, created, permalink, canonical,
        html: doc.html, headings: doc.headings, links: doc.links,
        word_count: doc.plain_text.split_whitespace().count(),
    })
}

fn load_articles(parser: &Path, data: &Path) -> Result<Vec<Article>> {
    let mut articles = Vec::new();
    let mut seen = BTreeSet::new();
    for entry in entries(data)? {
        let kind = entry.file_type()?;
        if entry.file_name() == "README.md" && kind.is_file() { continue; }
        ensure!(kind.is_dir(), "unexpected data entry: {}", entry.path().display());
        let article = load_article(parser, &entry.path()).with_context(|| format!("loading {}", entry.path().display()))?;
        ensure!(seen.insert(article.meta.slug.clone()), "duplicate slug");
        articles.push(article);
    }
    articles.sort_by(|a, b| b.created.cmp(&a.created).then_with(|| a.meta.slug.cmp(&b.meta.slug)));
    Ok(articles)
}

fn article_schema(article: &Article) -> Value {
    let meta = &article.meta;
    let mut data = json!({
        "@type": "Article",
        "@id": format!("{}#article", article.canonical),
        "url": article.canonical,
        "mainEntityOfPage": {"@id": article.canonical},
        "isPartOf": {"@id": format!("{ORIGIN}/#website")},
        "name": meta.title,
        "headline": meta.title,
        "description": meta.description,
        "author": {"@type": "Person", "name": meta.author},
        "dateCreated": meta.written_at,
        "inLanguage": meta.language,
        "articleSection": meta.category,
        "keywords": meta.tags,
        "wordCount": article.word_count
    });
    if let Some(value) = &meta.published_at { data["datePublished"] = json!(value); }
    if let Some(value) = &meta.modified_at { data["dateModified"] = json!(value); }
    if !meta.citations.is_empty() { data["citation"] = json!(meta.citations); }
    if !article.responses.is_empty() {
        // Responses are distinct works about the article, not parts of its
        // original text. Receipt time is not publication or authorship time.
        data["subjectOf"] = json!(article.responses.iter().map(|response| {
            let mut message = json!({
                "@type": "Message",
                "@id": response.repository_url,
                "url": response.repository_url,
                "name": response.meta.title,
                "about": {"@id": format!("{}#article", article.canonical)},
                "dateReceived": response.meta.received_at
            });
            if let Some(record) = &response.meta.public_record {
                message["citation"] = json!(record);
            }
            message
        }).collect::<Vec<_>>());
    }
    data
}

// JSON inside an HTML raw-text script element must not contain literal '<'.
// In particular this prevents metadata from closing the JSON-LD script.
fn script_json(value: &Value) -> Result<String> {
    Ok(serde_json::to_string(value)?.replace('&', "\\u0026").replace('<', "\\u003c")
        .replace('>', "\\u003e").replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029"))
}

fn templates() -> Result<Environment<'static>> {
    let mut env = Environment::new();
    env.set_undefined_behavior(UndefinedBehavior::Strict);
    env.add_template("layout.html", include_str!("../templates/layout.html"))?;
    env.add_template("full-article.html", include_str!("../templates/full-article.html"))?;
    env.add_template("homepage.html", include_str!("../templates/homepage.html"))?;
    env.add_template("article.html", include_str!("../templates/article.html"))?;
    Ok(env)
}

fn website_schema() -> Value {
    json!({"@type":"WebSite","@id":format!("{ORIGIN}/#website"),"url":format!("{ORIGIN}/"),
        "name":SITE_TITLE})
}

fn page_schema(canonical: &str, title: &str, description: &str, language: &str,
    article: Option<&Article>) -> Value {
    let mut page = json!({"@type":"WebPage","@id":canonical,"url":canonical,
        "name":title,"description":description,"inLanguage":language,
        "isPartOf":{"@id":format!("{ORIGIN}/#website")}});
    if let Some(article) = article {
        page["mainEntity"] = json!({"@id":format!("{}#article", article.canonical)});
    }
    page
}

#[derive(Serialize)]
struct ReadingScores {
    speaking: u32,
    typing: u32,
    #[serde(serialize_with = "expressivity::serialize_signed")]
    expressivity: i8, // signed half-units from the center of the love diagram
}

struct ThemeComparison {
    default_theme: Option<&'static str>,
    light_percent: String,
    dark_percent: String,
}

fn compare_readings(light: &ReadingScores, dark: &ReadingScores) -> ThemeComparison {
    // Split each measure's vote between the two readings. For effort the lower
    // score earns the larger share, so its numerator is the other reading's effort.
    let votes = [
        (dark.speaking, light.speaking),
        (dark.typing, light.typing),
        (u32::from(light.expressivity.unsigned_abs()), u32::from(dark.expressivity.unsigned_abs())),
    ];
    let mut light_points = 0;
    let mut denominator = 1;
    for (light_vote, dark_vote) in votes {
        let (share, total) = match (light_vote, dark_vote) {
            (0, 0) => (1, 2),
            _ => (u128::from(light_vote), u128::from(light_vote) + u128::from(dark_vote)),
        };
        // Add share/total exactly so even a very close result has the correct winner.
        light_points = light_points * total + denominator * share;
        denominator *= total;
    }
    let total_points = votes.len() as u128 * denominator;
    let dark_points = total_points - light_points;
    let default_theme = match light_points.cmp(&dark_points) {
        std::cmp::Ordering::Greater => Some("light"),
        std::cmp::Ordering::Less => Some("dark"),
        std::cmp::Ordering::Equal => None,
    };
    let light_tenths = (1000 * light_points + total_points / 2) / total_points;
    let percent = |tenths: u128| format!("{}.{}", tenths / 10, tenths % 10);
    ThemeComparison {
        default_theme,
        light_percent: percent(light_tenths),
        dark_percent: percent(1000 - light_tenths),
    }
}

fn render_site(articles: &[Article]) -> Result<Vec<(PathBuf, String)>> {
    let env = templates()?;
    let mut pages = Vec::new();
    let home_url = format!("{ORIGIN}/");
    let home_page = page_schema(&home_url, SITE_TITLE, HOME_DESCRIPTION, "en", None);
    let dark = typing::measure(DARK_SYLLABLES)?;
    let light = typing::measure(LIGHT_SYLLABLES)?;
    let light_scores = ReadingScores { speaking: LIGHT_SPEAKING, typing: light.typing.score, expressivity: expressivity::LIGHT.half_units };
    let dark_scores = ReadingScores { speaking: DARK_SPEAKING, typing: dark.typing.score, expressivity: expressivity::DARK.half_units };
    let comparison = compare_readings(&light_scores, &dark_scores);
    let love = expressivity::diagram();
    let homepage = json!({
        "home_words": dark.words, "light_home_words": light.words,
        "scores": { "light": light_scores, "dark": dark_scores }, "default_theme": comparison.default_theme,
        "love_forms": love.forms, "love_outline": love.outline, "love_markers": love.markers,
        "light_percent": comparison.light_percent, "dark_percent": comparison.dark_percent,
        "dark_typing": dark.typing, "light_typing": light.typing,
        "canonical": home_url, "page_type": "website",
        "page_title": SITE_TITLE, "description": HOME_DESCRIPTION, "language": "en",
        "structured": script_json(&json!({"@context":"https://schema.org","@graph":[website_schema(), home_page]}))?
    });
    pages.push((PathBuf::from("index.html"),
        env.get_template("homepage.html")?.render(TemplateValue::from_serialize(homepage))?));
    for article in articles {
        let context = json!({
            "article": article, "canonical": article.canonical, "page_type": "article",
            "page_title": article.meta.title, "description": article.meta.description, "language": article.meta.language,
            "structured": script_json(&json!({"@context":"https://schema.org","@graph":[
                website_schema(), page_schema(&article.canonical, &article.meta.title,
                    &article.meta.description, &article.meta.language, Some(article)), article_schema(article)]}))?
        });
        pages.push((PathBuf::from(format!("articles/{}/index.html", article.meta.slug)),
            env.get_template("article.html")?.render(TemplateValue::from_serialize(context))?));
    }
    pages.push((PathBuf::from("style.css"), include_str!("../assets/style.css").to_owned()));
    pages.push((PathBuf::from("common.css"), include_str!("../assets/common.css").to_owned()));
    if !articles.is_empty() {
        pages.push((PathBuf::from("article.css"), include_str!("../assets/article.css").to_owned()));
    }
    Ok(pages)
}

fn generate(articles: &[Article], out: &Path) -> Result<()> {
    ensure!(!out.exists(), "output directory must not exist: {}", out.display());
    let pages = render_site(articles)?;
    // Validate and render every page before writing any output. The caller builds
    // into a fresh staging directory and promotes only after success.
    fs::create_dir(out)?;
    for (path, content) in pages {
        let target = out.join(path);
        fs::create_dir_all(target.parent().context("output parent")?)?;
        fs::write(target, content)?;
    }
    fs::write(out.join("GRWTSK Logo Sprite.webp"), include_bytes!("../assets/GRWTSK Logo Sprite.webp"))?;
    println!("Generated {} article(s) and homepage", articles.len());
    Ok(())
}

fn main() -> Result<()> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    match args.as_slice() {
        [flag, out] if flag == "--homepage" => generate(&[], Path::new(out)),
        [parser, data, out] => {
            let articles = load_articles(Path::new(parser), Path::new(data))?;
            generate(&articles, Path::new(out))
        }
        _ => bail!("usage: site-generator --homepage <new-output-dir> or site-generator <markdown-parser> <articles-dir> <new-output-dir>"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn slug_and_timestamp_validation() {
        assert!(slug("letter-2026"));
        for s in ["../a", "A", "a--b", "-a", "a/", "a.b", ""] { assert!(!slug(s)); }
        assert!(timestamp("2026-11-24T01:21:26-08:00").is_ok());
        assert!(timestamp("2026-11-24T01:21:26").is_err());
    }
    #[test]
    fn written_zone_is_explicit_and_matches_offset() {
        let date = timestamp("2026-11-24T01:21:26-08:00").unwrap();
        assert_eq!(written_display(&date, Some("PST")).unwrap(), "November 24, 2026 · 01:21:26 PST");
        assert!(written_display(&date, Some("PDT")).is_err());
        assert!(written_display(&date, None).unwrap().ends_with("-08:00"));
    }
    #[test]
    fn json_ld_is_script_safe() {
        let original = json!({"title":"</script><script>alert(1)</script>&\u{2028}"});
        let encoded = script_json(&original).unwrap();
        assert!(!encoded.contains('<'));
        assert_eq!(serde_json::from_str::<Value>(&encoded).unwrap(), original);
    }
    #[test]
    fn each_measure_gets_one_third_and_favors_its_intended_direction() {
        let scores = |speaking, typing, expressivity| ReadingScores { speaking, typing, expressivity };
        let reference = scores(0, 0, 0);
        for (candidate, winner, percent) in [
            (scores(1, 0, 0), "dark", "33.3"),
            (scores(0, 1000, 0), "dark", "33.3"),
            (scores(0, 0, 1), "light", "66.7"),
        ] {
            let result = compare_readings(&candidate, &reference);
            assert_eq!(result.default_theme, Some(winner));
            assert_eq!(result.light_percent, percent);
        }
        let tie = compare_readings(&scores(1, 8, 1), &scores(0, 8, 0));
        assert_eq!(tie.default_theme, None);
        assert_eq!(tie.light_percent, "50.0");
        assert_eq!(compare_readings(&reference, &reference).default_theme, None);
        for factor in [1, 1000] {
            let winner = compare_readings(&scores(3, 3 * factor, 1), &scores(2, 2 * factor, 0));
            assert_eq!(winner.default_theme, Some("light"));
            assert_eq!(winner.light_percent, "60.0");
        }
        let close = compare_readings(&scores(u32::MAX, u32::MAX, 1), &scores(u32::MAX - 1, u32::MAX, 1));
        assert_eq!(close.light_percent, close.dark_percent);
        assert_eq!(close.default_theme, Some("dark"));
    }
    #[test]
    fn expressivity_contributes_its_absolute_distance() {
        let reading = |expressivity| ReadingScores { speaking: 14, typing: 63, expressivity };
        assert_eq!(compare_readings(&reading(-2), &reading(2)).default_theme, None);
        assert_eq!(compare_readings(&reading(-1), &reading(0)).default_theme, Some("light"));

        let light = ReadingScores { speaking: 20, typing: 107, expressivity: expressivity::LIGHT.half_units };
        let dark = reading(expressivity::DARK.half_units);
        let combined = compare_readings(&light, &dark);
        assert_eq!(json!(light)["expressivity"], "−0.5");
        assert_eq!(json!(dark)["expressivity"], "+1");
        assert_eq!(combined.light_percent, "37.2");
        assert_eq!(combined.dark_percent, "62.8");
    }
    #[test]
    fn homepage_displays_its_words_without_articles() {
        let pages = render_site(&[]).unwrap();
        let (_, main) = pages[0].1.split_once("<main").unwrap();
        let (main, _) = main.split_once("</main>").unwrap();
        assert!(main.contains("A doctor tried to kill me. I bled so."));
        assert!(main.contains("A doctor tried to put out my light. How it poured from me."));
        assert!(!main.contains("<article"));
    }
}
