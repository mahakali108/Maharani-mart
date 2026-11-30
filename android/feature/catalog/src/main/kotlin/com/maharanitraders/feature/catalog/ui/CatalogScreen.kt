package com.maharanitraders.feature.catalog.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.maharanitraders.core.designsystem.components.AccountGlyph
import com.maharanitraders.core.designsystem.components.BellGlyph
import com.maharanitraders.core.designsystem.components.ChevronRightGlyph
import com.maharanitraders.core.designsystem.components.CloseGlyph
import com.maharanitraders.core.designsystem.components.EmptyState
import com.maharanitraders.core.designsystem.components.ErrorState
import com.maharanitraders.core.designsystem.components.HeaderIconButton
import com.maharanitraders.core.designsystem.components.MahaBazarGradients
import com.maharanitraders.core.designsystem.components.MaharaniSearchBar
import com.maharanitraders.core.designsystem.components.MenuGlyph
import com.maharanitraders.core.designsystem.components.OfflineState
import com.maharanitraders.core.designsystem.components.ProductGridSkeleton
import com.maharanitraders.core.designsystem.components.SortGlyph
import com.maharanitraders.core.designsystem.theme.MaharaniDimens
import com.maharanitraders.core.designsystem.theme.MaharaniThemeTokens
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.CatalogSort
import com.maharanitraders.feature.catalog.CatalogFilterDraft
import com.maharanitraders.feature.catalog.CatalogTab
import com.maharanitraders.feature.catalog.CatalogUiState
import com.maharanitraders.feature.catalog.CatalogViewModel
import com.maharanitraders.feature.catalog.FavoritesSnapshot
import com.maharanitraders.feature.catalog.ui.components.BrandCard
import com.maharanitraders.feature.catalog.ui.components.CatalogTabStrip
import com.maharanitraders.feature.catalog.ui.components.CategoryCard
import com.maharanitraders.feature.catalog.ui.components.DirectoryAllCard
import com.maharanitraders.feature.catalog.ui.components.DirectoryScopeLabel
import com.maharanitraders.feature.catalog.ui.components.ProductGrid
import com.maharanitraders.feature.catalog.ui.components.ProductImage
import com.maharanitraders.feature.catalog.ui.components.QuantitySelectorSheet

/** Test tags for the catalogue list surface. */
/** Tags for the catalogue's collapsing brand header and its pinned controls. */
object CatalogHeaderTags {
  /** The full branded header that scrolls away. */
  const val BRAND = "catalog_brand_header"
  const val BRAND_TITLE = "catalog_brand_title"

  /** The tab strip + search bar that never move. */
  const val STICKY = "catalog_sticky_controls"

  /**
   * The header's drawer, bell and account handles.
   *
   * The string values match the shell's own tags on purpose: these are the same
   * three actions, and a test (or an accessibility tool) that looks for the
   * notifications control should find it whichever header is drawing it.
   */
  const val MENU = "shell_open_drawer"
  const val NOTIFICATIONS = "shell_notifications"
  const val ACCOUNT = "shell_open_account"
}

object CatalogScreenTags {
  const val SEARCH_FIELD = "catalog_search_field"
  const val TAB_ROW = "catalog_tab_row"
  const val TAB_PRODUCTS = "catalog_tab_products"
  const val TAB_CATEGORIES = "catalog_tab_categories"
  const val TAB_BRANDS = "catalog_tab_brands"
  const val CATEGORY_CHIPS = "catalog_category_chips"
  const val ALL_CHIP = "catalog_all_chip"
  const val CATEGORY_CHIP = "catalog_category_chip"
  const val SORT_BUTTON = "catalog_sort_button"
  const val IN_STOCK_CHIP = "catalog_in_stock_chip"
  const val BRAND_CHIP = "catalog_brand_chip"
  const val SCOPE_IDENTITY = "catalog_scope_identity"
  const val EMPTY_CLEAR_FILTERS = "catalog_clear_filters_empty"
  const val RETRY_PRODUCTS = "catalog_retry_products"
  const val RESULT_COUNT = "catalog_result_count"
  const val LOADING_MORE = "catalog_loading_more"
  const val END_OF_LIST = "catalog_end_of_list"
  const val CLEAR_FILTERS = "catalog_clear_filters"

  /** The derived filters currently being sent, restated as removable chips. */
  const val APPLIED_FILTERS = "catalog_applied_filters"
  const val APPLIED_FILTER_CHIP = "catalog_applied_filter_chip"

  /** Recent search chips: remembered terms, tappable and clearable. */
  const val RECENT_SEARCHES = "catalog_recent_searches"
  const val RECENT_SEARCH_CHIP = "catalog_recent_search_chip"
  const val CLEAR_RECENT_SEARCHES = "catalog_clear_recent_searches"

  /** The directory panes' local (on-device) filter field. */
  const val DIRECTORY_FILTER = "catalog_directory_filter"
  const val DIRECTORY_GRID = "catalog_directory_grid"
  const val DIRECTORY_SCOPE = "catalog_directory_scope"
}

/**
 * The Catalogue — the app's one discovery surface.
 *
 * Three panes, one implementation:
 *  - **Products**: the paginated, server-filtered, server-priced list;
 *  - **Categories**: the shop's real published taxonomy as a selectable grid;
 *  - **Brands**: the real brand list as a selectable grid.
 *
 * Tapping a category or a brand tile applies that filter and switches to the
 * product list, so the taxonomy and the products are two views of the same
 * catalogue rather than two disconnected directories. Nothing is fetched twice:
 * the taxonomy is read once (both endpoints in parallel) and the product list is
 * fetched once per filter change, exactly as before.
 *
 * The grid appends batches as the shopper nears the end. What it never does is
 * invent the end: `hasMore` and the cursor both come from the server, and a
 * cursor the server repeats terminates the list with an explicit "You have seen
 * everything" line rather than an endless spinner.
 */
