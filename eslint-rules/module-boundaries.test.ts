import { Linter } from 'eslint'
import { describe, expect, it } from 'vitest'
import rule from './module-boundaries.js'

function lint(code: string, file: string) {
  return new Linter({ cwd: '/repo' }).verify(
    code,
    [{ plugins: { local: { rules: { boundaries: rule } } }, rules: { 'local/boundaries': 'error' } }],
    { filename: `/repo/apps/api/src/${file}` },
  )
}

describe('module boundaries', () => {
  it.each([
    ["import '../sets/engine'", 'modules/catalog/index.js'],
    ["export * from '../../sets/engine/order'", 'modules/catalog/db/repository.js'],
    ["import('./modules/identity/session')", 'app.js'],
  ])('rejects %s from %s', (code, file) => {
    expect(lint(code, file)).toHaveLength(1)
  })

  it.each([
    ["import '../sets'", 'modules/catalog/index.js'],
    ["import '../sets/index'", 'modules/catalog/index.js'],
    ["import './engine/order'", 'modules/sets/index.js'],
    ["import '../../../db/pool'", 'modules/sets/engine/order.js'],
  ])('allows %s from %s', (code, file) => {
    expect(lint(code, file)).toEqual([])
  })
})
