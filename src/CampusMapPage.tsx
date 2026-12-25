/**
 * 校园地图页（1.8.2）：华农主校区真实几何离线版。三张图共用同一套外壳（顶栏/搜索/分类/侧栏/缩放/名称开关）。
 *
 * - 2D：SVG 真实平面轮廓 + 固定屏幕字号标注（自动避让，放大不挤屏）+ 双指捏合缩放；随安装包自带；
 * - 3D：原生 WebGL 真实三维建模（423 栋建筑按 OSM 轮廓挤出，可旋转 / 双指缩放 / 定位），数据包按需下载；
 * - 像素：星露谷风像素画稿整图（125×86 格，最近邻硬边放大），画稿包按需下载；
 * 2D 以外两张图第一次点开时给下载面板，下完存本机后可离线看，不下载也不影响 2D。
 * 坐标来自 OpenStreetMap（ODbL），不联网、不申请定位，仅作认路参考。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { Crosshair, Download, Grid3X3, Layers, Map as MapIcon, MapPin, Minus, Moon, Plus, RotateCcw, RotateCw, Scan, Search, Star, Sun } from 'lucide-react'
import {
  CAMPUS_BUILDINGS, CAMPUS_GREENS, CAMPUS_OUTLINE, CAMPUS_PLACE_SHAPES, CAMPUS_PLACES, CAMPUS_ROADS, CAMPUS_SPORTS, CAMPUS_WATERS,
  FULL_MAP_VIEW, MAP_ASPECT, MAP_ATTRIBUTION, MAP_BUILDING_LABELS, MAP_CATEGORIES, MAP_MODES, MIN_MAP_VIEW_W, MAP_UNITS_PER_METER,
  PIXEL_MIN_MAP_VIEW_W, PIXEL_STEP, clampMapView, filterCampusPlaces, layoutMapLabels, layoutMarkerLabels, loadMapFavorites, mapPointToScreen,
  mapZoomLevel, pinchMapView, placeLabelPriority, projectMapPoint, saveMapFavorites, screenPointToMap, toggleMapFavorite, zoomMapView,
  type CampusPlace, type LabelAvoidRect, type LabelCandidate, type MapMode, type MapSize, type MapView, type PlaceCategory,
} from './lib/campusMap'
import { parseTwinData, type TwinData } from './data/campusTwin'
import { MAP_PACKS, type MapPackId } from './lib/mapPacks'
import { useMapPack, type MapPackStatus } from './lib/useMapPack'
import type { TwinLayers } from './lib/campusTwinScene'
import { Campus3DView, type Campus3DHandle } from './Campus3DView'
import { PixelMapCanvas } from './PixelMapCanvas'
import './CampusMapPage.css'

const MODE_ICONS: Record<MapMode, typeof MapIcon> = {
  '2d': MapIcon,
  '3d': Layers,
  pixel: Grid3X3,
}

function formatPackBytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`
}

/** 3D / 像素 扩展包下载面板：没下过就停在这里让用户自己点，不偷偷下、也不硬塞进安装包 */
function MapPackPanel({ id, status, onDownload }: { id: MapPackId; status: MapPackStatus; onDownload: () => void }) {
  const meta = MAP_PACKS[id]
  const busy = status.phase === 'downloading'
  const percent = status.total > 0 ? Math.min(100, Math.round((status.received / status.total) * 100)) : 0
  return <div className="cmap-pack" data-map-pack={id} data-map-pack-phase={status.phase}>
    <div className="cmap-pack-card">
      <b><Download size={16} />{meta.label}</b>
      <p>{meta.note}</p>
      <small>约 {formatPackBytes(meta.bytes)} · 下完存在本机，之后离线也能看；不下载也能用 2D 地图</small>
      {status.phase === 'checking' && <p className="cmap-pack-note">正在检查本机是否已下载…</p>}
      {status.phase === 'error' && <p className="cmap-pack-error" role="alert">下载失败：{status.error}</p>}
      {busy
        ? <div className="cmap-pack-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={`正在下载${meta.label}`}>
          <i style={{ width: `${percent}%` }} /><span>正在下载 {percent}%</span>
        </div>
        : <button type="button" className="cmap-pack-download" data-map-pack-download={id} disabled={status.phase === 'checking'} onClick={onDownload}>
          <Download size={15} />{status.phase === 'error' ? '重试下载' : '下载'}（{formatPackBytes(meta.bytes)}）
        </button>}
    </div>
  </div>
}

type Pt = { x: number; y: number }
type GeoBuilding = (typeof CAMPUS_BUILDINGS)[number]
type GeoRoad = (typeof CAMPUS_ROADS)[number]
type GeoPaths = {
  outline: string
  greens: string
  sports: string
  waters: string
  buildings: string
  roads: Record<'major' | 'campus' | 'service' | 'path', string>
}