@Composable
fun CatalogScreen(
  initialSearch: String = "",
  initialCategoryId: String? = null,
  initialBrandId: String? = null,
  initialBrandLabel: String? = null,
  /** Opened on this pane. The Categories/Brands deep links land on their own tab. */
  initialTab: CatalogTab = CatalogTab.PRODUCTS,
  /**
   * Open already narrowed to the server's own offer filter. The home Deals rail's
   * "Shop offers" passes this, so the full list is the rail continued — the same
   * `offers=1` read, not a second idea of what a deal is.
   */
  initialOffersOnly: Boolean = false,
  onOpenProduct: (productId: String) -> Unit,
  /**
   * Quick add to the cart from a card, `(packId, quantity)`. The shell passes
   * the real cart action for a retailer session and leaves it null otherwise, so
   * the cards never offer an action this account does not have.
   */
  onQuickAddToCart: ((String, Int) -> Unit)? = null,
  /** The pack whose add is in flight, so one card shows a spinner and no more. */
  quickAddPackId: String? = null,
  /**
   * The cart's own last failure, when a quick add did not succeed. The cart is
   * owned by the shell, so the message arrives as data and is reported by this
   * screen's snackbar — a failed add that said nothing would look like a tap
   * that did nothing.
   */
  quickAddMessage: String? = null,
  onQuickAddMessageShown: () -> Unit = {},
  /**
   * The collapsing brand header.
   *
   * The catalogue draws its own now, because the shell's app bar can only be
   * fixed: a bar painted by the Scaffold cannot scroll away with the list. The
   * shell still owns the collapse *state* (its nested-scroll connection watches
   * every destination) and hands it down as [brandCompact].
   */
  brandTitle: String = "Maharani Traders",
  brandSubtitle: String = "Catalog",
  brandCompact: Boolean = false,
  unreadCount: Int? = null,
  onOpenDrawer: (() -> Unit)? = null,
  onOpenNotifications: (() -> Unit)? = null,
  onOpenAccount: (() -> Unit)? = null,
  modifier: Modifier = Modifier,
  viewModel: CatalogViewModel = hiltViewModel(),
) {
  val state by viewModel.state.collectAsStateWithLifecycle()
  val recentSearches by viewModel.recentSearches.collectAsStateWithLifecycle()

  // Deep links from the home screen and the shell arrive as arguments, not as
  // state the ViewModel guesses at. They are applied ONCE per distinct request:
  // a configuration change recomposes this effect with the SAME key and does
  // nothing, while re-opening the catalogue with a different search (the
  // navigation entry is reused, so `rememberSaveable` survives) applies the new
  // one instead of silently showing the previous query's results.
  //
  // The whole request — search, category, brand and pane — goes through ONE
  // ViewModel call, so a deep link costs one catalogue read instead of one per
  // field (see `applyInitialRequest`).
  var appliedInitial by rememberSaveable { mutableStateOf<String?>(null) }
  val requestKey =
    "$initialSearch|$initialCategoryId|$initialBrandId|${initialTab.name}|$initialOffersOnly"
  LaunchedEffect(requestKey) {
    if (appliedInitial == requestKey) return@LaunchedEffect
    appliedInitial = requestKey
    viewModel.applyInitialRequest(
      search = initialSearch,
      categoryId = initialCategoryId,
      brandId = initialBrandId,
      brandLabel = initialBrandLabel,
      tab = initialTab,
      offersOnly = initialOffersOnly,
    )
  }

  val favorites by viewModel.favoriteState.collectAsStateWithLifecycle()
  val snackbarHostState = remember { SnackbarHostState() }

  LaunchedEffect(state.actionMessage) {
    val message = state.actionMessage
    if (message != null) {
      snackbarHostState.showSnackbar(message)
      viewModel.consumeActionMessage()
    }
  }

  // A failed quick add is reported the same way a failed favourite toggle is:
  // once, on the screen the shopper is looking at, and then consumed.
  LaunchedEffect(quickAddMessage) {
    val message = quickAddMessage
    if (message != null) {
      snackbarHostState.showSnackbar(message)
      onQuickAddMessageShown()
    }
  }

  Scaffold(
    snackbarHost = { SnackbarHost(snackbarHostState) },
    modifier = modifier,
  ) { padding ->
    CatalogContent(
      state = state,
      favorites = favorites,
      onSearchChange = viewModel::onSearchChange,
      onSearchSubmit = viewModel::submitSearch,
      recentSearches = recentSearches,
      onUseRecentSearch = viewModel::useRecentSearch,
      onClearRecentSearches = viewModel::clearRecentSearches,
      onSelectTab = viewModel::selectTab,
      onDirectoryFilterChange = viewModel::onDirectoryFilterChange,
      onRetryDirectories = viewModel::retryDirectories,
      onSelectCategory = viewModel::selectCategory,
      onSelectBrand = { brandId, label -> viewModel.selectBrand(brandId, label) },
      onSelectSort = viewModel::selectSort,
      onToggleInStock = viewModel::toggleInStockOnly,
      onClearBrand = { viewModel.selectBrand(null) },
      onClearFilters = viewModel::clearFilters,
      onOpenFilters = viewModel::openFilters,
      onCloseFilters = viewModel::closeFilters,
      onApplyFilters = viewModel::applyFilters,
      onClearAllFilters = viewModel::clearAllFilters,
      onSelectSuggestedProduct = { productId ->
        viewModel.selectSuggestedProduct(productId)
        onOpenProduct(productId)
      },
      onSelectSuggestedBrand = viewModel::selectSuggestedBrand,
      onSelectSuggestedCategory = viewModel::selectSuggestedCategory,
      onDismissSuggestions = viewModel::dismissSuggestions,
      onRetrySuggestions = { viewModel.loadSuggestions(state.query.search) },
      onRetry = viewModel::retry,
      onLoadMore = viewModel::loadMore,
      onOpenProduct = onOpenProduct,
      onToggleFavorite = viewModel::toggleFavorite,
      onQuickAddToCart = onQuickAddToCart,
      quickAddPackId = quickAddPackId,
      brandTitle = brandTitle,
      brandSubtitle = brandSubtitle,
      brandCompact = brandCompact,
      unreadCount = unreadCount,
      onOpenDrawer = onOpenDrawer,
      onOpenNotifications = onOpenNotifications,
      onOpenAccount = onOpenAccount,
      modifier = Modifier.padding(padding),
    )
  }
}

