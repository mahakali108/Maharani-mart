import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ROOT = process.cwd();

/**
 * Generates supersampled, antialiased raster brand assets directly via native
 * ImageMagick vector drawing (no external rsvg delegate required):
 *   - Theme 8 diagonal gradient (#E6008D -> #7900B8 -> #4B126F)
 *   - Rounded badge mask (or full-bleed for maskable/splash)
 *   - Crisp white Shopping Bag silhouette + arched carry handle
 *   - Accent Gold (#FFD84D) 3-peak Maharani Crown emblem
 */

function diagonalThreeStopArgs(S, c1, c2, c3) {
  return [
    '-size', `${S}x${S}`,
    'xc:',
    '-sparse-color', 'Bilinear',
    `0,0 ${c1}  ${S},0 ${c2}  0,${S} ${c2}  ${S},${S} ${c3}`,
  ];
}

function ensureParent(filePath) {
  mkdirSync(dirname(filePath), { recursive: true });
}

function buildMasterIconPng(outPng, mode = 'rounded') {
  // Draw on a 1024x1024 supersampled canvas so downscaling produces razor-sharp edges.
  const S = 1024;
  // Scale factor for inner shopping bag + crown (safe zone for maskable / adaptive foreground)
  const scale = mode === 'foreground' ? 0.62 : mode === 'maskable' ? 0.78 : 0.92;
  const tx = (x) => Math.round(512 + (x - 512) * scale);
  const ty = (y) => Math.round(512 + (y - 512) * scale);
  const ts = (v) => Math.max(2, Math.round(v * scale));

  const bagDraw = [
    // Arched bag handle
    `stroke #FFFFFF fill none stroke-width ${ts(54)} stroke-linecap round`,
    `path 'M ${tx(384)},${ty(376)} L ${tx(384)},${ty(308)} A ${ts(128)},${ts(128)} 0 0,1 ${tx(640)},${ty(308)} L ${tx(640)},${ty(376)}'`,
    // White trapezoid shopping bag with rounded corners
    `stroke none fill #FFFFFF`,
    `path 'M ${tx(312)},${ty(340)} Q ${tx(284)},${ty(340)} ${tx(280)},${ty(368)} L ${tx(248)},${ty(756)} Q ${tx(245)},${ty(812)} ${tx(302)},${ty(812)} L ${tx(722)},${ty(812)} Q ${tx(779)},${ty(812)} ${tx(776)},${ty(756)} L ${tx(744)},${ty(368)} Q ${tx(740)},${ty(340)} ${tx(712)},${ty(340)} Z'`,
    // Royal purple handle rivets
    `fill #7900B8`,
    `circle ${tx(384)},${ty(396)} ${tx(384)},${ty(396 + 26)}`,
    `circle ${tx(640)},${ty(396)} ${tx(640)},${ty(396 + 26)}`,
    // Maharani 3-peak Accent Gold (#FFD84D) crown inside bag
    `stroke #4B126F stroke-width ${ts(18)} stroke-linejoin round fill #FFD84D`,
    `polygon ${tx(360)},${ty(676)} ${tx(390)},${ty(514)} ${tx(466)},${ty(580)} ${tx(512)},${ty(474)} ${tx(558)},${ty(580)} ${tx(634)},${ty(514)} ${tx(664)},${ty(676)}`,
    // Crown base band
    `stroke none fill #7900B8`,
    `roundrectangle ${tx(360)},${ty(698)} ${tx(664)},${ty(738)} ${ts(18)},${ts(18)}`,
    // Crown jewels
    `fill #FFD84D circle ${tx(512)},${ty(442)} ${tx(512)},${ty(442 + 24)}`,
    `fill #E6008D circle ${tx(386)},${ty(484)} ${tx(386)},${ty(484 + 20)}`,
    `fill #E6008D circle ${tx(638)},${ty(484)} ${tx(638)},${ty(484 + 20)}`,
  ];

  if (mode === 'foreground') {
    execFileSync('convert', [
      '-size', `${S}x${S}`, 'xc:none',
      '-draw', bagDraw.join(' '),
      outPng,
    ]);
    return;
  }

  const gradArgs = diagonalThreeStopArgs(S, '#E6008D', '#7900B8', '#4B126F');

  if (mode === 'maskable') {
    execFileSync('convert', [
      ...gradArgs,
      '-draw', bagDraw.join(' '),
      outPng,
    ]);
    return;
  }

  // Rounded badge icon (transparent corners)
  execFileSync('convert', [
    '(',
    ...gradArgs,
    '-draw', bagDraw.join(' '),
    ')',
    '(',
    '-size', `${S}x${S}`, 'xc:none',
    '-fill', 'white',
    '-draw', `roundrectangle 0,0 ${S - 1},${S - 1} 224,224`,
    ')',
    '-alpha', 'off',
    '-compose', 'CopyOpacity',
    '-composite',
    outPng,
  ]);
}