const FALLBACK_SIZE: MapSize = { w: 340, h: 340 * MAP_ASPECT }

function ringPath2d(ring: [number, number][]): string {
  return `M${ring.map(([x, y]) => `${x} ${y}`).join('L')}Z`
}
function ringsPath2d(rings: [number, number][][]): string {
  return rings.map(ringPath2d).join('')
}
function dedupePts(pts: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const pt of pts) {
    const last = out[out.length - 1]
    if (!last || last.x !== pt.x || last.y !== pt.y) out.push(pt)
  }
  return out
}
function roadPath2d(road: GeoRoad): string {
  const pts = dedupePts(road.p.map(([x, y]) => ({ x, y })))
  if (pts.length < 2) return ''
  return `M${pts.map(pt => `${pt.x} ${pt.y}`).join('L')}`
}
function buildRoads2d(): GeoPaths['roads'] {
  const out: GeoPaths['roads'] = { major: '', campus: '', service: '', path: '' }
  for (const road of CAMPUS_ROADS) out[road.k] += roadPath2d(road)
  return out
}
const GEO_2D: GeoPaths = {
  outline: ringPath2d(CAMPUS_OUTLINE),
  greens: ringsPath2d(CAMPUS_GREENS),
  sports: ringsPath2d(CAMPUS_SPORTS),
  waters: ringsPath2d(CAMPUS_WATERS),
  buildings: CAMPUS_BUILDINGS.map((b: GeoBuilding) => ringPath2d(b.ring)).join(''),
  roads: buildRoads2d(),
}

function pixelBBoxOf(rings: [number, number][][]): { x: number; y: number; w: number; h: number } | null {
  if (!rings.length) return null
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const ring of rings) for (const [x, y] of ring) {
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y
  }
  const left = Math.floor(minX / PIXEL_STEP) * PIXEL_STEP
  const up = Math.floor(minY / PIXEL_STEP) * PIXEL_STEP
  const right = Math.ceil(Math.max(maxX, minX + PIXEL_STEP) / PIXEL_STEP) * PIXEL_STEP
  const down = Math.ceil(Math.max(maxY, minY + PIXEL_STEP) / PIXEL_STEP) * PIXEL_STEP
  return { x: left, y: up, w: Math.max(PIXEL_STEP, right - left), h: Math.max(PIXEL_STEP, down - up) }
}

type GestureState =
  | { mode: 'pan'; pointerId: number; startX: number; startY: number; view: MapView; width: number; height: number }
  | { mode: 'pinch'; startView: MapView; startFinger: Pt; startDistance: number; width: number; height: number }

type PointerInfo = { x: number; y: number; startX: number; startY: number; pointerType: string }

