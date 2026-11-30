package com.maharanitraders.feature.catalog.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.maharanitraders.core.designsystem.MoneyFormat
import com.maharanitraders.core.designsystem.components.EmptyState
import com.maharanitraders.core.designsystem.components.ErrorState
import com.maharanitraders.core.designsystem.components.FactChip
import com.maharanitraders.core.designsystem.components.FavoriteButton
import com.maharanitraders.core.designsystem.components.LoadingState
import com.maharanitraders.core.designsystem.components.OfflineState
import com.maharanitraders.core.designsystem.components.PagerDots
import com.maharanitraders.core.designsystem.components.PriceBlock
import com.maharanitraders.core.designsystem.components.PriceEmphasis
import com.maharanitraders.core.designsystem.components.QuantityLadder
import com.maharanitraders.core.designsystem.components.SectionHeader
import com.maharanitraders.core.designsystem.components.StockBadge
import com.maharanitraders.core.designsystem.theme.MaharaniDimens
import com.maharanitraders.core.designsystem.theme.MaharaniThemeTokens
import com.maharanitraders.core.model.CatalogPack
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.PackAvailability
import com.maharanitraders.core.model.ProductDetail
import com.maharanitraders.core.model.ProductPackDetail
import com.maharanitraders.feature.catalog.ProductDetailUiState
import com.maharanitraders.feature.catalog.ProductDetailViewModel
import com.maharanitraders.feature.catalog.ui.components.ProductImage
import com.maharanitraders.feature.catalog.ui.components.QuantitySelectorSheet

/** Test tags for the product detail surface. */
object ProductDetailTags {
  const val GALLERY = "product_gallery"
  const val TITLE = "product_title"
  const val PACK_SELECTOR = "product_pack_selector"
  const val PRICE = "product_price"
  const val LINE_TOTAL = "product_line_total"
  const val MOQ = "product_moq"
  const val CASE_SIZE = "product_case_size"
  const val TIER_TABLE = "product_tier_table"
  const val AVAILABILITY = "product_availability"
  const val ADD_TO_CART = "product_add_to_cart"
  const val BUY_NOW = "product_buy_now"
  const val NOT_FOUND = "product_not_found"
  const val FAVORITE_TOGGLE = "product_favorite_toggle"

  /** The discovery rails that sit directly under the gallery. */
  const val DISCOVERY = "product_discovery"
  const val DISCOVERY_LOADING = "product_discovery_loading"
  const val DISCOVERY_ERROR = "product_discovery_error"
  const val SIMILAR = "product_discovery_similar"
  const val FROM_BRAND = "product_discovery_brand"
  const val YOU_MAY_LIKE = "product_discovery_may_like"
  const val RECENTLY_VIEWED = "product_discovery_recent"
  /** The block that starts the purchase information, below the rails. */
  const val DETAILS = "product_details_block"
}

/**
 * The product detail screen.
 *
 * This screen shows money, and none of it is computed here: the per-piece rate,
 * the GST-inclusive line total at the MOQ, the case price and the slab table all
 * arrive from the same pricing engine checkout uses, so what the shopper reads
 * is what an order would be charged.
 *
 * The add action sends only the server-selected pack id and MOQ piece intent;
 * it never sends a price. The authenticated backend revalidates quantity and
 * persists the shared cart, and checkout obtains a fresh authoritative quote.
 */
