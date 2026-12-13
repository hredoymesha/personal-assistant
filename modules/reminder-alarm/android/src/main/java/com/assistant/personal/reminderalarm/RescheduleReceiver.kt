package com.assistant.personal.reminderalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

// Alarms do not survive a restart or an app update, and exact timing may have been allowed since.
class RescheduleReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    InCallReminders.scheduleNext(context)
  }
}
