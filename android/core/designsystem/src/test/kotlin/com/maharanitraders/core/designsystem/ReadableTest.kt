package com.maharanitraders.core.designsystem

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The two formatters that keep machine text off the screen.
 *
 * These are plain JUnit, not Compose tests: the failure they prevent is a string
 * one ("1 item(s)", "2026-10-08T10:00:00Z"), and the inputs come from the API, so
 * a pure unit test can pin them exactly — including the malformed cases, which is
 * where a hand-rolled parser usually falls over.
 */
class ReadableTest {
  @Test
  fun `countLabel uses the singular for exactly one`() {
    assertEquals("1 item", countLabel(1, "item"))
    assertEquals("0 items", countLabel(0, "item"))
    assertEquals("2 items", countLabel(2, "item"))
  }

  @Test
  fun `countLabel takes an irregular plural`() {
    assertEquals("1 category", countLabel(1, "category", "categories"))
    assertEquals("3 categories", countLabel(3, "category", "categories"))
  }

  @Test
  fun `humanTimestamp renders the API's UTC shape`() {
    assertEquals("8 Oct 2026, 10:00 UTC", humanTimestamp("2026-10-08T10:00:00Z"))
    assertEquals("1 Jan 2026, 00:05 UTC", humanTimestamp("2026-01-01T00:05:00Z"))
    assertEquals("31 Dec 2025, 23:59 UTC", humanTimestamp("2025-12-31T23:59:59+00:00"))
  }

  @Test
  fun `humanTimestamp accepts a space separator`() {
    assertEquals("5 Mar 2026, 07:30 UTC", humanTimestamp("2026-03-05 07:30:00"))
  }

  @Test
  fun `humanTimestamp returns unparseable input unchanged rather than blank`() {
    // Showing the raw value is ugly but truthful; an empty string would hide that
    // the order has a date at all.
    assertEquals("not-a-date", humanTimestamp("not-a-date"))
    assertEquals("2026-13-40T99:99:00Z", humanTimestamp("2026-13-40T99:99:00Z"))
    assertEquals("", humanTimestamp(null))
    assertEquals("2026-10", humanTimestamp("2026-10"))
  }
}
