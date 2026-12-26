import { describe, expect, it } from 'vitest'
import { removePhase, restorePhase, tuningFrom } from '../src/tuning'

const write = ({ from, to }: { from: number; to: number }) => `${from} a ${to}`
const total = (shares: object) => Object.values(shares).reduce((sum: number, share) => sum + Number(share), 0)

describe('removing and restoring a phase with written shares', () => {
  it('spreads its time even if another share cannot be read', () => {
    const tuning = tuningFrom('house', undefined, write)
    tuning.shares = { warm: '', rise: '20', known: '20', peak: '30', close: '10' }

    removePhase('house', tuning, 'peak')
    expect(total({ ...tuning.shares, peak: '0' })).toBe(100)

    tuning.shares.warm = 'abc'
    restorePhase('house', tuning, 'peak')
    expect(tuning.shares.peak).toBe('30')
    expect(total(tuning.shares)).toBe(100)
  })
})
