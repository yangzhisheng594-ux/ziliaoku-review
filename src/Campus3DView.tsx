/**
 * 校园数字孪生 · 3D 视图（React 外壳）。
 * 场景渲染在 lib/campusTwinScene.ts（Three.js）；本组件负责画布生命周期、地名标签 DOM 叠加层与
 * 供外部（CampusTwinPage / CampusMapPage）调用的相机控制句柄。
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { CAMPUS_BUILDINGS } from './data/campusGeo'
import type { TwinData } from './data/campusTwin'
import { CampusTwinScene, type TwinLabelFrame, type TwinLayers, type TwinViewState } from './lib/campusTwinScene'
import type { CampusPlace } from './lib/campusMap'

export type Campus3DHandle = {
  focus: (place: CampusPlace, opts?: { distance?: number; pitch?: number; yaw?: number }) => void
  reset: () => void
  zoomBy: (factor: number) => void
  setTopDown: (top: boolean) => void
  setAutoRotate: (on: boolean) => void
  setLayers: (layers: TwinLayers) => void
  setView: (view: { tx?: number; tz?: number; dist?: number; pitch?: number; yaw?: number }) => void
  getYaw: () => number
}

export type Campus3DViewProps = {
  places: CampusPlace[]
  selected: CampusPlace | null
  favorites: string[]
  /** 按需下载的校园数字孪生扩展数据（1.8.2 起不进安装包） */
  twin: TwinData
  onSelect: (id: string) => void
  /** 允许显示浮动标签的地点 id 列表（按优先级排序）；null = 全部 */
  labelCandidates?: string[] | null
  layers?: TwinLayers
  night?: boolean
  onViewChange?: (view: TwinViewState) => void
  onAutoRotateChange?: (on: boolean) => void
}

const DEFAULT_LAYERS: TwinLayers = { labels: true, lamps: true, trees: true, cars: true, rain: true }

function glyphOf(place: CampusPlace): string {
  const map: Record<string, string> = { 教学: '学', 科研: '研', 宿舍: '宿', 食堂: '食', 运动: '动', 服务: '服', 地标: '景' }
  return map[place.category] || place.short || '·'
}