@Composable
fun ProductDetailScreen(
  onBack: () -> Unit,
  onAddToCart: (packId: String, quantity: Int) -> Unit,
  canAddToCart: Boolean,
  modifier: Modifier = Modifier,
  viewModel: ProductDetailViewModel = hiltViewModel(),
  addingToCart: Boolean = false,
  cartLoading: Boolean = false,
  cartMessage: String? = null,
  cartError: String? = null,
  cartNeedsRefresh: Boolean = false,
  onRefreshCart: () -> Unit = {},
  onBuyNow: ((packId: String, quantity: Int) -> Unit)? = null,
  /** Open a product from a discovery rail (see [ProductDetailContent]). */
  onOpenProduct: (String) -> Unit = {},
  /** Open the catalogue filtered to an aisle or a brand; null hides "View all". */
  onViewCategory: ((categoryId: String) -> Unit)? = null,
  onViewBrand: ((brandId: String) -> Unit)? = null,
) {
  val state by viewModel.state.collectAsStateWithLifecycle()
  val favorites by viewModel.favoriteState.collectAsStateWithLifecycle()
  val snackbarHostState = remember { SnackbarHostState() }
  val productId = state.detail?.id

  // A favourite that did not save is reported, never swallowed.
  LaunchedEffect(state.actionMessage) {
    val message = state.actionMessage
    if (message != null) {
      snackbarHostState.showSnackbar(message)
      viewModel.consumeActionMessage()
    }
  }

  Scaffold(
    snackbarHost = { SnackbarHost(snackbarHostState) },
    modifier = modifier,
  ) { padding ->
    ProductDetailContent(
      state = state,
      onRetry = viewModel::load,
      onSelectPack = viewModel::selectPack,
      onBack = onBack,
      onAddToCart = onAddToCart,
      canAddToCart = canAddToCart,
      addingToCart = addingToCart,
      cartLoading = cartLoading,
      cartMessage = cartMessage,
      cartError = cartError,
      cartNeedsRefresh = cartNeedsRefresh,
      onRefreshCart = onRefreshCart,
      onBuyNow = onBuyNow,
      // Favourite state comes from the shared store, keyed on the PRODUCT id
      // the server returned — never on the route argument, which may be a pack.
      isFavorite = productId?.let { id ->
        favorites.isFavorite(id, state.detail?.isFavorite == true)
      } ?: false,
      favoritePending = productId?.let(favorites::isPending) == true,
      onToggleFavorite = viewModel::toggleFavorite,
      onOpenProduct = onOpenProduct,
      onViewCategory = onViewCategory,
      onViewBrand = onViewBrand,
      modifier = Modifier.padding(padding),
    )
  }
}

