package com.maharanitraders.feature.catalog.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.maharanitraders.core.designsystem.MoneyFormat
import com.maharanitraders.core.designsystem.components.FactChip
import com.maharanitraders.core.designsystem.components.PriceBlock
import com.maharanitraders.core.designsystem.components.PriceEmphasis
import com.maharanitraders.core.designsystem.components.StockBadge
import com.maharanitraders.core.designsystem.theme.MaharaniDimens
import com.maharanitraders.core.model.CatalogPack
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.feature.catalog.ui.CatalogTags

/** Stable Compose tags for quantity-selector regression coverage. */
object QuantitySelectorTags {
  const val SHEET = "catalog_quantity_sheet"
  const val MINIMUM = "catalog_quantity_minimum"
  const val VALUE = "catalog_quantity_value"
  const val DECREMENT = "catalog_quantity_decrement"
  const val INCREMENT = "catalog_quantity_increment"
  const val ADD = "catalog_quantity_add"

  /**
   * The number the shopper types into.
   *
   * It exists because a shopkeeper ordering 144 pieces will not tap `+` 143
   * times: the field is the control, and the stepper beside it is the fine
   * adjustment for one or two pieces.
   */
  const val FIELD = "catalog_quantity_field"

  /** The estimated value of this line at the rate the chosen quantity earns. */
  const val TOTAL = "catalog_quantity_total"

  /** Names the wholesale condition that the current quantity satisfies. */
  const val SLAB_NOTE = "catalog_quantity_slab_note"
  const val VALIDATION = "catalog_quantity_validation"

  /** The quantity-wise price ladder, one tag per row plus the table itself. */
  const val OFFER_TABLE = "catalog_quantity_offer_table"
  const val OFFER_ROW = "catalog_quantity_offer_row"
  const val UNLOCK_HINT = "catalog_quantity_unlock_hint"
}

/**
 * Server-backed quantity choice for a catalogue product card.
 *
 * The pack price, MRP, minimum and availability are copied from the current
 * retailer-priced catalogue response. A numeric on-hand stock figure is not in
 * that API contract; only its real availability status is shown. The cart
 * endpoint remains authoritative for the latest price, MOQ and stock when the
 * confirmation button is tapped.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun QuantitySelectorSheet(
  product: CatalogProduct,
  submittingPackId: String? = null,
  onDismiss: () -> Unit,
  onConfirm: (packId: String, quantity: Int) -> Unit,
) {
  val pack = product.pack ?: return
  ModalBottomSheet(
    onDismissRequest = onDismiss,
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = MaterialTheme.colorScheme.surface,
    shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
    modifier = Modifier.testTag(QuantitySelectorTags.SHEET),
  ) {
    QuantitySelectorContent(
      product = product,
      pack = pack,
      submitting = submittingPackId == pack.packId,
      onConfirm = { quantity ->
        onConfirm(pack.packId, quantity)
        onDismiss()
      },
    )
  }
}

/**
 * The sheet's body, without the dialog around it.
 *
 * It is a separate composable so the direct-entry interaction can be rendered and
 * driven in a JVM test: a `ModalBottomSheet` draws into its own window, and a
 * decorView capture of the activity shows nothing of it. This is the same content
 * either way — the sheet above composes exactly this and nothing else.
 */
