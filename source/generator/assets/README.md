# Stylesheet

[style.css](style.css) styles both page templates.
It is embedded in the Rust binary, emitted during generation, and processed
by Vite into the production CSS asset.

## Approved visual contract

The homepage uses one-inch Georgia type with a default-size serif subtitle.
Its borderless footer spans the viewport and casts a contrasting shadow at
0.13% opacity with a half-inch spread. The logo is 48 CSS pixels square.
Its position in the footer compensates for the crescent’s leftward weight.
Each PNG contains two side-by-side frames
with matching transparency. The left frame supplies the light appearance, and
the right frame exchanges white and charcoal for dark mode. The main text
scrolls above the footer on short screens.

Export each size from the layered Pixelmator master. The 1×, 2×, 3× and 4×
sprites are 96×48, 192×96, 288×144 and 384×192 pixels. CSS selects a sprite
by screen density and uses the [2× PNG](grwtsk-sprite.png) as the fallback.
The 144-pixel frame covers densities reported by at least 87.8% of the
24.87 million Firefox clients in Mozilla’s study. The study does not establish
worldwide coverage among devices still receiving security updates.
[Mozilla study](https://fingerprinting.study/) · [Published density counts](https://fingerprinting.study/test/data/screen.json)

Article permalinks retain the original correspondence layout. Preserve the 720px maximum reading column, 48px total desktop
gutter, 64px top inset, 19px Georgia body at 1.68 line height, 14px stacked
correspondence metadata, original heading scale and spacing, muted color
palette and footer. At 560px or narrower use the original 40px total
gutter, 30px top inset and 17px body. Maintain the original light/dark
and print rules. The definition list retains the visual appearance of
the original four lines; semantic changes must not introduce new borders,
cards or columns. New article types may use the additive table, image,
blockquote and code styles.

The article design uses a single article
column, serif body text, compact correspondence metadata, responsive line
length, accessible links, automatic light/dark color schemes and a print
stylesheet.

Change this file for type size, spacing, widths, borders and contrast.
Keep focus outlines visible, allow text to wrap, make tables and code
scroll safely on small screens, and check zoom, dark mode and print.
Do not put different styles into different article data files or embed
remote trackers, scripts or fonts.

To review a change from the repository root:

```sh
npm --prefix source/web run dev
```

After an edit to the embedded stylesheet, restart generation/development
so Rust recompiles it. Check both the homepage and an article permalink.
Run the [site tests](../../web/test/README.md) before publishing.

[Templates](../templates/README.md) · [Generator guide](../README.md).
