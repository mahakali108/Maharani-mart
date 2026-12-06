package com.maharanitraders.feature.orders

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.maharanitraders.core.common.AppError
import com.maharanitraders.core.common.AppResult
import com.maharanitraders.core.datastore.AppPreferences
import com.maharanitraders.core.model.ApiErrorCode
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** State for the server-owned cart, review quote and confirmed-order surface. */
data class CartCheckoutUiState(
  val cartLoading: Boolean = true,
  val cart: CartSnapshot? = null,
  val cartError: String? = null,
  val cartErrorCode: ApiErrorCode? = null,
  val cartOffline: Boolean = false,
  val isCartMutating: Boolean = false,
  val cartNeedsRefresh: Boolean = false,
  val message: String? = null,
  val checkoutOpen: Boolean = false,
  val addressesLoading: Boolean = false,
  val addresses: List<DeliveryAddress> = emptyList(),
  val selectedAddressId: String? = null,
  val hasAddressSelection: Boolean = false,
  val quoteLoading: Boolean = false,
  val quote: CheckoutQuote? = null,
  val quoteError: String? = null,
  val quoteErrorCode: ApiErrorCode? = null,
  val quoteOffline: Boolean = false,
  val notes: String = "",
  val useCoins: Boolean = false,
  val couponInput: String = "",
  val couponBusy: Boolean = false,
  val couponError: String? = null,
  val orderSubmitting: Boolean = false,
  val orderChecking: Boolean = false,
  val pendingOrderUncertain: Boolean = false,
  val orderError: String? = null,
  val orderErrorCode: ApiErrorCode? = null,
  val confirmation: OrderConfirmation? = null,

  // ------------------------------------------------------------------ Cart 2.0

  /** Lines ticked for a bulk action. Never persisted: it is a screen gesture. */
  val selectedLineIds: Set<String> = emptySet(),
  /**
   * Changes the SERVER made to this basket since the previous snapshot was read
   * (see [cartNotices]). They are warnings, not edits: nothing in the basket is
   * removed or re-priced without the shopper asking.
   */
  val cartNotices: List<CartLineNotice> = emptyList(),
  /** Busy flag for the bulk actions (remove selected, clear cart, save). */
  val bulkActionBusy: Boolean = false,
  /** Outcome of the last bulk action, for a snackbar. */
  val bulkMessage: String? = null,
)

/**
 * Orchestrates commerce screens without caching money or inventing local cart
 * state. Cart changes are persisted by the authenticated API; quote and order
 * totals are copied unchanged from the server's paise-denominated responses.
 */
