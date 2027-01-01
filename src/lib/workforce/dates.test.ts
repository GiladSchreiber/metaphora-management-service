import { describe, expect, it } from 'vitest'
import { defaultEntryDate } from './dates'

describe('defaultEntryDate', () => {
  it('uses the last day of a past month on screen', () => {
    expect(defaultEntryDate('2026-12', '2027-01-01')).toBe('2026-12-31')
    expect(defaultEntryDate('2027-02', '2027-05-10')).toBe('2027-02-28')
  })
  it('uses today for the current month, a later month or all time', () => {
    expect(defaultEntryDate('2027-01', '2027-01-01')).toBe('2027-01-01')
    expect(defaultEntryDate('2027-03', '2027-01-01')).toBe('2027-01-01')
    expect(defaultEntryDate('', '2027-01-01')).toBe('2027-01-01')
  })
})
