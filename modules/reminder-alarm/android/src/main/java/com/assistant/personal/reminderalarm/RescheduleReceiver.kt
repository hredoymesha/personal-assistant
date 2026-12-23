package com.assistant.personal.reminderalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

// Alarms do not survive a restart or an app update, and exact timing may have been allowed since.
// expo-notifications sets its own alarms again but drops the ones whose time went by meanwhile.
class RescheduleReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    InCallReminders.scheduleNext(context)
    if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
      MissedReminders.show(context)
    }
  }
}