@Composable
fun ProductDetailContent(
  state: ProductDetailUiState,
  onRetry: () -> Unit,
  onSelectPack: (String) -> Unit,
  onBack: () -> Unit,
  onAddToCart: (packId: String, quantity: Int) -> Unit,
  canAddToCart: Boolean,
  modifier: Modifier = Modifier,
  addingToCart: Boolean = false,
  cartLoading: Boolean = false,
  cartMessage: String? = null,
  cartError: String? = null,
  cartNeedsRefresh: Boolean = false,
  onRefreshCart: () -> Unit = {},
  onBuyNow: ((packId: String, quantity: Int) -> Unit)? = null,
  isFavorite: Boolean = false,
  favoritePending: Boolean = false,
  /** Null hides the favourite control (for surfaces that cannot save). */
  onToggleFavorite: (() -> Unit)? = null,
  /**
   * Open another product from a discovery rail. The shell pushes a NEW detail
   * destination, so the recommendation gets its own ViewModel and back returns
   * to this product — the two never share pack, quantity or price state.
   */
  onOpenProduct: (String) -> Unit = {},
  /**
   * "View all" for the rails, in catalogue terms: the aisle and the brand.
   *
   * These are ids, not callbacks, because the rails know WHICH category and brand
   * they are showing and the shell knows how to open the catalogue filtered by
   * them. Passing the id keeps the screen free of navigation and means the "View
   * all" list is the same server query the rail was drawn from — the full list
   * cannot drift from the rail. Null hides the action.
   */
  onViewCategory: ((categoryId: String) -> Unit)? = null,
  onViewBrand: ((brandId: String) -> Unit)? = null,
) {
  when {
    state.loading && state.detail == null -> LoadingState(message = "Loading product…")

    state.notFound -> EmptyState(
      title = "Product not available",
      message = state.errorMessage ?: "This product is no longer available in the catalogue.",
      actionLabel = "Back to catalogue",
      onAction = onBack,
      modifier = modifier.testTag(ProductDetailTags.NOT_FOUND),
    )

    state.detail == null && state.errorMessage != null -> if (state.offline) {
      OfflineState(onRetry = onRetry)
    } else {
      ErrorState(message = state.errorMessage.orEmpty(), retryable = state.retryable, onRetry = onRetry)
    }

    state.detail == null -> LoadingState(message = "Loading product…")

    else -> {
      val detail = state.detail
      if (detail != null) {
        // The purchase action no longer sends the MOQ on the shopper's behalf.
        // It opens the SAME sheet the catalogue cards use, on the pack the bar is
        // currently showing, so a product detail can order 12 pieces in two taps
        // instead of eleven.
        var quantityRequest by remember { mutableStateOf<QuantityRequest?>(null) }
        Column(modifier = modifier.fillMaxSize()) {
          Column(
            modifier = Modifier
              .weight(1f)
              .verticalScroll(rememberScrollState()),
          ) {
            Box(modifier = Modifier.fillMaxWidth()) {
              ProductGallery(images = state.gallery, productName = detail.name)

              if (onToggleFavorite != null) {
                FavoriteButton(
                  isFavorite = isFavorite,
                  pending = favoritePending,
                  onToggle = onToggleFavorite,
                  modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(MaharaniDimens.spaceMd)
                    .testTag(ProductDetailTags.FAVORITE_TOGGLE),
                )
              }
            }

            // ORDER MATTERS, and it is the point of this screen: the discovery
            // rails sit directly under the gallery, before the title, price,
            // slab ladder and specifications. Everything below this line is the
            // purchase information; the sticky bar stays pinned throughout.
            ProductDiscoveryRails(
              discovery = state.discovery,
              onOpenProduct = onOpenProduct,
              onViewSimilar = detail.categoryId?.let { id ->
                onViewCategory?.let { open -> { open(id) } }
              },
              onViewBrand = detail.brandId?.let { id ->
                onViewBrand?.let { open -> { open(id) } }
              },
              // No "View all" here on purpose: this rail is the aisle in the
              // server's DISCOUNT order and the catalogue request cannot carry
              // that ordering, so the action would open a list that is not the
              // rail continued.
              onViewYouMayLike = null,
              modifier = Modifier.padding(bottom = MaharaniDimens.spaceLg),
            )

            Column(
              modifier = Modifier
                .padding(MaharaniDimens.pageGutter)
                .testTag(ProductDetailTags.DETAILS),
              verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceMd),
            ) {
              if (state.errorMessage != null) {
                InlineRetryNote(message = state.errorMessage.orEmpty(), onRetry = onRetry)
              }

              ProductTitleBlock(detail = detail)

              state.selectedPack?.let { pack ->
                PackPricingPanel(pack = pack)
              }

              if (detail.packs.isNotEmpty()) {
                PackSelector(
                  packs = detail.packs,
                  selectedPackId = state.selectedPack?.packId,
                  onSelect = onSelectPack,
                )
              } else {
                Text(
                  text = "No pack is currently available for this product.",
                  style = MaterialTheme.typography.bodyMedium,
                  color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
              }

              state.selectedPack?.let { pack ->
                // The server's own selling slabs, with the half-open range
                // printed as the last quantity it covers (see `quantityLadder`).
                if (pack.tiers.size > 1) {
                  QuantityLadder(
                    tiers = pack.tiers,
                    modifier = Modifier.testTag(ProductDetailTags.TIER_TABLE),
                  )
                }
              }

              HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

              ProductFacts(detail = detail)

              OrderingNote(
                canAddToCart = canAddToCart,
                minimumPieces = state.selectedPack?.moq,
              )
              cartMessage?.let {
                Text(it, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodySmall)
              }
              cartError?.let {
                Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
              }
            }
          }

          state.selectedPack?.let { pack ->
            DetailBottomBar(
              pack = pack,
              canAddToCart = canAddToCart,
              addingToCart = addingToCart,
              cartLoading = cartLoading,
              cartNeedsRefresh = cartNeedsRefresh,
              onRefreshCart = onRefreshCart,
              onAddToCart = { quantityRequest = QuantityRequest(pack, buyNow = false) },
              onBuyNow = onBuyNow?.let { { quantityRequest = QuantityRequest(pack, buyNow = true) } },
            )
          }
        }

        quantityRequest?.let { request ->
          QuantitySelectorSheet(
            product = detail.asSelectorProduct(request.pack),
            onDismiss = { quantityRequest = null },
            onConfirm = { packId, quantity ->
              // The exact quantity the shopper confirmed — never the MOQ, never a
              // default. The cart endpoint revalidates stock and price.
              if (request.buyNow) {
                onBuyNow?.invoke(packId, quantity)
              } else {
                onAddToCart(packId, quantity)
              }
            },
          )
        }
      }
    }
  }
}

