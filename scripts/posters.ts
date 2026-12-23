import sharp from "sharp";

// Simple cut-paper posters, drawn here so the demo needs no stock photos.
const art = {
  bowls: `<rect width="1200" height="800" fill="#e9b44c"/>
    <circle cx="930" cy="190" r="120" fill="#c8452f"/>
    <path d="M140 430h560a280 280 0 0 1-560 0z" fill="#1f4e5f"/>
    <ellipse cx="420" cy="430" rx="280" ry="58" fill="#f6ead2"/>
    <path d="M250 430c60-40 90 40 170 0s100 34 160-4" stroke="#c98a2b" stroke-width="16" fill="none" stroke-linecap="round"/>
    <circle cx="350" cy="418" r="24" fill="#5b8c3e"/><circle cx="480" cy="438" r="18" fill="#c8452f"/>
    <path d="M620 560h400a200 200 0 0 1-400 0z" fill="#8c1c3a"/>
    <ellipse cx="820" cy="560" rx="200" ry="40" fill="#f6ead2"/>
    <path d="M560 120 780 470M620 100 820 460" stroke="#5a3a22" stroke-width="15" stroke-linecap="round"/>`,
  coffee: `<rect width="1200" height="800" fill="#d8c3a5"/>
    <rect y="560" width="1200" height="240" fill="#6b4226"/>
    <path d="M440 250h320l-34 360a40 40 0 0 1-40 36H514a40 40 0 0 1-40-36z" fill="#fbf5ea"/>
    <path d="M455 400h290l-20 210a40 40 0 0 1-40 36H514a40 40 0 0 1-40-36z" fill="#3b2116"/>
    <path d="M461 460h278l-14 150a40 40 0 0 1-40 36H514a40 40 0 0 1-40-36z" fill="#e7cfa6"/>
    <rect x="410" y="214" width="380" height="42" rx="12" fill="#8f979c"/>
    <path d="M480 100h240l-26 114H506z" fill="#aab2b7"/><rect x="460" y="76" width="280" height="28" rx="10" fill="#8f979c"/>
    <circle cx="180" cy="180" r="90" fill="#c8452f"/>`,
  lanterns: `<rect width="1200" height="800" fill="#17223b"/>
    <path d="M0 150Q600 330 1200 110" stroke="#6b7899" stroke-width="5" fill="none"/>
    ${[
      [170, 200, "#d9442f", 1],
      [420, 252, "#e9b44c", 1.25],
      [700, 246, "#c23b6b", 1.05],
      [980, 180, "#e87a3a", 1.35],
    ]
      .map(
        ([x, y, c, s]) =>
          `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-26" y="0" width="52" height="16" fill="#0d1526"/><ellipse cy="100" rx="86" ry="88" fill="${c}"/><ellipse cy="100" rx="44" ry="88" fill="#fff" opacity=".16"/><rect x="-26" y="184" width="52" height="14" fill="#0d1526"/><path d="M0 198v64" stroke="${c}" stroke-width="7"/></g>`,
      )
      .join("")}
    <path d="M0 700h1200v100H0z" fill="#0d1526"/>`,
  wheel: `<rect width="1200" height="800" fill="#cfd8d3"/>
    <ellipse cx="600" cy="650" rx="430" ry="92" fill="#5a6b64"/><ellipse cx="600" cy="628" rx="430" ry="92" fill="#7d9188"/>
    <path d="M430 610c-90-130-70-260 30-330h280c100 70 120 200 30 330z" fill="#b5613c"/>
    <path d="M404 520c120 34 270 34 392 0M390 440c130 34 290 34 420 0M412 360c110 28 266 28 376 0" stroke="#97492a" stroke-width="10" fill="none"/>
    <ellipse cx="600" cy="280" rx="140" ry="32" fill="#7c3a20"/><ellipse cx="600" cy="610" rx="170" ry="30" fill="#97492a"/>
    <circle cx="1010" cy="170" r="80" fill="#f2efe6"/>`,
  glaze: `<rect width="1200" height="800" fill="#f1e9dc"/>
    ${[
      [190, "#2f5d62"],
      [450, "#c9704a"],
      [710, "#e0b04f"],
      [970, "#5b7f95"],
    ]
      .map(
        ([x, c], i) =>
          `<g transform="translate(${x} ${i % 2 ? 230 : 290})"><path d="M-80 0h160v250a60 60 0 0 1-60 60h-40a60 60 0 0 1-60-60z" fill="#e2d5c0"/><path d="M-80 0h160v130c-26 50-44-10-70 30s-52-20-90 6z" fill="${c}"/><ellipse rx="80" ry="20" fill="#3a332b"/><path d="M80 60c74-6 74 120 0 116" stroke="#e2d5c0" stroke-width="20" fill="none"/></g>`,
      )
      .join("")}
    <rect y="610" width="1200" height="190" fill="#8a6a4f"/>`,
  kiln: `<rect width="1200" height="800" fill="#26262c"/>
    <path d="M250 800V400a350 350 0 0 1 700 0v400z" fill="#a4553a"/>
    <path d="M360 800V430a240 240 0 0 1 480 0v370z" fill="#1c1413"/>
    <path d="M420 800c-20-150 80-170 70-300 80 60 90 130 80 180 40-40 50-90 40-140 90 80 130 160 110 260z" fill="#ec7a2c"/>
    <path d="M500 800c-10-90 50-100 50-180 60 50 100 100 80 180z" fill="#f8c64f"/>
    <path d="M250 520h110M270 640h90M840 520h110M840 640h90" stroke="#7c3b26" stroke-width="10"/>`,
};

export type Poster = keyof typeof art;
export const posters = Object.keys(art) as Poster[];

export async function renderPoster(name: Poster): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800">${art[name]}</svg>`;
  return sharp(Buffer.from(svg))
    .resize(1200, 800)
    .webp({ quality: 86 })
    .toBuffer();
}
