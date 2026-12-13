package com.assistant.personal.reminderalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper

class InCallReminderReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    InCallReminders.takeDue(context)
    if (!InCallReminders.shouldRing(context)) return
    val sound = InCallReminders.chime(context) ?: return
    ChimePlayer(context, goAsync()).play(sound)
  }

  private class ChimePlayer(private val context: Context, private val pending: PendingResult) {
    private val player = MediaPlayer()
    private var finished = false

    fun play(sound: Uri) {
      try {
        player.setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
        player.setDataSource(context, sound)
        player.setVolume(InCallReminders.IN_CALL_VOLUME, InCallReminders.IN_CALL_VOLUME)
        player.setOnCompletionListener { finish() }
        player.setOnErrorListener { _, _, _ ->
          finish()
          true
        }
        player.prepare()
        player.start()
        // A receiver gets about ten seconds; the chime is under four.
        Handler(Looper.getMainLooper()).postDelayed({ finish() }, 9_000)
      } catch (e: Exception) {
        finish()
      }
    }

    private fun finish() {
      if (finished) return
      finished = true
      player.release()
      pending.finish()
    }
  }
}