/**
 * Which purchase action opened the sheet, and for which pack.
 *
 * "Buy now" and "Add to cart" differ only in what happens AFTER the quantity is
 * confirmed, so they share one request rather than two pieces of state that could
 * disagree about which pack is being bought.
 */
private data class QuantityRequest(val pack: ProductPackDetail, val buyNow: Boolean)

/**
 * The pack on screen, expressed as the catalogue card the shared sheet prices.
 *
 * This is an adapter, not a second pricing path: every money field is copied
 * straight from the server's pack detail (unit rate, MRP, tiers, case price,
 * availability, MOQ), so the sheet asks exactly the questions it asks on a
 * catalogue card — including packs whose MOQ or case multiple is not the usual
 * one. Nothing is derived here that the server did not send.
 */
private fun ProductDetail.asSelectorProduct(pack: ProductPackDetail): CatalogProduct = CatalogProduct(
  id = id,
  name = name,
  brandName = brandName,
  imageUrl = pack.images.firstOrNull() ?: images.firstOrNull(),
  isNewLaunch = isNewLaunch,
  categoryId = categoryId,
  brandId = brandId,
  hasOffer = hasOffer,
  isFavorite = isFavorite,
  pack = CatalogPack(
    packId = pack.packId,
    packName = pack.packName,
    unitsPerCase = pack.unitsPerCase,
    moq = pack.moq,
    unitPricePaise = pack.unitPricePaise,
    mrpPaise = pack.mrpPaise,
    derivedCasePricePaise = pack.derivedCasePricePaise,
    tiers = pack.tiers,
    availability = pack.availability,
  ),
)

@Composable
private fun ProductGallery(
  images: List<String>,
  productName: String,
  modifier: Modifier = Modifier,
) {
  Surface(
    color = MaterialTheme.colorScheme.surface,
    modifier = modifier.fillMaxWidth(),
  ) {
    Box(modifier = Modifier.fillMaxWidth().testTag(ProductDetailTags.GALLERY)) {
      if (images.isEmpty()) {
        ProductImage(
          url = null,
          fallbackLabel = productName,
          modifier = Modifier
            .fillMaxWidth()
            .height(MaharaniDimens.heroImageHeight),
        )
      } else {
        val pagerState = rememberPagerState(pageCount = { images.size })
        HorizontalPager(
          state = pagerState,
          modifier = Modifier.fillMaxWidth(),
        ) { page ->
          ProductImage(
            url = images[page],
            fallbackLabel = productName,
            contentScale = ContentScale.Fit,
            modifier = Modifier
              .fillMaxWidth()
              .height(MaharaniDimens.heroImageHeight),
          )
        }

        Surface(
          color = MaterialTheme.colorScheme.scrim,
          contentColor = MaterialTheme.colorScheme.onPrimary,
          shape = RoundedCornerShape(MaharaniDimens.radiusPill),
          modifier = Modifier
            .align(Alignment.TopEnd)
            .padding(MaharaniDimens.spaceMd),
        ) {
          Text(
            text = "${pagerState.currentPage + 1}/${images.size}",
            style = MaterialTheme.typography.labelSmall,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
          )
        }

        PagerDots(
          pageCount = images.size,
          currentPage = pagerState.currentPage,
          modifier = Modifier
            .align(Alignment.BottomCenter)
            .padding(bottom = MaharaniDimens.spaceMd),
        )
      }
    }
  }
}

