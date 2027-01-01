import { describe, expect, it } from 'vitest'
import { shareBatches } from './receiptFiles'

const file = (name: string, bytes = 100) =>
  new File([new Uint8Array(bytes)], name, { type: name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg' })
const names = (batches: File[][]) => batches.map(batch => batch.map(f => f.name))

describe('shareBatches', () => {
  it('keeps a small share in one part', () => {
    expect(names(shareBatches([[file('a')], [file('b'), file('c')]], 5))).toEqual([['a', 'b', 'c']])
  })

  it('splits by file count and keeps a document together', () => {
    const groups = [[file('a1'), file('a2')], [file('b1'), file('b2')], [file('c1'), file('c2')]]
    expect(names(shareBatches(groups, 5))).toEqual([['a1', 'a2', 'b1', 'b2'], ['c1', 'c2']])
  })

  it('splits by size', () => {
    const groups = [[file('a', 600)], [file('b', 600)], [file('c', 300)]]
    expect(names(shareBatches(groups, 5, 1000))).toEqual([['a'], ['b', 'c']])
  })

  it('splits a document that is too large on its own', () => {
    const groups = [[file('x')], ['1', '2', '3', '4', '5', '6', '7'].map(n => file(`d${n}`))]
    expect(names(shareBatches(groups, 5))).toEqual([['x'], ['d1', 'd2', 'd3', 'd4', 'd5'], ['d6', 'd7']])
  })

  it('puts photos and PDFs in separate parts', () => {
    const groups = [[file('a.jpg')], [file('b.pdf')], [file('c1.jpg'), file('c2.pdf')], [file('d.jpg')]]
    expect(names(shareBatches(groups, 5))).toEqual([['a.jpg', 'c1.jpg', 'd.jpg'], ['b.pdf', 'c2.pdf']])
  })

  it('returns no parts for no files', () => {
    expect(shareBatches([])).toEqual([])
  })
})
