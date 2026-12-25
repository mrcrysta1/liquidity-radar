import { describe, expect, it } from 'vitest'
import { exportsOf, importAliases, importsOf } from './link'

const LIB = `//@version=5
// @description Zig-zag helpers.
library("ZigZag", overlay = true)

// @type One pivot of the zig-zag.
export type Pivot
    float price
    int   bar

// @function Finds the pivots of a series.
// @param src The series.
// @returns An array of Pivot.
export calculate(series float src, int left = 5,
                 int right = 5) =>
    array.new<Pivot>()

export method isHigh(Pivot this) =>
    this.price > 0

export enum Dir
    up = "Up"
    down = "Down"

notExported(x) =>
    x
`

describe('Pine libraries: exportsOf', () => {
  it('lists exported functions, methods, types and enums with their signatures and docs', () => {
    const ex = exportsOf(LIB)
    expect(ex.map((e) => [e.kind, e.name])).toEqual([
      ['type', 'Pivot'],
      ['function', 'calculate'],
      ['method', 'isHigh'],
      ['enum', 'Dir'],
    ])
    const calc = ex.find((e) => e.name === 'calculate')!
    // multi-line parameter list collapsed to one line
    expect(calc.params).toBe('series float src, int left = 5, int right = 5')
    expect(calc.doc).toBe('Finds the pivots of a series.')
    expect(ex.find((e) => e.name === 'Pivot')!.doc).toBe('One pivot of the zig-zag.')
    expect(ex.find((e) => e.name === 'isHigh')!.params).toBe('Pivot this')
    expect(ex.some((e) => e.name === 'notExported')).toBe(false)
  })
  it('tolerates an empty or broken source', () => {
    expect(exportsOf('')).toEqual([])
    expect(exportsOf('export broken(\n')).toEqual([])
  })
})

describe('Pine libraries: import lines', () => {
  it('reads the alias (the library name by default)', () => {
    const src = 'import TradingView/ta/7\nimport  user/ZigZag/3 as zz\nx = 1\n'
    expect(importAliases(src)).toEqual([
      { alias: 'ta', path: 'TradingView/ta/7' },
      { alias: 'zz', path: 'user/ZigZag/3' },
    ])
    expect(importsOf(src)).toEqual(['TradingView/ta/7', 'user/ZigZag/3'])
  })
})
