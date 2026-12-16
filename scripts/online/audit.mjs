import { execFileSync } from 'node:child_process'
import { lstatSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
export const sha = (b) => createHash('sha256').update(b).digest('hex')
export function safe(path, b, web = false) {
  assert(
    !/(?:^|\/)(?:\.local|\.vercel|\.release|node_modules|private|artifacts|backups?|dist|__pycache__|\.firebase|docs|coverage|playwright-report|test-results|\.cloudflared)(?:\/|$)|(?:^|\/)(?:accounts|bank|credentials|service-account|demo)\.json$|\.(?:sqlite.*|db.*|csv|zip|map|xlsx|log|key|pem|p12|pyc|tgz|gz|bak|rar|7z|tar|har|webm|sql|trace)$/i.test(
      path,
    ),
    path,
  )
  assert(!/(^|\/)\.env/.test(path) || path === '.env.example', path)
  assert(!path.endsWith('.env') || /^config\/profiles\/[\w-]+\.example\.env$/.test(path), path)
  assert(b.length < 95 * 1024 * 1024, path)
  const s = b.toString()
  assert(
    !/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\s+[A-Za-z0-9+/]{10}|(?:gh[pousr]_|github_pat_|vcp_|AKIA|AIza)[\w-]{16,}|https?:\/\/[^\s/]+:[^\s/]+@|(?:ORIGIN_SECRET|VERCEL_TOKEN|SESSION_KEY)\s*=\s*["']?[\w-]{18,}|["']private_key["']\s*:\s*["']-----|["']correctIndices["']\s*:\s*\[\s*\d|AB_PRIVATE_CANARY_[0-9a-z]{10}/i.test(
      s,
    ),
    path,
  )
  if (web) {
    assert(
      !/(^|\/)\.|[\\:]|\.\.|(?:^|\/)(?:api|student|functions|server|src|tests|evidence)\//i.test(path),
      path,
    )
    assert(
      /^(index\.html|release\.json|assets\/manifests\/(?:combat-)?(?:animation|asset)-manifest\.json|[\w./-]+\.(?:webp|png|svg|woff2?|css|js))$/.test(
        path,
      ),
      path,
    )
    if (/\.(js|css|html|json|svg)$/.test(path)) {
      assert(
        !/sourceMappingURL=|firebase-admin|firebaseapp\.com|node:sqlite|BEGIN PRIVATE|__Host-ab24|\.ts\.net|\b(?:127\.0\.0\.1|localhost):\d+/i.test(
          s,
        ),
        path,
      )
      for (const [, host] of s.matchAll(/https?:\/\/([\w.-]+)/gi))
        assert(
          [
            'an-binh-v24.vercel.app',
            'www.w3.org',
            'localhost',
            'json-schema.org',
            'react.dev',
            'reactrouter.com',
            'github.com',
            'phaser.io',
            'baotanglichsu.vn',
            'chinhphu.vn',
            'thanglong.chinhphu.vn',
            'tulieuvankien.dangcongsan.vn',
          ].includes(host),
          path + ' origin ' + host,
        )
    }
  }
}
export function audit() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 10000000 })
  const entries = git('ls-files', '-s', '-z').split('\0').filter(Boolean)
  const list = {}
  const batch = execFileSync('git', ['cat-file', '--batch'], {
    input: entries.map((e) => e.split(' ')[1]).join('\n') + '\n',
    maxBuffer: 256 * 1024 * 1024,
  })
  let pos = 0
  for (const line of entries) {
    const [meta, path] = line.split('\t'),
      [mode, oid, stage] = meta.split(' ')
    assert(/^100(644|755)$/.test(mode) && stage === '0' && lstatSync(path).isFile(), path)
    assert(
      /^(?:[\w.-]+|(?:apps|packages|tests|scripts|tools|config|content)\/[\w./-]+|\.github\/workflows\/frontend\.yml)$/.test(
        path,
      ) && !/^DEPLOY|^MASTER|\.github\/workflows\/(?!frontend)/i.test(path),
      path,
    )
    assert(
      /\.(?:ts|tsx|mjs|css|html|json|env|example|yaml|yml|png|svg|webp|py|ps1|rules|md)$/.test(path) ||
        /^\.(?:gitignore|vercelignore|npmignore|dockerignore|node-version|npmrc|prettierrc)$/.test(path),
      path,
    )
    const e = batch.indexOf(10, pos),
      [hash, kind, length] = batch.subarray(pos, e).toString().split(' ')
    assert.equal(kind, 'blob')
    assert.equal(hash, oid)
    const b = batch.subarray(e + 1, e + 1 + Number(length))
    pos = e + 2 + Number(length)
    safe(path, b)
    if (/\.(?:png|webp|svg)$/.test(path)) assert(path.startsWith('apps/web/public/'), path)
    list[path] = { oid, bytes: b.length, sha256: sha(b) }
  }
  for (const f of [
    'apps/online/server.mjs',
    'apps/online/store.mjs',
    'apps/functions/src/event24.ts',
    'apps/web/src/main.tsx',
    '.github/workflows/frontend.yml',
    'pnpm-lock.yaml',
  ])
    assert(list[f], f)
  mkdirSync('.release', { recursive: true })
  writeFileSync('.release/source.json', JSON.stringify(list, null, 2))
  console.log('Checked source blobs', entries.length)
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) audit()
