package com.assistant.personal.reminderalarm

import android.content.Context
import android.net.Uri
import android.text.format.DateUtils
import android.util.Log
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.triggers.DateTrigger
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.SharedPreferencesNotificationsStore

// Reminders whose time came while the phone was off. Nothing can be finished or paid while it is
// off, so whatever is still waiting is still due.
object MissedReminders {
  fun show(context: Context) {
    val now = System.currentTimeMillis()
    try {
      SharedPreferencesNotificationsStore(context).allNotificationRequests
        .mapNotNull { request -> (request.trigger as? DateTrigger)?.let { request to it.timestamp } }
        .filter { (_, time) -> time <= now }
        .groupBy { (request, _) -> item(request.identifier) }
        .values
        .map { days -> days.maxBy { (_, time) -> time } }
        .sortedBy { (_, time) -> time }
        // Not "receive": that one is lost while the app is just opening.
        .forEach { (request, time) -> NotificationsService.present(context, Notification(titled(request, time))) }
    } catch (e: Exception) {
      Log.w("MissedReminders", "Could not show missed reminders", e)
    }
  }

  // "snooze:task:<id>:<date>" and "task:<id>:<date>" are about the same task.
  private fun item(identifier: String) = identifier.removePrefix("snooze:").substringBeforeLast(':')

  // "Due today" or "due tomorrow" is only right on the day it was meant for.
  private fun titled(request: NotificationRequest, time: Long): NotificationRequest {
    if (DateUtils.isToday(time)) return request
    val old = request.content
    val content = NotificationContent.Builder()
      .setTitle("Missed reminder")
      .setText(old.text)
      .setPriority(old.priority)
      .setAutoDismiss(old.isAutoDismiss)
      .setCategoryId(old.categoryId)
    old.soundName?.let { content.setSound(Uri.parse(it)) }
    return NotificationRequest(request.identifier, content.build(), request.trigger)
  }
}
