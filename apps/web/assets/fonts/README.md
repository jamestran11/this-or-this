# Fonts for generated images

Used only by `src/app/polls/[id]/opengraph-image.tsx` (link preview images). The site itself loads
its fonts through `next/font`, which can't be reused for generated images: those need the font files.

| File | Font | Source |
| --- | --- | --- |
| `BricolageGrotesque-ExtraBold.woff` | Bricolage Grotesque, weight 800, Latin | Fontsource (`bricolage-grotesque`, latin-800-normal) |
| `Inter-SemiBold.woff` | Inter, weight 600, Latin | Fontsource (`inter`, latin-600-normal) |

Both fonts are licensed under the SIL Open Font License 1.1 (https://openfontlicense.org), which
allows bundling them with software.
