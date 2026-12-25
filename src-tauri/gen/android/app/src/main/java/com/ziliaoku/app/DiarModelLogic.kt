package com.ziliaoku.app

/**
 * 声纹模型路径与下载 URL 校验纯逻辑（不引用 org.json / Android 框架，供 JVM 本地单测直跑）。
 * 本地 filesDir 有完整双模型时优先走绝对文件路径（对应 OfflineSpeakerDiarization(assetManager = null)），
 * 否则退回 APK assets（若历史包内置过模型）。
 */
data class DiarModelSource(
  val segmentationModel: String,
  val embeddingModel: String,
  val fromFiles: Boolean,
)

object DiarModelLogic {
  const val ASSET_SEG = "diar/segmentation.onnx"
  const val ASSET_EMB = "diar/embedding.onnx"

  fun isValidModelUrl(url: String): Boolean =
    (url.startsWith("https://") || url.startsWith("http://")) &&
      url.length in 12..2048 &&
      url.none { it.isWhitespace() || it.code < 32 }

  fun resolveSource(
    localDirAbsolutePath: String,
    segFileReady: Boolean,
    embFileReady: Boolean,
    segAssetReady: Boolean,
    embAssetReady: Boolean,
  ): DiarModelSource? {
    if (segFileReady && embFileReady) {
      val base = localDirAbsolutePath.trimEnd('/')
      return DiarModelSource("$base/segmentation.onnx", "$base/embedding.onnx", fromFiles = true)
    }
    if (segAssetReady && embAssetReady) {
      return DiarModelSource(ASSET_SEG, ASSET_EMB, fromFiles = false)
    }
    return null
  }
}
