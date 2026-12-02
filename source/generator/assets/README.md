# Stylesheet

The homepage loads [style.css](style.css), which imports the base styles from
[common.css](common.css). Rust embeds the source stylesheets and Vite bundles
the CSS and WebP asset for delivery. [article.css](article.css) is the
separate stylesheet for the offline article renderer.

## Approved visual contract

At standard size, the primary heading uses one-inch Georgia with a
default-size serif subtitle. The heading wording is independent of the
appearance. The reader can choose light imagery or direct testimony in
either color scheme. Print retains the wording selected on screen.
Reading settings adjust text size, spacing and line length. The stylesheet
supports the native controls when JavaScript is disabled.
The borderless screen footer spans the viewport and casts a contrasting shadow at
0.87% opacity with a half-inch spread. The logo is 48 CSS pixels square.
The logo is centered in its footer slot. A circular CSS gradient at 13%
opacity shows through the sprite’s translucent rim.
The site serves the supplied [WebP sprite](GRWTSK%20Logo%20Sprite.webp)
byte-for-byte at every display density. Light mode and print use the sprite’s
dark (right) frame. Dark mode uses its light (left) frame. The main text
scrolls above the footer. In print the footer follows the reading and the
settings controls are hidden.

The offline article stylesheet owns the reading column, correspondence
metadata, send and response histories, and return link. Keep these
selectors in the offline entry. The homepage imports only the shared base.
Check keyboard focus, traffic text wrapping, zoom and printing when changing
the homepage layout.

To review a change from the repository root:

```sh
npm --prefix source/web run dev
```

After an edit to the embedded stylesheet, restart generation/development
so Rust recompiles it. Check the homepage in both color schemes.
Run the [site tests](../../web/test/README.md) before publishing.

[Templates](../templates/README.md) · [Generator guide](../README.md).
