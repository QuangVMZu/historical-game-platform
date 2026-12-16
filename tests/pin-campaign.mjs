import { call, identity, saveRun } from './room-client.mjs'
import assert from 'node:assert/strict'
export async function duringPublication(nextChapter) {
  const author = await identity('editor'),
    reviewer = await identity('reviewer')
  const group = 'campaigns'
  const { published, version: base } = await call(author, '/desk', { op: 'library', group })
  const text = JSON.stringify([
    { ...published.find((r) => r.chapter === 1), name: 'Thử nghiệm chuyển phiên bản' },
  ])
  let { draft } = await call(author, '/desk', {
    op: 'save',
    group,
    revision: 0,
    format: 'JSON',
    base,
    text,
  })
  async function step(action) {
    draft = (
      await call(action === 'submit' ? author : reviewer, '/desk', {
        op: 'step',
        action,
        id: draft.id,
        revision: draft.revision,
      })
    ).draft
  }
  await step('submit')
  await step('approve')
  await step('publish')
  try {
    const live = (await call(author, '/desk', { op: 'catalog' })).version
    assert.notEqual(live, base)
    const continuation = await nextChapter()
    assert.deepEqual(continuation, { version: base, previous: 1 })
    return { live, base, continuation }
  } finally {
    await step('archive')
    saveRun('publish-between-chapters', { base })
  }
}
