package com.maharanitraders.feature.catalog

import com.maharanitraders.core.network.dto.PromoBannerDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The DTO → model translation for a banner.
 *
 * This is the step that silently lost the studio payload: `PromoBannerDto` has
 * carried `imageUrlMobile`, the countdown and the whole layout since the studio
 * shipped, but `CatalogMapper.banner` copied six fields and dropped the rest, so
 * none of it could reach a composable. A decoding test would not have caught it —
 * the JSON parsed fine — which is why the assertion is here, on the mapping.
 */
class BannerMapperTest {

  @Test
  fun `carries the mobile rendition so the carousel can draw the right artwork`() {
    val banner = CatalogMapper.banner(
      PromoBannerDto(
        id = "b1",
        title = "Diwali",
        imageUrl = "https://cdn.test/d.webp",
        imageUrlMobile = "https://cdn.test/d-mobile.webp",
      ),
    )
    assertEquals("https://cdn.test/d-mobile.webp", banner.imageUrlMobile)
    assertEquals("https://cdn.test/d.webp", banner.imageUrl)
  }

  @Test
  fun `falls back to the desktop artwork when there is no mobile rendition`() {
    val banner = CatalogMapper.banner(
      PromoBannerDto(id = "b1", title = "Diwali", imageUrl = "https://cdn.test/d.webp"),
    )
    // Null, not blank: the carousel's `?: imageUrl` is what chooses the fallback,
    // and a blank string would defeat it.
    assertNull(banner.imageUrlMobile)
  }

  @Test
  fun `treats a blank rendition as absent`() {
    val banner = CatalogMapper.banner(
      PromoBannerDto(id = "b1", title = "Diwali", imageUrlMobile = "   "),
    )
    assertNull(banner.imageUrlMobile)
  }

  @Test
  fun `carries copy, countdown and layout`() {
    val banner = CatalogMapper.banner(
      PromoBannerDto(
        id = "b1",
        title = "Diwali",
        description = "Slab rates",
        badgeText = "12% off",
        altText = "Diwali artwork",
        placement = "app_home",
        overlayOpacity = 35,
        countdownEndsAtMs = 1_790_000_000_000L,
        focalX = 40,
        focalY = 60,
        zoom = 120,
        radiusPx = 20,
        textAlign = "center",
        ctaShape = "pill",
        ctaBg = "#8B1E4B",
      ),
    )
    assertEquals("Slab rates", banner.description)
    assertEquals("12% off", banner.badgeText)
    assertEquals("Diwali artwork", banner.altText)
    assertEquals("app_home", banner.placement)
    assertEquals(35, banner.overlayOpacity)
    assertEquals(1_790_000_000_000L, banner.countdownEndsAtMs)
    assertEquals(40, banner.focalX)
    assertEquals(60, banner.focalY)
    assertEquals(120, banner.zoom)
    assertEquals(20, banner.radiusPx)
    assertEquals("center", banner.textAlign)
    assertEquals("pill", banner.ctaShape)
    assertEquals("#8B1E4B", banner.ctaBg)
  }

  @Test
  fun `defaults a minimal payload to the documented hero`() {
    val banner = CatalogMapper.banner(PromoBannerDto(id = "b1", title = "Plain"))
    assertEquals("homepage_hero", banner.placement)
    assertEquals(0, banner.overlayOpacity)
    assertEquals(50, banner.focalX)
    assertEquals(50, banner.focalY)
    assertEquals(100, banner.zoom)
    assertEquals(16, banner.radiusPx)
    assertEquals("left", banner.textAlign)
  }

  @Test
  fun `keeps a rooted banner destination navigable and refuses an external one`() {
    val internal = CatalogMapper.banner(PromoBannerDto(id = "b1", title = "t", linkUrl = "/retailer/catalog"))
    val external = CatalogMapper.banner(PromoBannerDto(id = "b2", title = "t", linkUrl = "https://evil.test/x"))
    assertEquals(true, internal.isNavigable)
    assertEquals(false, external.isNavigable)
  }
}
