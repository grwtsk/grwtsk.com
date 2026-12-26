# Stylesheet

The homepage loads [style.css](style.css), which imports the base styles from
[common.css](common.css). Rust embeds the source stylesheets and Vite bundles
the CSS and WebP asset for delivery. [article.css](article.css) is the
separate stylesheet for the offline article renderer.

## Homepage and fallback

The [Zero Locus components](../../web/src/README.md) supply the active
player's styling. Edit the browser source for the arcs, prime points and
playback state. The generator stylesheet supplies the shared
paper and ink colors from first paint. The 48 CSS pixel logo sits at bottom
center in a fixed 80px toolbar, or 62px at widths up to 560px. The bottom
safe area sits below the toolbar. The logo toggles playback and stays
static when scripting is disabled. At rest the
[WebP sprite](GRWTSK%20Logo%20Sprite.webp) uses its left frame on dark
displays and its right frame on light displays. Playback swaps frames.
The build preserves the supplied WebP and Google Sans Flex font byte for
byte and includes the font license.

The offline article stylesheet owns the reading column, correspondence
metadata, send and response histories, and return link. Keep these
selectors in the offline entry. Check the skip link, keyboard focus, zoom and the
scriptless fallback when changing the homepage layout.

To review a change from the repository root:

```sh
npm --prefix source/web run dev
```

After an edit to the embedded stylesheet, restart generation/development
so Rust recompiles it. Check the homepage in both color schemes.
Run the [site tests](../../web/test/README.md) before publishing.

[Templates](../templates/README.md) · [Generator guide](../README.md).