@Composable
private fun ProductTitleBlock(detail: ProductDetail, modifier: Modifier = Modifier) {
  Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs)) {
    if (detail.isNewLaunch || detail.hasOffer) {
      Row(horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs)) {
        if (detail.isNewLaunch) NewLaunchBadge()
        if (detail.hasOffer) OfferBadge()
      }
    }

    detail.brandName?.let { brand ->
      Text(
        text = brand,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.primary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
    }

    Text(
      text = detail.name,
      style = MaterialTheme.typography.headlineSmall,
      color = MaterialTheme.colorScheme.onBackground,
      modifier = Modifier.testTag(ProductDetailTags.TITLE),
    )

    val scope = listOfNotNull(detail.categoryName, detail.unit.takeIf { it.isNotBlank() })
      .joinToString(" · ")
    if (scope.isNotEmpty()) {
      MetaLabel(text = scope)
    }
  }
}

/** Price, stock, MOQ, case size, GST and the server's line total at the MOQ. */
@Composable
private fun PackPricingPanel(pack: ProductPackDetail, modifier: Modifier = Modifier) {
  val tokens = MaharaniThemeTokens.colors
  Surface(
    color = MaterialTheme.colorScheme.surface,
    shape = RoundedCornerShape(MaharaniDimens.radiusCard),
    shadowElevation = MaharaniDimens.cardElevation,
    modifier = modifier.fillMaxWidth(),
  ) {
    Column(
      modifier = Modifier.padding(MaharaniDimens.spaceLg),
      verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceMd),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        PriceBlock(
          unitPricePaise = pack.unitPricePaise,
          mrpPaise = pack.mrpPaise,
          emphasis = PriceEmphasis.Detail,
          caption = "GST inclusive · ${formatPercent(pack.gstPercent)} GST",
          // The case rate is labelled as a case rate, next to the per-piece
          // rate, so the two figures cannot be mistaken for one another.
          casePricePaise = pack.derivedCasePricePaise,
          unitsPerCase = pack.unitsPerCase,
          modifier = Modifier
            .weight(1f, fill = false)
            .testTag(ProductDetailTags.PRICE),
        )
        StockBadge(
          availability = pack.availability,
          modifier = Modifier.testTag(ProductDetailTags.AVAILABILITY),
        )
      }

      // The line total at the MOQ is server-computed. The app never multiplies
      // a price by a quantity itself.
      pack.lineTotalAtMoqPaise?.let { total ->
        Text(
          text = "Min order total ${MoneyFormat.formatPaise(total)}",
          style = MaterialTheme.typography.titleSmall,
          color = tokens.onActionContainer,
          modifier = Modifier.testTag(ProductDetailTags.LINE_TOTAL),
        )
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
      ) {
        // Weighted: three facts must fit a narrow phone without wrapping the
        // panel or clipping a number mid-digit.
        FactChip(
          text = "Min order ${pack.moq} pcs",
          modifier = Modifier
            .weight(1f, fill = false)
            .testTag(ProductDetailTags.MOQ),
        )
        FactChip(
          text = "${pack.unitsPerCase} pcs/case",
          modifier = Modifier
            .weight(1f, fill = false)
            .testTag(ProductDetailTags.CASE_SIZE),
        )
        pack.derivedCasePricePaise?.let { casePrice ->
          FactChip(
            text = "${MoneyFormat.formatPaiseShort(casePrice)}/case",
            accent = true,
            modifier = Modifier.weight(1f, fill = false),
          )
        }
      }

      pack.message?.let { message ->
        // The pricing engine's own explanation (below MOQ, no price configured).
        // It is shown verbatim rather than paraphrased, so the app cannot soften
        // a refusal into something that reads like an offer.
        Text(
          text = message,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.error,
        )
      }
    }
  }
}