@Composable
fun CatalogContent(
  state: CatalogUiState,
  favorites: FavoritesSnapshot = FavoritesSnapshot(),
  onSearchChange: (String) -> Unit,
  /** The keyboard's search action: search immediately instead of debouncing. */
  onSearchSubmit: () -> Unit = {},
  /** Terms this device remembered, newest first. Never server data. */
  recentSearches: List<String> = emptyList(),
  onUseRecentSearch: (String) -> Unit = {},
  onClearRecentSearches: () -> Unit = {},
  onSelectTab: (CatalogTab) -> Unit = {},
  onDirectoryFilterChange: (String) -> Unit = {},
  onRetryDirectories: () -> Unit = {},
  onSelectCategory: (String?) -> Unit,
  onSelectBrand: (String?, String?) -> Unit = { _, _ -> },
  onSelectSort: (CatalogSort) -> Unit,
  onToggleInStock: () -> Unit,
  onClearBrand: () -> Unit,
  onClearFilters: () -> Unit,
  /** Open the bottom-sheet filters on the filters that are ALREADY applied. */
  onOpenFilters: () -> Unit = {},
  onCloseFilters: () -> Unit = {},
  onApplyFilters: (CatalogFilterDraft) -> Unit = {},
  /** The sheet's own "Clear all": filters go, search/scope/sort stay. */
  onClearAllFilters: () -> Unit = {},
  /** Cross-entity suggestions for the typed term. */
  onSelectSuggestedProduct: (String) -> Unit = {},
  onSelectSuggestedBrand: (String, String) -> Unit = { _, _ -> },
  onSelectSuggestedCategory: (String) -> Unit = {},
  onDismissSuggestions: () -> Unit = {},
  onRetrySuggestions: () -> Unit = {},
  onRetry: () -> Unit,
  onLoadMore: () -> Unit,
  onOpenProduct: (String) -> Unit,
  onToggleFavorite: ((String) -> Unit)? = null,
  onQuickAddToCart: ((String, Int) -> Unit)? = null,
  quickAddPackId: String? = null,
  brandTitle: String = "Maharani Traders",
  brandSubtitle: String = "Catalog",
  brandCompact: Boolean = false,
  unreadCount: Int? = null,
  onOpenDrawer: (() -> Unit)? = null,
  onOpenNotifications: (() -> Unit)? = null,
  onOpenAccount: (() -> Unit)? = null,
  modifier: Modifier = Modifier,
) {
  // The grid's scroll position lives HERE, not inside the Products branch: the
  // shopper who dips into Categories and comes back must land where they left
  // off, not at the top of the list.
  val gridState = rememberLazyGridState()
  // A new server query is a new result set: start it at the top, but keep the
  // position when a shopper simply switches to Categories or Brands and back.
  LaunchedEffect(state.query) {
    gridState.scrollToItem(0)
  }
  var quantityProduct by remember { mutableStateOf<CatalogProduct?>(null) }

  Box(modifier = modifier.fillMaxSize()) {
    Column(modifier = Modifier.fillMaxSize()) {
    CatalogBrandHeader(
      title = brandTitle,
      subtitle = brandSubtitle,
      compact = brandCompact,
      unreadCount = unreadCount,
      onOpenDrawer = onOpenDrawer,
      onOpenNotifications = onOpenNotifications,
      onOpenAccount = onOpenAccount,
    )
    // The pinned half. It stays exactly where it is while the grid moves, and it
    // lifts off the content with a shadow once the brand header is gone — without
    // that edge the cards sliding underneath read as a rendering glitch.
    Box(modifier = if (brandCompact) Modifier.shadow(6.dp) else Modifier) {
    CatalogHeader(
      state = state,
      onSearchChange = onSearchChange,
      onSearchSubmit = onSearchSubmit,
      onDirectoryFilterChange = onDirectoryFilterChange,
      onSelectTab = onSelectTab,
      recentSearches = recentSearches,
      onUseRecentSearch = onUseRecentSearch,
      onClearRecentSearches = onClearRecentSearches,
      onSelectSuggestedProduct = onSelectSuggestedProduct,
      onSelectSuggestedBrand = onSelectSuggestedBrand,
      onSelectSuggestedCategory = onSelectSuggestedCategory,
      onDismissSuggestions = onDismissSuggestions,
      onRetrySuggestions = onRetrySuggestions,
    )
    }

    when (state.tab) {
      CatalogTab.PRODUCTS -> CatalogProductsPane(
        state = state,
        favorites = favorites,
        onSelectCategory = onSelectCategory,
        onSelectTab = onSelectTab,
        onSelectQuantity = { product -> quantityProduct = product },
        onSelectSort = onSelectSort,
        onToggleInStock = onToggleInStock,
        onClearBrand = onClearBrand,
        onClearFilters = onClearFilters,
        onOpenFilters = onOpenFilters,
        onRetry = onRetry,
        onLoadMore = onLoadMore,
        onOpenProduct = onOpenProduct,
        onToggleFavorite = onToggleFavorite,
        onQuickAddToCart = onQuickAddToCart,
        quickAddPackId = quickAddPackId,
        gridState = gridState,
      )

      CatalogTab.CATEGORIES -> CatalogDirectoryPane(
        state = state,
        tab = CatalogTab.CATEGORIES,
        onDirectoryFilterChange = onDirectoryFilterChange,
        onRetryDirectories = onRetryDirectories,
        onSelectCategory = onSelectCategory,
        onSelectBrand = onSelectBrand,
        onClearBrand = onClearBrand,
      )

      CatalogTab.BRANDS -> CatalogDirectoryPane(
        state = state,
        tab = CatalogTab.BRANDS,
        onDirectoryFilterChange = onDirectoryFilterChange,
        onRetryDirectories = onRetryDirectories,
        onSelectCategory = onSelectCategory,
        onSelectBrand = onSelectBrand,
        onClearBrand = onClearBrand,
      )
      }
    }

    val selectedProduct = quantityProduct
    val addToCart = onQuickAddToCart
    if (selectedProduct != null && addToCart != null) {
      QuantitySelectorSheet(
        product = selectedProduct,
        submittingPackId = quickAddPackId,
        onDismiss = { quantityProduct = null },
        onConfirm = addToCart,
      )
    }

    // The filter sheet opens on the filters that are ALREADY applied, read from
    // the same query the list was fetched with — so what the shopper sees in the
    // panel is what produced the list behind it, never a blank form that lies
    // about the current result set.
    if (state.filtersOpen) {
      CatalogFilterSheet(
        initialDraft = CatalogFilterDraft.from(state.query),
        error = state.filterError,
        onDismiss = onCloseFilters,
        onClearAll = onClearAllFilters,
        onApply = onApplyFilters,
      )
    }
  }
}

/**
 * The catalogue's full branded header — and the reason it lives here rather than
 * in the shell's app bar.
 *
 * A bar the Scaffold paints can only be fixed. The brief asks for the opposite:
 * the whole `Maharani Traders — Catalog` block scrolls away with the shop's own
 * reading, leaving the pane switch and the search field pinned. So the screen
 * draws the block and the shell drives [compact] from the nested-scroll
 * connection it already runs for the home header.
 *
 * The gradient, the 40dp discs and the white type are the home header's own, so
 * the two surfaces are the same object seen from different screens.
 */
