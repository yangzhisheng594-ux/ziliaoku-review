/**
 * 同一天里时间重叠的课（单双周两门、两个班同上一节）：
 * 网格是绝对定位，后渲染的那门会把前一门整个盖住，用户看到的就是「课凭空少了一门」。
 * 这里把互相重叠的簇切出来，交给渲染层并排摆放。
 */
export function overlapLayout<T extends { id: string; startSlot: number; endSlot: number }>(list: T[]) {
  const result = new Map<string, { index: number; count: number }>()
  const sorted = [...list].sort((a, b) => a.startSlot - b.startSlot || b.endSlot - a.endSlot)
  let group: T[] = []
  let groupEnd = 0
  const flush = () => {
    if (!group.length) return
    group.forEach((block, index) => result.set(block.id, { index, count: group.length }))
    group = []
    groupEnd = 0
  }
  for (const block of sorted) {
    if (group.length && block.startSlot > groupEnd) flush()
    group.push(block)
    groupEnd = Math.max(groupEnd, block.endSlot)
  }
  flush()
  return result
}