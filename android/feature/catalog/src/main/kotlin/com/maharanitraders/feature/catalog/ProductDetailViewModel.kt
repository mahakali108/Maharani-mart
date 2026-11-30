package com.maharanitraders.feature.catalog

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.maharanitraders.core.common.AppResult
import com.maharanitraders.core.model.ApiErrorCode
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.CatalogQuery
import com.maharanitraders.core.model.CatalogSort
import com.maharanitraders.core.model.ProductDetail
import com.maharanitraders.core.model.ProductPackDetail
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * The product detail state.
 *
 * [selectedPackId] is a UI selection over the packs the SERVER returned. It can
 * only ever name a pack in [ProductDetail.packs]; there is no way for the screen
 * to introduce a pack the server did not price.
 */
data class ProductDetailUiState(
  val loading: Boolean = true,
  val refreshing: Boolean = false,
  val detail: ProductDetail? = null,
  val selectedPackId: String? = null,
  val errorMessage: String? = null,
  val offline: Boolean = false,
  val retryable: Boolean = true,
  /** True when the server answered 404: the product is gone, not merely failing. */
  val notFound: Boolean = false,
  /** Message from a failed favourite toggle, for a snackbar. */
  val actionMessage: String? = null,
  /**
   * The four discovery rails under the gallery. Every list is real catalogue
   * data: three come from the same priced `/products` endpoint the catalogue
   * itself uses, and the fourth is the device-local view history this app has
   * always kept. Nothing here is seeded, guessed or hardcoded, and a section
   * with no eligible row is simply not drawn.
   */
  val discovery: ProductDiscovery = ProductDiscovery(),
) {
  val selectedPack: ProductPackDetail?
    get() {
      val packs = detail?.packs.orEmpty()
      return packs.firstOrNull { it.packId == selectedPackId }
        ?: packs.firstOrNull { it.selected }
        ?: packs.firstOrNull()
    }

  /** Every gallery image for the pack currently on screen, then the product's. */
  val gallery: List<String>
    get() = selectedPack?.images?.takeIf { it.isNotEmpty() } ?: detail?.images.orEmpty()
}

/**
 * The product-detail discovery rails, in the order they are drawn.
 *
 * HOW EACH LIST IS PRODUCED — all of it is server data, none of it is invented:
 *
 *  - [similar]        `GET /products?categoryId=<this product's category>` with
 *                     the server's own `recommended` ranking, minus this product.
 *  - [fromBrand]      `GET /products?brandId=<this product's brand>`, minus this
 *                     product. Only requested when the product HAS a brand id.
 *  - [youMayLike]     `GET /products?categoryId=<same category>&sort=discount`,
 *                     minus this product. A different server ordering of the same
 *                     aisle, which is the only "relevance" this dataset can
 *                     honestly support without inventing a model.
 *  - [recentlyViewed] The device-local history (`LocalHistoryStore`), which holds
 *                     ids and display strings only — never a price — so it is
 *                     shown without one. No history means no section.
 *
 * Requests run concurrently and only once per opened product, and a product that
 * already appears in an earlier rail is not repeated in a later one.
 */
data class ProductDiscovery(
  val loading: Boolean = false,
  /** True once a load for this product has finished, successfully or not. */
  val loaded: Boolean = false,
  val similar: List<CatalogProduct> = emptyList(),
  val fromBrand: List<CatalogProduct> = emptyList(),
  val youMayLike: List<CatalogProduct> = emptyList(),
  val recentlyViewed: List<RecentlyViewedProduct> = emptyList(),
  /** Non-null only when one or more rails could not be loaded. */
  val errorMessage: String? = null,
) {
  /** True when there is nothing to draw at all. */
  val isEmpty: Boolean
    get() = similar.isEmpty() && fromBrand.isEmpty() && youMayLike.isEmpty() && recentlyViewed.isEmpty()
}

