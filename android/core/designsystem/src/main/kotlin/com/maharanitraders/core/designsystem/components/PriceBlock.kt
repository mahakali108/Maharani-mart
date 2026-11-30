package com.maharanitraders.core.designsystem.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.maharanitraders.core.designsystem.MoneyFormat
import com.maharanitraders.core.designsystem.theme.MaharaniDimens

/** Where a price sits decides how loud it is. */
enum class PriceEmphasis {
  /** Two-column cards and horizontal rails. */
  Card,
  /** Product detail hero. */
  Detail,
  /** Dense rows (pack selector). */
  Compact,
}

/** Test tag shared by every rendered price, for Compose UI tests. */
const val PRICE_BLOCK_TAG = "price_block"

/** Test tag of the case-price line, present only when the server published one. */
const val PRICE_BLOCK_CASE_TAG = "price_block_case"

/** Test tag of the "lowest ₹…/pc at N+ pcs" line. */
const val PRICE_BLOCK_LOWEST_TAG = "price_block_lowest"

/** Test tag of the discount badge, present only for a genuine discount. */
const val PRICE_BLOCK_DISCOUNT_TAG = "price_block_discount"

/**
 * One honest price block: the server's GST-inclusive per-piece rate, an
 * optional printed MRP struck through beside it, and an optional caption line
 * (case size, case price, slab hint) that the caller composes from server
 * values.
 *
 * Rules this component enforces:
 *  - a `null` price is NEVER rendered as ₹0; it reads "Price unavailable" in a
 *    muted tone, because zero would look like "free" and invite an order that
 *    checkout would reject;
 *  - no discount percentage and no crossed-out price are ever invented: the
 *    strike-through only appears when the server actually sent an MRP;
 *  - the figure is [MoneyFormat.formatPaiseShort] (value-identical, zero
 *    fraction omitted) with the "/pc" unit kept in a smaller style so a large
 *    number and its unit cannot collide on a narrow card.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PriceBlock(
  unitPricePaise: Long?,
  modifier: Modifier = Modifier,
  emphasis: PriceEmphasis = PriceEmphasis.Card,
  mrpPaise: Long? = null,
  caption: String? = null,
  /**
   * What the case size costs, with the case size it belongs to.
   *
   * WHY IT IS A PAIR: a figure without its case size is unreadable — "₹480"
   * beside "₹40 / pc" looks like a second, contradictory rate unless the row
   * says it is 12 pieces. Both come from the same server pack row, and when
   * either is missing the whole line is omitted rather than half-drawn.
   *
   * WHY THE ROW STATES A TOTAL WITH ITS PIECE COUNT rather than a per-case rate:
   * the catalogue payload
   * carries a total derived from the resolved rate (`derivedCasePricePaise`), not
   * a separately published case rate. Calling a derived total a case PRICE would
   * be a money claim the checkout is not obliged to honour — so the row states
   * the pieces and the amount, and the genuine published case price is shown in
   * the cart, where the server sends one.
   */
  casePricePaise: Long? = null,
  unitsPerCase: Int? = null,
  /**
   * "20% OFF", computed by the caller from a server MRP and this same selling
   * price (see [discountLabel]). Null when there is no genuine discount, and the
   * badge is then simply absent rather than showing 0%.
   */
  badgeLabel: String? = null,
  /**
   * "Lowest ₹105/pc at 24+ pcs" from [lowestRateLabel] — the cheapest published
   * slab together with the quantity that unlocks it. The two travel in one
   * string so a layout change cannot print the price without its condition.
   */
  lowestRateText: String? = null,
) {
  val priceStyle = when (emphasis) {
    PriceEmphasis.Card -> MaterialTheme.typography.titleMedium
    PriceEmphasis.Detail -> MaterialTheme.typography.headlineSmall
    PriceEmphasis.Compact -> MaterialTheme.typography.labelLarge
  }
  val unitStyle = when (emphasis) {
    PriceEmphasis.Card -> MaterialTheme.typography.labelMedium
    PriceEmphasis.Detail -> MaterialTheme.typography.titleSmall
    PriceEmphasis.Compact -> MaterialTheme.typography.labelSmall
  }

  Column(
    modifier = modifier,
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXxs),
  ) {
    // A FlowRow, not a Row: at 158dp a four-figure price, its "/pc" unit, a
    // struck-through MRP and a discount badge cannot share one line, and the
    // old Row answered that by ellipsising the price itself — which is how a
    // card came to read "₹1,494 / c…". Wrapping keeps every figure whole; the
    // unit and the MRP simply move to the next line on a narrow card.
    FlowRow(
      verticalArrangement = Arrangement.Bottom,
      horizontalArrangement = Arrangement.spacedBy(6.dp),
      itemVerticalAlignment = Alignment.CenterVertically,
    ) {
      if (unitPricePaise == null) {
        Text(
          text = "Price unavailable",
          style = unitStyle,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          modifier = Modifier.testTag(PRICE_BLOCK_TAG),
        )
      } else {
        Text(
          text = MoneyFormat.formatPaiseShort(unitPricePaise),
          style = priceStyle,
          fontWeight = FontWeight.Bold,
          color = MaterialTheme.colorScheme.onSurface,
          // Never ellipsised: the selling price is the one figure on a card that
          // must be readable in full. It is short enough to fit at 360dp; if a
          // future typography scale makes it not, the row wraps around it.
          maxLines = 1,
          softWrap = false,
          modifier = Modifier.testTag(PRICE_BLOCK_TAG),
        )
        Text(
          text = "/pc",
          style = unitStyle,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          maxLines = 1,
        )
        val mrp = mrpPaise
        if (mrp != null && mrp > 0 && mrp != unitPricePaise) {
          Text(
            text = MoneyFormat.formatPaiseShort(mrp),
            style = unitStyle,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textDecoration = TextDecoration.LineThrough,
            maxLines = 1,
          )
        }
        badgeLabel?.let { label ->
          DiscountTag(
            text = label,
            modifier = Modifier.testTag(PRICE_BLOCK_DISCOUNT_TAG),
          )
        }
      }
    }

    // The case size is spelled out beside its amount, never as a bare number: a
    // wholesale buyer reads "₹480 for 12 pcs" against "₹40 / pc" without having
    // to work out which figure the cart will multiply — and the wording claims a
    // total, not a separately published case rate.
    val casePrice = casePricePaise
    val caseSize = unitsPerCase
    if (casePrice != null && caseSize != null && caseSize > 1) {
      Text(
        text = "${MoneyFormat.formatPaiseShort(casePrice)} for $caseSize pcs",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        // Two lines and a wrap rather than an ellipsis: the case figure and its
        // case size are one fact, and "₹1,494 / c…" told the shopper neither.
        maxLines = 2,
        modifier = Modifier.testTag(PRICE_BLOCK_CASE_TAG),
      )
    }

    lowestRateText?.let { text ->
      Text(
        text = text,
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.primary,
        maxLines = 2,
        modifier = Modifier.testTag(PRICE_BLOCK_LOWEST_TAG),
      )
    }

    if (caption != null) {
      Text(
        text = caption,
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
      )
    }
  }
}
