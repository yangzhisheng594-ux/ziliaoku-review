/**
 * 属性测试的小工具：固定种子、可复现。
 *
 * 为什么不引 fast-check：这个仓库打包和测试都要快，多一个依赖就多一份安装失败面。
 * mulberry32 足够把「随机文本、随机日期、随机脏存储」造出来，失败时打印种子即可复现。
 */

export type Rng = () => number

export function seededRandom(seed: number): Rng {
  let state = seed >>> 0
  return () => {
    state += 0x6d2b79f5
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function intBetween(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

export function pick<T>(rng: Rng, list: readonly T[]): T {
  return list[intBetween(rng, 0, list.length - 1)]
}

export function stringOf(rng: Rng, alphabet: string, min: number, max: number): string {
  const length = intBetween(rng, min, max)
  let out = ''
  for (let index = 0; index < length; index += 1) out += alphabet[intBetween(rng, 0, alphabet.length - 1)]
  return out
}

/**
 * 跑 count 个用例；失败时把种子和用例序号写进报错，方便原样复现。
 * 断言函数返回 false 即失败，也可直接抛错。
 */
export function forAll<T>(seed: number, count: number, generate: (rng: Rng) => T, check: (value: T) => void): void {
  const rng = seededRandom(seed)
  for (let index = 0; index < count; index += 1) {
    const value = generate(rng)
    try {
      check(value)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`属性测试失败（seed=${seed} case=${index}）：${message}\n输入：${JSON.stringify(value)?.slice(0, 800)}`)
    }
  }
}