/**
 * One product, priced per pack by the server.
 *
 * This screen displays money; it does not compute any. The per-piece rate, the
 * GST-inclusive line total at the MOQ and the slab table all arrive from the
 * same engine checkout uses, so what the shopper reads here is what an order
 * would be charged. Nothing here is sent back to the server as a price.
 *
 * The Phase E add-to-cart action is owned by `CartCheckoutViewModel` in the
 * authenticated shell; this catalogue ViewModel continues to carry no cart,
 * price-submission or checkout state of its own.
 */
@HiltViewModel
class ProductDetailViewModel @Inject constructor(
  private val repository: CatalogRepository,
  private val favorites: FavoritesStore,
  /**
   * The device-local view history, so the home screen can offer the products
   * this shopper was just looking at. Only the identity the server returned is
   * recorded — never a price or a stock state, which would be stale the moment
   * the screen closed (see [RecentlyViewedProduct]).
   */
  private val history: LocalHistoryStore,
  savedStateHandle: SavedStateHandle,
) : ViewModel() {

  /**
   * The route argument. It may be a PRODUCT id or a PACK id — the catalogue
   * links to whichever variant the shopper was looking at and the detail
   * endpoint accepts both. It must therefore never be used as the favourite
   * key; favourites are keyed by product, and the product id is only known
   * once the server has answered (see [toggleFavorite]).
   */
  private val productId: String = savedStateHandle.get<String>(ARG_PRODUCT_ID).orEmpty()

  private val _state = MutableStateFlow(ProductDetailUiState())
  val state: StateFlow<ProductDetailUiState> = _state.asStateFlow()

  /** The shared favourite set — this screen keeps no copy of its own. */
  val favoriteState: StateFlow<FavoritesSnapshot> = favorites.state

  init {
    viewModelScope.launch { favorites.ensureLoaded() }
    // The Recently Viewed rail reads this flow; without the one-time load it
    // would read an empty list on a cold start and silently hide the section.
    viewModelScope.launch { history.ensureLoaded() }
    load()
  }

  fun load() {
    if (productId.isBlank()) {
      _state.update {
        it.copy(
          loading = false,
          notFound = true,
          retryable = false,
          errorMessage = "This product could not be opened.",
        )
      }
      return
    }

    _state.update {
      if (it.detail != null) it.copy(refreshing = true, errorMessage = null, offline = false)
      else it.copy(loading = true, errorMessage = null, offline = false)
    }

    viewModelScope.launch {
      when (val result = repository.loadProduct(productId)) {
        is AppResult.Success -> {
          _state.update {
            it.copy(
              loading = false,
              refreshing = false,
              detail = result.value,
              notFound = false,
              errorMessage = null,
              offline = false,
              selectedPackId = it.selectedPackId ?: result.value.selectedPack?.packId,
            )
          }
          loadDiscovery(result.value)
          // Recorded only AFTER the server answered, and only from its own
          // fields: a product that failed to load is not "recently viewed".
          val detail = result.value
          history.recordView(
            RecentlyViewedProduct(
              id = detail.id,
              name = detail.name,
              brandName = detail.brandName,
              packName = detail.selectedPack?.packName,
              imageUrl = detail.heroImages.firstOrNull(),
            ),
          )
        }

        is AppResult.Failure -> _state.update { state ->
          val notFound = (result.error as? com.maharanitraders.core.common.AppError.Api)
            ?.code == ApiErrorCode.NOT_FOUND
          state.copy(
            loading = false,
            refreshing = false,
            notFound = notFound,
            errorMessage = result.error.message,
            offline = result.error.isOffline,
            retryable = result.error.retryable,
          )
        }
      }
    }
  }

  /**
   * Load the discovery rails for [detail], once.
   *
   * Guarded on `loaded` and on the product id: re-entering the screen, rotating,
   * or a pull-to-refresh of the main product must not re-issue three list
   * requests for rails that are already on screen. The rails are decorative to
   * the purchase flow, so a failure sets a message and leaves them empty rather
   * than blocking the product — the product itself has already loaded.
   */
  private fun loadDiscovery(detail: ProductDetail) {
    val current = _state.value.discovery
    if (current.loaded) return

    _state.update { it.copy(discovery = it.discovery.copy(loading = true, errorMessage = null)) }

    viewModelScope.launch {
      // Three independent reads, issued together. `async` keeps them concurrent
      // so the rails appear at the speed of the slowest one, not the sum.
      val similarTask = detail.categoryId?.let { categoryId ->
        async {
          repository.loadProducts(CatalogQuery(categoryId = categoryId), cursor = null)
        }
      }
      val brandTask = detail.brandId?.let { brandId ->
        async {
          repository.loadProducts(CatalogQuery(brandId = brandId), cursor = null)
        }
      }
      val discountTask = detail.categoryId?.let { categoryId ->
        async {
          repository.loadProducts(
            CatalogQuery(categoryId = categoryId, sort = CatalogSort.DISCOUNT),
            cursor = null,
          )
        }
      }

      val failures = mutableListOf<String>()
      fun rows(result: AppResult<CatalogPage>?): List<CatalogProduct> = when (result) {
        is AppResult.Success -> result.value.products
        is AppResult.Failure -> {
          failures += result.error.message
          emptyList()
        }
        null -> emptyList()
      }

      // Awaiting after all three are launched keeps them in flight together.
      val categoryRows = rows(similarTask?.await())
      val brandRows = rows(brandTask?.await())
      val discountRows = rows(discountTask?.await())

      // One product appears at most once across the rails, and never in its own.
      val seen = mutableSetOf(detail.id)
      fun take(source: List<CatalogProduct>, limit: Int): List<CatalogProduct> {
        val picked = ArrayList<CatalogProduct>(limit)
        for (row in source) {
          if (picked.size >= limit) break
          if (!seen.add(row.id)) continue
          picked += row
        }
        return picked
      }

      val similar = take(categoryRows, DISCOVERY_RAIL_SIZE)
      val fromBrand = take(brandRows, DISCOVERY_RAIL_SIZE)
      val youMayLike = take(discountRows, DISCOVERY_RAIL_SIZE)
      val recentlyViewed = history.recentlyViewed.value
        .filter { it.id != detail.id }
        .take(DISCOVERY_RAIL_SIZE)

      _state.update {
        it.copy(
          discovery = ProductDiscovery(
            loading = false,
            loaded = true,
            similar = similar,
            fromBrand = fromBrand,
            youMayLike = youMayLike,
            recentlyViewed = recentlyViewed,
            errorMessage = failures.firstOrNull(),
          ),
        )
      }
    }
  }

  /**
   * Save or unsave the product currently on screen.
   *
   * Keyed on `detail.id` — the real PRODUCT id from the server — and never on
   * the route argument, which may be a pack id. Toggling a pack id would make
   * the server reject the write (it validates a product uuid) or, worse,
   * favourite something the shopper never asked for. Nothing happens until the
   * detail has loaded, because before then there is no product id to send.
   */
  fun toggleFavorite() {
    val id = _state.value.detail?.id ?: return
    viewModelScope.launch {
      when (val result = favorites.toggle(id)) {
        is AppResult.Success -> Unit
        is AppResult.Failure -> _state.update { it.copy(actionMessage = result.error.message) }
      }
    }
  }

  fun consumeActionMessage() {
    _state.update { it.copy(actionMessage = null) }
  }

  /** Select one of the packs the server returned. Unknown ids are ignored. */
  fun selectPack(packId: String) {
    val known = _state.value.detail?.packs?.any { it.packId == packId } == true
    if (!known) return
    _state.update { it.copy(selectedPackId = packId) }
  }

  companion object {
    const val ARG_PRODUCT_ID = "productId"

    /**
     * How many cards one rail shows.
     *
     * Eight is what fits a carousel without turning the page into an endless
     * scroll; the "View all" action on a rail opens the full catalogue filtered
     * the same way, so nothing is hidden behind the limit.
     */
    const val DISCOVERY_RAIL_SIZE = 8
  }
}