/**
 * Variant selector.
 *
 * Only packs the server returned and priced can be selected; the ViewModel
 * ignores an id it does not recognise, so the screen cannot show a price for a
 * pack that was never quoted.
 */
@Composable
private fun PackSelector(
  packs: List<ProductPackDetail>,
  selectedPackId: String?,
  onSelect: (String) -> Unit,
  modifier: Modifier = Modifier,
) {
  Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm)) {
    SectionHeader(title = "Pack size")
    LazyRow(
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
      modifier = Modifier.testTag(ProductDetailTags.PACK_SELECTOR),
    ) {
      items(packs, key = { it.packId }) { pack ->
        val selected = pack.packId == selectedPackId
        Surface(
          modifier = Modifier
            .clip(RoundedCornerShape(MaharaniDimens.radiusTile))
            .clickable(onClick = { onSelect(pack.packId) }),
          shape = RoundedCornerShape(MaharaniDimens.radiusTile),
          color = if (selected) {
            MaterialTheme.colorScheme.primaryContainer
          } else {
            MaterialTheme.colorScheme.surface
          },
          border = androidx.compose.foundation.BorderStroke(
            width = 1.dp,
            color = if (selected) {
              MaterialTheme.colorScheme.primary
            } else {
              MaterialTheme.colorScheme.outlineVariant
            },
          ),
          shadowElevation = if (selected) 0.dp else MaharaniDimens.cardElevation,
        ) {
          Column(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXxs),
          ) {
            Text(
              text = pack.packName,
              style = MaterialTheme.typography.titleSmall,
              color = if (selected) {
                MaterialTheme.colorScheme.onPrimaryContainer
              } else {
                MaterialTheme.colorScheme.onSurface
              },
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
            Text(
              text = pack.unitPricePaise?.let { "${MoneyFormat.formatPaiseShort(it)}/pc" }
                ?: "Price unavailable",
              style = MaterialTheme.typography.labelSmall,
              color = if (selected) {
                MaterialTheme.colorScheme.onPrimaryContainer
              } else {
                MaterialTheme.colorScheme.onSurfaceVariant
              },
              maxLines = 1,
            )
          }
        }
      }
    }
  }
}

/** Server facts about the product, rendered as label/value rows. */
@Composable
private fun ProductFacts(detail: ProductDetail, modifier: Modifier = Modifier) {
  val facts = buildList {
    detail.hsnCode?.let { add("HSN code" to it) }
    add("Unit" to detail.unit)
    add("GST" to formatPercent(detail.gstPercent))
    add("Lead time" to "${detail.leadTimeDays} day(s)")
    detail.categoryName?.let { add("Category" to it) }
    detail.brandName?.let { add("Brand" to it) }
  }

  Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm)) {
    SectionHeader(title = "Product details")
    facts.forEach { (label, value) ->
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Text(
          text = label,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.widthIn(max = 120.dp),
        )
        Text(
          text = value,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurface,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
        )
      }
    }
  }
}

/** Explains the server-owned ordering rules without advertising checkout to other roles. */
@Composable
private fun OrderingNote(
  canAddToCart: Boolean,
  minimumPieces: Int?,
  modifier: Modifier = Modifier,
) {
  val tokens = MaharaniThemeTokens.colors
  Surface(
    color = tokens.peachSurface,
    contentColor = tokens.onPeachSurface,
    shape = RoundedCornerShape(MaharaniDimens.radiusTile),
    modifier = modifier.fillMaxWidth(),
  ) {
    Text(
      text = if (canAddToCart) {
        if (minimumPieces != null) {
          "Choose the quantity on the next screen — from $minimumPieces pieces up, with the " +
            "wholesale rates this pack publishes. The shared cart and checkout use current " +
            "server pricing; stock, GST, eligibility and MOQ are rechecked before an order is saved."
        } else {
          "Choose the quantity on the next screen, with the wholesale rates this pack publishes. " +
            "The shared cart and checkout use current server pricing; stock, GST, eligibility " +
            "and MOQ are rechecked before an order is saved."
        }
      } else {
        "Current prices and stock are shown for browsing; checkout is subject to server verification."
      },
      style = MaterialTheme.typography.labelMedium,
      modifier = Modifier.padding(MaharaniDimens.spaceMd),
    )
  }
}