@Composable
fun QuantitySelectorContent(
  product: CatalogProduct,
  pack: CatalogPack,
  onConfirm: (quantity: Int) -> Unit,
  modifier: Modifier = Modifier,
  submitting: Boolean = false,
) {
  var quantity by rememberSaveable(product.id, pack.packId) {
    mutableIntStateOf(CartQuantityRules.initial(pack))
  }
  var validationMessage by remember { mutableStateOf<String?>(null) }
  // The field's text is the shopper's own typing, kept separate from the parsed
  // quantity so an empty field ("") is a state that exists rather than a silent
  // zero, and so a half-typed number is never rewritten under their finger.
  var quantityText by rememberSaveable(product.id, pack.packId) {
    mutableStateOf(CartQuantityRules.initial(pack).toString())
  }
  val focusManager = LocalFocusManager.current
  val blockedReason = CartQuantityRules.validationMessage(pack, quantity)
  val orderable = blockedReason == null
  // The ladder the CART will charge for the chosen quantity: the same server
  // tiers, with the current slab flagged. A pack with one slab gets one row and
  // no "unlock" line, so nothing is promised that a bigger order will not give.
  val offerRows = remember(pack.packId, pack.tiers) { QuantityOfferTable.rows(pack.tiers, quantity) }
  // The rate this quantity actually earns. It comes from the server's own slabs;
  // when none covers the quantity yet the pack's MOQ rate stands.
  val activeRow = offerRows.firstOrNull { it.covers(quantity) }
  val activeRatePaise = activeRow?.unitPricePaise ?: pack.unitPricePaise
  val lineTotalPaise = activeRatePaise?.let { it * quantity.toLong() }
  val progress = remember(offerRows, quantity) { QuantityOfferTable.progress(offerRows, quantity) }

  Column(
    modifier = modifier
      .fillMaxWidth()
      .navigationBarsPadding()
      .padding(horizontal = MaharaniDimens.pageGutter)
      .padding(bottom = MaharaniDimens.spaceMd),
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceMd),
  ) {
      Column(verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs)) {
        Text(
          text = "SELECT QUANTITY",
          style = MaterialTheme.typography.labelSmall,
          color = MaterialTheme.colorScheme.primary,
          fontWeight = FontWeight.SemiBold,
        )
        Row(
          modifier = Modifier.fillMaxWidth(),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceMd),
        ) {
          ProductImage(
            url = product.imageUrl,
            fallbackLabel = product.name,
            modifier = Modifier.size(76.dp),
          )
          Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXxs),
          ) {
            product.brandName?.let { brand ->
              Text(
                text = brand,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
              )
            }
            Text(
              text = product.name,
              style = MaterialTheme.typography.titleMedium,
              fontWeight = FontWeight.SemiBold,
              maxLines = 2,
              overflow = TextOverflow.Ellipsis,
            )
            pack.packName?.let { name ->
              FactChip(text = name, accent = false)
            }
          }
        }
      }

      HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Column(modifier = Modifier.weight(1f)) {
          Text(
            text = "Price per piece",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
          PriceBlock(
            unitPricePaise = activeRatePaise ?: pack.unitPricePaise,
            mrpPaise = pack.mrpPaise,
            emphasis = PriceEmphasis.Detail,
            modifier = Modifier.testTag("${CatalogTags.PRICE}_quantity"),
            caption = activeRow?.let { row ->
              if (row.minQuantity > 1) "at ${row.minQuantity}+ pcs" else null
            },
          )
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs)) {
          Text(
            text = "Availability",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
          StockBadge(availability = pack.availability, compact = true)
        }
      }

      pack.moq?.takeIf { it > 0 }?.let { moq ->
        FactChip(
          text = "MOQ $moq pcs",
          modifier = Modifier.testTag(QuantitySelectorTags.MINIMUM),
        )
      }

      Column(verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs)) {
        Text(
          text = "Quantity",
          style = MaterialTheme.typography.titleSmall,
          fontWeight = FontWeight.SemiBold,
        )
        Row(
          modifier = Modifier.fillMaxWidth(),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.Center,
        ) {
          QuantityStepButton(
            label = "Decrease quantity",
            symbol = "−",
            enabled = !submitting && CartQuantityRules.canDecrement(pack, quantity),
            testTag = QuantitySelectorTags.DECREMENT,
            onClick = {
              quantity = CartQuantityRules.decrement(pack, quantity)
              quantityText = quantity.toString()
              validationMessage = null
            },
          )
          // THE NUMBER IS THE CONTROL. Tapping it opens the numeric keyboard, so
          // "twelve pieces" is one tap and two keys rather than twelve taps on a
          // plus button. Everything it changes — the slab, the rate, the line
          // total — is derived from the same value the cart will be sent.
          OutlinedTextField(
            value = quantityText,
            onValueChange = { raw ->
              val digits = raw.filter { it.isDigit() }.take(6)
              quantityText = digits
              // An emptied field is zero, not "the previous number still stands":
              // the validation below then says what is missing instead of letting
              // a stale quantity be added.
              val parsed = digits.toIntOrNull()
              quantity = if (parsed == null) 0 else parsed.coerceAtMost(CartQuantityRules.MAX_QUANTITY)
              validationMessage = null
            },
            modifier = Modifier
              .padding(horizontal = MaharaniDimens.spaceMd)
              .width(132.dp)
              .testTag(QuantitySelectorTags.FIELD),
            enabled = !submitting,
            singleLine = true,
            textStyle = MaterialTheme.typography.headlineSmall.copy(
              fontWeight = FontWeight.Bold,
              textAlign = TextAlign.Center,
            ),
            keyboardOptions = KeyboardOptions(
              keyboardType = KeyboardType.Number,
              imeAction = ImeAction.Done,
            ),
            keyboardActions = KeyboardActions(
              onDone = {
                focusManager.clearFocus()
                // An empty or unparseable field falls back to the server MOQ; the
                // shopper is never left with a blank box that silently will not add.
                if (quantityText.toIntOrNull() == null) {
                  quantity = CartQuantityRules.initial(pack)
                  quantityText = quantity.toString()
                }
              },
            ),
            suffix = {
              Text(
                text = "pcs",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            },
          )
          QuantityStepButton(
            label = "Increase quantity",
            symbol = "+",
            enabled = !submitting && CartQuantityRules.canIncrement(quantity),
            testTag = QuantitySelectorTags.INCREMENT,
            onClick = {
              quantity = CartQuantityRules.increment(quantity)
              quantityText = quantity.toString()
              validationMessage = null
            },
          )
        }
        Text(
          text = "Tap the number to type the exact quantity — the slab, rate and " +
            "total below follow it.",
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
          text = if (quantity > 0) "$quantity pieces" else "No quantity entered",
          style = MaterialTheme.typography.labelMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.semantics { contentDescription = "$quantity pieces selected" }
            .testTag(QuantitySelectorTags.VALUE),
        )
      }

      if (QuantityOfferTable.hasLadder(offerRows)) {
        QuantityOfferLadder(
          rows = offerRows,
          quantity = quantity,
          unitLabel = "pcs",
        )
      }

      // The unlock hint names the NEXT real slab and its real discount. When the
      // shopper is already on the deepest slab the line congratulates instead of
      // manufacturing another step.
      (progress.hint ?: progress.bestHint)?.let { line ->
        Text(
          text = line,
          style = MaterialTheme.typography.bodySmall,
          fontWeight = FontWeight.SemiBold,
          color = MaterialTheme.colorScheme.primary,
          modifier = Modifier.testTag(QuantitySelectorTags.UNLOCK_HINT),
        )
        progress.piecesToNext?.let { pieces ->
          val next = progress.next
          if (next != null) {
            TextButton(
              onClick = { quantity = (quantity + pieces).coerceAtMost(CartQuantityRules.MAX_QUANTITY) },
              modifier = Modifier.heightIn(min = MaharaniDimens.touchTarget),
            ) {
              Text("Add $pieces more")
            }
          }
        }
      }

      // WHAT THIS LINE WILL COST at the quantity chosen, and the condition that
      // earned it. The rate is the server's own slab rate for this quantity — not
      // a local ladder — and the cart re-prices at add time, which is why the
      // revalidation note stays underneath.
      activeRatePaise?.let { rate ->
        Surface(
          color = MaterialTheme.colorScheme.surfaceVariant,
          shape = RoundedCornerShape(MaharaniDimens.radiusTile),
          modifier = Modifier.fillMaxWidth(),
        ) {
          Row(
            modifier = Modifier
              .fillMaxWidth()
              .padding(horizontal = MaharaniDimens.spaceMd, vertical = MaharaniDimens.spaceSm),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
          ) {
            Column(modifier = Modifier.weight(1f)) {
              Text(
                text = if (quantity > 0) "Total for $quantity pcs" else "Total",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
              Text(
                text = activeRow?.takeIf { it.minQuantity > 1 }?.let { row ->
                  "Wholesale rate ${formatPaise(rate)}/pc from ${row.minQuantity} pcs"
                } ?: "At the published rate ${formatPaise(rate)}/pc",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag(QuantitySelectorTags.SLAB_NOTE),
              )
            }
            Text(
              text = lineTotalPaise?.let { formatPaise(it) } ?: "\u2014",
              style = MaterialTheme.typography.titleMedium,
              fontWeight = FontWeight.Bold,
              modifier = Modifier.testTag(QuantitySelectorTags.TOTAL),
            )
          }
        }
      }

      (validationMessage ?: blockedReason)?.let { message ->
        Text(
          text = message,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.error,
          modifier = Modifier.testTag(QuantitySelectorTags.VALIDATION),
        )
      }

      Text(
        text = "The cart confirms current pricing and stock before the order is placed.",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )

      Button(
        onClick = {
          // The cart endpoint is the authority on stock and price; this only
          // refuses an intent the rules already reject (below MOQ, above the
          // documented maximum, out of stock, no price).
          val invalidReason = CartQuantityRules.validationMessage(pack, quantity)
          if (invalidReason != null) {
            validationMessage = invalidReason
          } else {
            onConfirm(quantity)
          }
        },
        enabled = orderable && !submitting,
        modifier = Modifier
          .fillMaxWidth()
          .heightIn(min = MaharaniDimens.touchTarget)
          .testTag(QuantitySelectorTags.ADD),
      ) {
        if (submitting) {
          CircularProgressIndicator(
            modifier = Modifier.size(18.dp),
            strokeWidth = 2.dp,
            color = MaterialTheme.colorScheme.onPrimary,
          )
        } else {
          Text("Add to Cart")
        }
      }
  }
}