@Composable
private fun CatalogBrandHeader(
  title: String,
  subtitle: String,
  compact: Boolean,
  unreadCount: Int?,
  onOpenDrawer: (() -> Unit)?,
  onOpenNotifications: (() -> Unit)?,
  onOpenAccount: (() -> Unit)?,
) {
  val tokens = MaharaniThemeTokens.colors
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .background(MahaBazarGradients.hero)
      // The shell hands the catalogue a window that starts at the very top of the
      // display, so the gradient runs under the status bar and the content is
      // inset here — not by a Scaffold padding that would leave a bare strip.
      .windowInsetsPadding(
        WindowInsets.statusBars.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal),
      )
      .testTag(CatalogHeaderTags.BRAND),
  ) {
    AnimatedVisibility(
      visible = !compact,
      enter = expandVertically(animationSpec = spring(stiffness = Spring.StiffnessMediumLow)) +
        fadeIn(),
      exit = shrinkVertically(animationSpec = spring(stiffness = Spring.StiffnessMediumLow)) +
        fadeOut(),
    ) {
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .padding(
            horizontal = MaharaniDimens.pageGutter,
            vertical = MaharaniDimens.spaceSm,
          ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs),
      ) {
        onOpenDrawer?.let { onClick ->
          HeaderIconButton(onClick = onClick, testTag = CatalogHeaderTags.MENU) {
            MenuGlyph(modifier = Modifier.size(22.dp), tint = tokens.onAppBar)
          }
        }
        Column(
          modifier = Modifier
            .weight(1f)
            .padding(horizontal = MaharaniDimens.spaceXs),
        ) {
          Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            color = tokens.onAppBar,
            maxLines = 1,
            softWrap = false,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.testTag(CatalogHeaderTags.BRAND_TITLE),
          )
          Text(
            text = subtitle,
            style = MaterialTheme.typography.bodySmall,
            color = tokens.onAppBarMuted,
            maxLines = 1,
          )
        }
        onOpenNotifications?.let { onClick ->
          HeaderIconButton(onClick = onClick, testTag = CatalogHeaderTags.NOTIFICATIONS) {
            BadgedBox(
              badge = {
                // Only a server-reported count is ever drawn.
                if (unreadCount != null && unreadCount > 0) {
                  Badge { Text(if (unreadCount > 99) "99+" else unreadCount.toString()) }
                }
              },
            ) {
              BellGlyph(modifier = Modifier.size(22.dp), tint = tokens.onAppBar)
            }
          }
        }
        onOpenAccount?.let { onClick ->
          HeaderIconButton(onClick = onClick, testTag = CatalogHeaderTags.ACCOUNT) {
            AccountGlyph(modifier = Modifier.size(22.dp), tint = tokens.onAppBar)
          }
        }
      }
    }
  }
}

/**
 * The sticky header: the field for the current pane, then the pane switch.
 *
 * The field means exactly what its placeholder says — a server product search on
 * the Products pane, and an on-device filter over the names the server already
 * sent on the directory panes. Both are the same component, so the two never
 * look or behave differently apart from that one, stated difference.
 *
 * The header is white with a hairline divider rather than a coloured block: the
 * brand colour belongs to the app bar above it, and two saturated bands stacked
 * on top of each other is what made the old screen read as "blue everywhere".
 */
@Composable
private fun CatalogHeader(
  state: CatalogUiState,
  onSearchChange: (String) -> Unit,
  onSearchSubmit: () -> Unit,
  onDirectoryFilterChange: (String) -> Unit,
  onSelectTab: (CatalogTab) -> Unit,
  recentSearches: List<String> = emptyList(),
  onUseRecentSearch: (String) -> Unit = {},
  onClearRecentSearches: () -> Unit = {},
  onSelectSuggestedProduct: (String) -> Unit = {},
  onSelectSuggestedBrand: (String, String) -> Unit = { _, _ -> },
  onSelectSuggestedCategory: (String) -> Unit = {},
  onDismissSuggestions: () -> Unit = {},
  onRetrySuggestions: () -> Unit = {},
) {
  Surface(
    color = MaterialTheme.colorScheme.surface,
    modifier = Modifier
      .fillMaxWidth()
      .testTag(CatalogHeaderTags.STICKY),
  ) {
    Column {
      Column(
        modifier = Modifier.padding(
          start = MaharaniDimens.pageGutter,
          end = MaharaniDimens.pageGutter,
          top = MaharaniDimens.spaceSm,
          bottom = MaharaniDimens.spaceSm,
        ),
        verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
      ) {
        CatalogTabStrip(selected = state.tab, onSelect = onSelectTab)

        if (state.tab == CatalogTab.PRODUCTS) {
          MaharaniSearchBar(
            value = state.query.search,
            onValueChange = onSearchChange,
            onSubmit = onSearchSubmit,
            loading = state.loading && state.products.isNotEmpty(),
            testTag = CatalogScreenTags.SEARCH_FIELD,
          )
          // The chips appear only while the field is EMPTY: a shopper who is
          // mid-word does not need nine other searches crowding the input, and
          // one who has just arrived gets their repeat orders one tap away.
          if (state.query.search.isBlank() && recentSearches.isNotEmpty()) {
            RecentSearchChips(
              terms = recentSearches,
              onSelect = onUseRecentSearch,
              onClear = onClearRecentSearches,
            )
          }
          // Cross-entity suggestions while a term is being typed: products (by
          // name or barcode), pack barcodes folded onto their product, brands and
          // categories. A failed read says so and offers a retry — it is never
          // allowed to render as "no match", because the product list below is a
          // separate request that may well have results.
          if (state.suggestionsVisible && state.query.search.isNotBlank()) {
            SearchSuggestionPanel(
              suggestions = state.suggestions,
              loading = state.suggestionsLoading,
              error = state.suggestionsError,
              term = state.query.search,
              onRetry = onRetrySuggestions,
              onSelectProduct = onSelectSuggestedProduct,
              onSelectBrand = onSelectSuggestedBrand,
              onSelectCategory = onSelectSuggestedCategory,
              onDismiss = onDismissSuggestions,
            )
          }
        } else {
          MaharaniSearchBar(
            value = state.directoryFilter,
            onValueChange = onDirectoryFilterChange,
            onSubmit = { },
            placeholder = if (state.tab == CatalogTab.BRANDS) {
              "Filter brands"
            } else {
              "Filter categories"
            },
            loading = state.directoryLoading,
            testTag = CatalogScreenTags.DIRECTORY_FILTER,
          )
        }

      }
      HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
  }
}

/**
 * The remembered search terms, as tappable chips with one clear action.
 *
 * These are the ONLY thing on the catalogue that did not come from the server:
 * they are terms this device remembers because the shopper typed them (see
 * `LocalHistoryStore`). A chip runs the same query path as typing the words, so
 * it can never produce a different list, and the whole row is dropped the moment
 * the account signs out.
 */
@Composable
private fun RecentSearchChips(
  terms: List<String>,
  onSelect: (String) -> Unit,
  onClear: () -> Unit,
  modifier: Modifier = Modifier,
) {
  Column(
    modifier = modifier
      .fillMaxWidth()
      .testTag(CatalogScreenTags.RECENT_SEARCHES),
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs),
  ) {
    Row(
      modifier = Modifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
    ) {
      Text(
        text = "Recent searches",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.weight(1f),
      )
      TextButton(
        onClick = onClear,
        modifier = Modifier
          .heightIn(min = MaharaniDimens.touchTarget)
          .testTag(CatalogScreenTags.CLEAR_RECENT_SEARCHES),
      ) {
        Text("Clear")
      }
    }
    LazyRow(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
    ) {
      items(terms, key = { it.lowercase() }) { term ->
        FilterChip(
          selected = false,
          onClick = { onSelect(term) },
          label = { Text(term, maxLines = 1, overflow = TextOverflow.Ellipsis) },
          modifier = Modifier.testTag(CatalogScreenTags.RECENT_SEARCH_CHIP),
          colors = catalogChipColors(),
        )
      }
    }
  }
}

