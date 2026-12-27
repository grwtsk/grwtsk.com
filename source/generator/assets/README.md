# Shell and presentation styles

[style.css](style.css) sizes the presentation area above a fixed footer row.
The footer is 80 CSS pixels high, or 62 at widths up to 560 pixels.
The safe area sits below it. The [original logo](mark.webp) is a static
48-pixel `span.footer-logo` centered in the footer. The shell takes both
backgrounds from the logo sprite. Light mode uses white (`#ffffff`) and
dark mode uses charcoal (`#1e1e1e`). The logo has no loading, playback,
focus or pressed state. The same layout works with JavaScript disabled.

Keep presentation-specific layout, fonts and colors in the shadow root
owned by the [host](../../web/src/README.md). Clearing the host removes
that stylesheet and leaves the footer and mark untouched.

The offline [article stylesheet](article.css) imports [common.css](common.css).
[reading.css](reading.css) is retained with the reading examples. The local
[MIDI monitor](../../web/src/instrument.css) uses the font in this directory
with its [license](Google-Sans-Flex-OFL.txt). None of those styles or font
assets are dependencies of the public shell.

Restart `npm --prefix source/web run dev` after editing embedded assets.
Check both color schemes, mobile orientation, the scriptless page and
removal of the active drawing on replacement with the
[browser tests](../../web/test/README.md).

[Templates](../templates/README.md) · [Generator guide](../README.md)
