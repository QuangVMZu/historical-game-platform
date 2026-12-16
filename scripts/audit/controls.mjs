import ts from 'typescript'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const dir = process.env.QA_DIR || '.local/qa'
const sources = 'apps/web/src/'
const components = {
  App: ['dev', 'visual', 'routes1', 'keyboard'],
  Campaign: ['full', 'CR-ART-001/campaign', 'maps', 'disrupt', 'manage'],
  Desk: ['manage', 'live', 'routes1'],
  Editorial: ['manage'],
  Education: ['study', 'expiry', 'full', 'live'],
  Game: ['keyboard', 'depot', 'controls', 'gallery', 'live', 'full'],
  Playback: ['full', 'team', 'tournament', 'manage'],
  Preferences: ['gallery'],
  Rooms: ['live', 'team', 'routes1', 'coop', 'rush', 'survival', 'tournament'],
}
const elements = []
for (const file of fs.readdirSync(sources).filter((f) => f.endsWith('.tsx'))) {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(sources + file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )
  const visit = (node, form = false) => {
    let hasForm = form
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const open = node.openingElement ?? node,
        tag = open.tagName.getText(source)
      const attrs = Object.fromEntries(
        open.attributes.properties.map((a) => [
          a.name?.getText(source),
          a.initializer?.getText(source) ?? 'true',
        ]),
      )
      if (tag === 'form') hasForm = Boolean(attrs.onSubmit)
      if (
        [
          'form',
          'button',
          'Link',
          'NavLink',
          'a',
          'Route',
          'input',
          'select',
          'textarea',
          'summary',
        ].includes(tag)
      ) {
        const nested = ts.isJsxElement(node)
          ? node.children
              .map((c) => c.getText(source))
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim()
          : ''
        const target =
          attrs.to || attrs.href || attrs.path || attrs.onClick || attrs.onSubmit || attrs.onChange
        const action =
          target ||
          (tag === 'button' && form && attrs.type !== '"button"'
            ? 'submit'
            : tag === 'summary'
              ? 'toggle'
              : form || ['input', 'select', 'textarea'].includes(tag)
                ? 'field'
                : '')
        const label = attrs['aria-label'] || attrs.title || attrs.name || nested
        elements.push({
          file,
          line: source.getLineAndCharacterOfPosition(open.getStart(source)).line + 1,
          tag,
          label: label.slice(0, 90),
          action: action.slice(0, 110),
          suites: components[file.split('.')[0]],
        })
      }
    }
    ts.forEachChild(node, (child) => visit(child, hasForm))
  }
  visit(source)
}
const exceptions = elements.filter(
  (v) => !v.action || !v.suites || v.action.includes('=> {}') || ['"#"', "'#'"].includes(v.action),
)
const counts = Object.fromEntries(
  [...new Set(elements.map((v) => v.tag))].map((name) => [
    name,
    elements.filter((v) => v.tag === name).length,
  ]),
)
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(
  dir + '/controls.json',
  JSON.stringify({ time: new Date(), counts, exceptions, elements }, null, 2),
)
console.log(
  counts,
  exceptions.map((r) => [r.file, r.line, r.tag, r.label]),
)
assert.deepEqual(exceptions, [])