/**
 * The Products pane: the scope chips, the sort/stock controls, and the
 * paginated grid.
 *
 * The scope row is the answer to "where am I": whichever category or brand the
 * shopper tapped is shown as a removable chip with the brand's own name, so the
 * filtered list can never look like an unfiltered one. "All" is the same scope
 * control with nothing selected.
 */
@Composable
private fun CatalogProductsPane(
  state: CatalogUiState,
  favorites: FavoritesSnapshot,
  onSelectCategory: (String?) -> Unit,
  onSelectTab: (CatalogTab) -> Unit,
  onSelectQuantity: (CatalogProduct) -> Unit,
  onSelectSort: (CatalogSort) -> Unit,
  onToggleInStock: () -> Unit,
  onClearBrand: () -> Unit,
  onClearFilters: () -> Unit,
  onOpenFilters: () -> Unit = {},
  onRetry: () -> Unit,
  onLoadMore: () -> Unit,
  onOpenProduct: (String) -> Unit,
  onToggleFavorite: ((String) -> Unit)?,
  onQuickAddToCart: ((String, Int) -> Unit)?,
  quickAddPackId: String?,
  gridState: LazyGridState,
) {
  // The controls and the count live INSIDE the scroller, in the grid's header
  // slot, so the cards get the whole screen once the shopper scrolls. They are
  // still present in every non-list state below, because a failed or empty list
  // must never also remove the filters that could fix it.
  val controls: @Composable () -> Unit = {
    Column(modifier = Modifier.fillMaxWidth()) {
      state.selectedCategory?.let { category ->
        CatalogScopeIdentity(
          label = "Category",
          name = category.name,
          imageUrl = category.imageUrl,
          productCount = category.productCount,
        )
      }
      state.selectedBrand?.let { brand ->
        CatalogScopeIdentity(
          label = "Brand",
          name = brand.name,
          imageUrl = brand.logoUrl,
          productCount = brand.productCount,
        )
      }
      if (state.query.brandId != null && state.selectedBrand == null && !state.brandLabel.isNullOrBlank()) {
        CatalogScopeIdentity(
          label = "Brand",
          name = state.brandLabel,
          imageUrl = null,
          productCount = null,
        )
      }
      CatalogScopeBar(
        state = state,
        onSelectCategory = onSelectCategory,
        onClearBrand = onClearBrand,
        onSelectSort = onSelectSort,
        onToggleInStock = onToggleInStock,
        onOpenFilters = onOpenFilters,
      )
      ResultSummary(
        state = state,
        onClearFilters = onClearFilters,
        modifier = Modifier.padding(
          horizontal = MaharaniDimens.pageGutter,
          vertical = MaharaniDimens.spaceSm,
        ),
      )
    }
  }

  when {
    // First load with nothing on screen yet: the skeleton IS the content, but
    // the controls stay so the shopper is not trapped in a query they did not
    // want while it loads.
    state.products.isEmpty() && state.loading && state.errorMessage == null -> Column(
      modifier = Modifier.fillMaxSize(),
    ) {
      controls()
      ProductGridSkeleton(
        columns = 2,
        rows = 3,
        modifier = Modifier.padding(
          horizontal = MaharaniDimens.pageGutter,
          vertical = MaharaniDimens.spaceSm,
        ),
      )
    }

    state.products.isEmpty() && state.errorMessage != null -> Column(
      modifier = Modifier.fillMaxSize(),
    ) {
      controls()
      CatalogProductsErrorState(
        message = state.errorMessage.orEmpty(),
        offline = state.offline,
        retryable = state.retryable,
        onRetry = onRetry,
        modifier = Modifier.weight(1f),
      )
    }

    // A successful empty response is distinct from a failed request. Keep
    // recovery paths useful and real: clear the actual query or open one of the
    // server-backed taxonomy panes; never substitute sample products.
    state.products.isEmpty() -> Column(modifier = Modifier.fillMaxSize()) {
      controls()
      CatalogNoProductsState(
        scopeName = state.selectedCategory?.name ?: state.selectedBrand?.name ?: state.brandLabel,
        onClearFilters = onClearFilters,
        onBrowseCategories = { onSelectTab(CatalogTab.CATEGORIES) },
        onBrowseBrands = { onSelectTab(CatalogTab.BRANDS) },
        modifier = Modifier.weight(1f),
      )
    }

    else -> ProductGrid(
      products = state.products,
      onOpenProduct = onOpenProduct,
      state = gridState,
      modifier = Modifier.fillMaxSize(),
      isFavorite = { product -> favorites.isFavorite(product.id, product.isFavorite) },
      isFavoritePending = { product -> favorites.isPending(product.id) },
      onToggleFavorite = onToggleFavorite,
      // The grid has no direct-add path any more: cards sell through the sheet,
      // and the selector is only offered when a cart exists behind it.
      onSelectQuantity = if (onQuickAddToCart != null) onSelectQuantity else null,
      quickAddPackId = quickAddPackId,
      header = {
        item(span = { GridItemSpan(maxLineSpan) }) { controls() }
      },
      footer = {
        // The item ALWAYS exists: it is the sentinel that asks for the next
        // batch when the shopper reaches it, and hiding it would stop the list
        // from ever continuing. It draws nothing until it has something to say
        // (a continuation in flight, a continuation that failed, or the end of
        // the list), so there is no blank strip under the last row either.
        item(span = { GridItemSpan(maxLineSpan) }) {
          ContinuationFooter(state = state, onLoadMore = onLoadMore, onRetry = onRetry)
        }
      },
    )
  }
}

