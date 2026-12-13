package com.assistant.personal.reminderalarm

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ReminderAlarmModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ReminderAlarm")

    Function("setTimes") { times: List<Double> ->
      val context = appContext.reactContext ?: return@Function
      InCallReminders.replace(context, times.map { it.toLong() })
    }

    Function("addTime") { time: Double ->
      val context = appContext.reactContext ?: return@Function
      InCallReminders.add(context, time.toLong())
    }
  }
}