export const Campus3DView = forwardRef<Campus3DHandle, Campus3DViewProps>(function Campus3DView(props, ref) {
  const { places, selected, favorites, twin, onSelect, labelCandidates = null, layers = DEFAULT_LAYERS, night = true, onViewChange, onAutoRotateChange } = props
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const labelsRef = useRef<HTMLDivElement | null>(null)
  const sceneRef = useRef<CampusTwinScene | null>(null)
  const cbRef = useRef({ onSelect, onViewChange, onAutoRotateChange })
  cbRef.current = { onSelect, onViewChange, onAutoRotateChange }
  // 场景只在首次挂载时按 twin 建一次；twin 数据来自下载包，进 3D 前就已就绪，不会中途换
  const twinRef = useRef(twin)
  twinRef.current = twin

  // 每帧标签回调：直接改 DOM，避免每帧 setState
  const applyLabels = (frames: TwinLabelFrame[]) => {
    const container = labelsRef.current
    const canvas = canvasRef.current
    if (!container) return
    let visibleCount = 0
    const kids = container.children
    for (let i = 0; i < frames.length; i += 1) {
      const f = frames[i]
      const el = kids[i] as HTMLElement | undefined
      if (!el) continue
      if (f.visible) {
        el.style.display = 'inline-flex'
        el.style.transform = `translate3d(${Math.round(f.x)}px, ${Math.round(f.y)}px, 0) translate(-50%, calc(-100% - 7px))`
        el.style.zIndex = String(1000 - Math.round(f.depth))
        visibleCount += 1
      } else if (el.style.display !== 'none') {
        el.style.display = 'none'
      }
    }
    // 关闭名称显示后 frames 为空，必须把上一次还亮着的标签一并藏掉
    for (let i = frames.length; i < kids.length; i += 1) {
      const el = kids[i] as HTMLElement | undefined
      if (el && el.style.display !== 'none') el.style.display = 'none'
    }
    if (canvas) canvas.dataset.map3dLabels = String(visibleCount)
  }

  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return
    // 1.8.2 起 3D 回到地图页舞台里：避开右上缩放按钮组和底部的工具条
    const scene = new CampusTwinScene({
      canvas,
      isMobile: window.innerWidth < 720,
      twin: twinRef.current,
      labelInsets: { left: 6, top: 6, right: 44, bottom: 36 },
      onLabels: applyLabels,
      onView: (view: TwinViewState) => {
        if (canvas.dataset.map3dYaw !== view.yaw.toFixed(3)) canvas.dataset.map3dYaw = view.yaw.toFixed(3)
        cbRef.current.onViewChange?.(view)
      },
    })
    scene.onAutoRotateChange = on => cbRef.current.onAutoRotateChange?.(on)
    sceneRef.current = scene
    scene.setNight(night)
    canvas.dataset.map3dYaw = scene.getYaw().toFixed(3)

    const ro = new ResizeObserver(() => scene.resize())
    ro.observe(wrap)
    const raf = requestAnimationFrame(() => { canvas.dataset.map3dReady = '1' })

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      scene.dispose()
      sceneRef.current = null
    }
  }, [])

  // 地点 / 标签候选变化
  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    scene.setPlaces(places, labelCandidates)
    scene.setLabelOrder(labelCandidates || [])
  }, [places, labelCandidates])

  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    scene.setSelected(selected?.id ?? null, selected)
  }, [selected])

  useEffect(() => {
    sceneRef.current?.setLayers(layers)
  }, [layers])

  useEffect(() => {
    sceneRef.current?.setNight(night)
  }, [night])

  useImperativeHandle(ref, () => ({
    focus(place, opts) { sceneRef.current?.focusPlace(place, opts) },
    reset() { sceneRef.current?.resetView() },
    zoomBy(factor) { sceneRef.current?.zoomBy(factor) },
    setTopDown(top) { sceneRef.current?.setTopDown(top) },
    setAutoRotate(on) { sceneRef.current?.setAutoRotate(on) },
    setLayers(next) { sceneRef.current?.setLayers(next) },
    setView(next) { sceneRef.current?.setViewPartial(next) },
    getYaw() { return sceneRef.current?.getYaw() ?? 0 },
  }), [])

  return <div className="cmap-3d-wrap" ref={wrapRef} data-twin-scene>
    <canvas
      ref={canvasRef}
      className="cmap-3d-canvas"
      data-map-3d-canvas
      data-map-3d-mode="webgl"
      data-map3d-buildings={CAMPUS_BUILDINGS.length}
      data-map3d-ready="0"
      data-map3d-yaw="0"
      data-map3d-labels="0"
    />
    <div className="cmap-3d-labels" ref={labelsRef} aria-label="校园地点标签">
      {places.map(place => <button
        type="button"
        key={place.id}
        className={`cmap-3d-label${selected?.id === place.id ? ' is-selected' : ''}`}
        data-map-place={place.id}
        data-map-place-cat={place.category}
        data-map-3d-pin={place.id}
        data-map-3d-label={place.id}
        aria-label={`${place.name}（${place.category}）`}
        onClick={() => cbRef.current.onSelect(place.id)}
      >
        <i className={`cmap-3d-label-glyph cat-${place.category}`}>{glyphOf(place)}</i>
        <span>{place.name}</span>
        {favorites.includes(place.id) && <em className="cmap-3d-label-fav" aria-hidden="true">★</em>}
      </button>)}
    </div>
    <span className="cmap-3d-hud visually-hidden" data-map-3d-hud>3D 数字孪生 · {CAMPUS_BUILDINGS.length} 栋真实建筑轮廓 · 夜景灯光</span>
  </div>
})