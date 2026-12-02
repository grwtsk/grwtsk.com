# Stylesheet

The homepage loads [style.css](style.css), which imports the base styles from
[common.css](common.css). Rust embeds the source stylesheets and Vite bundles
the CSS and PNG assets for delivery. [article.css](article.css) is the
separate stylesheet for the offline article renderer.

## Approved visual contract

The homepage uses one-inch Georgia type with a default-size serif subtitle.
Light mode and print show redacted wording. Dark mode shows the original.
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

The offline article stylesheet owns the reading column, correspondence
metadata, send and response histories, and return link. Keep these
selectors in the offline entry. The homepage imports only the shared base.
Check keyboard focus, tooltip placement, zoom and printing when changing
the homepage layout.

To review a change from the repository root:

```sh
npm --prefix source/web run dev
```

After an edit to the embedded stylesheet, restart generation/development
so Rust recompiles it. Check the homepage in both color schemes.
Run the [site tests](../../web/test/README.md) before publishing.

[Templates](../templates/README.md) · [Generator guide](../README.md).
