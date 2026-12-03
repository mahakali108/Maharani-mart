package com.maharanitraders.app.update

import android.content.Context
import com.maharanitraders.core.common.di.IoDispatcher
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * Downloads the release APK into app-private storage.
 *
 * SECURITY: this deliberately builds a NEW OkHttpClient instead of reusing the
 * API client. The API client's AuthInterceptor adds the customer's bearer
 * token to every request; sending that token to a Supabase signed URL or an
 * external download host would be a credential leak. This client has no
 * interceptors, no cookies and no auth header.
 *
 * Bytes are written to a `.download` temp file and only renamed to `.apk` after
 * the server-published SHA-256 matches. The package installer is never pointed
 * at a file that failed verification.
 */
@Singleton
class ApkDownloader @Inject constructor(
  @ApplicationContext private val context: Context,
  @IoDispatcher private val ioDispatcher: CoroutineDispatcher,
) {

  sealed interface Result {
    data class Success(val file: File) : Result
    data class Failure(val message: String) : Result
  }

  private val client: OkHttpClient = OkHttpClient.Builder()
    .connectTimeout(20, TimeUnit.SECONDS)
    .readTimeout(60, TimeUnit.SECONDS)
    .callTimeout(5, TimeUnit.MINUTES)
    .retryOnConnectionFailure(false)
    .followRedirects(true)
    .followSslRedirects(false)
    .build()

  suspend fun download(
    release: AppReleaseInfo,
    onProgress: (Int) -> Unit,
  ): Result = withContext(ioDispatcher) {
    val directory = File(context.filesDir, "updates").apply { mkdirs() }
    // Never leave an older unverified or superseded APK around.
    directory.listFiles()?.forEach { file ->
      if (file.name.endsWith(".apk") || file.name.endsWith(".download")) file.delete()
    }
    val temp = File(directory, "maha-bazar-${release.versionCode}.download")
    val destination = File(directory, "maha-bazar-${release.versionCode}.apk")

    try {
      val request = Request.Builder()
        .url(release.downloadUrl)
        .header("Accept", "application/vnd.android.package-archive, application/octet-stream")
        .get()
        .build()
      client.newCall(request).execute().use { response ->
        if (!response.isSuccessful) {
          return@withContext Result.Failure("Download failed (HTTP ${response.code}). Please try again.")
        }
        val finalUrl = response.request.url
        if (!finalUrl.isHttps && !(com.maharanitraders.app.BuildConfig.DEBUG && isLocal(finalUrl.host))) {
          return@withContext Result.Failure("The download left HTTPS. It was not installed.")
        }
        val contentType = response.header("Content-Type")?.lowercase().orEmpty()
        if (contentType.startsWith("text/html")) {
          return@withContext Result.Failure("The download link returned a web page instead of an APK.")
        }
        val body = response.body ?: return@withContext Result.Failure("The download was empty.")
        val expectedBytes = release.fileSizeBytes
        val digest = MessageDigest.getInstance("SHA-256")
        var total = 0L
        var lastPercent = -1

        body.byteStream().use { input ->
          FileOutputStream(temp).use { output ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
              val read = input.read(buffer)
              if (read < 0) break
              output.write(buffer, 0, read)
              digest.update(buffer, 0, read)
              total += read
              if (expectedBytes > 0) {
                val percent = ((total * 100) / expectedBytes).toInt().coerceIn(0, 100)
                if (percent != lastPercent) {
                  lastPercent = percent
                  onProgress(percent)
                }
              }
            }
          }
        }

        if (expectedBytes > 0 && total != expectedBytes) {
          temp.delete()
          return@withContext Result.Failure("The download was incomplete. Please try again.")
        }
        val actual = digest.digest()
        val expected = hexToBytes(release.sha256)
        if (expected == null || !MessageDigest.isEqual(actual, expected)) {
          temp.delete()
          return@withContext Result.Failure(
            "Security check failed: the downloaded file's SHA-256 did not match. It was deleted.",
          )
        }
        if (destination.exists()) destination.delete()
        if (!temp.renameTo(destination)) {
          temp.copyTo(destination, overwrite = true)
          temp.delete()
        }
        Result.Success(destination)
      }
    } catch (cancellation: CancellationException) {
      temp.delete()
      throw cancellation
    } catch (error: Exception) {
      temp.delete()
      Result.Failure("The download could not be completed. Check your connection and try again.")
    }
  }

  private fun isLocal(host: String): Boolean =
    host.equals("localhost", true) || host == "127.0.0.1" || host == "10.0.2.2"

  private fun hexToBytes(hex: String): ByteArray? {
    if (!AppUpdatePolicy.isValidSha256(hex)) return null
    return ByteArray(hex.length / 2) { index ->
      hex.substring(index * 2, index * 2 + 2).toInt(16).toByte()
    }
  }
}

/**
 * Tiny indirection so the downloader does not need BuildConfig in a companion.
 * `BuildConfig.DEBUG` is a compile-time constant; this object is replaced by
 * the real value through the app module's build config field below.
 */
object BuildConfigDebug {
  val allowLocalHttp: Boolean = com.maharanitraders.app.BuildConfig.DEBUG
}