/**
 * Compact product filters: a real category rail, the active brand (when any),
 * and server-backed sort and stock controls. Brand discovery itself lives in
 * the dedicated Brands pane; the removable chip here only clears its filter.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CatalogScopeBar(
  state: CatalogUiState,
  onSelectCategory: (String?) -> Unit,
  onClearBrand: () -> Unit,
  onSelectSort: (CatalogSort) -> Unit,
  onToggleInStock: () -> Unit,
  onOpenFilters: () -> Unit = {},
) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .padding(
        start = MaharaniDimens.pageGutter,
        end = MaharaniDimens.pageGutter,
        top = MaharaniDimens.spaceSm,
      ),
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs),
  ) {
    Text(
      text = "Categories",
      style = MaterialTheme.typography.labelSmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      fontWeight = FontWeight.SemiBold,
    )
    LazyRow(
      modifier = Modifier
        .fillMaxWidth()
        .testTag(CatalogScreenTags.CATEGORY_CHIPS),
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      item(key = "all-categories") {
        FilterChip(
          selected = state.query.categoryId == null,
          onClick = { onSelectCategory(null) },
          label = { Text("All") },
          modifier = Modifier.testTag(CatalogScreenTags.ALL_CHIP),
          colors = catalogChipColors(),
        )
      }

      // Taxonomy items are the real categories already loaded for the directory
      // pane; this rail adds no request and every tap changes the server query.
      items(state.categories, key = { "category-${it.id}" }) { category ->
        val selected = state.query.categoryId == category.id
        FilterChip(
          selected = selected,
          onClick = { onSelectCategory(if (selected) null else category.id) },
          label = { Text(category.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
          trailingIcon = if (selected) {
            { CloseGlyph(modifier = Modifier.size(16.dp)) }
          } else {
            null
          },
          modifier = Modifier.testTag(CatalogScreenTags.CATEGORY_CHIP),
          colors = catalogChipColors(),
        )
      }

      // When a brand is active, keep its real name visible on this same scope
      // rail. All brand browsing and selection lives in the dedicated Brands
      // pane, while this chip only removes the applied server filter.
      val brandLabel = state.brandLabel ?: state.selectedBrand?.name
      if (state.query.brandId != null && brandLabel != null) {
        item(key = "brand-${state.query.brandId}") {
          FilterChip(
            selected = true,
            onClick = onClearBrand,
            label = { Text(brandLabel, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            trailingIcon = { CloseGlyph(modifier = Modifier.size(16.dp)) },
            modifier = Modifier.testTag(CatalogScreenTags.BRAND_CHIP),
            colors = catalogChipColors(),
          )
        }
      }
    }

    // Sort, stock and the filter sheet are all backed by real mobile-catalog
    // query parameters, resolved by the SERVER against this retailer's own rate
    // (`lib/mobile/catalog.ts`). Nothing here filters a page on the device.
    // Wrapping rather than weighted or scrolling: at 360dp the three controls do
    // not fit, and the weighted version answered that by truncating the sort label
    // to "Recom…", while a scrolling row clipped the last chip at the screen edge.
    // A flow puts "In stock" on its own line and leaves every label whole.
    FlowRow(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
      verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs),
    ) {
      SortMenu(
        current = state.query.sort,
        onSelect = onSelectSort,
      )
      CatalogFilterButton(
        activeCount = CatalogFilterDraft.from(state.query).activeCount,
        onClick = onOpenFilters,
      )
      FilterChip(
        selected = state.query.inStockOnly,
        onClick = onToggleInStock,
        label = { Text("In stock") },
        modifier = Modifier.testTag(CatalogScreenTags.IN_STOCK_CHIP),
        colors = catalogChipColors(),
      )
    }

    // The applied derived filters, named. A short result set with no visible
    // reason reads as a broken catalogue, so every bound the server is filtering
    // on is restated here as a chip — and the row only exists when one is set.
    AppliedFilterChips(state = state, onOpenFilters = onOpenFilters)
  }
}

@Composable
private fun CatalogScopeIdentity(
  label: String,
  name: String,
  imageUrl: String?,
  productCount: Int?,
) {
  Surface(
    shape = RoundedCornerShape(MaharaniDimens.radiusTile),
    color = MaterialTheme.colorScheme.surface,
    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    modifier = Modifier
      .fillMaxWidth()
      .padding(horizontal = MaharaniDimens.pageGutter)
      .testTag(CatalogScreenTags.SCOPE_IDENTITY),
  ) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(MaharaniDimens.spaceSm),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
    ) {
      ProductImage(
        url = imageUrl,
        fallbackLabel = name,
        modifier = Modifier.size(44.dp),
        brandedMonogram = true,
      )
      Column(modifier = Modifier.weight(1f)) {
        Text(
          text = label.uppercase(),
          style = MaterialTheme.typography.labelSmall,
          color = MaterialTheme.colorScheme.primary,
          fontWeight = FontWeight.SemiBold,
        )
        Text(
          text = name,
          style = MaterialTheme.typography.titleSmall,
          color = MaterialTheme.colorScheme.onSurface,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
        productCount?.let { count ->
          Text(
            text = if (count == 1) "1 product" else "$count products",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
          )
        }
      }
    }
  }
}

@Composable
private fun CatalogNoProductsState(
  scopeName: String?,
  onClearFilters: () -> Unit,
  onBrowseCategories: () -> Unit,
  onBrowseBrands: () -> Unit,
  modifier: Modifier = Modifier,
) {
  Column(
    modifier = modifier
      .fillMaxWidth()
      .padding(MaharaniDimens.pageGutter),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
  ) {
    Text(
      text = scopeName?.let { "No products match $it" } ?: "No products found",
      style = MaterialTheme.typography.titleMedium,
      fontWeight = FontWeight.SemiBold,
      color = MaterialTheme.colorScheme.onSurface,
    )
    Text(
      text = "Try a different search, clear filters, or browse the real categories and brands.",
      style = MaterialTheme.typography.bodySmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      textAlign = androidx.compose.ui.text.style.TextAlign.Center,
    )
    Button(
      onClick = onClearFilters,
      modifier = Modifier
        .fillMaxWidth()
        .heightIn(min = MaharaniDimens.touchTarget)
        .testTag(CatalogScreenTags.EMPTY_CLEAR_FILTERS),
    ) {
      Text("Clear filters")
    }
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
    ) {
      TextButton(
        onClick = onBrowseCategories,
        modifier = Modifier
          .weight(1f)
          .heightIn(min = MaharaniDimens.touchTarget),
      ) { Text("Browse Categories", maxLines = 1, overflow = TextOverflow.Ellipsis) }
      TextButton(
        onClick = onBrowseBrands,
        modifier = Modifier
          .weight(1f)
          .heightIn(min = MaharaniDimens.touchTarget),
      ) { Text("Browse Brands", maxLines = 1, overflow = TextOverflow.Ellipsis) }
    }
  }
}

@Composable
private fun CatalogProductsErrorState(
  message: String,
  offline: Boolean,
  retryable: Boolean,
  onRetry: () -> Unit,
  modifier: Modifier = Modifier,
) {
  Column(
    modifier = modifier
      .fillMaxWidth()
      .padding(MaharaniDimens.pageGutter),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
  ) {
    Text(
      text = "Couldn't load products",
      style = MaterialTheme.typography.titleMedium,
      fontWeight = FontWeight.SemiBold,
      color = MaterialTheme.colorScheme.onSurface,
    )
    Text(
      text = if (offline) {
        "Check your connection and try again."
      } else {
        message
      },
      style = MaterialTheme.typography.bodySmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      textAlign = androidx.compose.ui.text.style.TextAlign.Center,
    )
    if (retryable) {
      Button(
        onClick = onRetry,
        modifier = Modifier
          .fillMaxWidth()
          .heightIn(min = MaharaniDimens.touchTarget)
          .testTag(CatalogScreenTags.RETRY_PRODUCTS),
      ) { Text("Retry") }
    }
  }
}

/** One chip treatment for the whole screen: violet selected, neutral track. */
@Composable
private fun catalogChipColors() = FilterChipDefaults.filterChipColors(
  containerColor = MaterialTheme.colorScheme.surface,
  labelColor = MaterialTheme.colorScheme.onSurfaceVariant,
  iconColor = MaterialTheme.colorScheme.onSurfaceVariant,
  selectedContainerColor = MaterialTheme.colorScheme.primary,
  selectedLabelColor = MaterialTheme.colorScheme.onPrimary,
  selectedLeadingIconColor = MaterialTheme.colorScheme.onPrimary,
  selectedTrailingIconColor = MaterialTheme.colorScheme.onPrimary,
)

