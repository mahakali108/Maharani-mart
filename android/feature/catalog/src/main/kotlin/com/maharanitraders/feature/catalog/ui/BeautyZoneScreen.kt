package com.maharanitraders.feature.catalog.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridItemSpanScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.maharanitraders.core.designsystem.components.EmptyState
import com.maharanitraders.core.designsystem.components.ErrorState
import com.maharanitraders.core.designsystem.components.HomeSkeleton
import com.maharanitraders.core.designsystem.components.OfflineState
import com.maharanitraders.core.designsystem.components.SectionHeader
import com.maharanitraders.core.designsystem.components.SparkleGlyph
import com.maharanitraders.core.designsystem.i18n.MaharaniText
import com.maharanitraders.core.designsystem.theme.MaharaniDimens
import com.maharanitraders.core.designsystem.theme.MaharaniPalette
import com.maharanitraders.core.model.CatalogCategory
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.feature.catalog.HomeViewModel
import com.maharanitraders.feature.catalog.ui.components.BrandTile
import com.maharanitraders.feature.catalog.ui.components.QuantitySelectorSheet
import com.maharanitraders.feature.catalog.ui.components.productCardItems

object BeautyZoneTags {
  const val ROOT = "beauty_zone_root"
}

private val BEAUTY_KEYWORDS = listOf(
  "beauty",
  "cosmetic",
  "makeup",
  "skin",
  "skincare",
  "face",
  "lip",
  "kajal",
  "hair",
  "shampoo",
  "conditioner",
  "serum",
  "lotion",
  "cream",
  "perfume",
  "fragrance",
  "deodorant",
  "soap",
  "body wash",
  "grooming",
  "personal care",
  "ब्यूटी",
  "सौंदर्य",
  "कॉस्मेटिक",
  "मेकअप",
  "स्किन",
  "त्वचा",
  "शैम्पू",
  "साबुन",
  "पर्सनल केयर",
)

internal fun isBeautyCategoryName(name: String): Boolean {
  val lower = name.lowercase()
  return BEAUTY_KEYWORDS.any { lower.contains(it) }
}

internal fun filterBeautyProducts(
  products: List<CatalogProduct>,
  beautyCategoryIds: Set<String>,
): List<CatalogProduct> = products.filter { product ->
  val catMatch = product.categoryId != null && product.categoryId in beautyCategoryIds
  val prodNameMatch = isBeautyCategoryName(product.name)
  val brandMatch = product.brandName?.let(::isBeautyCategoryName) == true
  catMatch || prodNameMatch || brandMatch
}

/**
 * Dedicated Theme 8 Pink + Purple Beauty Zone collection screen.
 *
 * All categories, brands, prices, stock badges, and quick-add actions come
 * directly from the shared catalogue and cart APIs — zero mock products.
 */
