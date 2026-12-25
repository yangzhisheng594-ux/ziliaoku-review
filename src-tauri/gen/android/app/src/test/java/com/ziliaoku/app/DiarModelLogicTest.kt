package com.ziliaoku.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DiarModelLogicTest {
  @Test fun `优先使用私有目录已下载文件模型`() {
    val s = DiarModelLogic.resolveSource("/data/app/files/diar", segFileReady = true, embFileReady = true, segAssetReady = true, embAssetReady = true)
    assertNotNull(s)
    assertTrue(s!!.fromFiles)
    assertEquals("/data/app/files/diar/segmentation.onnx", s.segmentationModel)
  }

  @Test fun `只有单个本地模型时退回 assets 或判不可用`() {
    val mixed = DiarModelLogic.resolveSource("/f/diar", segFileReady = true, embFileReady = false, segAssetReady = true, embAssetReady = true)
    assertNotNull(mixed)
    assertFalse(mixed!!.fromFiles)
    assertEquals("diar/segmentation.onnx", mixed.segmentationModel)
    assertNull(DiarModelLogic.resolveSource("/f/diar", segFileReady = true, embFileReady = false, segAssetReady = false, embAssetReady = true))
  }

  @Test fun `下载地址校验拒绝非法协议与带空格地址`() {
    assertTrue(DiarModelLogic.isValidModelUrl("https://huggingface.co/example/model.onnx"))
    assertFalse(DiarModelLogic.isValidModelUrl("javascript:alert(1)"))
    assertFalse(DiarModelLogic.isValidModelUrl("https://a.com/a b.onnx"))
    assertFalse(DiarModelLogic.isValidModelUrl("file:///sdcard/x.onnx"))
  }
}
