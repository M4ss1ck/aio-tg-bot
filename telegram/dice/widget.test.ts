import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { compressedSize, GENERATED_PATH, minifyWidget, renderModule, SOURCE_PATH } from '../../scripts/build-dice-widget.mjs'
import { DICE_WIDGET_HTML } from './widget.generated'

// https://core.telegram.org/bots/widgets#limits. Node's zlib can be a few dozen
// bytes off the server's count, so keep real margin under 4096.
const SERVER_LIMIT = 4096
const NODE_ZLIB_MARGIN = 200

const source = readFileSync(SOURCE_PATH, 'utf8')
const style = source.match(/<style>([\s\S]*?)<\/style>/)![1]
const script = source.match(/<script>([\s\S]*?)<\/script>/)![1]
const markup = source.slice(source.indexOf('</style>'), source.indexOf('<script>'))

test('widget.generated.ts is rebuilt from widget.html (run pnpm build:widgets)', async () => {
    const expected = renderModule(await minifyWidget(source))
    assert.equal(readFileSync(GENERATED_PATH, 'utf8'), expected)
})

test('minified widget fits Telegram limits with margin', () => {
    assert.ok(Buffer.byteLength(DICE_WIDGET_HTML) <= 32768, 'raw HTML over 32 KB')
    const size = compressedSize(DICE_WIDGET_HTML)
    assert.ok(size <= SERVER_LIMIT - NODE_ZLIB_MARGIN, `compressed ${size} bytes, budget ${SERVER_LIMIT - NODE_ZLIB_MARGIN}`)
    assert.ok(!DICE_WIDGET_HTML.includes('\u0000'), 'NUL is refused with INPUT_MEDIA_WIDGET_HTML_INVALID')
})

test('every element the script looks up exists and is not stripped by Telegram', () => {
    // Telegram removes form controls with their content: a lookup on one returns null.
    const ids = [...script.matchAll(/\$\("([\w-]+)"\)/g)].map((m) => m[1])
    assert.ok(ids.length > 0)
    for (const id of new Set(ids)) {
        const tag = markup.match(new RegExp(`<(\\w+)[^>]*\\bid="${id}"`))
        assert.ok(tag, `#${id} is missing from the markup`)
        assert.ok(!['output', 'input', 'select', 'textarea', 'option', 'fieldset'].includes(tag[1]), `#${id} is a <${tag[1]}>, which Telegram removes`)
    }
})

test('markup and CSS stay inside widget profile 1', () => {
    const outElements = /<(output|input|select|textarea|form|label|iframe|video|audio|link|meta|img src="http|progress|meter|dialog)\b/
    assert.doesNotMatch(markup, outElements)
    assert.doesNotMatch(script, outElements)

    const outCss: Array<[RegExp, string]> = [
        [/color-mix|oklch|oklab|lab\(|lch\(/, 'modern color functions'],
        [/\d(d|s|l)?vh\b/, 'height-relative units'],
        [/clip-path|mask|mix-blend-mode/, 'clipping and blending'],
        [/rotate[XYZ3]|translate[Z3]|perspective/, '3D transforms'],
        [/overflow(-[xy])?:\s*(auto|scroll)/, 'scrolling'],
        [/position:\s*sticky/, 'sticky'],
        [/text-shadow|line-clamp/, 'text effects'],
        [/@import|@font-face|@container|@layer/, 'at-rules'],
        [/:has\(|:focus|::marker|:checked/, 'selectors'],
        [/(margin|padding|inset)-(inline|block)|\binset:/, 'logical properties'],
        [/font(-family)?:[^;}]*["']/, 'named fonts'],
        [/touch-action:\s*(manipulation|pan-x)/, 'touch-action values'],
    ]
    for (const [pattern, what] of outCss) assert.doesNotMatch(style, pattern, what)
})

test('no transparency that would count against the 16 heavy-element limit per die', () => {
    // Every die repeats its rules, so opacity on them would stop the widget past 16 dice.
    for (const rule of style.match(/\.die[^{]*\{[^}]*\}/g) ?? []) assert.doesNotMatch(rule, /(^|[{;])opacity:/, rule)
    for (const frames of style.match(/@keyframes[^{]*\{(?:[^{}]*\{[^}]*\})*\s*\}/g) ?? []) assert.doesNotMatch(frames, /opacity/, frames)
})

test('script parses and uses no API the sandbox lacks', () => {
    assert.doesNotThrow(() => new Function(script))
    assert.doesNotMatch(script, /keydown|keyup|touchstart|fetch\(|XMLHttpRequest|WebSocket|alert\(|confirm\(|prompt\(|navigator\.clipboard/)
})

test('long-press on a picker die removes one: contextmenu handler on a touch-action:none button', () => {
    assert.match(style, /\.pick\{[^}]*touch-action:none/)
    assert.match(script, /addEventListener\("contextmenu"[^\n]*change\(n, -1\)/)
})
