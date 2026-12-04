package com.maharanitraders.app.update

import com.maharanitraders.core.common.AppResult
import com.maharanitraders.core.network.ApiCallExecutor
import com.maharanitraders.core.network.MaharaniApi
import com.maharanitraders.core.network.di.ApiBaseUrl
import com.maharanitraders.core.network.dto.AppReleaseDto
import com.maharanitraders.core.network.dto.AppReleasePayloadDto
import javax.inject.Inject
import javax.inject.Singleton

data class AppReleaseFeed(
  val release: AppReleaseInfo?,
  val downloadUrl: String?,
)

/**
 * Reads the public release feed. No token is required: an expired session must
 * not prevent a customer from discovering a mandatory security update.
 */
@Singleton
class AppUpdateRepository @Inject constructor(
  private val api: MaharaniApi,
  private val executor: ApiCallExecutor,
  @ApiBaseUrl private val apiBaseUrl: String,
) {
  suspend fun fetchLatest(): AppResult<AppReleaseFeed> =
    when (val result = executor.execute { api.appRelease() }) {
      is AppResult.Success -> AppResult.Success(result.value.data.toFeed(apiBaseUrl))
      is AppResult.Failure -> result
    }
}

private val versionNamePattern = Regex("^[0-9]+\\.[0-9]+\\.[0-9]+$")

/**
 * Maps the wire row to a domain release, or null when a field that protects the
 * install is missing/malformed. A malformed row is ignored rather than allowed
 * to reach the package installer.
 */
internal fun AppReleasePayloadDto.toFeed(apiBaseUrl: String): AppReleaseFeed {
  val row = release ?: return AppReleaseFeed(release = null, downloadUrl = downloadUrl)
  val stableUrl = downloadUrl?.takeIf { it.isNotBlank() }
    ?: row.downloadPath?.takeIf { it.isNotBlank() }?.let { path ->
      "${apiBaseUrl.trimEnd('/')}/${path.trimStart('/')}"
    }
  return AppReleaseFeed(release = row.toDomain(stableUrl), downloadUrl = stableUrl)
}

internal fun AppReleaseDto.toDomain(downloadUrl: String?): AppReleaseInfo? {
  if (downloadUrl.isNullOrBlank()) return null
  if (id.isBlank() || !versionNamePattern.matches(versionName)) return null
  if (versionCode < 1 || minSupportedVersionCode < 1) return null
  if (minSupportedVersionCode > versionCode) return null
  if (!versionNamePattern.matches(minSupportedVersionName)) return null
  if (releaseTitle.isBlank() || fileSizeBytes <= 0) return null
  if (!AppUpdatePolicy.isValidSha256(sha256)) return null
  val certificate = AppUpdatePolicy.normalizeFingerprint(signingCertificateSha256) ?: return null
  return AppReleaseInfo(
    id = id,
    versionName = versionName,
    versionCode = versionCode,
    releaseTitle = releaseTitle,
    releaseNotes = releaseNotes,
    minSupportedVersionCode = minSupportedVersionCode,
    minSupportedVersionName = minSupportedVersionName,
    updateMode = UpdateMode.parse(updateMode),
    fileSizeBytes = fileSizeBytes,
    sha256 = sha256.lowercase(),
    signingCertificateSha256 = certificate,
    publishedAt = publishedAt,
    downloadUrl = downloadUrl,
  )
}