@HiltViewModel
class CartCheckoutViewModel @Inject constructor(
  private val repository: CommerceRepository,
  private val preferences: AppPreferences,
  /**
   * Receives the counts from every cart response this ViewModel gets, so the
   * shell badge counts the same server rows the cart screen renders. The badge
   * state is not duplicated here — the store owns it.
   */
  private val cartCounts: CartCountStore,
  /**
   * "Move to favourites" from the cart writes to the ONE favourites store the
   * catalogue and the hearts read, so a line moved out of the basket already
   * shows as saved everywhere else.
   */
  private val favorites: FavoriteToggler,
) : ViewModel() {

  private val _state = MutableStateFlow(CartCheckoutUiState())
  val state: StateFlow<CartCheckoutUiState> = _state.asStateFlow()

  init {
    viewModelScope.launch {
      restorePendingOrderThenCart()
    }
  }

  fun refreshCart() {
    viewModelScope.launch {
      if (!loadCartInternal()) return@launch
      val current = _state.value
      if (!current.checkoutOpen) return@launch
      if (current.cart?.lines.isNullOrEmpty()) {
        _state.update {
          it.copy(
            checkoutOpen = false,
            quote = null,
            quoteLoading = false,
            message = "The shared cart is now empty.",
          )
        }
      } else if (current.hasAddressSelection) {
        refreshQuote()
      }
    }
  }

  /**
   * Re-read the shared basket when the cart surface APPEARS.
   *
   * The basket can change from outside this screen: a quick add on a home or
   * catalogue card, a reorder from an order, a restore from a saved cart, or the
   * same account shopping on the web. A retained ViewModel would otherwise keep
   * rendering the snapshot it read when the tab was last open, and a shopkeeper
   * who has just tapped "Add" would read that as a broken button.
   *
   * It is deliberately a no-op while a read or a write is already in flight —
   * `cartLoading` starts true and is set before the first request leaves — so
   * opening the tab can never double-fetch the cart or overwrite a mutation's
   * response with an older snapshot.
   */
  fun refreshCartOnOpen() {
    val current = _state.value
    if (current.cartLoading || current.isCartMutating || current.orderSubmitting) return
    refreshCart()
  }

  /** Retry address setup or refresh the shared basket and its server quote. */
  fun refreshCheckout() {
    if (!_state.value.hasAddressSelection) beginCheckout() else refreshCart()
  }

  /** Add the selected server pack using its server-reported MOQ as the intent. */
  fun addCartLine(packId: String, quantity: Int) {
    mutateCart { repository.addCartLine(packId, quantity) }
  }

  fun setQuantity(lineId: String, quantity: Int) {
    val line = _state.value.cart?.lines?.firstOrNull { it.id == lineId } ?: return
    val minimum = line.moq ?: 1
    if (quantity < minimum) {
      _state.update { it.copy(message = "Minimum order for this pack is $minimum pieces.") }
      return
    }
    if (quantity > 100_000) {
      _state.update { it.copy(message = "That quantity is above the allowed limit.") }
      return
    }
    mutateCart { repository.updateCartLine(lineId, quantity) }
  }

  fun increment(lineId: String) {
    val line = _state.value.cart?.lines?.firstOrNull { it.id == lineId } ?: return
    val minimum = line.moq ?: 1
    val target = if (line.quantity < minimum) minimum else line.quantity + line.quantityIncrement
    setQuantity(lineId, target)
  }

  fun decrement(lineId: String) {
    val line = _state.value.cart?.lines?.firstOrNull { it.id == lineId } ?: return
    val minimum = line.moq ?: 1
    val target = line.quantity - line.quantityIncrement
    if (target < minimum) {
      _state.update { it.copy(message = "Remove this line to go below its $minimum-piece minimum.") }
      return
    }
    setQuantity(lineId, target)
  }

  fun removeCartLine(lineId: String) {
    mutateCart { repository.removeCartLine(lineId) }
  }

  fun setCouponInput(value: String) {
    _state.update { it.copy(couponInput = value.take(40), couponError = null) }
  }

  fun applyCoupon() {
    val code = _state.value.couponInput.trim()
    if (code.isEmpty()) {
      _state.update { it.copy(couponError = "Enter a coupon code first.") }
      return
    }
    val current = _state.value
    if (current.couponBusy || current.isCartMutating || current.cartLoading || current.cartNeedsRefresh) return
    _state.update { it.copy(couponBusy = true, couponError = null, message = null) }
    viewModelScope.launch {
      when (val result = repository.applyCoupon(code)) {
        is AppResult.Success -> {
          _state.update { it.copy(couponInput = result.value.code, couponBusy = false, couponError = null) }
          if (loadCartInternal()) refreshQuoteIfOpen()
        }
        is AppResult.Failure -> _state.update {
          it.copy(couponBusy = false, couponError = result.error.message)
        }
      }
    }
  }

  fun removeCoupon() {
    val current = _state.value
    if (current.couponBusy || current.isCartMutating || current.cartLoading || current.cartNeedsRefresh) return
    _state.update { it.copy(couponBusy = true, couponError = null) }
    viewModelScope.launch {
      when (val result = repository.removeCoupon()) {
        is AppResult.Success -> {
          _state.update { it.copy(couponInput = "", couponBusy = false) }
          if (loadCartInternal()) refreshQuoteIfOpen()
        }
        is AppResult.Failure -> _state.update {
          it.copy(couponBusy = false, couponError = result.error.message)
        }
      }
    }
  }

  fun beginCheckout() {
    val cart = _state.value.cart ?: return
    if (cart.lines.isEmpty()) return
    if (_state.value.addressesLoading) return
    _state.update {
      it.copy(
        checkoutOpen = true,
        addressesLoading = true,
        addresses = emptyList(),
        hasAddressSelection = false,
        quote = null,
        quoteError = null,
        orderError = null,
      )
    }
    viewModelScope.launch {
      when (val result = repository.loadAddresses()) {
        is AppResult.Success -> {
          val addresses = result.value
          val selected = addresses.firstOrNull { it.isDefault } ?: addresses.firstOrNull()
          _state.update {
            it.copy(
              addressesLoading = false,
              addresses = addresses,
              selectedAddressId = selected?.id,
              hasAddressSelection = selected != null,
            )
          }
          if (selected != null) refreshQuote()
          else _state.update { it.copy(quoteError = NO_ADDRESSES_MESSAGE) }
        }
        is AppResult.Failure -> _state.update {
          it.copy(
            addressesLoading = false,
            quoteError = result.error.message,
            quoteErrorCode = errorCode(result.error),
            quoteOffline = result.error is AppError.Network,
          )
        }
      }
    }
  }

  fun returnToCart() {
    _state.update {
      it.copy(
        checkoutOpen = false,
        quote = null,
        quoteError = null,
        orderError = null,
      )
    }
  }

  fun selectAddress(address: DeliveryAddress) {
    if (_state.value.addresses.none { it.id == address.id && it.line == address.line }) return
    _state.update {
      it.copy(
        selectedAddressId = address.id,
        hasAddressSelection = true,
        quote = null,
        quoteError = null,
      )
    }
    refreshQuote()
  }

  /**
   * Re-reads the retailer's saved addresses from the server when checkout
   * becomes visible again — the case that matters is the shopper returning
   * from the address book, where they added the address checkout was missing.
   *
   * Deliberately narrow:
   *  - it only runs while checkout is open and nothing else is in flight, so
   *    it cannot race `beginCheckout`, a quote request or an order submit;
   *  - a selection that still exists is kept, otherwise the default (or
   *    first) address becomes selected — the same rule `beginCheckout` uses;
   *  - the quote is only re-requested when the selection actually changed or
   *    none exists yet, so coming back without changes costs nothing extra;
   *  - the addresses are the server's own rows from `GET /addresses`, never a
   *    local cache, and RLS scopes them to the caller's retailer.
   */
  fun reloadAddressesIfStale() {
    val current = _state.value
    if (!current.checkoutOpen || current.addressesLoading) return
    if (current.quoteLoading || current.orderSubmitting || current.orderChecking) return
    _state.update { it.copy(addressesLoading = true) }
    viewModelScope.launch {
      when (val result = repository.loadAddresses()) {
        is AppResult.Success -> {
          val addresses = result.value
          val previousId = _state.value.selectedAddressId
          val selected = addresses.firstOrNull { it.id == previousId }
            ?: addresses.firstOrNull { it.isDefault }
            ?: addresses.firstOrNull()
          val selectionChanged = selected?.id != previousId
          _state.update {
            it.copy(
              addressesLoading = false,
              addresses = addresses,
              selectedAddressId = selected?.id,
              hasAddressSelection = selected != null,
              quote = if (selected == null || selectionChanged) null else it.quote,
              quoteError = when {
                selected == null -> NO_ADDRESSES_MESSAGE
                selectionChanged -> null
                else -> it.quoteError
              },
            )
          }
          if (selected != null && (selectionChanged || _state.value.quote == null)) {
            refreshQuote()
          }
        }
        is AppResult.Failure -> _state.update {
          it.copy(
            addressesLoading = false,
            quoteError = result.error.message,
            quoteErrorCode = errorCode(result.error),
            quoteOffline = result.error is AppError.Network,
          )
        }
      }
    }
  }

  fun updateNotes(value: String) {
    _state.update { it.copy(notes = value.take(1000), quoteError = null) }
  }

  fun setUseCoins(enabled: Boolean) {
    if (_state.value.useCoins == enabled) return
    _state.update { it.copy(useCoins = enabled) }
    refreshQuote()
  }

  fun refreshQuote() {
    val current = _state.value
    val cart = current.cart
    if (cart == null || cart.lines.isEmpty() || !current.hasAddressSelection) return
    val intent = cart.lines.map { CartLineIntent(it.packId, it.quantity) }
    _state.update { it.copy(quoteLoading = true, quote = null, quoteError = null, orderError = null) }
    viewModelScope.launch {
      when (val result = repository.quote(intent, current.selectedAddressId, current.useCoins)) {
        is AppResult.Success -> _state.update {
          it.copy(
            quoteLoading = false,
            quote = result.value,
            quoteError = null,
            quoteErrorCode = null,
            quoteOffline = false,
          )
        }
        is AppResult.Failure -> _state.update {
          it.copy(
            quoteLoading = false,
            quote = null,
            quoteError = result.error.message,
            quoteErrorCode = errorCode(result.error),
            quoteOffline = result.error is AppError.Network,
          )
        }
      }
    }
  }

  fun setCouponInputInCheckout(value: String) = setCouponInput(value)

  /**
   * Place only after a fresh server quote. The idempotency key is saved before
   * the network call and retained for every ambiguous outcome. A retry first
   * asks the server to recover a completed order, then can safely reuse the
   * same key; the backend serializes duplicate keys in one transaction.
   */
  fun submitOrder() {
    val before = _state.value
    val quote = before.quote ?: return
    if (before.orderSubmitting || before.orderChecking || before.quoteLoading) return
    if (!before.hasAddressSelection || quote.lines.isEmpty() || quote.lines.any { !it.orderable }) return

    val intent = quote.lines.map { CartLineIntent(it.packId, it.quantity) }
    val addressId = before.selectedAddressId
    val notes = before.notes.trim()
    _state.update {
      it.copy(
        orderSubmitting = true,
        orderError = null,
        orderErrorCode = null,
        pendingOrderUncertain = false,
      )
    }
    viewModelScope.launch {
      val existingKey = try {
        preferences.pendingOrderRequestKey()
      } catch (cancellation: CancellationException) {
        throw cancellation
      } catch (_: Exception) {
        failOrder("The pending order could not be checked on this device. No order was sent.", uncertain = true)
        return@launch
      }

      if (existingKey != null) {
        when (val recovery = repository.recoverOrder(existingKey)) {
          is AppResult.Success -> {
            acceptRecoveredOrder(recovery.value)
            return@launch
          }
          is AppResult.Failure -> if (!isNotFound(recovery.error)) {
            failOrder(
              "We could not verify the previous order yet. Do not start another order; check again when connected.",
              errorCode(recovery.error),
              uncertain = true,
            )
            return@launch
          }
        }
      }

      val requestKey = try {
        existingKey ?: preferences.getOrCreatePendingOrderRequestKey()
      } catch (cancellation: CancellationException) {
        throw cancellation
      } catch (_: Exception) {
        failOrder("The order retry key could not be saved. No order was sent.", uncertain = true)
        return@launch
      }

      when (val result = repository.placeOrder(requestKey, intent, addressId, notes, before.useCoins)) {
        is AppResult.Success -> acceptConfirmedOrder(result.value)
        is AppResult.Failure -> {
          val uncertain = isUncertain(result.error)
          failOrder(
            if (uncertain) {
              "We could not confirm whether the order was placed. Check its status before trying again."
            } else {
              result.error.message
            },
            errorCode(result.error),
            uncertain,
          )
        }
      }
    }
  }

  /** Explicit recovery affordance used after timeout, process restart or 5xx. */
  fun checkPendingOrder() {
    if (_state.value.orderChecking || _state.value.orderSubmitting) return
    _state.update { it.copy(orderChecking = true, orderError = null, orderErrorCode = null) }
    viewModelScope.launch {
      val requestKey = try {
        preferences.pendingOrderRequestKey()
      } catch (cancellation: CancellationException) {
        throw cancellation
      } catch (_: Exception) {
        failOrder("The order status could not be checked on this device.", uncertain = true)
        return@launch
      }
      if (requestKey == null) {
        _state.update { it.copy(orderChecking = false, pendingOrderUncertain = false) }
        return@launch
      }
      when (val result = repository.recoverOrder(requestKey)) {
        is AppResult.Success -> acceptRecoveredOrder(result.value)
        is AppResult.Failure -> {
          val notFound = isNotFound(result.error)
          _state.update {
            it.copy(
              orderChecking = false,
              pendingOrderUncertain = !notFound,
              orderError = if (notFound) {
                "No completed order is visible yet. The same request key will be reused safely on retry."
              } else {
                "We could not verify the previous order. Keep this request pending and check again."
              },
              orderErrorCode = errorCode(result.error),
            )
          }
        }
      }
    }
  }

  fun continueShopping() {
    _state.update {
      it.copy(
        confirmation = null,
        checkoutOpen = false,
        quote = null,
        notes = "",
        orderError = null,
        pendingOrderUncertain = false,
      )
    }
    refreshCart()
  }

  fun clearMessage() {
    _state.update { it.copy(message = null) }
  }

  // ------------------------------------------------------------- Cart 2.0 bulk

  /**
   * Tick one line for a bulk action.
   *
   * Selection is a screen gesture over the SERVER's own lines, so it is never
   * persisted and never sent anywhere: removing the selection changes nothing
   * about the basket. A line id that is no longer in the cart is dropped on the
   * next successful read rather than lingering invisibly.
   */
  fun toggleLineSelection(lineId: String) {
    _state.update { state ->
      val next = if (lineId in state.selectedLineIds) {
        state.selectedLineIds - lineId
      } else {
        state.selectedLineIds + lineId
      }
      state.copy(selectedLineIds = next)
    }
  }

  /** Tick every line the server currently considers orderable. */
  fun selectAllOrderable() {
    _state.update { state ->
      state.copy(selectedLineIds = state.cart?.lines.orEmpty().filter { it.orderable }.map { it.id }.toSet())
    }
  }

  fun clearSelection() {
    _state.update { it.copy(selectedLineIds = emptySet()) }
  }

  /** Forget the "the server changed this" warnings after they have been read. */
  fun dismissNotices() {
    _state.update { it.copy(cartNotices = emptyList()) }
  }

  fun consumeBulkMessage() {
    _state.update { it.copy(bulkMessage = null) }
  }

  /** Remove every ticked line, one server call each, then re-read the badge. */
  fun removeSelected() {
    val ids = _state.value.selectedLineIds.toList()
    if (ids.isEmpty() || _state.value.bulkActionBusy || _state.value.isCartMutating) return
    _state.update { it.copy(bulkActionBusy = true) }
    viewModelScope.launch {
      var removed = 0
      var failure: String? = null
      for (id in ids) {
        when (val result = repository.removeCartLine(id)) {
          is AppResult.Success -> {
            cartCounts.record(result.value)
            removed += 1
          }
          is AppResult.Failure -> if (failure == null) failure = result.error.message
        }
      }
      _state.update {
        it.copy(
          bulkActionBusy = false,
          selectedLineIds = emptySet(),
          bulkMessage = failure
            ?: "$removed line${if (removed == 1) "" else "s"} removed from your cart.",
        )
      }
      loadCartInternal()
    }
  }

  /** Empty the basket. Each line is removed by the server, not locally. */
  fun clearCart() {
    val ids = _state.value.cart?.lines.orEmpty().map { it.id }
    if (ids.isEmpty() || _state.value.bulkActionBusy || _state.value.isCartMutating) return
    _state.update { it.copy(bulkActionBusy = true, selectedLineIds = emptySet()) }
    viewModelScope.launch {
      var failure: String? = null
      for (id in ids) {
        when (val result = repository.removeCartLine(id)) {
          is AppResult.Success -> cartCounts.record(result.value)
          is AppResult.Failure -> if (failure == null) failure = result.error.message
        }
      }
      _state.update { it.copy(bulkActionBusy = false, bulkMessage = failure ?: "Your cart is now empty.") }
      loadCartInternal()
    }
  }

  /**
   * Save every ticked line's product to favourites.
   *
   * It writes to the shared favourites store, so the hearts on the catalogue and
   * the product page agree immediately — and a product that is already saved is
   * simply left alone rather than being toggled off by accident.
   */
  fun moveSelectedToFavourites() {
    val productIds = _state.value.cart?.lines.orEmpty()
      .filter { it.id in _state.value.selectedLineIds }
      .mapNotNull { it.productId }
      .distinct()
    if (productIds.isEmpty()) {
      _state.update { it.copy(bulkMessage = "Select a line with a product to save it.") }
      return
    }
    if (_state.value.bulkActionBusy) return
    _state.update { it.copy(bulkActionBusy = true) }
    viewModelScope.launch {
      var saved = 0
      var failure: String? = null
      for (productId in productIds) {
        when (val result = favorites.toggle(productId)) {
          is AppResult.Success -> if (result.value) saved += 1
          is AppResult.Failure -> if (failure == null) failure = result.error.message
        }
      }
      _state.update {
        it.copy(
          bulkActionBusy = false,
          bulkMessage = failure
            ?: "$saved product${if (saved == 1) "" else "s"} saved to your favourites.",
        )
      }
    }
  }


  /**
   * Consume the cart's last error after a surface has shown it.
   *
   * A quick add from the catalogue's cards happens on a different screen from
   * the cart, so the message must be readable there and then dismissed — the
   * same pattern the catalogue already uses for a failed favourite toggle, and
   * the only way the same failure is not reported twice.
   */
  fun clearCartError() {
    _state.update { it.copy(cartError = null, cartErrorCode = null) }
  }

  private fun mutateCart(operation: suspend () -> AppResult<CartSnapshot>) {
    val current = _state.value
    // A lost add response may have committed. Never issue another cart write
    // against a snapshot whose server outcome is unknown; reconcile first.
    if (current.isCartMutating || current.cartLoading || current.cartNeedsRefresh) return
    _state.update { it.copy(isCartMutating = true, cartError = null, message = null, quote = null) }
    viewModelScope.launch {
      when (val result = operation()) {
        is AppResult.Success -> {
          cartCounts.record(result.value)
          _state.update { current ->
            current.copy(
              isCartMutating = false,
              cart = result.value,
              cartNotices = cartNotices(current.cart?.lines.orEmpty(), result.value.lines),
              selectedLineIds = current.selectedLineIds.filter { id ->
                result.value.lines.any { line -> line.id == id }
              }.toSet(),
              cartError = null,
              cartErrorCode = null,
              cartOffline = false,
              cartNeedsRefresh = false,
              quote = null,
              message = "Your shared cart has been updated.",
            )
          }
        }
        is AppResult.Failure -> _state.update {
          it.copy(
            isCartMutating = false,
            cartError = result.error.message,
            cartErrorCode = errorCode(result.error),
            cartOffline = result.error is AppError.Network,
            cartNeedsRefresh = it.cartNeedsRefresh || requiresCartRefresh(result.error),
          )
        }
      }
    }
  }

  private suspend fun loadCartInternal(): Boolean {
    val needsReconciliationReview = _state.value.cartNeedsRefresh
    val previous = _state.value.cart
    _state.update { it.copy(cartLoading = true, cartError = null, cartErrorCode = null) }
    return when (val result = repository.loadCart()) {
      is AppResult.Success -> {
        cartCounts.record(result.value)
        // The server re-prices and re-stocks every read, so the difference
        // between the last snapshot and this one IS the list of things that
        // changed while the shopper was away.
        val notices = cartNotices(previous?.lines.orEmpty(), result.value.lines)
        _state.update {
          it.copy(
            cartLoading = false,
            cart = result.value,
            cartNotices = notices,
            // Selection follows the cart: a line the server no longer returns
            // cannot stay ticked.
            selectedLineIds = it.selectedLineIds.filter { id ->
              result.value.lines.any { line -> line.id == id }
            }.toSet(),
            cartError = null,
            cartErrorCode = null,
            cartOffline = false,
            cartNeedsRefresh = false,
            message = if (needsReconciliationReview) {
              "The shared cart was refreshed from the server. Review its current contents before making another change."
            } else it.message,
          )
        }
        true
      }
      is AppResult.Failure -> {
        _state.update {
          it.copy(
            cartLoading = false,
            cartError = result.error.message,
            cartErrorCode = errorCode(result.error),
            cartOffline = result.error is AppError.Network,
          )
        }
        false
      }
    }
  }

  private suspend fun restorePendingOrderThenCart() {
    val requestKey = try {
      preferences.pendingOrderRequestKey()
    } catch (cancellation: CancellationException) {
      throw cancellation
    } catch (_: Exception) {
      _state.update {
        it.copy(
          cartLoading = false,
          cartError = "Saved order recovery could not be checked. Refresh after reconnecting.",
          pendingOrderUncertain = true,
        )
      }
      return
    }

    if (requestKey != null) {
      _state.update { it.copy(orderChecking = true, pendingOrderUncertain = true) }
      when (val recovery = repository.recoverOrder(requestKey)) {
        is AppResult.Success -> {
          acceptRecoveredOrder(recovery.value)
          return
        }
        is AppResult.Failure -> _state.update {
          it.copy(
            orderChecking = false,
            pendingOrderUncertain = !isNotFound(recovery.error),
            orderError = if (isNotFound(recovery.error)) {
              "A previous order response was not received. Review the cart and retry with the same safe request key."
            } else {
              "A previous order may still need confirmation. Check its status before starting another order."
            },
            orderErrorCode = errorCode(recovery.error),
          )
        }
      }
    }
    loadCartInternal()
  }

  private suspend fun refreshQuoteIfOpen() {
    if (!_state.value.checkoutOpen) return
    refreshQuote()
  }

  private suspend fun acceptConfirmedOrder(order: OrderConfirmation) {
    clearPendingKeyQuietly()
    // The order consumed the cart; the badge must not keep counting it, so the
    // store is told immediately rather than waiting for the reload below.
    cartCounts.record(CartSnapshot(emptyList(), couponCode = null, couponUnavailable = false))
    _state.update {
      it.copy(
        orderSubmitting = false,
        orderChecking = false,
        pendingOrderUncertain = false,
        orderError = null,
        orderErrorCode = null,
        confirmation = order,
        checkoutOpen = false,
        quote = null,
        cart = CartSnapshot(emptyList(), couponCode = null, couponUnavailable = false),
      )
    }
    loadCartInternal()
  }

  private suspend fun acceptRecoveredOrder(order: RetailerOrder) {
    clearPendingKeyQuietly()
    cartCounts.record(CartSnapshot(emptyList(), couponCode = null, couponUnavailable = false))
    _state.update {
      it.copy(
        orderSubmitting = false,
        orderChecking = false,
        pendingOrderUncertain = false,
        orderError = null,
        orderErrorCode = null,
        confirmation = OrderConfirmation(
          id = order.id,
          orderNumber = order.orderNumber,
          status = order.status,
          placedAt = order.placedAt,
          grandTotalPaise = order.grandTotalPaise,
          coinsUsedPaise = order.coinsUsedPaise,
          balanceAfterCoinsPaise = order.balanceAfterCoinsPaise,
          idempotentReplay = true,
        ),
        checkoutOpen = false,
        quote = null,
        cart = CartSnapshot(emptyList(), couponCode = null, couponUnavailable = false),
      )
    }
    loadCartInternal()
  }

  private suspend fun clearPendingKeyQuietly() {
    try {
      preferences.clearPendingOrderRequestKey()
    } catch (cancellation: CancellationException) {
      throw cancellation
    } catch (_: Exception) {
      // If local clearing fails, the next launch safely recovers the same order.
    }
  }

  private fun failOrder(message: String, code: ApiErrorCode? = null, uncertain: Boolean) {
    _state.update {
      it.copy(
        orderSubmitting = false,
        orderChecking = false,
        orderError = message,
        orderErrorCode = code,
        pendingOrderUncertain = uncertain,
        // A definitive server rejection did not create an order. Require a
        // fresh server cart/quote before another attempt so repricing, stock,
        // coupon and MOQ changes are visible before the user confirms again.
        quote = if (uncertain) it.quote else null,
        quoteError = if (uncertain) it.quoteError else "Refresh the shared cart and quote before trying again.",
        quoteErrorCode = if (uncertain) it.quoteErrorCode else code,
        quoteOffline = false,
      )
    }
  }

  private fun requiresCartRefresh(error: AppError): Boolean =
    error.retryable || (error as? AppError.Api)?.code == ApiErrorCode.CONFLICT

  private fun errorCode(error: AppError): ApiErrorCode? = (error as? AppError.Api)?.code

  private fun isNotFound(error: AppError): Boolean =
    (error as? AppError.Api)?.code == ApiErrorCode.NOT_FOUND

  private fun isUncertain(error: AppError): Boolean = when (error) {
    is AppError.Network, is AppError.Unexpected -> true
    is AppError.Api -> error.retryable || error.code == ApiErrorCode.CONFLICT ||
      error.code == ApiErrorCode.IDEMPOTENCY_CONFLICT
  }

  companion object {
    /**
     * Shown when checkout has no saved address to offer — both on first entry
     * and when a reload still finds none. The address book (one navigation
     * away from checkout) is where the address gets created.
     */
    const val NO_ADDRESSES_MESSAGE =
      "Add a saved delivery address or registered shop address before placing an order."
  }
}
