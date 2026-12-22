# Stylesheet

The homepage loads [style.css](style.css), which imports the base styles from
[common.css](common.css). Rust embeds the source stylesheets and Vite bundles
the CSS and WebP asset for delivery. [article.css](article.css) is the
separate stylesheet for the offline article renderer.

## Homepage and fallback

The [Zero Locus components](../../web/src/README.md) supply the active
chamber's styling. Edit the browser source for the geometry, light and dark
palettes and the logo button. The generator stylesheet supplies the original
yellow page and centered footer logo when scripting is disabled. The logo is
48 CSS pixels square. The static fallback uses the right frame of the
[WebP sprite](GRWTSK%20Logo%20Sprite.webp). The active chamber switches
between the two frames when playback or palette changes.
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
