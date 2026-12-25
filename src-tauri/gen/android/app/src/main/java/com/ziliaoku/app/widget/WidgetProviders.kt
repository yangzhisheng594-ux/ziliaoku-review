package com.ziliaoku.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import com.ziliaoku.app.MainActivity
import com.ziliaoku.app.R

abstract class BaseWidgetProvider(private val kind: String) : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    WidgetUpdater.updateProvider(context, appWidgetManager, this.javaClass, kind, appWidgetIds)
  }
}

class DeadlineWidgetProvider : BaseWidgetProvider("deadline")
class CoursesWidgetProvider : BaseWidgetProvider("courses")
class TodoWidgetProvider : BaseWidgetProvider("todo")
class ReviewWidgetProvider : BaseWidgetProvider("review")
class AgentNoticeWidgetProvider : BaseWidgetProvider("agent")
class NextCourseWidgetProvider : BaseWidgetProvider("next_course")
class TomorrowCoursesWidgetProvider : BaseWidgetProvider("tomorrow_courses")
class WeekProgressWidgetProvider : BaseWidgetProvider("week_progress")
class ContinueReadWidgetProvider : BaseWidgetProvider("continue_read")
class LibraryStatsWidgetProvider : BaseWidgetProvider("library_stats")
class RecentNotesWidgetProvider : BaseWidgetProvider("recent_notes")
class QuickRecordWidgetProvider : BaseWidgetProvider("quick_record")
class ExamCountdownWidgetProvider : BaseWidgetProvider("exam_countdown")
class QuickGridWidgetProvider : BaseWidgetProvider("quick_grid")

object WidgetUpdater {
  private val PROVIDERS = listOf(
    Pair(DeadlineWidgetProvider::class.java, "deadline"),
    Pair(CoursesWidgetProvider::class.java, "courses"),
    Pair(TodoWidgetProvider::class.java, "todo"),
    Pair(ReviewWidgetProvider::class.java, "review"),
    Pair(AgentNoticeWidgetProvider::class.java, "agent"),
    Pair(NextCourseWidgetProvider::class.java, "next_course"),
    Pair(TomorrowCoursesWidgetProvider::class.java, "tomorrow_courses"),
    Pair(WeekProgressWidgetProvider::class.java, "week_progress"),
    Pair(ContinueReadWidgetProvider::class.java, "continue_read"),
    Pair(LibraryStatsWidgetProvider::class.java, "library_stats"),
    Pair(RecentNotesWidgetProvider::class.java, "recent_notes"),
    Pair(QuickRecordWidgetProvider::class.java, "quick_record"),
    Pair(ExamCountdownWidgetProvider::class.java, "exam_countdown"),
    Pair(QuickGridWidgetProvider::class.java, "quick_grid"),
  )

  fun providerClassFor(kind: String): Class<out AppWidgetProvider> =
    PROVIDERS.firstOrNull { it.second == kind }?.first ?: DeadlineWidgetProvider::class.java

  fun updateProvider(context: Context, manager: AppWidgetManager, cls: Class<out AppWidgetProvider>, kind: String, ids: IntArray? = null) {
    val widgetIds = ids ?: manager.getAppWidgetIds(ComponentName(context, cls))
    for (id in widgetIds) {
      manager.updateAppWidget(id, buildViews(context, kind))
    }
  }

  fun updateAll(context: Context) {
    val manager = AppWidgetManager.getInstance(context) ?: return
    for ((cls, kind) in PROVIDERS) updateProvider(context, manager, cls, kind)
  }

  private fun openPagePendingIntent(context: Context, tag: String, page: String, requestCode: Int, docId: String = "", autoRecord: Boolean = false): PendingIntent {
    val intent = Intent(context, MainActivity::class.java).apply {
      putExtra("zlkOpenPage", page)
      if (docId.isNotBlank()) putExtra("zlkDocId", docId)
      if (autoRecord) putExtra("zlkAutoRecord", true)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      data = Uri.parse("ziliaoku://widget/$tag")
    }
    return PendingIntent.getActivity(
      context, requestCode, intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun buildViews(context: Context, kind: String): RemoteViews {
    if (kind == "quick_grid") {
      val views = RemoteViews(context.packageName, R.layout.widget_quick_grid_layout)
      val ids = listOf(R.id.grid_import, R.id.grid_search, R.id.grid_record, R.id.grid_courses)
      WidgetLogic.GRID_BUTTON_PAGES.forEachIndexed { index, page ->
        views.setOnClickPendingIntent(
          ids[index],
          openPagePendingIntent(
            context, "grid_$index", page, WidgetLogic.gridRequestCodeFor(index),
            autoRecord = WidgetLogic.gridAutoRecordFor(index),
          ),
        )
      }
      return views
    }

    val card = WidgetStore.loadCard(context, kind)
    val views = RemoteViews(context.packageName, R.layout.widget_card_layout)
    views.setTextViewText(R.id.widget_title, card.title)
    views.setTextViewText(R.id.widget_line1, card.lines.getOrElse(0) { "" })
    views.setTextViewText(R.id.widget_line2, card.lines.getOrElse(1) { "" })
    views.setTextViewText(R.id.widget_line3, card.lines.getOrElse(2) { "" })
    views.setTextViewText(R.id.widget_footer, WidgetLogic.freshnessFooter(card.footer, WidgetStore.lastSavedAt(context), System.currentTimeMillis()))
    views.setViewVisibility(R.id.widget_line1, if (card.lines[0].isEmpty()) android.view.View.GONE else android.view.View.VISIBLE)
    views.setViewVisibility(R.id.widget_line2, if (card.lines[1].isEmpty()) android.view.View.GONE else android.view.View.VISIBLE)
    views.setViewVisibility(R.id.widget_line3, if (card.lines[2].isEmpty()) android.view.View.GONE else android.view.View.VISIBLE)

    views.setOnClickPendingIntent(
      R.id.widget_root,
      openPagePendingIntent(
        context, kind, WidgetLogic.targetPageFor(kind), WidgetLogic.requestCodeFor(kind),
        docId = card.targetDocId, autoRecord = WidgetLogic.autoRecordFor(kind),
      ),
    )
    return views
  }
}
