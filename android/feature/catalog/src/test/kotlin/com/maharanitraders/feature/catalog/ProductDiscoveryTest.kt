package com.maharanitraders.feature.catalog

import androidx.lifecycle.SavedStateHandle
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.network.dto.ApiEnvelope
import com.maharanitraders.core.network.dto.CatalogPackDto
import com.maharanitraders.core.network.dto.CatalogProductDto
import com.maharanitraders.core.network.dto.PageDto
import com.maharanitraders.core.network.dto.ProductDetailDto
import com.maharanitraders.core.network.dto.ProductPackDetailDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * The product-detail discovery rails.
 *
 * WHAT THESE TESTS ARE GUARDING
 * The rails are the one place on this screen that puts OTHER products next to the
 * one the shopper opened, so the invariants are:
 *
 *  - every row comes from a catalogue request, never from a literal;
 *  - the opened product is never offered back to itself;
 *  - the same product is not repeated down the page;
 *  - a rail with no eligible row disappears instead of drawing a header;
 *  - the requests are issued once, not on every re-render or retry;
 *  - a failed rail never prevents the product itself from being shown.
 *
 * They deliberately assert on the REQUESTS as well as the results: a UI that
 * looked right while asking for the wrong list would be the more dangerous bug,
 * because it would recommend another aisle's stock.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ProductDiscoveryTest {

  private val dispatcher = StandardTestDispatcher()

  @Before
  fun setUp() = Dispatchers.setMain(dispatcher)

  @After
  fun tearDown() = Dispatchers.resetMain()

  private fun handle(id: String = "p1") =
    SavedStateHandle(mapOf(ProductDetailViewModel.ARG_PRODUCT_ID to id))

  private fun detail(
    id: String = "p1",
    categoryId: String? = "cat-rice",
    brandId: String? = "brand-maharani",
  ) = ProductDetailDto(
    id = id,
    name = "Basmati Rice",
    brandName = "Maharani",
    brandId = brandId,
    categoryId = categoryId,
    categoryName = "Rice",
    unit = "carton",
    gstPercent = 5.0,
    images = listOf("https://cdn.maharanitraders.test/storage/v1/object/public/product-images/p1.jpg"),
    packs = listOf(
      ProductPackDetailDto(
        packId = "pack-1", packName = "500g", unitsPerCase = 4, moq = 4,
        unitPricePaise = 25000, lineTotalAtMoqPaise = 100000, gstPercent = 5.0,
        mrpPaise = 30000, availability = "in_stock", selected = true,
      ),
    ),
  )

  private fun card(id: String, categoryId: String = "cat-rice", brandId: String = "brand-maharani") =
    CatalogProductDto(
      id = id,
      name = "Product $id",
      brandName = "Maharani",
      categoryId = categoryId,
      brandId = brandId,
      imageUrl = "https://cdn.maharanitraders.test/storage/v1/object/public/product-images/$id.jpg",
      pack = CatalogPackDto(
        packId = "pack-$id", packName = "500g", unitsPerCase = 4, moq = 4,
        unitPricePaise = 20000, mrpPaise = 25000, availability = "in_stock",
      ),
    )

  private fun page(vararg rows: CatalogProductDto) =
    ApiEnvelope(rows.toList(), page = PageDto(hasMore = false))

  private fun viewModel(api: FakeCatalogApi, history: LocalHistoryStore = localHistoryStore()): ProductDetailViewModel =
    ProductDetailViewModel(
      repository = catalogRepository(api, dispatcher),
      favorites = favoritesStore(api, dispatcher),
      history = history,
      savedStateHandle = handle(),
    )

  @Test
  fun `asks the catalogue for the same aisle, the same brand and the best offers`() = runTest(dispatcher) {
    val api = FakeCatalogApi().apply {
      detailResult = ApiEnvelope(detail())
      productResponder = { page(card("other")) }
    }

    viewModel(api)
    advanceUntilIdle()

    val requests = api.productRequests.map { Triple(it.categoryId, it.brandId, it.sort) }
    assertThat(requests).containsExactly(
      // Similar products: this product's own aisle, server ranking. The default
      // order is expressed by OMITTING the parameter, so this is null on the wire.
      Triple("cat-rice", null, null),
      // More from this brand: the brand only.
      Triple(null, "brand-maharani", null),
      // You may also like: the same aisle, but the server's discount order.
      Triple("cat-rice", null, "discount"),
    )
  }

  @Test
  fun `falls back to display strings when the rows differ`() = runTest(dispatcher) {
    val api = FakeCatalogApi().apply {
      detailResult = ApiEnvelope(detail())
      productResponder = { request ->
        when {
          request.brandId != null -> page(card("b1", brandId = "brand-maharani"))
          request.sort == "discount" -> page(card("d1"), card("d2"))
          else -> page(card("c1"), card("c2"))
        }
      }
    }

    val state = viewModel(api).also { advanceUntilIdle() }.state.value

    assertThat(state.discovery.loading).isFalse()
    assertThat(state.discovery.loaded).isTrue()
    assertThat(state.discovery.similar.map { it.id }).containsExactly("c1", "c2").inOrder()
    assertThat(state.discovery.fromBrand.map { it.id }).containsExactly("b1")
    assertThat(state.discovery.youMayLike.map { it.id }).containsExactly("d1", "d2")
  }

  @Test
  fun `never offers the opened product back to itself`() = runTest(dispatcher) {
    val api = FakeCatalogApi().apply {
      detailResult = ApiEnvelope(detail(id = "p1"))
      // A real catalogue search for the category DOES include this product.
      productResponder = { page(card("p1"), card("c1")) }
    }

    val state = viewModel(api).also { advanceUntilIdle() }.state.value

    assertThat(state.discovery.similar.map { it.id }).doesNotContain("p1")
    assertThat(state.discovery.fromBrand.map { it.id }).doesNotContain("p1")
    assertThat(state.discovery.youMayLike.map { it.id }).doesNotContain("p1")
  }

  @Test
  fun `a product is shown once, in the first rail that can hold it`() = runTest(dispatcher) {
    val api = FakeCatalogApi().apply {
      detailResult = ApiEnvelope(detail())
      // Every rail returns the same three rows.
      productResponder = { page(card("a"), card("b"), card("c")) }
    }

    val state = viewModel(api).also { advanceUntilIdle() }.state.value

    assertThat(state.discovery.similar.map { it.id }).containsExactly("a", "b", "c")
    // The later rails are empty rather than repeating the same three cards.
    assertThat(state.discovery.fromBrand).isEmpty()
    assertThat(state.discovery.youMayLike).isEmpty()
  }

  @Test
  fun `does not ask for a brand rail when the product has no brand`() = runTest(dispatcher) {
    val api = FakeCatalogApi().apply {
      detailResult = ApiEnvelope(detail(brandId = null))
      productResponder = { page(card("c1")) }
    }

    val state = viewModel(api).also { advanceUntilIdle() }.state.value

    assertThat(api.productRequests.any { it.brandId != null }).isFalse()
    assertThat(state.discovery.fromBrand).isEmpty()
  }

  @Test
  fun `asks for nothing when the product has no category or brand`() = runTest(dispatcher) {
    val api = FakeCatalogApi().apply {
      detailResult = ApiEnvelope(detail(categoryId = null, brandId = null))
    }

    val state = viewModel(api).also { advanceUntilIdle() }.state.value

    assertThat(api.productRequests).isEmpty()
    assertThat(state.discovery.isEmpty).isTrue()
    // The product itself is still fully usable.
    assertThat(state.detail?.id).isEqualTo("p1")
  }

  @Test
  fun `loads the rails once, not on every retry of the product`() = runTest(dispatcher) {
    val api = FakeCatalogApi().apply {
      detailResult = ApiEnvelope(detail())
      productResponder = { page(card("c1")) }
    }

    val viewModel = viewModel(api)
    advanceUntilIdle()
    val afterFirstLoad = api.productRequests.size
    assertThat(afterFirstLoad).isEqualTo(3)

    // A manual refresh re-reads the product; the rails are already on screen and
    // must not be re-fetched.
    viewModel.load()
    advanceUntilIdle()

    assertThat(api.productRequests.size).isEqualTo(afterFirstLoad)
  }

  @Test
  fun `a failed rail keeps the product on screen and says so once`() = runTest(dispatcher) {
    val api = FakeCatalogApi().apply {
      detailResult = ApiEnvelope(detail())
      nextProductFailure = java.io.IOException("offline")
    }

    val state = viewModel(api).also { advanceUntilIdle() }.state.value

    assertThat(state.detail?.name).isEqualTo("Basmati Rice")
    assertThat(state.discovery.isEmpty).isTrue()
    assertThat(state.discovery.errorMessage).isNotNull()
  }

  @Test
  fun `recently viewed excludes the product being viewed`() = runTest(dispatcher) {
    val history = localHistoryStore()
    history.ensureLoaded()
    history.recordView(
      RecentlyViewedProduct(id = "seen-1", name = "Jaggery", brandName = "Maharani", packName = "1kg"),
    )
    // The screen records the current product too; it must not appear in its own rail.
    history.recordView(RecentlyViewedProduct(id = "p1", name = "Basmati Rice"))

    val api = FakeCatalogApi().apply { detailResult = ApiEnvelope(detail(id = "p1")) }

    val state = viewModel(api, history).also { advanceUntilIdle() }.state.value

    assertThat(state.discovery.recentlyViewed.map { it.id }).containsExactly("seen-1")
  }

  @Test
  fun `carries the brand id the server sent onto the detail model`() = runTest(dispatcher) {
    val api = FakeCatalogApi().apply {
      detailResult = ApiEnvelope(detail(brandId = "brand-maharani"))
      productResponder = { page() }
    }

    val state = viewModel(api).also { advanceUntilIdle() }.state.value

    // The mapper used to drop this, which is what made "more from this brand"
    // impossible without fuzzy-matching the display name.
    assertThat(state.detail?.brandId).isEqualTo("brand-maharani")
  }
}