/**
 * The Categories and Brands panes: one directory, two taxonomies.
 *
 * They share this implementation deliberately — the same grid, the same
 * loading/error/empty/no-match states, the same selection rule — so the two
 * panes cannot drift apart in behaviour, and the applied filter is always
 * visible on the pane the shopper is standing on.
 */
@Composable
private fun CatalogDirectoryPane(
  state: CatalogUiState,
  tab: CatalogTab,
  onDirectoryFilterChange: (String) -> Unit,
  onRetryDirectories: () -> Unit,
  onSelectCategory: (String?) -> Unit,
  onSelectBrand: (String?, String?) -> Unit,
  onClearBrand: () -> Unit,
) {
  val showingCategories = tab == CatalogTab.CATEGORIES
  val categories = state.visibleCategories
  val brands = state.visibleBrands
  val publishedCount = if (showingCategories) state.categories.size else state.brands.size

  // Each pane reads its OWN half of the taxonomy read: one endpoint's failure
  // never puts an error on the pane the other endpoint loaded.
  val paneLoading = if (showingCategories) state.categoriesLoading else state.brandsLoading
  val paneLoaded = if (showingCategories) state.categoriesLoaded else state.brandsLoaded
  val paneError = if (showingCategories) state.categoriesError else state.brandsError
  val paneOffline = if (showingCategories) state.categoriesOffline else state.brandsOffline
  val paneEmpty = if (showingCategories) state.categoriesEmpty else state.brandsEmpty
  val paneNoMatch = if (showingCategories) state.categoriesNoMatch else state.brandsNoMatch

  when {
    paneLoading && !paneLoaded -> Box(
      modifier = Modifier
        .fillMaxSize()
        .padding(MaharaniDimens.pageGutter),
    ) { ProductGridSkeleton(columns = 2, rows = 3) }

    paneError != null && !paneEmpty -> if (paneOffline) {
      OfflineState(onRetry = onRetryDirectories)
    } else {
      ErrorState(
        message = paneError,
        retryable = true,
        onRetry = onRetryDirectories,
      )
    }

    paneEmpty -> EmptyState(
      title = if (showingCategories) "No categories yet" else "No brands yet",
      message = "The shop's taxonomy has not been published yet. Try again shortly.",
      actionLabel = "Try again",
      onAction = onRetryDirectories,
    )

    paneNoMatch -> EmptyState(
      title = "No match",
      message = "Nothing here is called \u201C${state.directoryFilter.trim()}\u201D. " +
        "Clear the filter to see everything the shop publishes.",
      actionLabel = "Clear filter",
      onAction = { onDirectoryFilterChange("") },
    )

    else -> LazyVerticalGrid(
      columns = GridCells.Adaptive(minSize = 158.dp),
      modifier = Modifier
        .fillMaxSize()
        .testTag(CatalogScreenTags.DIRECTORY_GRID),
      contentPadding = PaddingValues(
        start = MaharaniDimens.pageGutter,
        end = MaharaniDimens.pageGutter,
        top = MaharaniDimens.spaceSm,
        bottom = MaharaniDimens.spaceLg,
      ),
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.cardGap),
      verticalArrangement = Arrangement.spacedBy(MaharaniDimens.cardGap),
    ) {
      item(span = { GridItemSpan(maxLineSpan) }) {
        Column(
          verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXxs),
          modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = MaharaniDimens.spaceXxs)
            .testTag(CatalogScreenTags.DIRECTORY_SCOPE),
        ) {
          DirectoryScopeLabel(
            // "1 brands published" is the kind of plural that makes a shop look
            // machine-built, and a directory can legitimately open with one brand.
            text = if (showingCategories) {
              "$publishedCount ${if (publishedCount == 1) "category" else "categories"} published"
            } else {
              "$publishedCount ${if (publishedCount == 1) "brand" else "brands"} published"
            },
          )
          DirectoryScopeLabel(
            text = "Tap a ${if (showingCategories) "category" else "brand"} to filter the catalogue.",
          )
        }
      }

      item {
        // "All" clears the scope THIS pane controls — the other pane's filter is
        // left alone, because a shopper who came to Brands to choose a brand
        // should not lose the category they were browsing.
        val allSelected = if (showingCategories) {
          state.query.categoryId == null
        } else {
          state.query.brandId == null
        }
        val catalogueIsUnfiltered = state.query.search.isBlank() &&
          state.query.categoryId == null &&
          state.query.brandId == null &&
          !state.query.inStockOnly &&
          !state.query.favoritesOnly &&
          state.query.sort == CatalogSort.RECOMMENDED
        DirectoryAllCard(
          selected = allSelected,
          onClick = {
            if (showingCategories) onSelectCategory(null) else onClearBrand()
          },
          title = if (showingCategories) "All categories" else "All brands",
          // Only the true unfiltered catalogue count is safe to show here.
          totalCount = state.resultCount.takeIf { allSelected && catalogueIsUnfiltered },
        )
      }

      if (showingCategories) {
        items(categories, key = { it.id }) { category ->
          CategoryCard(
            category = category,
            selected = state.query.categoryId == category.id,
            onClick = { onSelectCategory(category.id) },
          )
        }
      } else {
        items(brands, key = { it.id }) { brand ->
          BrandCard(
            brand = brand,
            selected = state.query.brandId == brand.id,
            onClick = { onSelectBrand(brand.id, brand.name) },
          )
        }
      }
    }
  }
}

