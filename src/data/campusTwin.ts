/**
 * 华中农业大学 · 校园数字孪生扩展数据包（1.8.2 起不进安装包，按需下载 campus-twin.json）。
 *
 * 数据由 scripts/geo/build-campus-twin.mjs 生成、落在 pack-src/campus-twin.json，再传到 zlk-assets
 * 的 map-packs/ 目录；楼层/配色/场地类型来自 OpenStreetMap 真实标签（© OpenStreetMap contributors, ODbL 1.0），
 * 树木、路灯、停放车辆为程序化布点，仅作视觉示意，非实测数据。
 * 本文件只留类型与解析校验，不打进主包。
 */
export type TwinStats = {
  buildings: number
  roads: number
  waters: number
  greens: number
  sports: number
  places: number
  trees: number
  lamps: number
  cars: number
  parkingLots: number
}

export type TwinData = {
  /** [seed, kind, floors, tone]，与 CAMPUS_BUILDINGS 一一对应 */
  buildings: [number, number, number, number][]
  /** 与 CAMPUS_SPORTS 一一对应的场地类型（track/court/ground/...） */
  sportKinds: string[]
  parking: [number, number][][]
  /** [x, y, 高度/尺寸, 类型, 配色种子] */
  trees: [number, number, number, number, number][]
  lamps: [number, number][]
  cars: [number, number, number, number][]
  stats: TwinStats
}

/** 网络下载来的 JSON 不可信：形状不对直接当坏包处理，不让场景用半截数据起 3D。 */
export function parseTwinData(raw: unknown): TwinData | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Partial<TwinData>
  const okArray = (value: unknown): value is unknown[] => Array.isArray(value)
  if (!okArray(data.buildings) || !okArray(data.sportKinds) || !okArray(data.trees) || !okArray(data.lamps) || !okArray(data.cars)) return null
  if (data.buildings.length < 300 || data.trees.length < 100 || !data.stats || typeof data.stats !== 'object') return null
  return data as TwinData
}