# Stylesheet

The homepage loads [style.css](style.css), which imports the base styles from
[common.css](common.css). Rust embeds the source stylesheets and Vite bundles
the CSS and WebP asset for delivery. [article.css](article.css) is the
separate stylesheet for the offline article renderer.

## Approved visual contract

The homepage uses one-inch Georgia type with a default-size serif subtitle.
Light mode and print carry the image of light through both sentences.
Dark mode shows the original wording.
Its borderless footer spans the viewport and casts a contrasting shadow at
0.87% opacity with a half-inch spread. The logo is 48 CSS pixels square.
The logo is centered in its footer slot. A circular CSS gradient shows
through the sprite’s translucent right rim to balance the crescent on the left.
The site serves the supplied [WebP sprite](GRWTSK%20Logo%20Sprite.webp)
byte-for-byte at every display density. CSS selects its left frame for light
mode and print, and its right frame for dark mode. The main text scrolls
above the footer on short screens.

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
