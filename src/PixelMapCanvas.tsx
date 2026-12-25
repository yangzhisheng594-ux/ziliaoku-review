/**
 * 像素视图画布（1.8.2）：底图改用按需下载的「像素地图画稿包」（campus-pixel.webp）。
 *
 * 1.7.2 是在手机里用 Canvas 2D 现场画 3000×2064 的上千个 sprite，从 3D 切过来时内存直接顶到 1GB 被系统杀掉；
 * 现在主包只负责把下载好的整幅画稿按当前视口裁一块最近邻放大（画稿生成代码见 lib/pixelArtSource.ts，不进主包）。
 */
import { useEffect, useRef } from 'react'
import { FULL_MAP_VIEW, PIXEL_COLS, PIXEL_ROWS, type MapView } from './lib/campusMap'

/** 画稿分辨率：1 地图单位 = 3 像素（与 lib/pixelArtSource.ts 的 WORLD_SCALE 一致） */
const SOURCE_SCALE = 3
/** 画稿底色 rgb(240, 226, 192)：视口超出画稿的部分铺同色羊皮纸，不露透明 */
const PAPER = 'rgb(240, 226, 192)'

type Props = { view: MapView; image: CanvasImageSource }

export function PixelMapCanvas({ view, image }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const zoom = FULL_MAP_VIEW.w / view.w
    ctx.imageSmoothingEnabled = zoom < 1.35
    ctx.fillStyle = PAPER
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const sx = (view.x - FULL_MAP_VIEW.x) * SOURCE_SCALE
    const sy = (view.y - FULL_MAP_VIEW.y) * SOURCE_SCALE
    ctx.drawImage(image, sx, sy, view.w * SOURCE_SCALE, view.h * SOURCE_SCALE, 0, 0, canvas.width, canvas.height)
  }, [view, image])

  return <canvas
    ref={canvasRef}
    className="cmap-pixel-canvas"
    width={2000}
    height={1376}
    data-map-pixel-canvas
    data-map-pixel-cols={PIXEL_COLS}
    data-map-pixel-rows={PIXEL_ROWS}
    data-map-pixel-scale={SOURCE_SCALE}
    role="img"
    aria-label="华农校园星露谷风像素地图（423 栋 OSM 单体建筑逐个绘制，按真实 OSM 线位画道路与水体，已裁去校外尾段，3 倍世界分辨率）"
  />
}