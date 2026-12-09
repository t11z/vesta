import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Seam guard: every custom property the app reads is one the app declares.
 *
 * A `var(--name)` whose name is declared nowhere does not fail loudly — the
 * declaration silently falls back to its inherited or initial value. A banner
 * button written against `--border` instead of `--border-mid` simply loses its
 * border, and nothing but a careful look at a screenshot notices. Deep Field
 * (`@t11z/deepfield`) and the console's own token files (styles/tokens/, global.css) are one
 * half of this seam; every stylesheet and inline style that reads them is the
 * other.
 *
 * Declarations are collected from every stylesheet and from TS/TSX sources
 * (inline styles may set a property, e.g. `{'--bar': '40%'}`), so a property a
 * component sets for its own children counts as declared.
 */

const SRC = join(process.cwd(), 'src')

function files(dir: string, exts: string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return files(path, exts)
    if (/\.test\.tsx?$/.test(entry.name)) return []
    return exts.some((ext) => entry.name.endsWith(ext)) ? [path] : []
  })
}

const SOURCES: Record<string, string> = Object.fromEntries(
  files(SRC, ['.css', '.ts', '.tsx']).map((f) => [relative(SRC, f), readFileSync(f, 'utf8')]),
)

function uncomment(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '')
}

const DEEPFIELD = join(process.cwd(), 'node_modules', '@t11z', 'deepfield')
const DEEPFIELD_TOKENS = readFileSync(join(DEEPFIELD, 'dist', 'tokens.css'), 'utf8')
const DEEPFIELD_BUNDLE = readFileSync(join(DEEPFIELD, 'dist', 'bundle.css'), 'utf8')

const DECLARED = new Set<string>()
const USED = new Map<string, Set<string>>()

// Deep Field declares; the app only reads it. Its own var() uses are its business.
for (const css of [DEEPFIELD_TOKENS, DEEPFIELD_BUNDLE]) {
  for (const m of uncomment(css).matchAll(/(?:^|[\s;{])(--[a-zA-Z0-9-]+)\s*:/g)) DECLARED.add(m[1])
}

for (const [file, raw] of Object.entries(SOURCES)) {
  const text = uncomment(raw)
  // `--name:` in CSS, or `'--name':` / `"--name":` as an inline-style key.
  for (const m of text.matchAll(/(?:^|[\s;{'"])(--[a-zA-Z0-9-]+)['"]?\s*:/g)) DECLARED.add(m[1])
  // `setProperty('--name', …)`
  for (const m of text.matchAll(/setProperty\(\s*['"](--[a-zA-Z0-9-]+)['"]/g)) DECLARED.add(m[1])
  for (const m of text.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)) {
    const files = USED.get(m[1]) ?? new Set<string>()
    files.add(file)
    USED.set(m[1], files)
  }
}

describe('design tokens', () => {
  it('reads the app sources', () => {
    // A walker that matched nothing would pass the assertion below vacuously.
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100)
    // Deep Field's own declarations were read, and the app reads a real set of them.
    expect(DECLARED.has('--accent')).toBe(true)
    expect(DECLARED.has('--ts-ctl-h')).toBe(true)
    expect(USED.size).toBeGreaterThan(25)
  })

  it('declares every custom property the app reads', () => {
    const undeclared = [...USED.entries()]
      .filter(([name]) => !DECLARED.has(name))
      .map(([name, where]) => `${name} — ${[...where].sort().join(', ')}`)
    expect(undeclared).toEqual([])
  })

  /**
   * Every value one theme block declares the other must declare too. A token
   * missing from one block keeps the other theme's value there — light ink on a
   * light ground, or a dark wash behind dark text.
   */
  it.each([
    ['Deep Field tokens', DEEPFIELD_TOKENS, '[data-theme="dark"]', '[data-theme="light"]'],
  ])('%s declare the same properties for light and dark', (name, raw, darkSelector, lightSelector) => {
    const css = uncomment(raw)
    const block = (selector: string) => {
      const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
        ([, prelude]) => prelude.split(',').map((p) => p.trim()).includes(selector),
      )
      expect(blocks.length, `${name} has a ${selector} block`).toBeGreaterThan(0)
      return new Set(blocks.flatMap(([, , body]) => [...body.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)].map((m) => m[1])))
    }
    expect([...block(darkSelector)].sort()).toEqual([...block(lightSelector)].sort())
  })

  /**
   * Deep Field owns every colour. The console's own stylesheets and inline
   * styles name its tokens; a literal colour anywhere in them is a colour the
   * design system does not know about. (Canvas/WebGL code is exempt: it draws
   * outside CSS and reads the tokens at runtime.)
   */
  it('declares no colour of its own', () => {
    const offenders = Object.entries(SOURCES)
      .filter(([file]) => file.endsWith('.css'))
      .flatMap(([file, raw]) =>
        (uncomment(raw).match(/#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\(/g) ?? []).map((m) => `${file}: ${m}`),
      )
    expect(offenders).toEqual([])
  })

  /**
   * The Deep Field release the app is written against. The dependency is pinned
   * to a tag, and this is the half of that seam the lockfile cannot show: the
   * installed export really is that version, in its manifest and in the token
   * the stylesheet itself carries.
   */
  it('runs against the pinned Deep Field release', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
    }
    const pinned = /#v(\d+\.\d+\.\d+)$/.exec(pkg.dependencies['@t11z/deepfield'])?.[1]
    expect(pinned, 'the dependency names a release tag').toBeDefined()
    const version = (JSON.parse(readFileSync(join(DEEPFIELD, 'dist', 'version.json'), 'utf8')) as { version: string })
      .version
    expect(version).toBe(pinned)
    expect(DEEPFIELD_TOKENS).toContain(`--deepfield-version: "${pinned}"`)
  })
})
