package com.maharanitraders.app.update

import com.maharanitraders.core.network.dto.AppReleaseDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdatePolicyTest {

  private fun release(
    code: Int = 7,
    name: String = "1.2.0",
    minimum: Int = 1,
    mode: UpdateMode = UpdateMode.OPTIONAL,
    sha: String = "a".repeat(64),
    certificate: String = "b".repeat(64),
    url: String = "https://maharanitraders.vercel.app/download/apk",
  ) = AppReleaseInfo(
    id = "release-1",
    versionName = name,
    versionCode = code,
    releaseTitle = "Maha Bazar 1.2.0",
    releaseNotes = "- Faster checkout\n- Bug fixes",
    minSupportedVersionCode = minimum,
    minSupportedVersionName = "1.0.0",
    updateMode = mode,
    fileSizeBytes = 12_345_678,
    sha256 = sha,
    signingCertificateSha256 = certificate,
    publishedAt = "2026-12-03T00:00:00.000Z",
    downloadUrl = url,
  )

  @Test
  fun `offers a strictly newer release`() {
    val offer = AppUpdatePolicy.decide(6, release(code = 7))
    assertNotNull(offer)
    assertEquals(7, offer!!.release.versionCode)
    assertFalse(offer.mandatory)
    assertEquals(UpdateReason.NEW_RELEASE, offer.reason)
  }

  @Test
  fun `never offers the same or an older release so rollback cannot downgrade`() {
    assertNull(AppUpdatePolicy.decide(7, release(code = 7)))
    assertNull(AppUpdatePolicy.decide(8, release(code = 7)))
    assertNull(AppUpdatePolicy.decide(9, null))
  }

  @Test
  fun `minimum supported version forces a mandatory update even for optional mode`() {
    val offer = AppUpdatePolicy.decide(2, release(code = 7, minimum = 3, mode = UpdateMode.OPTIONAL))
    assertNotNull(offer)
    assertTrue(offer!!.mandatory)
    assertEquals(UpdateReason.BELOW_MINIMUM_SUPPORTED, offer.reason)
  }

  @Test
  fun `mandatory mode is mandatory`() {
    val offer = AppUpdatePolicy.decide(6, release(code = 7, minimum = 1, mode = UpdateMode.MANDATORY))
    assertTrue(offer!!.mandatory)
  }

  @Test
  fun `recommended mode is dismissible`() {
    val offer = AppUpdatePolicy.decide(6, release(code = 7, mode = UpdateMode.RECOMMENDED))
    assertNotNull(offer)
    assertFalse(offer!!.mandatory)
  }

  @Test
  fun `checks are throttled to six hours and survive clock skew`() {
    val now = 1_000_000_000_000L
    assertTrue(AppUpdatePolicy.shouldCheck(now, null, force = false))
    assertFalse(
      AppUpdatePolicy.shouldCheck(now, now - AppUpdatePolicy.CHECK_INTERVAL_MS + 1, force = false),
    )
    assertTrue(
      AppUpdatePolicy.shouldCheck(now, now - AppUpdatePolicy.CHECK_INTERVAL_MS, force = false),
    )
    assertTrue(AppUpdatePolicy.shouldCheck(now, now + 60_000, force = false))
    assertTrue(AppUpdatePolicy.shouldCheck(now, now, force = true))
  }

  @Test
  fun `optional prompt is shown once per release and later suppresses it`() {
    val offer = AppUpdatePolicy.decide(6, release(code = 7))!!
    assertTrue(AppUpdatePolicy.shouldShowPrompt(offer, dismissedVersionCode = null, lastPromptedVersionCode = null))
    assertFalse(AppUpdatePolicy.shouldShowPrompt(offer, dismissedVersionCode = null, lastPromptedVersionCode = 7))
    assertFalse(AppUpdatePolicy.shouldShowPrompt(offer, dismissedVersionCode = 7, lastPromptedVersionCode = null))
  }

  @Test
  fun `mandatory gate always shows until updated`() {
    val offer = AppUpdatePolicy.decide(2, release(code = 7, minimum = 3))!!
    assertTrue(AppUpdatePolicy.shouldShowPrompt(offer, dismissedVersionCode = 7, lastPromptedVersionCode = 7))
  }

  @Test
  fun `download url must be https and same host as the api`() {
    val api = "https://maharanitraders.vercel.app/"
    assertTrue(
      AppUpdatePolicy.isTrustedApkEndpoint(
        "https://maharanitraders.vercel.app/download/apk",
        api,
        allowInsecureLocal = false,
      ),
    )
    assertFalse(
      AppUpdatePolicy.isTrustedApkEndpoint(
        "https://storage.example.com/app.apk",
        api,
        allowInsecureLocal = false,
      ),
    )
    assertFalse(
      AppUpdatePolicy.isTrustedApkEndpoint(
        "http://maharanitraders.vercel.app/download/apk",
        api,
        allowInsecureLocal = false,
      ),
    )
    assertFalse(
      AppUpdatePolicy.isTrustedApkEndpoint(
        "javascript://maharanitraders.vercel.app/x",
        api,
        allowInsecureLocal = false,
      ),
    )
    assertTrue(
      AppUpdatePolicy.isTrustedApkEndpoint(
        "http://10.0.2.2:3000/download/apk",
        "http://10.0.2.2:3000/",
        allowInsecureLocal = true,
      ),
    )
  }

  @Test
  fun `fingerprint normalisation accepts colons and uppercase`() {
    val fingerprint = "AA:BB:" + "CC".repeat(30)
    assertEquals("aabb" + "cc".repeat(30), AppUpdatePolicy.normalizeFingerprint(fingerprint))
    assertNull(AppUpdatePolicy.normalizeFingerprint("not-a-fingerprint"))
    assertTrue(AppUpdatePolicy.isValidSha256("0123456789abcdef".repeat(4)))
    assertFalse(AppUpdatePolicy.isValidSha256("ABC"))
  }

  @Test
  fun `only a valid mandatory prompt is a blocking gate`() {
    val mandatory = AppUpdatePolicy.decide(2, release(code = 7, minimum = 3))!!
    val prompt = AppUpdateState.Prompt(
      offer = mandatory,
      currentVersionName = "1.0.0",
      currentVersionCode = 2,
    )
    assertTrue(AppUpdatePolicy.isBlockingGate(prompt))

    val optional = AppUpdatePolicy.decide(6, release(code = 7))!!
    assertFalse(
      AppUpdatePolicy.isBlockingGate(
        AppUpdateState.Prompt(
          offer = optional,
          currentVersionName = "1.1.0",
          currentVersionCode = 6,
        ),
      ),
    )

    // Download/checksum/certificate/installer failures must be escapable even
    // when the release row that failed was mandatory.
    val failed = AppUpdateState.Failed(mandatory, "certificate mismatch")
    assertFalse(AppUpdatePolicy.isBlockingGate(failed))
    assertEquals("certificate mismatch", failed.message)
  }

  @Test
  fun `feed changes clear stale prompts and failures but never an in-flight install`() {
    val mandatory = AppUpdatePolicy.decide(2, release(code = 7, minimum = 3))!!
    val prompt = AppUpdateState.Prompt(mandatory, "1.0.0", 2)
    val failed = AppUpdateState.Failed(mandatory, "bad certificate")

    assertTrue(AppUpdatePolicy.shouldReplaceInactivePrompt(prompt, null))
    assertTrue(AppUpdatePolicy.shouldReplaceInactivePrompt(failed, null))
    assertTrue(
      AppUpdatePolicy.shouldReplaceInactivePrompt(
        prompt,
        mandatory.copy(release = mandatory.release.copy(id = "release-2", versionCode = 8)),
      ),
    )
    assertTrue(AppUpdatePolicy.shouldReplaceInactivePrompt(failed, mandatory))
    assertFalse(AppUpdatePolicy.shouldReplaceInactivePrompt(prompt, mandatory))
    assertFalse(
      AppUpdatePolicy.shouldReplaceInactivePrompt(
        AppUpdateState.Downloading(mandatory, 40),
        null,
      ),
    )
    assertFalse(
      AppUpdatePolicy.shouldReplaceInactivePrompt(
        AppUpdateState.ReadyToInstall(mandatory, "/tmp/app.apk", false),
        null,
      ),
    )
  }

  @Test
  fun `a malformed release row is ignored rather than installed`() {
    val valid = AppReleaseDto(
      id = "release-1",
      versionName = "1.2.0",
      versionCode = 7,
      releaseTitle = "Maha Bazar 1.2.0",
      releaseNotes = "- Faster checkout",
      minSupportedVersionCode = 1,
      minSupportedVersionName = "1.0.0",
      updateMode = "optional",
      fileSizeBytes = 12_345_678,
      sha256 = "a".repeat(64),
      signingCertificateSha256 = "b".repeat(64),
      downloadPath = "/download/apk",
    )
    assertNotNull(valid.toDomain("https://maharanitraders.vercel.app/download/apk"))
    assertNull(valid.copy(sha256 = "short").toDomain("https://maharanitraders.vercel.app/download/apk"))
    assertNull(
      valid.copy(signingCertificateSha256 = null)
        .toDomain("https://maharanitraders.vercel.app/download/apk"),
    )
    assertNull(
      valid.copy(versionCode = 2, minSupportedVersionCode = 3)
        .toDomain("https://maharanitraders.vercel.app/download/apk"),
    )
    assertNull(valid.toDomain(""))
  }
}