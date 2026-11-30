/**
 * Android visual-parity contracts.
 *
 * WHY THIS FILE EXISTS
 * The redesign's failure mode is not a compile error — it is a screen that
 * quietly keeps its own copy of the brand. A hardcoded `Color(0xFFE6008D)` and a
 * token-driven magenta render identically today, and diverge the moment the
 * approved palette moves: one surface follows, the other stays behind, and
 * nobody notices until a reviewer holds two phones side by side. The same is true
 * of the tagline: a literal string silently stops following the Hindi locale.
 *
 * These are static checks over `android/**` and the token registry. They are
 * complementary to the Robolectric render tests (which prove the layout
 * assembles) and to the Gradle job (which proves it compiles). A green run here
 * says the identity comes from one place; it does not say the screen looks right.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const ANDROID = join(ROOT, 'android');
const SKIP_DIRS = new Set(['build', '.gradle', '.kotlin', '.idea', 'wrapper']);

function kotlinSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) kotlinSources(path, out);
    else if (entry.endsWith('.kt')) out.push(path);
  }
  return out;
}

const SOURCES = kotlinSources(ANDROID)
  .filter((file) => !file.includes('/src/test/') && !file.includes('/src/androidTest/'))
  .map((file) => ({ path: file.slice(ROOT.length + 1), text: readFileSync(file, 'utf8') }));

const read = (relativePath: string) => readFileSync(join(ROOT, relativePath), 'utf8');

/** Strip block and line comments: a KDoc that names the tagline is documentation, not a rendered literal. */
const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('brand identity comes from the token registry, not from screens', () => {
  it('has no hardcoded Theme 8 magenta outside the generated palette', () => {
    // The generated Color.kt at .../theme/Color.kt is the one legal home for a hex.
    const offenders = SOURCES.filter(
      (file) =>
        !file.path.endsWith('core/designsystem/theme/Color.kt') &&
        /0xFFE6008D/i.test(stripComments(file.text)),
    ).map((file) => file.path);

    expect(offenders).toEqual([]);
  });

  it('declares magenta as a registry family with the approved hex', () => {
    const tokens = JSON.parse(read('design/tokens.json')) as {
      families: Record<string, { tokens: Record<string, string> }>;
    };
    expect(tokens.families.magenta?.tokens['500']?.toUpperCase()).toBe('#E6008D');
  });

  it('generates the magenta ramp into both the Compose palette and the web CSS', () => {
    const kotlin = read('android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/theme/Color.kt');
    const css = read('app/design-tokens.generated.css');
    expect(kotlin).toMatch(/val Magenta500 = Color\(0xFFE6008D\)/);
    expect(css).toMatch(/--palette-magenta-500:\s*#E6008D/i);
    // The semantic alias the header gradient reads.
    expect(kotlin).toMatch(/val BrandMagenta = Magenta500/);
    expect(css).toMatch(/--color-brand-magenta:\s*var\(--palette-magenta-500\)/i);
  });

  it('routes the app-bar gradient through the token, not a literal', () => {
    const extra = read(
      'android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/theme/ExtraColors.kt',
    );
    expect(extra).toMatch(/appBarStart = MaharaniPalette\.BrandMagenta/);
    expect(extra).toMatch(/brandMagenta = MaharaniPalette\.BrandMagenta/);
  });

  it('keeps one identity ramp for every gradient surface', () => {
    const chrome = read(
      'android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/components/MahaBazarChrome.kt',
    );
    // All three stops are palette tokens; a literal here is the drift this guards against.
    expect(chrome).toContain('MahaBazarGradients')
    for (const stop of ['BrandMagenta', 'Violet600', 'Violet800']) {
      expect(chrome).toContain(`MaharaniPalette.${stop}`)
    }
  });

  it('takes the brand name and tagline from the bilingual string table', () => {
    const chrome = read(
      'android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/components/MahaBazarChrome.kt',
    );
    expect(chrome).toContain('MaharaniText.current.shortName')
    expect(chrome).toContain('MaharaniText.current.tagline')
    // The English tagline may appear in the string table only.
    const literalOffenders = SOURCES.filter(
      (file) =>
        !file.path.endsWith('i18n/MaharaniStrings.kt') &&
        stripComments(file.text).includes('Shop Smart. Live Better.'),
    ).map((file) => file.path);
    expect(literalOffenders).toEqual([]);
  });
});

describe('the redesign reaches the screens the shell wraps', () => {
  const AUTH = [
    'android/feature/auth/src/main/kotlin/com/maharanitraders/feature/auth/LoginScreen.kt',
    'android/feature/auth/src/main/kotlin/com/maharanitraders/feature/auth/RegisterScreen.kt',
    'android/feature/auth/src/main/kotlin/com/maharanitraders/feature/auth/ForgotPasswordScreen.kt',
  ];

  it('builds every auth screen from the shared scaffold, not a bare Material column', () => {
    for (const path of AUTH) {
      const source = read(path);
      expect(source, path).toContain('MahaAuthScaffold(');
      // The stock field/CTA shapes are what read as "an app someone built".
      expect(source, path).not.toMatch(/^\s*Button\(/m);
      expect(source, path).not.toContain('FilterChip(');
      expect(source, path).toContain('mahaFieldShape()');
    }
  });

  it('gives the cart and checkout the same gradient action as the rest of the app', () => {
    const cart = read('android/feature/orders/src/main/kotlin/com/maharanitraders/feature/orders/ui/CartScreen.kt');
    expect(cart).toContain('MahaGradientButton(');
    expect(cart).toContain('testTag = CommerceTags.CART_CHECKOUT');
    expect(cart).toContain('testTag = CommerceTags.CHECKOUT_SUBMIT');
    // The totals card is the shared content card, and the figures are the quote's.
    expect(cart).toContain('MahaCard {');
    expect(cart).not.toMatch(/grandTotalPaise\s*[+*\-]/);
  });
});

describe('the premium chrome is actually the one the shell uses', () => {
  const shell = read('android/app/src/main/kotlin/com/maharanitraders/app/navigation/AuthenticatedShell.kt');

  it('draws the header with the shared identity gradient', () => {
    expect(shell).toContain('MahaBazarGradients.hero');
    expect(shell).toContain('MahaBazarWordmark');
    // The flat two-stop bar is what this replaced; it must not come back.
    expect(shell).not.toMatch(/Brush\.verticalGradient\(listOf\(tokens\.appBarStart/);
  });

  it('puts every app bar on that gradient instead of a flat fill', () => {
    // The home header was branded while every other screen kept M3's flat
    // `primary` container — the "old Material screen" the brief calls out. Both
    // non-home branches now wrap in the shared surface, so there is one place the
    // ramp is applied and no branch can silently fall back to a solid fill.
    expect(shell).toContain('MahaBazarAppBarSurface');
    expect(shell).not.toContain('containerColor = MaterialTheme.colorScheme.primary');
    expect(shell).not.toContain('containerColor = MaterialTheme.colorScheme.surface');
    // Transparent containers are only correct under that surface.
    expect(shell).toContain('containerColor = Color.Transparent');
  });

  it('uses the premium bottom bar instead of the stock M3 navigation bar', () => {
    expect(shell).toContain('MahaBazarBottomBar');
    expect(shell).toContain('MahaBazarBottomBarItem');
    expect(shell).not.toMatch(/\bNavigationBarItemDefaults\b/);
    expect(shell).not.toMatch(/^\s*NavigationBar\(/m);
  });

  it('keeps the tab and header test tags the rendered shell test drives', () => {
    for (const tag of [
      'ShellTags.BOTTOM_BAR',
      'ShellTags.BRAND',
      'ShellTags.GREETING',
      'ShellTags.OPEN_DRAWER',
      'ShellTags.OPEN_ACCOUNT',
      'ShellTags.NOTIFICATIONS',
    ]) {
      expect(shell, `${tag} must survive the redesign`).toContain(tag);
    }
    expect(shell).toContain('"shell_tab_${destination.route}"');
  });

  it('gives a selected tab Role.Tab semantics so assertIsSelected still works', () => {
    const chrome = read(
      'android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/components/MahaBazarChrome.kt',
    );
    expect(chrome).toContain('role = Role.Tab');
    expect(chrome).toContain('selectableGroup()');
  });
});

describe('visual evidence is produced by the pipeline', () => {
  it('ships a screenshot test that rasterises the real shell', () => {
    const test = read('android/app/src/test/kotlin/com/maharanitraders/app/ui/VisualParityScreenshotTest.kt');
    // Rasterises by drawing the real decor view into a software canvas; Compose's
    // captureToImage() never completes under Robolectric/PixelCopy.
    expect(test).toContain('decorView');
    expect(test).toContain('view.draw(Canvas(');
    // A blank render must fail rather than land in the evidence folder.
    expect(test).toContain('distinct.size <= 1');
    expect(test).toContain('GraphicsMode.Mode.NATIVE');
    expect(test).toContain('AuthenticatedShell');
  });

  it('uploads the rendered evidence as a CI artifact', () => {
    const workflow = read('.github/workflows/android-apk.yml');
    expect(workflow).toContain('android-visual-evidence');
    expect(workflow).toContain('android/app/build/visual-evidence');
  });
});

/**
 * A symbol can be *used* without being imported, and that is invisible to a test
 * that only validates the imports which do exist — it surfaced as a real
 * `Unresolved reference 'MaharaniPalette'` in `:app:compileDebugKotlin` after a
 * full CI cycle. This closes that gap for the design-system surface the redesign
 * depends on: use without import, outside the owning package, is an error here.
 */
describe('design-system symbols are imported where they are used', () => {
  const SYMBOLS: Record<string, string> = {
    MaharaniPalette: 'com.maharanitraders.core.designsystem.theme',
    MaharaniDimens: 'com.maharanitraders.core.designsystem.theme',
    MaharaniText: 'com.maharanitraders.core.designsystem.i18n',
    MahaBazarGradients: 'com.maharanitraders.core.designsystem.components',
    MahaBazarWordmark: 'com.maharanitraders.core.designsystem.components',
    HeaderIconButton: 'com.maharanitraders.core.designsystem.components',
    MahaBazarBottomBar: 'com.maharanitraders.core.designsystem.components',
    MahaBazarBottomBarItem: 'com.maharanitraders.core.designsystem.components',
  };

  it('has no unimported design-system reference', () => {
    const offenders: string[] = [];
    for (const file of SOURCES) {
      const body = stripComments(file.text);
      const packageName = /^package\s+([\w.]+)/m.exec(body)?.[1] ?? '';
      for (const [symbol, owner] of Object.entries(SYMBOLS)) {
        const used = new RegExp(`\\b${symbol}\\s*[.(]`).test(body);
        if (!used) continue;
        if (packageName === owner) continue; // same package: no import needed
        const imported = new RegExp(`^import\\s+${owner.replace(/\./g, '\\.')}\\.${symbol}$`, 'm').test(body);
        if (!imported) offenders.push(`${file.path} uses ${symbol} without importing ${owner}.${symbol}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * Contrast on the gradient, computed from the tokens rather than eyeballed.
 *
 * White on the approved accent magenta (#E6008D) is 4.42:1 — under the 4.5:1 AA
 * floor for the 16sp wordmark — and 86%-white drops to about 3.25:1. The header
 * therefore starts one step deeper, at magenta.600. This test keeps that decision
 * from being "tidied" back to the prettier pink later.
 */
describe('text on the header gradient meets AA', () => {
  const srgb = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (hex: string) => {
    const h = hex.replace('#', '');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
    return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };

  const tokens = JSON.parse(read('design/tokens.json')) as {
    families: Record<string, { tokens: Record<string, string> }>;
  };
  const magenta600 = tokens.families.magenta!.tokens['600']!;

  it('starts the header at a stop that carries white at AA', () => {
    expect(contrast('#FFFFFF', magenta600)).toBeGreaterThanOrEqual(4.5);
  });

  it('does not start the header at the accent magenta, which fails AA', () => {
    // Documented, not aspirational: this is why the two ramps differ.
    expect(contrast('#FFFFFF', tokens.families.magenta!.tokens['500']!)).toBeLessThan(4.5);
  });

  it('uses that deeper stop in the header brush', () => {
    const chrome = read(
      'android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/components/MahaBazarChrome.kt',
    );
    const hero = chrome.slice(chrome.indexOf('val hero: Brush'));
    expect(hero).toContain('MaharaniPalette.Magenta600');
  });

  it('raises the muted header type to the AA-safe alpha', () => {
    const extra = read(
      'android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/theme/ExtraColors.kt',
    );
    const lightBlock = extra.slice(0, extra.indexOf('DarkExtraColors'));
    expect(lightBlock).toContain('onAppBarMuted = MaharaniPalette.FoundationWhite.copy(alpha = 0.92f)');
  });
});
