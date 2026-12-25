package com.ziliaoku.app.floating

import android.content.Context
import android.graphics.drawable.Icon
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import com.ziliaoku.app.R

/**
 * 4.4.3：快捷设置磁贴「资料哭胶囊」——点一下开/关悬浮胶囊。
 * 和设置页 / 原生悬浮球共用 FloatingBallService 的 enabled + capsule_mode 两个键。
 */
class CapsuleTileService : TileService() {

    private fun capsuleOn(): Boolean {
        val prefs = getSharedPreferences(FloatingBallService.PREFS, Context.MODE_PRIVATE)
        return FloatingBallService.capsuleMode(prefs) != "off"
    }

    private fun refreshTile() {
        val on = capsuleOn()
        val tile = qsTile ?: return
        runCatching {
            tile.label = "资料哭胶囊"
            tile.icon = Icon.createWithResource(this, R.drawable.ic_float_avatar)
            tile.state = if (on) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
            tile.updateTile()
        }
    }

    override fun onStartListening() {
        super.onStartListening()
        refreshTile()
    }

    override fun onClick() {
        super.onClick()
        val next = !capsuleOn()
        runCatching { FloatingBallService.setCapsuleEnabled(this, next) }
        refreshTile()
    }
}