@Composable
private fun QuantityStepButton(
  label: String,
  symbol: String,
  enabled: Boolean,
  testTag: String,
  onClick: () -> Unit,
) {
  Surface(
    onClick = onClick,
    enabled = enabled,
    shape = CircleShape,
    color = if (enabled) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.surfaceContainerLow,
    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    modifier = Modifier
      .size(MaharaniDimens.touchTarget)
      .testTag(testTag)
      .semantics { contentDescription = label },
  ) {
    androidx.compose.foundation.layout.Box(contentAlignment = Alignment.Center) {
      Text(
        text = symbol,
        style = MaterialTheme.typography.titleLarge,
        color = if (enabled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
  }
}

/**
 * The quantity-wise price table.
 *
 * Deliberately four columns and nothing else: the range, the rate, the discount
 * and the per-piece saving. Every value comes from [QuantityOfferRow], which is
 * built from the server's own slabs — there is no local pricing rule here.
 *
 * The current slab is marked with colour AND a "CURRENT" word: colour alone
 * would be unreadable for a shopkeeper with a colour-vision deficiency, and this
 * is the row the whole panel exists to communicate.
 */
@Composable
private fun QuantityOfferLadder(
  rows: List<QuantityOfferRow>,
  quantity: Int,
  unitLabel: String,
) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .testTag(QuantitySelectorTags.OFFER_TABLE),
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXxs),
  ) {
    Text(
      text = "Quantity-wise price",
      style = MaterialTheme.typography.labelSmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      fontWeight = FontWeight.SemiBold,
    )
    rows.forEach { row ->
      val active = row.covers(quantity)
      Surface(
        shape = RoundedCornerShape(MaharaniDimens.radiusTile),
        // The design system has no Material 3 "container" roles; the current row
        // is tinted with the app's own accent surface so it reads as selected
        // without introducing a colour family the palette audit would reject.
        color = if (active) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier
          .fillMaxWidth()
          .testTag("${QuantitySelectorTags.OFFER_ROW}_${row.minQuantity}"),
      ) {
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MaharaniDimens.spaceSm, vertical = MaharaniDimens.spaceXs),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
        ) {
          Column(modifier = Modifier.weight(1f)) {
            Text(
              text = "${row.rangeLabel} $unitLabel",
              style = MaterialTheme.typography.bodyMedium,
              fontWeight = FontWeight.SemiBold,
            )
            if (active) {
              Text(
                text = "CURRENT",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.primary,
                fontWeight = FontWeight.Bold,
              )
            }
          }
          Column(horizontalAlignment = Alignment.End) {
            Text(
              text = formatPaise(row.unitPricePaise),
              style = MaterialTheme.typography.bodyMedium,
              fontWeight = FontWeight.SemiBold,
            )
            val discount = row.discountPercent
            val saving = row.savingsPerPiecePaise
            if (discount != null) {
              Text(
                text = "$discount% off · save ${formatPaise(saving)}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.primary,
              )
            }
          }
        }
      }
    }
  }
}

/** `₹1,234.50` from paise, using the app's own money formatter. */
private fun formatPaise(paise: Long): String = MoneyFormat.formatPaise(paise)
