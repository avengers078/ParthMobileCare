package com.parthmobilecare

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule

class NotificationHelperModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val MODULE_NAME = "NotificationHelper"
        const val CHANNEL_ID = "pmc_alerts_v1"
        const val CHANNEL_NAME = "Store Alerts & Updates"
        const val CHANNEL_DESC = "Notifications for announcements, lead follow-ups, and store alerts"
        const val EXTRA_NOTIF_ID = "pmc_notif_id"
        const val EXTRA_NOTIF_TYPE = "pmc_notif_type"
        const val EXTRA_NOTIF_RELATED_ID = "pmc_notif_related_id"

        @Volatile
        private var activeInstance: NotificationHelperModule? = null

        @Volatile
        private var currentRingtone: Ringtone? = null

        fun emitNotificationOpened(intent: Intent?) {
            val module = activeInstance ?: return
            val payload = extractNotificationPayload(intent) ?: return
            module.reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("pmcNotificationOpened", payload)
        }

        private fun extractNotificationPayload(intent: Intent?): WritableMap? {
            if (intent == null || !intent.hasExtra(EXTRA_NOTIF_ID)) return null
            val id = intent.getStringExtra(EXTRA_NOTIF_ID) ?: return null
            val type = intent.getStringExtra(EXTRA_NOTIF_TYPE) ?: "system"
            val relatedId = intent.getStringExtra(EXTRA_NOTIF_RELATED_ID) ?: ""
            val map = Arguments.createMap()
            map.putString("id", id)
            map.putString("type", type)
            if (relatedId.isNotEmpty()) {
                map.putString("relatedId", relatedId)
            }
            return map
        }
    }

    init {
        activeInstance = this
    }

    override fun getName(): String = MODULE_NAME

    private fun ensureChannelInternal() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        // Never recreate or override an existing channel so user-customized sound/importance settings are preserved
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return

        val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val channel = NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH).apply {
            description = CHANNEL_DESC
            enableVibration(true)
            setSound(soundUri, audioAttrs)
        }
        manager.createNotificationChannel(channel)
    }

    private fun hasNotificationPermission(): Boolean {
        if (!NotificationManagerCompat.from(reactContext).areNotificationsEnabled()) {
            return false
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val status = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.POST_NOTIFICATIONS)
            return status == PackageManager.PERMISSION_GRANTED
        }
        return true
    }

    private fun isSoundAllowedInternal(): Boolean {
        if (!hasNotificationPermission()) return false

        val audioManager = reactContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (audioManager != null && audioManager.ringerMode != AudioManager.RINGER_MODE_NORMAL) {
            return false
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val nm = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            if (nm != null && nm.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL) {
                return false
            }
        }
        return true
    }

    @ReactMethod
    fun createChannelIfNeeded(promise: Promise) {
        try {
            ensureChannelInternal()
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun playNotificationSound(promise: Promise) {
        try {
            if (!isSoundAllowedInternal()) {
                promise.resolve(false)
                return
            }
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            if (uri == null) {
                promise.resolve(false)
                return
            }
            val ringtone = RingtoneManager.getRingtone(reactContext, uri)
            if (ringtone == null) {
                promise.resolve(false)
                return
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ringtone.isLooping = false
                ringtone.audioAttributes = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            }
            try {
                if (currentRingtone?.isPlaying == true) {
                    currentRingtone?.stop()
                }
            } catch (_: Exception) {}
            currentRingtone = ringtone
            ringtone.play()
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun showLocalNotification(
        id: String,
        title: String,
        body: String,
        type: String,
        relatedId: String?,
        promise: Promise
    ) {
        try {
            if (!hasNotificationPermission()) {
                promise.resolve(false)
                return
            }
            ensureChannelInternal()

            val intent = Intent(reactContext, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(EXTRA_NOTIF_ID, id)
                putExtra(EXTRA_NOTIF_TYPE, type)
                if (!relatedId.isNullOrEmpty()) {
                    putExtra(EXTRA_NOTIF_RELATED_ID, relatedId)
                }
            }

            val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
            val pendingIntent = PendingIntent.getActivity(
                reactContext,
                id.hashCode(),
                intent,
                pendingFlags
            )

            val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val builder = NotificationCompat.Builder(reactContext, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)

            if (isSoundAllowedInternal() && soundUri != null) {
                builder.setSound(soundUri)
            } else {
                builder.setSilent(true)
            }

            NotificationManagerCompat.from(reactContext).notify(id.hashCode(), builder.build())
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun getInitialNotification(promise: Promise) {
        try {
            val activity = reactContext.currentActivity
            val intent = activity?.intent
            val payload = extractNotificationPayload(intent)
            if (payload != null && intent != null) {
                intent.removeExtra(EXTRA_NOTIF_ID)
                intent.removeExtra(EXTRA_NOTIF_TYPE)
                intent.removeExtra(EXTRA_NOTIF_RELATED_ID)
            }
            promise.resolve(payload)
        } catch (_: Exception) {
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Required for React Native NativeEventEmitter
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required for React Native NativeEventEmitter
    }
}