export function CampusMapPage() {
  const [mode, setMode] = useState<MapMode>('2d')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<PlaceCategory | '全部'>('全部')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [favorites, setFavorites] = useState<string[]>(() => loadMapFavorites())
  const [selectedId, setSelectedId] = useState('library')
  // 三张图共用同一个「显示名称」开关（2D/像素 控标注层，3D 控 scene.layers.labels）
  const [showNames, setShowNames] = useState(true)
  const [twinNight, setTwinNight] = useState(false)
  const [twinTopDown, setTwinTopDown] = useState(false)
  const [twinAutoRotate, setTwinAutoRotate] = useState(false)
  const [view, setView] = useState<MapView>(FULL_MAP_VIEW)
  const [canvasSize, setCanvasSize] = useState<MapSize>(FALLBACK_SIZE)
  const canvasWrapRef = useRef<HTMLDivElement | null>(null)
  const map3dRef = useRef<Campus3DHandle | null>(null)
  const viewRef = useRef(view)
  viewRef.current = view
  const pointersRef = useRef(new Map<number, PointerInfo>())
  const gestureRef = useRef<GestureState | null>(null)
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)

  // ---------- 3D / 像素 扩展包：默认不下载、不自带，用户点「下载」才落盘 ----------
  const twinPack = useMapPack('twin')
  const pixelPack = useMapPack('pixel')
  const [twinData, setTwinData] = useState<TwinData | null>(null)
  const [pixelImage, setPixelImage] = useState<CanvasImageSource | null>(null)
  const [decodeError, setDecodeError] = useState('')

  useEffect(() => {
    if (!twinPack.blob) return
    let cancelled = false
    setDecodeError('')
    twinPack.blob.text().then(text => {
      if (cancelled) return
      try {
        const parsed = parseTwinData(JSON.parse(text))
        if (parsed) setTwinData(parsed)
        else setDecodeError('3D 数据包格式不对，请重新下载')
      } catch { if (!cancelled) setDecodeError('3D 数据包解析失败，请重新下载') }
    }).catch(() => { if (!cancelled) setDecodeError('3D 数据包读取失败，请重新下载') })
    return () => { cancelled = true }
  }, [twinPack.blob])

  useEffect(() => {
    const blob = pixelPack.blob
    if (!blob) return
    let cancelled = false
    let bitmap: ImageBitmap | null = null
    let objectUrl = ''
    setDecodeError('')
    const run = async () => {
      try {
        if (typeof createImageBitmap === 'function') {
          bitmap = await createImageBitmap(blob)
          if (cancelled) { bitmap.close(); return }
          setPixelImage(bitmap)
        } else {
          objectUrl = URL.createObjectURL(blob)
          const img = new Image()
          img.src = objectUrl
          await img.decode()
          if (!cancelled) setPixelImage(img)
        }
      } catch { if (!cancelled) setDecodeError('像素画稿解码失败，请重新下载') }
    }
    run()
    return () => {
      cancelled = true
      if (bitmap) bitmap.close()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [pixelPack.blob])

  const twinLayers = useMemo<TwinLayers>(() => ({ labels: showNames, lamps: true, trees: true, cars: true, rain: true }), [showNames])

  const filtered = useMemo(() => filterCampusPlaces(CAMPUS_PLACES, {
    query, category, favoritesOnly, favorites,
  }), [query, category, favoritesOnly, favorites])
  const twinLabelCandidates = useMemo(() => filtered.map(place => place.id), [filtered])
  const selected = filtered.find(place => place.id === selectedId) ?? filtered[0] ?? null
  const filterActive = Boolean(query.trim() || category !== '全部' || favoritesOnly)
  const zoomLevel = mapZoomLevel(view)
  const viewMinW = mode === 'pixel' ? PIXEL_MIN_MAP_VIEW_W : MIN_MAP_VIEW_W

  // 画布尺寸测量：标注避让按屏幕 CSS 像素算，保证字号不随地图缩放
  useEffect(() => {
    const wrap = canvasWrapRef.current
    if (!wrap) return
    const measure = () => {
      const rect = wrap.getBoundingClientRect()
      if (rect.width > 10 && rect.height > 10) {
        setCanvasSize(prev => (Math.abs(prev.w - rect.width) < 0.5 && Math.abs(prev.h - rect.height) < 0.5 ? prev : { w: rect.width, h: rect.height }))
      }
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])

  // 桌面滚轮缩放（2D / 像素）；3D 由 Campus3DView 自己处理
  useEffect(() => {
    const wrap = canvasWrapRef.current
    if (!wrap || mode === '3d') return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = wrap.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return
      const current = viewRef.current
      const pt = screenPointToMap(current, { w: rect.width, h: rect.height }, event.clientX - rect.left, event.clientY - rect.top)
      const factor = Math.exp(-event.deltaY * 0.0015)
      setView(zoomMapView(current, factor, pt.x, pt.y, mode === 'pixel' ? PIXEL_MIN_MAP_VIEW_W : MIN_MAP_VIEW_W))
    }
    wrap.addEventListener('wheel', onWheel, { passive: false })
    return () => wrap.removeEventListener('wheel', onWheel)
  }, [mode])

  const toggleFavorite = (id: string) => {
    const next = toggleMapFavorite(favorites, id)
    saveMapFavorites(next)
    setFavorites(next)
  }

  const selectCategory = (next: PlaceCategory | '全部') => {
    setCategory(next)
    if (next !== '全部' && selected && selected.category !== next) {
      const first = CAMPUS_PLACES.find(place => place.category === next)
      if (first) setSelectedId(first.id)
    }
  }

  const focusPlace = (place: CampusPlace) => {
    if (mode === '3d') {
      map3dRef.current?.focus(place)
      return
    }
    const w = mode === 'pixel'
      ? Math.min(120, Math.max(40, Math.max(place.w, place.h, 24) * 2.0))
      : Math.min(430, Math.max(220, Math.max(place.w, place.h, 36) * 5.2))
    // 像素模式的 sprite 从真实底边向上生长：视口中心略上移，整栋屋顶+立面+门前台阶都能完整入画
    const yBias = mode === 'pixel' ? Math.min(7, w * 0.08) : 0
    setView(clampMapView({ x: place.x - w / 2, y: place.y - yBias - (w * MAP_ASPECT) / 2, w, h: w * MAP_ASPECT }, viewMinW))
  }

  const zoomBy = (factor: number) => {
    if (mode === '3d') {
      // 2D 的 factor>1 = 放大；3D 的 zoomBy 乘的是相机距离（dist 越小越近），传倒数才同向
      map3dRef.current?.zoomBy(1 / factor)
      return
    }
    setView(prev => zoomMapView(prev, factor, undefined, undefined, viewMinW))
  }

  const resetView = () => {
    if (mode === '3d') {
      map3dRef.current?.reset()
      return
    }
    setView(FULL_MAP_VIEW)
  }

  const switchMode = (next: MapMode) => {
    if (next === mode) return
    pointersRef.current.clear()
    gestureRef.current = null
    lastTapRef.current = null
    setMode(next)
    const nextMinW = next === 'pixel' ? PIXEL_MIN_MAP_VIEW_W : MIN_MAP_VIEW_W
    setView(prev => clampMapView(prev, nextMinW))
  }

  const startPinch = (wrap: HTMLDivElement) => {
    const pts = [...pointersRef.current.values()]
    if (pts.length < 2) return
    const [a, b] = pts
    const rect = wrap.getBoundingClientRect()
    gestureRef.current = {
      mode: 'pinch',
      startView: viewRef.current,
      startFinger: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      startDistance: Math.hypot(a.x - b.x, a.y - b.y),
      width: rect.width,
      height: rect.height,
    }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (mode === '3d') return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if ((event.target as Element).closest('button')) return
    const wrap = canvasWrapRef.current
    if (!wrap) return
    try { wrap.setPointerCapture(event.pointerId) } catch { /* 某些 WebView 不支持 pointer capture */ }
    const rect = wrap.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    pointersRef.current.set(event.pointerId, { x, y, startX: x, startY: y, pointerType: event.pointerType })
    const pts = [...pointersRef.current.values()]
    if (pts.length === 1) {
      gestureRef.current = {
        mode: 'pan', pointerId: event.pointerId, startX: x, startY: y,
        view: viewRef.current, width: rect.width, height: rect.height,
      }
    } else if (pts.length >= 2) {
      startPinch(wrap)
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (mode === '3d') return
    const current = pointersRef.current.get(event.pointerId)
    if (!current) return
    const wrap = canvasWrapRef.current
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    pointersRef.current.set(event.pointerId, { ...current, x, y })
    const gesture = gestureRef.current
    if (!gesture) return
    const pts = [...pointersRef.current.values()]
    if (gesture.mode === 'pinch' && pts.length >= 2) {
      const [a, b] = pts
      const currentFinger = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const currentDistance = Math.hypot(a.x - b.x, a.y - b.y)
      setView(pinchMapView(gesture.startView, gesture.startFinger, currentFinger, gesture.startDistance, currentDistance, {
        w: rect.width, h: rect.height,
      }, viewMinW))
      return
    }
    if (gesture.mode === 'pan' && pts.length === 1) {
      const dx = x - gesture.startX
      const dy = y - gesture.startY
      const sx = gesture.view.w / Math.max(1, gesture.width)
      const sy = gesture.view.h / Math.max(1, gesture.height)
      setView(clampMapView({
        ...gesture.view,
        x: gesture.view.x - dx * sx,
        y: gesture.view.y - dy * sy,
      }, viewMinW))
    }
  }

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    if (mode === '3d') return
    const wrap = canvasWrapRef.current
    const info = pointersRef.current.get(event.pointerId)
    if (info && !cancelled && info.pointerType !== 'mouse') {
      const remainingPeek = pointersRef.current.size - 1
      const moved = Math.hypot(info.x - info.startX, info.y - info.startY)
      const now = Date.now()
      if (remainingPeek === 0 && moved < 9) {
        const last = lastTapRef.current
        if (last && now - last.time < 320 && Math.hypot(info.x - last.x, info.y - last.y) < 32) {
          lastTapRef.current = null
          const rect = wrap?.getBoundingClientRect()
          if (rect) {
            const current = viewRef.current
            const mapPt = screenPointToMap(current, { w: rect.width, h: rect.height }, info.x, info.y)
            setView(zoomMapView(current, 1.7, mapPt.x, mapPt.y, viewMinW))
          }
        } else {
          lastTapRef.current = { time: now, x: info.x, y: info.y }
        }
      }
    }
    pointersRef.current.delete(event.pointerId)
    try { wrap?.releasePointerCapture(event.pointerId) } catch { /* 已释放 */ }
    const remaining = [...pointersRef.current.values()]
    if (remaining.length === 1 && wrap) {
      const only = remaining[0]
      const rect = wrap.getBoundingClientRect()
      const pointerId = [...pointersRef.current.keys()][0]
      gestureRef.current = {
        mode: 'pan', pointerId, startX: only.x, startY: only.y,
        view: viewRef.current, width: rect.width, height: rect.height,
      }
    } else if (remaining.length >= 2 && wrap) {
      startPinch(wrap)
    } else if (!remaining.length) {
      gestureRef.current = null
    }
  }

  const onDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (mode === '3d') return
    if ((event.target as Element).closest('button')) return
    const wrap = canvasWrapRef.current
    const current = viewRef.current
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    const mapPt = screenPointToMap(current, { w: rect.width, h: rect.height }, event.clientX - rect.left, event.clientY - rect.top)
    setView(zoomMapView(current, 1.7, mapPt.x, mapPt.y, viewMinW))
  }

  // ---------- 2D / 像素：屏幕空间标记 + 标注避让（标记只配已显示标签的地点，不留无名单字圆点） ----------
  const projection = useMemo(() => {
    const pinPool = filtered
      .filter(place => filterActive || place.tier === 1 || place.id === selected?.id || zoomLevel >= 1.35)
      .map(place => ({ place, q: projectMapPoint(place.x, place.y, mode) }))
    const insidePins = pinPool.map(item => ({
      ...item,
      s: mapPointToScreen(view, canvasSize, item.q.x, item.q.y),
    })).filter(item => item.s.x >= -8 && item.s.y >= -8 && item.s.x <= canvasSize.w + 8 && item.s.y <= canvasSize.h + 8)
    const selectedOnScreen = Boolean(selected && insidePins.some(item => item.place.id === selected.id))
    const maxMarkers = filterActive ? 16 : zoomLevel < 1.3 ? 10 : zoomLevel < 1.7 ? 14 : 18
    const seeds = insidePins.map(item => ({
      id: item.place.id,
      name: item.place.name,
      sx: item.s.x,
      sy: item.s.y,
      priority: placeLabelPriority(item.place, selectedId, filterActive),
      force: item.place.id === selectedId && selectedOnScreen,
    }))
    const uiAvoid: LabelAvoidRect[] = [
      // 右上缩放按钮组、左上罗盘、左下比例尺、像素右下角标题
      { id: 'ui-zoom', left: canvasSize.w - 46, top: 0, right: canvasSize.w, bottom: 126 },
      { id: 'ui-compass', left: 0, top: 0, right: 46, bottom: 44 },
      { id: 'ui-scale', left: 0, top: canvasSize.h - 36, right: 122, bottom: canvasSize.h },
      ...(mode === 'pixel' ? [{ id: 'ui-caption', left: canvasSize.w - 132, top: canvasSize.h - 32, right: canvasSize.w, bottom: canvasSize.h }] : []),
    ]
    const placed = layoutMarkerLabels(seeds, canvasSize, {
      fontSize: 11,
      maxWidth: mode === 'pixel' ? 100 : 104,
      pad: 2,
      minDistance: filterActive ? 16 : zoomLevel < 1.3 ? 24 : 20,
      maxCount: maxMarkers,
      avoid: uiAvoid,
    })
    const placedIds = new Set(placed.pins.map(pin => pin.id))
    const visiblePins = insidePins.filter(item => placedIds.has(item.place.id))

    let labels = placed.labels
    if (mode === '2d' && zoomLevel >= 1.7) {
      const avoid = [
        ...visiblePins.map(item => ({ id: item.place.id, left: item.s.x - 9, top: item.s.y - 9, right: item.s.x + 9, bottom: item.s.y + 9 })),
        ...placed.labels.map(label => ({ id: label.id, left: label.left - 2, top: label.top - 2, right: label.left + label.width + 2, bottom: label.top + label.height + 2 })),
        ...uiAvoid,
      ]
      const buildingCandidates: LabelCandidate[] = []
      for (const building of MAP_BUILDING_LABELS) {
        const s = mapPointToScreen(view, canvasSize, building.x, building.y)
        if (s.x < 6 || s.y < 6 || s.x > canvasSize.w - 6 || s.y > canvasSize.h - 6) continue
        if (visiblePins.some(item => Math.hypot(item.s.x - s.x, item.s.y - s.y) < 18)) continue
        buildingCandidates.push({
          id: building.id,
          text: building.name,
          x: building.x,
          y: building.y,
          priority: 60,
          kind: 'building',
          anchor: 'center',
        })
      }
      const buildingLabels = layoutMapLabels(buildingCandidates, view, canvasSize, {
        fontSize: 11,
        maxVisible: 18,
        maxWidth: 104,
        pad: 2,
        avoid,
      })
      labels = [...placed.labels, ...buildingLabels]
    }
    return { visiblePins, labels }
  }, [filtered, filterActive, mode, selected, selectedId, view, canvasSize, zoomLevel])

  const selectedShapes = useMemo(
    () => (selected ? (CAMPUS_PLACE_SHAPES[selected.id] || []) : []),
    [selected],
  )
  const selected2d = useMemo(() => (selectedShapes.length ? ringsPath2d(selectedShapes) : ''), [selectedShapes])
  const selectedPixel = useMemo(() => (selectedShapes.length ? pixelBBoxOf(selectedShapes) : null), [selectedShapes])

  const scaleInfo = useMemo(() => {
    const metersPerPx = (view.w / Math.max(1, canvasSize.w)) / MAP_UNITS_PER_METER
    const niceMeters = [10, 20, 50, 100, 200, 500].find(value => value / metersPerPx >= 34) ?? 500
    return { meters: niceMeters, px: Math.max(18, Math.min(92, niceMeters / metersPerPx)) }
  }, [view.w, canvasSize.w])

  const modeInfo = MAP_MODES.find(item => item.id === mode)
  const hint = mode === '3d'
    ? '单指拖动旋转，双指捏合缩放/平移，双击拉近；423 栋建筑按真实轮廓挤出，高度按 OSM 楼层估算，底部工具可切昼夜 / 俯视 / 自动旋转。'
    : mode === 'pixel'
      ? '单指拖动平移，双指捏合放大到 42 倍；423 栋建筑按 OSM 单体逐个画成星露谷风 sprite，楼前/体育场按 16×32 人物留尺度，标注固定字号不挤屏。'
      : '单指拖动平移，双指捏合缩放，双击放大；标注固定字号、自动避让，放大只增加地名不放大字。'

  const twinReady = mode === '3d' && Boolean(twinData)
  const pixelReady = mode === 'pixel' && Boolean(pixelImage)
  const packReady = mode === '2d' || twinReady || pixelReady
  // 包已在本机但解码失败（或还在解码）时，面板要能反映出来，不能留一块空白画布
  const twinPanelStatus: MapPackStatus = twinPack.status.phase === 'ready' && !twinData
    ? { ...twinPack.status, phase: decodeError ? 'error' : 'checking', error: decodeError }
    : twinPack.status
  const pixelPanelStatus: MapPackStatus = pixelPack.status.phase === 'ready' && !pixelImage
    ? { ...pixelPack.status, phase: decodeError ? 'error' : 'checking', error: decodeError }
    : pixelPack.status

  return <section className="cmap-page">
    <div className="cmap-head">
      <h1><MapPin size={20} />校园地图</h1>
      <p>华农主校区真实几何离线地图：2D 平面、可旋转 WebGL 3D 建模、8 格像素视图；支持双指捏合、拖动、旋转和定位，不联网也能看。</p>
    </div>

    <div className="cmap-controls">
      <div className="cmap-modes" role="tablist" aria-label="地图视图">
        {MAP_MODES.map(item => {
          const Icon = MODE_ICONS[item.id]
          return <button
            type="button"
            key={item.id}
            role="tab"
            aria-selected={mode === item.id}
            data-map-mode={item.id}
            className={`cmap-mode${mode === item.id ? ' is-active' : ''}`}
            onClick={() => switchMode(item.id)}
          ><Icon size={16} />{item.label}</button>
        })}
      </div>
      <label className="cmap-search">
        <Search size={15} />
        <input aria-label="搜索校园地点" data-map-search value={query} placeholder="搜真实地点：图书馆、桃园食堂、博园…" onChange={event => setQuery(event.target.value)} />
      </label>
    </div>

    <div className="cmap-chips" role="group" aria-label="地点分类">
      <button type="button" data-map-cat="全部" className={`cmap-chip${category === '全部' ? ' is-active' : ''}`} onClick={() => selectCategory('全部')}>全部</button>
      {MAP_CATEGORIES.map(item => <button
        type="button"
        key={item}
        data-map-cat={item}
        className={`cmap-chip${category === item ? ' is-active' : ''}`}
        onClick={() => selectCategory(item)}
      >{item}</button>)}
      <button
        type="button"
        data-map-fav-filter
        className={`cmap-chip cmap-chip-fav${favoritesOnly ? ' is-active' : ''}`}
        aria-pressed={favoritesOnly}
        onClick={() => setFavoritesOnly(value => !value)}
      ><Star size={13} fill={favoritesOnly ? 'currentColor' : 'none'} />只看收藏 {favorites.length}</button>
    </div>

    <div className="cmap-layout">
      <div
        className={`cmap-stage cmap-stage-${mode}`}
        data-map-stage={mode}
        data-map-current-mode={mode}
        data-map-viewbox={`${view.x.toFixed(2)} ${view.y.toFixed(2)} ${view.w.toFixed(2)} ${view.h.toFixed(2)}`}
        data-map-zoom={zoomLevel.toFixed(2)}
        data-map-geo-buildings={CAMPUS_BUILDINGS.length}
        data-map-geo-roads={CAMPUS_ROADS.length}
        data-map-geo-places={CAMPUS_PLACES.length}
        data-map-geo-source="OpenStreetMap"
      >
        <div className="cmap-stage-bar">
          <span><Layers size={14} />{modeInfo?.label} · {modeInfo?.hint}</span>
          <button
            type="button"
            role="switch"
            aria-checked={showNames}
            aria-label="显示地图名称"
            data-map-names-toggle
            className={`cmap-names-toggle${showNames ? ' is-on' : ''}`}
            onClick={() => setShowNames(value => !value)}
          >显示名称<i aria-hidden="true" /></button>
        </div>
        <div
          ref={canvasWrapRef}
          className={`cmap-canvas cmap-canvas-${mode}${mode === 'pixel' && zoomLevel > 5 ? ' is-pixel-deep' : ''}${mode !== '3d' && !showNames ? ' is-names-off' : ''}${!packReady ? ' is-pack-wait' : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={event => finishPointer(event, false)}
          onPointerCancel={event => finishPointer(event, true)}
          onDoubleClick={onDoubleClick}
        >
          {mode === '2d' && <svg
            className="cmap-svg cmap-svg-2d"
            data-map-svg-mode="2d"
            viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            role="img"
            aria-label="华农校园真实平面地图"
          >
            <defs>
              <clipPath id="cmap-campus-clip-2d"><path d={GEO_2D.outline} /></clipPath>
            </defs>
            <rect x={-60} y={-40} width={1120} height={780} className="cmap-ground" />
            <path d={GEO_2D.outline} className="cmap-campus-boundary" />
            <g clipPath="url(#cmap-campus-clip-2d)">
              <path d={GEO_2D.greens} className="cmap-green" fillRule="evenodd" />
              <path d={GEO_2D.sports} className="cmap-sports" fillRule="evenodd" />
              <path d={GEO_2D.waters} className="cmap-water" fillRule="evenodd" />
              <path d={GEO_2D.roads.major} className="cmap-road cmap-road-major" />
              <path d={GEO_2D.roads.campus} className="cmap-road cmap-road-campus" />
              <path d={GEO_2D.roads.service} className="cmap-road cmap-road-service" />
              <path d={GEO_2D.roads.path} className="cmap-road cmap-road-path" />
              <path d={GEO_2D.buildings} className="cmap-buildings-2d" fillRule="evenodd" />
              {selected2d && <path d={selected2d} className="cmap-selected-shape" fillRule="evenodd" />}
            </g>
            <path d={GEO_2D.outline} className="cmap-outline-stroke" fill="none" />
          </svg>}

          {mode === 'pixel' && (pixelImage
            ? <>
              <PixelMapCanvas view={view} image={pixelImage} />
              {selectedPixel && <div
                className="cmap-selected-pixel"
                data-map-selected-pixel
                style={{
                  left: `${((selectedPixel.x - view.x) / view.w) * 100}%`,
                  top: `${((selectedPixel.y - view.y) / view.h) * 100}%`,
                  width: `${(selectedPixel.w / view.w) * 100}%`,
                  height: `${(selectedPixel.h / view.h) * 100}%`,
                }}
              />}
              <span className="cmap-pixel-caption" data-map-pixel-caption aria-hidden="true">HZAU · PIXEL 8×8</span>
            </>
            : <MapPackPanel id="pixel" status={pixelPanelStatus} onDownload={pixelPack.download} />)}

          {mode === '3d' && (twinData
            ? <Campus3DView
              ref={map3dRef}
              twin={twinData}
              places={filtered}
              selected={selected}
              favorites={favorites}
              onSelect={setSelectedId}
              labelCandidates={twinLabelCandidates}
              layers={twinLayers}
              night={twinNight}
              onAutoRotateChange={setTwinAutoRotate}
            />
            : <MapPackPanel id="twin" status={twinPanelStatus} onDownload={twinPack.download} />)}

          {(mode === '2d' || pixelReady) && <div className="cmap-overlay">
            {projection.visiblePins.map(({ place, q }) => <button
              type="button"
              key={place.id}
              className={`cmap-pin${selected?.id === place.id ? ' is-selected' : ''}${mode === 'pixel' ? ' cmap-pin-pixel' : ''}`}
              style={{ left: `${((q.x - view.x) / view.w) * 100}%`, top: `${((q.y - view.y) / view.h) * 100}%` }}
              data-map-place={place.id}
              data-map-place-cat={place.category}
              aria-label={`${place.name}（${place.category}）`}
              onClick={() => setSelectedId(place.id)}
            >
              {favorites.includes(place.id) && <i className="cmap-fav-dot" />}
            </button>)}
            {projection.labels.map(label => label.kind === 'building'
              ? <span
                key={`b-${label.id}`}
                className="cmap-building-label"
                data-map-building-label={label.id}
                style={{ left: label.left, top: label.top, width: label.width }}
              >{label.text}</span>
              : <span
                key={`p-${label.id}`}
                className={`cmap-pin-label${selected?.id === label.id ? ' is-selected' : ''}`}
                data-map-pin-label={label.id}
                style={{ left: label.left, top: label.top, width: label.width }}
              >{label.text}</span>)}
          </div>}

          {mode !== '3d' && <>
            <div className="cmap-compass" aria-hidden="true"><span>↑</span><b>N</b></div>
            <div className="cmap-scale" aria-hidden="true">
              <i style={{ width: `${scaleInfo.px}px` }} /><span>{scaleInfo.meters} m</span>
            </div>
          </>}

          {mode === '3d' && twinReady && <div className="cmap-3d-tools" role="group" aria-label="3D 视图工具">
            <button
              type="button"
              data-map-3d-night
              aria-label={twinNight ? '切到日景' : '切到夜景'}
              aria-pressed={twinNight}
              onClick={() => setTwinNight(value => !value)}
            >{twinNight ? <Sun size={15} /> : <Moon size={15} />}</button>
            <button
              type="button"
              data-map-3d-topdown
              aria-label="俯视 / 立体视角"
              aria-pressed={twinTopDown}
              onClick={() => {
                const next = !twinTopDown
                setTwinTopDown(next)
                map3dRef.current?.setTopDown(next)
              }}
            ><Scan size={15} /></button>
            <button
              type="button"
              data-map-3d-autorotate
              aria-label="自动旋转"
              aria-pressed={twinAutoRotate}
              onClick={() => {
                const next = !twinAutoRotate
                setTwinAutoRotate(next)
                map3dRef.current?.setAutoRotate(next)
              }}
            ><RotateCw size={15} /></button>
          </div>}

          {packReady && <div className="cmap-zoom" role="group" aria-label="地图缩放">
            <button type="button" data-map-zoom-in aria-label="放大地图" onClick={() => zoomBy(1.45)}><Plus size={16} /></button>
            <button type="button" data-map-zoom-out aria-label="缩小地图" onClick={() => zoomBy(1 / 1.45)}><Minus size={16} /></button>
            <button type="button" data-map-zoom-reset aria-label="回到全图" onClick={resetView}><RotateCcw size={15} /></button>
          </div>}
        </div>
        <p className="cmap-hint">{hint}</p>
      </div>

      <aside className="cmap-side">
        {selected
          ? <div className="cmap-detail" data-map-detail={selected.id}>
            <div className="cmap-detail-head">
              <span className="cmap-cat-label">{selected.category}</span>
              <div className="cmap-detail-actions">
                <button
                  type="button"
                  className="cmap-fav-button"
                  data-map-locate
                  aria-label={`定位到 ${selected.name}`}
                  onClick={() => focusPlace(selected)}
                ><Crosshair size={15} />定位</button>
                <button
                  type="button"
                  className={`cmap-fav-button${favorites.includes(selected.id) ? ' is-active' : ''}`}
                  data-map-favorite
                  aria-pressed={favorites.includes(selected.id)}
                  aria-label={favorites.includes(selected.id) ? `取消收藏 ${selected.name}` : `收藏 ${selected.name}`}
                  onClick={() => toggleFavorite(selected.id)}
                ><Star size={16} fill={favorites.includes(selected.id) ? 'currentColor' : 'none'} />{favorites.includes(selected.id) ? '已收藏' : '收藏'}</button>
              </div>
            </div>
            <h2 data-map-selected-name>{selected.name}</h2>
            <p>{selected.description}</p>
            <div className="cmap-tags">
              {selected.tags.map(tag => <span key={tag} className="cmap-tag">{tag}</span>)}
            </div>
          </div>
          : <div className="cmap-empty" data-map-empty>没有匹配的地点。换个关键词，或点「全部」清空筛选。</div>}

        <div className="cmap-list" data-map-list>
          {filtered.map(place => {
            const active = selected?.id === place.id
            return <button
              type="button"
              key={place.id}
              data-map-place-row={place.id}
              aria-pressed={active}
              className={`cmap-row${active ? ' is-active' : ''}`}
              onClick={() => { setSelectedId(place.id); focusPlace(place) }}
            >
              <span className="cmap-row-mark">{place.short}</span>
              <span className="cmap-row-text">
                <b>{place.name}</b>
                <small>{place.category}{favorites.includes(place.id) ? ' · 已收藏' : ''}</small>
              </span>
            </button>
          })}
        </div>
      </aside>
    </div>

    <p className="cmap-foot">{MAP_ATTRIBUTION}，已离线精简，仅作校园认路参考（非测绘/导航，新改扩建以学校官方为准）。生成脚本：scripts/geo/build-campus-geo.mjs。</p>
  </section>
}