package com.maharanitraders.app.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateSignerTest {

  private val oldCert = "11".repeat(32)
  private val newCert = "22".repeat(32)
  private val otherCert = "33".repeat(32)

  @Test
  fun `single signer current set matches and enforces the pinned certificate`() {
    val installed = SignerSnapshot(current = setOf(newCert), history = setOf(newCert))
    val archive = SignerSnapshot(current = setOf(newCert), history = setOf(newCert))
    assertTrue(currentSignersMatch(installed.current, archive.current))
    assertNull(evaluateSignerGate(installed, archive, newCert))
  }

  @Test
  fun `multi-signer current sets are compared as sets, not as one arbitrary certificate`() {
    val installed = SignerSnapshot(current = setOf(newCert, otherCert))
    val archive = SignerSnapshot(current = setOf(otherCert, newCert))
    assertTrue(currentSignersMatch(installed.current, archive.current))
    // Release policy still refuses to guess which certificate is the identity.
    assertEquals(
      "This multi-signer APK is not supported for direct updates. It was not installed.",
      evaluateSignerGate(installed, archive, newCert),
    )
  }

  @Test
  fun `certificate rotation uses apkContentsSigners and ignores history`() {
    val installed = SignerSnapshot(
      current = setOf(newCert),
      history = setOf(oldCert, newCert),
    )
    val archive = SignerSnapshot(
      current = setOf(newCert),
      history = setOf(oldCert, newCert),
    )
    assertTrue(currentSignersMatch(installed.current, archive.current))
    assertNull(evaluateSignerGate(installed, archive, newCert))
  }

  @Test
  fun `an APK signed only by a historical certificate is rejected`() {
    val installed = SignerSnapshot(
      current = setOf(newCert),
      history = setOf(oldCert, newCert),
    )
    val archive = SignerSnapshot(
      current = setOf(oldCert),
      history = setOf(oldCert, newCert),
    )
    assertFalse(currentSignersMatch(installed.current, archive.current))
    assertEquals(
      "The APK is signed with a different key than the installed app. It was not installed.",
      evaluateSignerGate(installed, archive, oldCert),
    )
  }

  @Test
  fun `a different current signer is rejected even when history contains it`() {
    val installed = SignerSnapshot(
      current = setOf(newCert),
      history = setOf(oldCert, newCert),
    )
    val archive = SignerSnapshot(
      current = setOf(otherCert),
      history = setOf(oldCert, otherCert),
    )
    assertFalse(currentSignersMatch(installed.current, archive.current))
  }

  @Test
  fun `the approved pinned release certificate is mandatory`() {
    val installed = SignerSnapshot(current = setOf(newCert))
    val archive = SignerSnapshot(current = setOf(newCert))
    assertEquals(
      "The APK signing certificate does not match the published fingerprint.",
      evaluateSignerGate(installed, archive, otherCert),
    )
  }
}
