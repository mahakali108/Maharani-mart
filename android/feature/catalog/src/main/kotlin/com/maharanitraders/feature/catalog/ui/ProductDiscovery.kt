package com.maharanitraders.feature.catalog.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.maharanitraders.core.designsystem.components.ProductRailSkeleton
import com.maharanitraders.core.designsystem.components.SectionHeader
import com.maharanitraders.core.designsystem.theme.MaharaniDimens
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.feature.catalog.ProductDiscovery
import com.maharanitraders.feature.catalog.RecentlyViewedProduct
import com.maharanitraders.feature.catalog.ui.components.ProductCard
import com.maharanitraders.feature.catalog.ui.components.ProductImage

/**
 * The Flipkart-style discovery rails that sit directly under the product gallery.
 *
 * WHY THEY COME BEFORE THE TITLE BLOCK
 * On a marketplace PDP the shopper has already decided "this is roughly it" by the
 * time they have looked at the photo. The next question is "what else is like
 * this", and the answer has to be reachable without scrolling past a price table,
 * a slab ladder and the specifications. So the rails are drawn between the gallery
 * and everything else, and the sticky purchase bar stays pinned to the bottom the
 * whole time.
 *
 * EVERY CARD IS THE CATALOGUE'S OWN CARD
 * The rails reuse [ProductCard], not a second compact card: that card already
 * renders the server's price, MRP, discount, pack size, MOQ, stock state and
 * offer flag, and it already refuses a quick-add when there is no cart behind it.
 * A bespoke "recommendation card" would be a second pricing surface that could
 * disagree with the catalogue about the same product.
 *
 * Sections with no eligible rows are not drawn at all — never an empty header and
 * never a placeholder product.
 */
@Composable
fun ProductDiscoveryRails(
  discovery: ProductDiscovery,
  onOpenProduct: (String) -> Unit,
  modifier: Modifier = Modifier,
  /** "View all" for a rail; null hides the action. */
  onViewSimilar: (() -> Unit)? = null,
  onViewBrand: (() -> Unit)? = null,
  onViewYouMayLike: (() -> Unit)? = null,
) {
  // Nothing to say, nothing loading and nothing failed: draw nothing at all.
  // A failure is the exception — it is stated once even when it left no rows,
  // because a rail that silently vanished would look like "no related products".
  if (discovery.isEmpty && !discovery.loading && discovery.errorMessage == null) return

  Column(
    modifier = modifier
      .fillMaxWidth()
      .testTag(ProductDetailTags.DISCOVERY),
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceLg),
  ) {
    if (discovery.loading) {
      // One skeleton rail, not four: the four requests are concurrent, so a
      // shopper sees the shape of the answer without four stacked placeholders.
      Column(
        modifier = Modifier
          .fillMaxWidth()
          .padding(horizontal = MaharaniDimens.pageGutter)
          .testTag(ProductDetailTags.DISCOVERY_LOADING),
        verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
      ) {
        Box(
          modifier = Modifier
            .fillMaxWidth(0.42f)
            .height(16.dp)
            .clip(RoundedCornerShape(MaharaniDimens.radiusChip))
            .background(MaterialTheme.colorScheme.surfaceVariant),
        )
        ProductRailSkeleton(count = 3)
      }
    }

    DiscoveryRail(
      title = "Similar products",
      subtitle = "More from this aisle",
      products = discovery.similar,
      onOpenProduct = onOpenProduct,
      onViewAll = onViewSimilar,
      tag = ProductDetailTags.SIMILAR,
    )

    DiscoveryRail(
      title = "More from this brand",
      subtitle = "The rest of the house",
      products = discovery.fromBrand,
      onOpenProduct = onOpenProduct,
      onViewAll = onViewBrand,
      tag = ProductDetailTags.FROM_BRAND,
    )

    DiscoveryRail(
      title = "You may also like",
      subtitle = "Best offers in this aisle",
      products = discovery.youMayLike,
      onOpenProduct = onOpenProduct,
      onViewAll = onViewYouMayLike,
      tag = ProductDetailTags.YOU_MAY_LIKE,
    )

    RecentlyViewedRail(
      products = discovery.recentlyViewed,
      onOpenProduct = onOpenProduct,
    )

    // A rail that failed is stated once, quietly. The product itself is fine and
    // the purchase bar is unaffected, so this must not read as an error page.
    discovery.errorMessage?.let { message ->
      Text(
        text = "Some suggestions could not be loaded: $message",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
          .padding(horizontal = MaharaniDimens.pageGutter)
          .testTag(ProductDetailTags.DISCOVERY_ERROR),
      )
    }
  }
}