@Composable
fun BeautyZoneScreen(
  onOpenProduct: (String) -> Unit,
  onOpenCatalogCategory: (String) -> Unit,
  onOpenBrand: (brandId: String, brandName: String) -> Unit,
  onBrowseAllCatalog: () -> Unit,
  modifier: Modifier = Modifier,
  onQuickAddToCart: ((String, Int) -> Unit)? = null,
  quickAddPackId: String? = null,
  viewModel: HomeViewModel = hiltViewModel(),
) {
  val text = MaharaniText.current
  val state by viewModel.state.collectAsStateWithLifecycle()
  val favorites by viewModel.favoriteState.collectAsStateWithLifecycle()
  var selectedCategoryId by rememberSaveable { mutableStateOf<String?>(null) }
  // The Beauty Zone sells through the same MOQ/slab-aware sheet as every other
  // shelf; a card here must not be the one place that adds a fixed quantity.
  var quantityProduct by remember { mutableStateOf<CatalogProduct?>(null) }

  val full: LazyGridItemSpanScope.() -> GridItemSpan = { GridItemSpan(maxLineSpan) }

  Box(modifier = modifier.fillMaxSize()) {
  LazyVerticalGrid(
    columns = GridCells.Adaptive(minSize = 158.dp),
    modifier = Modifier
      .fillMaxSize()
      .testTag(BeautyZoneTags.ROOT),
    contentPadding = PaddingValues(
      horizontal = MaharaniDimens.pageGutter,
      vertical = MaharaniDimens.spaceMd,
    ),
    horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.cardGap),
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.cardGap),
  ) {
    // Beauty Zone Hero Banner
    item(span = full) {
      Surface(
        shape = RoundedCornerShape(MaharaniDimens.radiusHero),
        modifier = Modifier.fillMaxWidth(),
      ) {
        Column(
          modifier = Modifier
            .background(
              Brush.linearGradient(
                colors = listOf(
                  MaharaniPalette.BrandMagenta,
                  MaharaniPalette.ActionPrimary,
                  MaharaniPalette.Violet800,
                ),
              ),
            )
            .padding(20.dp),
          verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            SparkleGlyph(
              modifier = Modifier.size(18.dp),
              tint = MaharaniPalette.Amber300,
            )
            Text(
              text = text.beautyZoneTitle,
              style = MaterialTheme.typography.titleLarge,
              fontWeight = FontWeight.Bold,
              color = MaharaniPalette.FoundationWhite,
            )
          }
          Text(
            text = text.beautyZoneSubtitle,
            style = MaterialTheme.typography.bodyMedium,
            color = MaharaniPalette.FoundationWhite.copy(alpha = 0.92f),
          )
        }
      }
    }

    when {
      state.loading && state.home == null -> item(span = full) {
        HomeSkeleton()
      }

      state.errorMessage != null && state.home == null -> item(span = full) {
        if (state.offline) {
          OfflineState(onRetry = viewModel::load)
        } else {
          ErrorState(
            message = state.errorMessage.orEmpty(),
            retryable = state.retryable,
            onRetry = viewModel::load,
          )
        }
      }

      else -> {
        val home = state.home
        val beautyCategories: List<CatalogCategory> =
          home?.categories?.filter { isBeautyCategoryName(it.name) }.orEmpty()
        val beautyCategoryIds = beautyCategories.mapTo(mutableSetOf()) { it.id }

        val combinedPool = buildList {
          addAll(state.deals)
          addAll(state.recent)
          if (home != null) {
            addAll(home.products)
          }
        }.distinctBy { it.id }

        val beautyProducts = filterBeautyProducts(combinedPool, beautyCategoryIds).let { all ->
          if (selectedCategoryId != null) all.filter { it.categoryId == selectedCategoryId } else all
        }

        if (beautyCategories.isNotEmpty()) {
          item(span = full) {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              item {
                FilterChip(
                  selected = selectedCategoryId == null,
                  onClick = { selectedCategoryId = null },
                  label = { Text("All Beauty") },
                )
              }
              items(beautyCategories, key = { it.id }) { cat ->
                FilterChip(
                  selected = selectedCategoryId == cat.id,
                  onClick = {
                    selectedCategoryId = if (selectedCategoryId == cat.id) null else cat.id
                  },
                  label = { Text(cat.name) },
                )
              }
            }
          }
        }

        val beautyBrandIds = beautyProducts.mapNotNullTo(mutableSetOf()) { it.brandId }
        val beautyBrands = home?.brands?.filter { it.id in beautyBrandIds }.orEmpty()
        if (beautyBrands.isNotEmpty()) {
          item(span = full) {
            Column(verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm)) {
              SectionHeader(title = "Beauty Brands")
              LazyRow(horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm)) {
                items(beautyBrands, key = { it.id }) { brand ->
                  BrandTile(
                    brand = brand,
                    onClick = { onOpenBrand(brand.id, brand.name) },
                  )
                }
              }
            }
          }
        }

        if (beautyProducts.isEmpty()) {
          item(span = full) {
            EmptyState(
              title = "No beauty items published yet",
              message = "Cosmetics, skincare, and personal care items appear here automatically once stocked in the catalogue.",
              actionLabel = "Browse all products",
              onAction = onBrowseAllCatalog,
            )
          }
        } else {
          item(span = full) {
            SectionHeader(
              title = text.beautyZoneTitle,
              subtitle = "${beautyProducts.size} products",
            )
          }
          productCardItems(
            products = beautyProducts,
            isFavorite = { product -> favorites.isFavorite(product.id, product.isFavorite) },
            isFavoritePending = { product -> favorites.isPending(product.id) },
            onToggleFavorite = viewModel::toggleFavorite,
            onOpenProduct = onOpenProduct,
            onSelectQuantity = onQuickAddToCart?.let { { product -> quantityProduct = product } },
            quickAddPackId = quickAddPackId,
          )
        }
      }
    }
  }

  val selected = quantityProduct
  if (selected != null && onQuickAddToCart != null) {
    QuantitySelectorSheet(
      product = selected,
      submittingPackId = quickAddPackId,
      onDismiss = { quantityProduct = null },
      onConfirm = onQuickAddToCart,
    )
  }
  }
}