function buildSplashPng(outPng, dark = false) {
  const S = 1280;
  const masterFg = '/tmp/mb-master-fg.png';
  buildMasterIconPng(masterFg, dark ? 'rounded' : 'foreground');
  const bgArgs = dark
    ? diagonalThreeStopArgs(S, '#24152F', '#1D1128', '#160D20')
    : diagonalThreeStopArgs(S, '#E6008D', '#7900B8', '#4B126F');
  execFileSync('convert', [
    ...bgArgs,
    '(', masterFg, '-resize', '420x420', ')',
    '-gravity', 'center',
    '-composite',
    outPng,
  ]);
}

function resizeFrom(masterPng, relOut, sizePx, extraArgs = []) {
  const absOut = join(ROOT, relOut);
  ensureParent(absOut);
  execFileSync('convert', [
    masterPng,
    '-filter', 'Lanczos',
    '-resize', `${sizePx}x${sizePx}`,
    ...extraArgs,
    absOut,
  ]);
  return statSync(absOut).size;
}

const masterRounded = '/tmp/mb-master-rounded.png';
const masterMaskable = '/tmp/mb-master-maskable.png';
const masterForeground = '/tmp/mb-master-foreground.png';

buildMasterIconPng(masterRounded, 'rounded');
buildMasterIconPng(masterMaskable, 'maskable');
buildMasterIconPng(masterForeground, 'foreground');

// 1. PWA & Web icons
resizeFrom(masterRounded, 'public/icons/icon-192.png', 192);
resizeFrom(masterRounded, 'public/icons/icon-512.png', 512);
resizeFrom(masterMaskable, 'public/icons/icon-maskable-512.png', 512);
resizeFrom(masterRounded, 'public/apple-touch-icon.png', 180);
resizeFrom(masterRounded, 'public/favicon.ico', 48, ['-define', 'icon:auto-resize=48,32,16']);

// 2. Canonical source assets in resources/
resizeFrom(masterRounded, 'resources/icon-only.png', 1024);
resizeFrom(masterForeground, 'resources/icon-foreground.png', 1024);
execFileSync('convert', [
  ...diagonalThreeStopArgs(1024, '#E6008D', '#7900B8', '#4B126F'),
  join(ROOT, 'resources/icon-background.png'),
]);
buildSplashPng(join(ROOT, 'resources/splash.png'), false);
buildSplashPng(join(ROOT, 'resources/splash-dark.png'), true);

// 3. Android launcher mipmaps (lossless WebP < 60KB each per android-size-guardrails.test.ts)
const mipmapDensities = [
  ['mipmap-mdpi', 48, 108],
  ['mipmap-hdpi', 72, 162],
  ['mipmap-xhdpi', 96, 216],
  ['mipmap-xxhdpi', 144, 324],
  ['mipmap-xxxhdpi', 192, 432],
];

for (const [folder, legacySize, fgSize] of mipmapDensities) {
  const base = `android/app/src/main/res/${folder}`;
  const s1 = resizeFrom(masterRounded, `${base}/ic_launcher.webp`, legacySize, ['-define', 'webp:lossless=true']);
  const s2 = resizeFrom(masterRounded, `${base}/ic_launcher_round.webp`, legacySize, ['-define', 'webp:lossless=true']);
  const s3 = resizeFrom(masterForeground, `${base}/ic_launcher_foreground.webp`, fgSize, ['-define', 'webp:lossless=true']);
  if (Math.max(s1, s2, s3) >= 60_000) {
    throw new Error(`${folder} exceeded 60KB guardrail: ${s1}, ${s2}, ${s3}`);
  }
}

for (const tmp of [masterRounded, masterMaskable, masterForeground, '/tmp/mb-master-fg.png']) {
  try { unlinkSync(tmp); } catch {}
}

console.log('Generated all PWA, web, splash, and Android launcher Shopping Bag + Crown assets.');