/** One titled, horizontally swipeable rail of catalogue products. */
@Composable
private fun DiscoveryRail(
  title: String,
  subtitle: String,
  products: List<CatalogProduct>,
  onOpenProduct: (String) -> Unit,
  onViewAll: (() -> Unit)?,
  tag: String,
) {
  if (products.isEmpty()) return

  Column(
    modifier = Modifier
      .fillMaxWidth()
      .testTag(tag),
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
  ) {
    SectionHeader(
      title = title,
      subtitle = subtitle,
      actionLabel = if (onViewAll != null) "View all" else null,
      onAction = onViewAll,
      modifier = Modifier.padding(horizontal = MaharaniDimens.pageGutter),
    )
    LazyRow(
      contentPadding = PaddingValues(horizontal = MaharaniDimens.pageGutter),
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.cardGap),
      modifier = Modifier.testTag("${tag}_row"),
    ) {
      items(products, key = { it.id }) { product ->
        ProductCard(
          product = product,
          onClick = { onOpenProduct(product.id) },
          modifier = Modifier
            .width(MaharaniDimens.railCardWidth)
            .testTag("${tag}_card_${product.id}"),
        )
      }
    }
  }
}

/**
 * Recently viewed, from the device-local history.
 *
 * These cards carry no price ON PURPOSE. The history deliberately stores only the
 * product id and the display strings the catalogue already showed — never a price
 * or a stock state, both of which are stale the moment the screen closes. A card
 * that printed a remembered price would be quoting money the server has not
 * confirmed, so the price simply is not shown until the product is opened.
 */
@Composable
private fun RecentlyViewedRail(
  products: List<RecentlyViewedProduct>,
  onOpenProduct: (String) -> Unit,
) {
  if (products.isEmpty()) return

  Column(
    modifier = Modifier
      .fillMaxWidth()
      .testTag(ProductDetailTags.RECENTLY_VIEWED),
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
  ) {
    SectionHeader(
      title = "Recently viewed",
      subtitle = "Pick up where you left off — today's price loads when you open it",
      modifier = Modifier.padding(horizontal = MaharaniDimens.pageGutter),
    )
    LazyRow(
      contentPadding = PaddingValues(horizontal = MaharaniDimens.pageGutter),
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.cardGap),
      modifier = Modifier.testTag("${ProductDetailTags.RECENTLY_VIEWED}_row"),
    ) {
      items(products, key = { it.id }) { product ->
        RecentlyViewedCard(
          product = product,
          onClick = { onOpenProduct(product.id) },
          modifier = Modifier
            .width(MaharaniDimens.railCardWidth)
            .testTag("${ProductDetailTags.RECENTLY_VIEWED}_card_${product.id}"),
        )
      }
    }
  }
}

@Composable
private fun RecentlyViewedCard(
  product: RecentlyViewedProduct,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
) {
  Surface(
    onClick = onClick,
    shape = RoundedCornerShape(MaharaniDimens.radiusCard),
    color = MaterialTheme.colorScheme.surface,
    tonalElevation = 1.dp,
    shadowElevation = MaharaniDimens.cardElevation,
    modifier = modifier,
  ) {
    Column {
      ProductImage(
        url = product.imageUrl,
        fallbackLabel = product.name,
        contentScale = ContentScale.Fit,
        modifier = Modifier
          .fillMaxWidth()
          .height(MaharaniDimens.railCardWidth * 0.82f),
      )
      Column(
        modifier = Modifier.padding(MaharaniDimens.cardPadding),
        verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXxs),
      ) {
        product.brandName?.takeIf { it.isNotBlank() }?.let { brand ->
          Text(
            text = brand.uppercase(),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
        Text(
          text = product.name,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurface,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
        )
        product.packName?.takeIf { it.isNotBlank() }?.let { pack ->
          Text(
            text = pack,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
        Text(
          text = "Open for today's price",
          style = MaterialTheme.typography.labelSmall,
          color = MaterialTheme.colorScheme.primary,
          maxLines = 1,
        )
      }
    }
  }
}
