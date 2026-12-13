package com.assistant.personal.reminderalarm

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.os.Build

// While a call is on, Android swaps a notification's sound for a short beep, whatever the channel
// says. So the app keeps its own alarm for each reminder time and, only during a call, plays the
// chime itself, quietly, the way clock apps ring during calls.
object InCallReminders {
  private const val PREFS = "in_call_reminders"
  private const val KEY_TIMES = "times"
  private const val CHANNEL_ID = "due-reminders-chime"
  // Reminders due within this window of each other ring once.
  private const val SAME_MOMENT_MS = 2_000L

  // Google's Clock app plays alarms at this level during a call.
  const val IN_CALL_VOLUME = 0.125f

  @Synchronized
  fun replace(context: Context, times: List<Long>) {
    save(context, times)
    scheduleNext(context)
  }

  @Synchronized
  fun add(context: Context, time: Long) {
    save(context, load(context) + time)
    scheduleNext(context)
  }

  @Synchronized
  fun takeDue(context: Context) {
    val cutoff = System.currentTimeMillis() + SAME_MOMENT_MS
    save(context, load(context).filter { it > cutoff })
    scheduleNext(context)
  }

  @Synchronized
  fun scheduleNext(context: Context) {
    val now = System.currentTimeMillis()
    val upcoming = load(context).filter { it > now }.distinct().sorted()
    save(context, upcoming)
    val alarms = context.getSystemService(AlarmManager::class.java) ?: return
    val operation = operation(context)
    val next = upcoming.firstOrNull()
    if (next == null) {
      alarms.cancel(operation)
      return
    }
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    if (exact) {
      alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
    } else {
      alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
    }
  }

  /** Rings only when the notification itself would have made a sound, had there been no call. */
  fun shouldRing(context: Context): Boolean {
    val audio = context.getSystemService(AudioManager::class.java) ?: return false
    val inCall = audio.mode == AudioManager.MODE_IN_CALL || audio.mode == AudioManager.MODE_IN_COMMUNICATION
    if (!inCall || audio.ringerMode != AudioManager.RINGER_MODE_NORMAL) return false
    val notifications = context.getSystemService(NotificationManager::class.java) ?: return false
    if (!notifications.areNotificationsEnabled()) return false
    if (notifications.currentInterruptionFilter > NotificationManager.INTERRUPTION_FILTER_ALL) return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = notifications.getNotificationChannel(CHANNEL_ID) ?: return false
      if (channel.importance == NotificationManager.IMPORTANCE_NONE || channel.sound == null) return false
    }
    return true
  }

  fun chime(context: Context): Uri? {
    val id = context.resources.getIdentifier("reminder_chime", "raw", context.packageName)
    return if (id == 0) null else Uri.parse("android.resource://${context.packageName}/$id")
  }

  private fun operation(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context,
    0,
    Intent(context, InCallReminderReceiver::class.java),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  )

  private fun load(context: Context): List<Long> =
    prefs(context).getString(KEY_TIMES, "").orEmpty().split(',').mapNotNull { it.toLongOrNull() }

  private fun save(context: Context, times: List<Long>) {
    prefs(context).edit().putString(KEY_TIMES, times.joinToString(",")).apply()
  }

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
