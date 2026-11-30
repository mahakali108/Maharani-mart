package com.maharanitraders.app.navigation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The scroll → collapse state machine behind the home header and, now, the
 * catalogue's brand header.
 *
 * It is tested on its own because it is the one piece of the collapsing chrome
 * that is pure logic: the composables above it only read [HeaderCollapseState.compact].
 * If this is right, both headers behave the same way — which is the point of
 * sharing it rather than writing a second, subtly different rule for the
 * catalogue.
 */
class HeaderCollapseStateTest {
  private val threshold = 28f

  @Test
  fun `opens expanded`() {
    assertThat(HeaderCollapseState().compact).isFalse()
  }

  @Test
  fun `a short upward drift does not collapse the header`() {
    val state = HeaderCollapseState()
    state.onScroll(-10f, threshold)
    assertThat(state.compact).isFalse()
  }

  @Test
  fun `reading down the list collapses it`() {
    val state = HeaderCollapseState()
    state.onScroll(-20f, threshold)
    state.onScroll(-20f, threshold)
    assertThat(state.compact).isTrue()
  }

  @Test
  fun `reversing the drag restores it`() {
    val state = HeaderCollapseState()
    state.onScroll(-60f, threshold)
    assertThat(state.compact).isTrue()

    // The rule is measured in distance, not in single frames: dragging back the
    // distance that collapsed the bar brings it back, and a stray pixel does not.
    state.onScroll(1f, threshold)
    assertThat(state.compact).isTrue()

    state.onScroll(60f, threshold)
    assertThat(state.compact).isFalse()
  }

  @Test
  fun `reaching the top restores it even after a fling`() {
    val state = HeaderCollapseState()
    state.onScroll(-60f, threshold)
    assertThat(state.compact).isTrue()

    // A fling can return the list to its first pixel without the drag itself
    // crossing the expansion threshold; the list's own "nothing above me" report
    // is the authoritative signal, and it must win.
    state.atTop()
    assertThat(state.compact).isFalse()
  }

  @Test
  fun `a new destination starts expanded`() {
    val state = HeaderCollapseState()
    state.onScroll(-60f, threshold)
    assertThat(state.compact).isTrue()

    state.reset()
    assertThat(state.compact).isFalse()
  }

  @Test
  fun `one long drag collapses, without needing many small ones`() {
    val state = HeaderCollapseState()
    state.onScroll(-200f, threshold)
    assertThat(state.compact).isTrue()
  }
}
