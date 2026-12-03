package com.maharanitraders.core.network.dto

import kotlinx.serialization.Serializable

/**
 * Public Android release metadata served by `GET /api/mobile/v1/app-release`.
 *
 * Additive fields are safe: the shared Json ignores unknown keys and every
 * optional value has a default, so an older installed app can read a newer
 * server response. The two values the client must never invent are the file
 * checksum and the signing-certificate fingerprint.
 */
@Serializable
data class AppReleasePayloadDto(
  val release: AppReleaseDto? = null,
  val serverTime: String? = null,
  /** Absolute stable URL, e.g. https://maharanitraders.vercel.app/download/apk. */
  val downloadUrl: String? = null,
)

@Serializable
data class AppReleaseDto(
  val id: String = "",
  val versionName: String = "",
  val versionCode: Int = 0,
  val releaseTitle: String = "",
  val releaseNotes: String = "",
  val minSupportedVersionCode: Int = 1,
  val minSupportedVersionName: String = "1.0.0",
  val updateMode: String = "optional",
  val fileSizeBytes: Long = 0,
  val sha256: String = "",
  val signingCertificateSha256: String? = null,
  val publishedAt: String? = null,
  val downloadPath: String? = null,
)