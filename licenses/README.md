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
| Liberation Sans 2.1.5 | SIL OFL 1.1 | liberation-fonts-ttf-2.1.5, `LICENSE` |
| Lilita One | SIL OFL 1.1 | google/fonts, `ofl/lilitaone/OFL.txt` |
| Nunito | SIL OFL 1.1 | google/fonts, `ofl/nunito/OFL.txt` |
| Virgil | SIL OFL 1.1 | the font's own copyright and license fields |
| Xiaolai SC | SIL OFL 1.1 | lxgw/kose-font, `OFL.txt` |

The `Assistant-*.woff2` files in the root of `dist/` are the Assistant
font, put there by esbuild for Excalidraw's style sheet.

Excalidraw ships Liberation Sans 1.05, which is under the GPL 2. The
build puts release 2.1.5 in its place, under the OFL, with the same
metrics: `fonts/Liberation/LiberationSans-Regular.woff2` is
`LiberationSans-Regular.ttf` from `liberation-fonts-ttf-2.1.5.tar.gz`
(sha256 `7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0`,
github.com/liberationfonts/liberation-fonts), converted to woff2 with
fontTools, nothing else changed.