/** Sticky server price and MOQ-based add action; no money is sent by this button. */
@Composable
private fun DetailBottomBar(
  pack: ProductPackDetail,
  canAddToCart: Boolean,
  addingToCart: Boolean,
  cartLoading: Boolean,
  cartNeedsRefresh: Boolean,
  onRefreshCart: () -> Unit,
  onAddToCart: () -> Unit,
  onBuyNow: (() -> Unit)? = null,
  modifier: Modifier = Modifier,
) {
  Surface(
    color = MaterialTheme.colorScheme.surface,
    shadowElevation = MaharaniDimens.appBarElevation,
    modifier = modifier.fillMaxWidth(),
  ) {
    Column(
      modifier = Modifier.padding(
        horizontal = MaharaniDimens.pageGutter,
        vertical = MaharaniDimens.spaceMd,
      ),
      verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
    ) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        PriceBlock(
          unitPricePaise = pack.unitPricePaise,
          emphasis = PriceEmphasis.Card,
          caption = "Min order ${pack.moq} pcs · ${pack.packName}",
        )
        StockBadge(availability = pack.availability, compact = true)
      }
      if (cartNeedsRefresh) {
        OutlinedButton(
          onClick = onRefreshCart,
          enabled = !addingToCart && !cartLoading,
          modifier = Modifier.fillMaxWidth(),
        ) { Text("Refresh shared cart") }
      }
      if (canAddToCart) {
        val enabled = !addingToCart && !cartLoading && !cartNeedsRefresh && pack.moq > 0 &&
          pack.unitPricePaise != null && pack.availability == PackAvailability.IN_STOCK
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Button(
            onClick = onAddToCart,
            enabled = enabled,
            modifier = Modifier
              .weight(1f)
              .heightIn(min = MaharaniDimens.touchTarget)
              .testTag(ProductDetailTags.ADD_TO_CART),
          ) {
            if (addingToCart || cartLoading) CircularProgressIndicator(strokeWidth = 2.dp)
            else Text("Add to cart")
          }
          if (onBuyNow != null) {
            OutlinedButton(
              onClick = onBuyNow,
              enabled = enabled,
              modifier = Modifier
                .heightIn(min = MaharaniDimens.touchTarget)
                .testTag(ProductDetailTags.BUY_NOW),
            ) {
              Text("Buy now")
            }
          }
        }
      } else {
        Text(
          "Ordering is unavailable for this account.",
          style = MaterialTheme.typography.labelMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      if (pack.availability != PackAvailability.IN_STOCK) {
        Text(
          text = if (pack.availability == PackAvailability.OUT_OF_STOCK) {
            "This pack is currently out of stock."
          } else {
            "Availability is unconfirmed; refresh before adding to cart."
          },
          style = MaterialTheme.typography.labelSmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
  }
}

@Composable
private fun InlineRetryNote(message: String, onRetry: () -> Unit, modifier: Modifier = Modifier) {
  Surface(
    color = MaterialTheme.colorScheme.errorContainer,
    contentColor = MaterialTheme.colorScheme.onErrorContainer,
    shape = RoundedCornerShape(MaharaniDimens.radiusTile),
    modifier = modifier.fillMaxWidth(),
  ) {
    Row(
      modifier = Modifier.padding(MaharaniDimens.spaceMd),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Text(
        text = message,
        style = MaterialTheme.typography.bodySmall,
        modifier = Modifier.weight(1f),
      )
      TextButton(onClick = onRetry) { Text("Retry") }
    }
  }
}

/** `5.0` → `5%`, `12.5` → `12.5%` — display formatting of a server percentage. */
private fun formatPercent(value: Double): String {
  val rounded = Math.round(value * 100.0) / 100.0
  return if (rounded == Math.floor(rounded)) {
    "${rounded.toInt()}%"
  } else {
    "$rounded%"
  }
}
