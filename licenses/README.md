# Font licenses

The fonts in this folder come with Excalidraw 0.18.0, which ships them
without their license texts. Each folder holds the license of the font
beside it. The build copies these texts into `dist/fonts/`.

| Font | License | Text taken from |
| --- | --- | --- |
| Assistant | SIL OFL 1.1 | google/fonts, `ofl/assistant/OFL.txt` |
| Cascadia Code | SIL OFL 1.1 | microsoft/cascadia-code, `LICENSE` |
| Comic Shanns | MIT | the font's own copyright field |
| Excalifont | SIL OFL 1.1 | copyright line from the font; Excalidraw states OFL 1.1 at plus.excalidraw.com/excalifont |
| Liberation Sans 1.05 | GPL 2 with font exception | Liberation 1.x `License.txt`, as Debian ships it in `fonts-liberation-sans-narrow` |
| Lilita One | SIL OFL 1.1 | google/fonts, `ofl/lilitaone/OFL.txt` |
| Nunito | SIL OFL 1.1 | google/fonts, `ofl/nunito/OFL.txt` |
| Virgil | SIL OFL 1.1 | the font's own copyright and license fields |
| Xiaolai SC | SIL OFL 1.1 | lxgw/kose-font, `OFL.txt` |

The `Assistant-*.woff2` files in the root of `dist/` are the Assistant
font, put there by esbuild for Excalidraw's style sheet.

Liberation Sans is the 1.x release, licensed under the GPL version 2 with
a font exception. The exception keeps a drawing that embeds the font
outside the GPL. Its source is the Liberation fonts 1.x release from
Red Hat, from which Excalidraw made this woff2 file.
