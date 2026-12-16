import type { Firestore, Transaction } from 'firebase-admin/firestore'
import { createHash } from 'node:crypto'
import {
  defenseDemoVersion,
  anBinhVersion,
  isAnBinh,
  demoTitle,
  type DefenseItem,
  type DefensePrompt,
  type DefensePool,
  type DefenseRelease,
  type DefenseVersion,
  type Feedback,
} from '../../../packages/contracts/src/defense-content'
import data from '../../../content/defense/demo.json'
import sources from '../../../content/defense/sources.json'
import { Failure } from './errors'
export { defenseContent } from './defense-content-desk'

// The demo is immutable and server-only. Existing runs retain their version on rollback.
export const defenseDemo: DefenseRelease = {
  version: defenseDemoVersion,
  items: data.map((item) => {
    const citation = sources.find((s) => s.sourceId === item.source)!
    return {
      ...item,
      pool: item.pool as DefensePool,
      source: citation.institution + ' · ' + citation.title + ' · ' + citation.url,
    }
  }),
}
export const defenseHead = 'system/defenseContent'
export const defenseLibrary = 'defenseReleases'
const safeVersion = /^(defense-demo-1|defense-[a-f0-9]{20})$/

async function field(db: Firestore, path: string, tx?: Transaction) {
  const ref = db.doc(path)
  return tx ? tx.get(ref) : ref.get()
}

async function currentVersion(db: Firestore, tx?: Transaction): Promise<string> {
  const head = await field(db, defenseHead, tx)
  const active = head.get('version')
  if (head.get('profile') === 'an-binh' && !isAnBinh(active)) throw new Failure(409)
  if (active) return active
  // Only the unseeded historical installation has an implicit demo.
  if ((await field(db, defenseLibrary + '/' + anBinhVersion, tx)).exists) throw new Failure(409)
  return defenseDemoVersion
}

export async function readDefenseRelease(
  db: Firestore,
  tx?: Transaction,
  version?: string,
): Promise<DefenseRelease> {
  const v = version ?? (await currentVersion(db, tx))
  if (v === defenseDemoVersion) return defenseDemo
  if (!safeVersion.test(v) && !isAnBinh(v)) throw new Failure(400)
  const items = (await field(db, defenseLibrary + '/' + v, tx)).get('items') as DefenseItem[] | undefined
  if (!items) throw new Failure(404)
  return { version: v, items }
}

export async function listDefenseReleases(db: Firestore): Promise<DefenseVersion[]> {
  const active = await currentVersion(db)
  const list = await db.collection(defenseLibrary).where('archived', '==', false).select('name').get()
  return [
    { version: defenseDemoVersion, name: demoTitle, active: active === defenseDemoVersion },
    ...list.docs.map((d) => ({ version: d.id, name: d.get('name'), active: d.id === active })),
  ]
}

export async function assertDefensePublished(db: Firestore, tx: Transaction, version: string) {
  if (!safeVersion.test(version) && !isAnBinh(version)) throw new Failure(400)
  if (
    version !== defenseDemoVersion &&
    (await field(db, defenseLibrary + '/' + version, tx)).get('archived') !== false
  )
    throw new Failure(409)
}

function handle(...parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('base64url').slice(0, 24)
}

export function issueDefense(
  release: DefenseRelease,
  pool: DefensePool,
  campaign: number,
  wave: number,
  tier: number,
  attemptId: string,
): DefensePrompt {
  const shared = isAnBinh(release.version)
  if (shared && pool === 'tutorial' && (campaign || wave)) throw new Failure(409)
  const found = release.items.filter(
    (i) =>
      i.pool === (shared ? 'solo' : pool) &&
      i.campaign === campaign &&
      i.wave === wave &&
      i.tier === tier,
  )
  if (found.length !== 1 || !attemptId) throw new Failure(409)
  const item = found[0]
  if (shared && (item.profile !== 'an-binh' || !item.correctIndices?.length)) throw new Failure(409)
  const id = handle(release.version, attemptId, item.id, item.revision, pool, campaign, wave, tier)
  // Each immutable A–D slot is identified by (item.id, option index) in the private release.
  const options = item.options.map((text, i) => ({ id: handle(id, item.id, i), text }))
  if (!shared) options.sort((a, b) => (a.id < b.id ? -1 : 1))
  return {
    id,
    prompt: item.prompt,
    tier,
    options,
    ...(shared ? { required: item.correctIndices!.length } : {}),
    ...(item.image ? { image: item.image, alt: item.alt } : {}),
  }
}

/** prompt comes only from the persisted private session, never from the client. */
export function gradeDefense(
  release: DefenseRelease,
  prompt: DefensePrompt,
  optionId: string | string[] | null,
): Feedback {
  const item = release.items.find((i) => i.prompt === prompt.prompt && i.tier === prompt.tier)
  if (!item) throw new Failure(409)
  const shared = isAnBinh(release.version)
  const indices = shared ? item.correctIndices : [item.correct]
  if (!indices?.length || (shared && prompt.required !== indices.length)) throw new Failure(409)
  const answers = indices.map((i) => item.options[i])
  const ids = optionId === null ? [] : Array.isArray(optionId) ? optionId : [optionId]
  if (
    optionId !== null &&
    (Array.isArray(optionId) !== indices.length > 1 ||
      ids.length !== indices.length ||
      new Set(ids).size !== ids.length)
  )
    throw new Failure(400)
  const selected = ids.map((id) => {
    const choice = prompt.options.find((o) => o.id === id)
    if (!choice) throw new Failure(400)
    return choice.text
  })
  return {
    correct: selected.length > 0 && selected.every((text) => answers.includes(text)),
    answer: answers.join(' · '),
    ...(shared ? { answers } : {}),
    explanation: item.explanation,
    source: item.source,
  }
}