@Composable
private fun SortMenu(
  current: CatalogSort,
  onSelect: (CatalogSort) -> Unit,
  modifier: Modifier = Modifier,
) {
  var expanded by remember { mutableStateOf(false) }

  Box(modifier = modifier) {
    Surface(
      onClick = { expanded = true },
      shape = RoundedCornerShape(MaharaniDimens.radiusPill),
      color = MaterialTheme.colorScheme.surface,
      border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
      modifier = Modifier
        .heightIn(min = MaharaniDimens.touchTarget)
        .testTag(CatalogScreenTags.SORT_BUTTON),
    ) {
      Row(
        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        SortGlyph(
          modifier = Modifier.size(16.dp),
          tint = MaterialTheme.colorScheme.primary,
        )
        Text(
          text = current.label,
          style = MaterialTheme.typography.labelLarge,
          color = MaterialTheme.colorScheme.onSurface,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
        // The stock glyph set has no downward chevron; the right chevron rotated
        // a quarter turn is the same mark, so the control reads as a menu
        // without adding an icon to the APK.
        ChevronRightGlyph(
          modifier = Modifier
            .size(14.dp)
            .rotate(90f),
          tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
    DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
      CatalogSort.entries.forEach { sort ->
        DropdownMenuItem(
          text = { Text(sort.label) },
          onClick = {
            expanded = false
            onSelect(sort)
          },
        )
      }
    }
  }
}

/**
 * "N products", plus the two honest disclosures the catalogue service makes:
 * a capped working set, and the active filter scope.
 */
@Composable
private fun ResultSummary(
  state: CatalogUiState,
  onClearFilters: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val scope = listOfNotNull(state.selectedCategoryName, state.brandLabel ?: state.selectedBrand?.name)
    .joinToString(" · ")
  val filtersActive = state.query.search.isNotBlank() ||
    state.query.categoryId != null ||
    state.query.brandId != null ||
    state.query.inStockOnly ||
    state.query.sort != CatalogSort.RECOMMENDED

  Row(
    modifier = modifier.fillMaxWidth(),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.SpaceBetween,
  ) {
    Column(modifier = Modifier.weight(1f)) {
      // The header is a STATE report, not a spinner. "Loading products…" used to
      // be the fallback whenever the count was absent — which is also true after
      // a FAILED load and on the second and later batches, so a list that had
      // stopped loading (or had never started) still said it was loading.
      val count = state.resultCount
      val loading = state.loading || state.loadingMore
      Text(
        text = when {
          loading -> "Loading products…"
          state.errorMessage != null -> "Products unavailable"
          count == null -> "Products"
          count == 1 -> "1 product"
          else -> "$count products"
        },
        style = MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onBackground,
        modifier = Modifier.testTag(CatalogScreenTags.RESULT_COUNT),
      )
      if (state.resultCapped) {
        // The service caps a derived-price or in-stock working set. Saying so is
        // the difference between "240 products" and "up to 240 shown".
        Text(
          text = "Showing the first matches only — narrow the filters to see more.",
          style = MaterialTheme.typography.labelSmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      if (scope.isNotEmpty()) {
        // The scope is repeated OUTSIDE the chip row as well: a long "All"…
        // chip row scrolls, and a filter that scrolls out of sight reads as no
        // filter at all.
        Text(
          text = "Showing $scope",
          style = MaterialTheme.typography.labelSmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
      }
    }

    if (filtersActive) {
      TextButton(
        onClick = onClearFilters,
        modifier = Modifier.testTag(CatalogScreenTags.CLEAR_FILTERS),
      ) { Text("Clear") }
    }
  }
}

@Composable
private fun ContinuationFooter(
  state: CatalogUiState,
  onLoadMore: () -> Unit,
  onRetry: () -> Unit,
  modifier: Modifier = Modifier,
) {
  // Auto-continue as soon as the footer is visible, but NEVER while a
  // continuation is failing: retrying a failing cursor automatically would turn
  // one dead endpoint into an endless request loop. After a failure the shopper
  // gets the explicit retry below.
  if (state.hasMore && state.errorMessage == null) {
    LaunchedEffect(state.nextCursor) { onLoadMore() }
  }

  // Nothing to draw while the next batch is on its way for the first time: the
  // sentinel above has already asked for it.
  val visible = state.loadingMore || state.errorMessage != null || !state.hasMore
  if (!visible) return

  Surface(
    color = MaterialTheme.colorScheme.background,
    shape = RoundedCornerShape(0.dp),
    modifier = modifier
      .fillMaxWidth()
      .heightIn(min = 72.dp),
  ) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(vertical = MaharaniDimens.spaceLg),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.Center,
    ) {
      when {
        state.loadingMore -> {
          CircularProgressIndicator(
            modifier = Modifier
              .padding(end = MaharaniDimens.spaceSm)
              .size(18.dp),
            strokeWidth = 2.dp,
          )
          Text(
            text = "Loading more products…",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.testTag(CatalogScreenTags.LOADING_MORE),
          )
        }

        // A continuation that failed retries the CONTINUATION (the same
        // cursor), not the whole list: the rows already read stay on screen and
        // the shopper keeps their place. The full-list retry is the error
        // surface shown when there is nothing on screen yet.
        state.errorMessage != null -> TextButton(
          onClick = { if (state.hasMore && state.nextCursor != null) onLoadMore() else onRetry() },
          modifier = Modifier.testTag(CatalogScreenTags.LOADING_MORE),
        ) {
          Text(if (state.offline) "Back online? Load more" else "Try loading more again")
        }

        // Reached only when the server said there is no next batch (or repeated
        // its cursor). An explicit end beats an endless spinner.
        else -> Text(

          text = "You have seen every product in this list.",
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.testTag(CatalogScreenTags.END_OF_LIST),
        )
      }
    }
  }
}

/**
 * The derived filters the server is currently applying, restated as chips.
 *
 * WHY THIS EXISTS
 * A price band, a discount floor or an MOQ ceiling changes what the list shows
 * without changing anything visible on it — the shopper who set "₹200 – ₹500"
 * yesterday and opens the catalogue today sees a short list and no reason. So
 * every bound that is actually being sent is named here, in the words the sheet
 * used, and the row is drawn only when at least one is set.
 *
 * Tapping any chip reopens the sheet on the applied values. Nothing here is
 * editable in place: the filters belong to one query and are applied together, so
 * a chip that silently re-read the list on its own would fire one request per
 * tap — the burst `applyInitialRequest` exists to prevent.
 */
@Composable
private fun AppliedFilterChips(
  state: CatalogUiState,
  onOpenFilters: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val query = state.query
  val labels = buildList {
    val min = query.minPriceRupees
    val max = query.maxPriceRupees
    when {
      min != null && max != null -> add("\u20B9$min \u2013 \u20B9$max")
      min != null -> add("From \u20B9$min")
      max != null -> add("Up to \u20B9$max")
    }
    query.minDiscountPercent?.let { add("$it%+ off MRP") }
    query.maxMoq?.let { add("MOQ \u2264 $it pcs") }
    if (query.offersOnly) add("Offers")
    if (query.newOnly) add("New arrivals")
  }
  if (labels.isEmpty()) return

  LazyRow(
    modifier = modifier
      .fillMaxWidth()
      .testTag(CatalogScreenTags.APPLIED_FILTERS),
    horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    items(labels.size, key = { index -> "applied-filter-$index-${labels[index]}" }) { index ->
      FilterChip(
        selected = true,
        onClick = onOpenFilters,
        label = { Text(labels[index], maxLines = 1, overflow = TextOverflow.Ellipsis) },
        modifier = Modifier.testTag(CatalogScreenTags.APPLIED_FILTER_CHIP),
        colors = catalogChipColors(),
      )
    }
  }
}
