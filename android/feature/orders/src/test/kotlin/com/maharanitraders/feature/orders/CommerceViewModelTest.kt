package com.maharanitraders.feature.orders

import com.maharanitraders.core.common.AppError
import com.maharanitraders.core.common.AppResult
import com.maharanitraders.core.datastore.AppPreferences
import com.maharanitraders.core.datastore.PreferenceStore
import com.maharanitraders.core.model.ApiErrorCode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CommerceViewModelTest {
  private val dispatcher = StandardTestDispatcher()

  @Before
  fun setUp() = Dispatchers.setMain(dispatcher)

  @After
  fun tearDown() = Dispatchers.resetMain()

  @Test
  fun `cart quantity changes obey server MOQ and retain the last server snapshot on failure`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository()
    val preferences = AppPreferences(MemoryPreferenceStore())
    val viewModel = CartCheckoutViewModel(repository, preferences, CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()

    viewModel.setQuantity(CART_LINE.id, 5)
    assertEquals(0, repository.updateCalls.size)
    assertEquals(6, viewModel.state.value.cart?.lines?.single()?.quantity)
    assertTrue(viewModel.state.value.message.orEmpty().contains("Minimum order"))

    repository.updateResults.add(
      AppResult.Success(
        repository.cart.copy(lines = listOf(CART_LINE.copy(quantity = 7, unitPricePaise = 12_000, lineTotalPaise = 84_000))),
      ),
    )
    viewModel.increment(CART_LINE.id)
    advanceUntilIdle()
    assertEquals(7, repository.updateCalls.single().second)
    assertEquals(12_000L, viewModel.state.value.cart?.lines?.single()?.unitPricePaise)

    repository.updateResults += AppResult.Failure(AppError.Network("offline"))
    viewModel.decrement(CART_LINE.id)
    advanceUntilIdle()
    assertEquals(6, repository.updateCalls.last().second)
    assertEquals(7, viewModel.state.value.cart?.lines?.single()?.quantity)
    assertTrue(viewModel.state.value.cartOffline)
  }

  @Test
  fun `uncertain cart mutation blocks repeats until the shared cart is reloaded`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository().apply {
      addResults += AppResult.Failure(AppError.Network("response lost"))
    }
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()

    viewModel.addCartLine("pack-1", 6)
    advanceUntilIdle()
    assertEquals(1, repository.addCalls.size)
    assertTrue(viewModel.state.value.cartNeedsRefresh)

    viewModel.addCartLine("pack-1", 6)
    advanceUntilIdle()
    assertEquals("An uncertain add cannot be retried against a stale snapshot.", 1, repository.addCalls.size)

    repository.cart = initialCart.copy(lines = listOf(CART_LINE.copy(quantity = 12, lineTotalPaise = 120_000)))
    viewModel.refreshCart()
    advanceUntilIdle()
    assertFalse(viewModel.state.value.cartNeedsRefresh)
    assertEquals(12, viewModel.state.value.cart?.lines?.single()?.quantity)

    repository.addResults += AppResult.Success(repository.cart)
    viewModel.addCartLine("pack-1", 6)
    advanceUntilIdle()
    assertEquals(2, repository.addCalls.size)
  }

  @Test
  fun `removing the selected lines sends one server removal each and clears the tick`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository()
    val viewModel = CartCheckoutViewModel(
      repository,
      AppPreferences(MemoryPreferenceStore()),
      CartCountStore(repository),
      RecordingFavoriteToggler(),
    )
    advanceUntilIdle()

    viewModel.toggleLineSelection("line-1")
    assertEquals(setOf("line-1"), viewModel.state.value.selectedLineIds)

    viewModel.removeSelected()
    advanceUntilIdle()

    // Removed by the SERVER, one call per line: a local deletion could disagree
    // with the basket the checkout will quote.
    assertEquals(listOf("line-1"), repository.removeCalls)
    assertTrue(viewModel.state.value.selectedLineIds.isEmpty())
    assertTrue(viewModel.state.value.bulkMessage.orEmpty().contains("1 line"))
  }

  @Test
  fun `saving a line to favourites names the product the server row carries`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository()
    val favorites = RecordingFavoriteToggler()
    val viewModel = CartCheckoutViewModel(
      repository,
      AppPreferences(MemoryPreferenceStore()),
      CartCountStore(repository),
      favorites,
    )
    advanceUntilIdle()

    viewModel.toggleLineSelection("line-1")
    viewModel.moveSelectedToFavourites()
    advanceUntilIdle()

    assertEquals(listOf("product-1"), favorites.toggled)
  }

  @Test
  fun `the server's own changes are reported as warnings and never applied silently`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository()
    val viewModel = CartCheckoutViewModel(
      repository,
      AppPreferences(MemoryPreferenceStore()),
      CartCountStore(repository),
      RecordingFavoriteToggler(),
    )
    advanceUntilIdle()
    assertTrue(viewModel.state.value.cartNotices.isEmpty())

    // While the shopper was away the server re-priced the line and the pack
    // went out of stock. The basket on screen is now stale — and the app must
    // say so rather than quietly swapping the numbers.
    repository.cart = initialCart.copy(
      lines = listOf(
        CART_LINE.copy(
          unitPricePaise = 11_500,
          lineTotalPaise = 69_000,
          availability = "out_of_stock",
          orderable = false,
          message = "Out of stock right now.",
        ),
      ),
    )
    viewModel.refreshCart()
    advanceUntilIdle()

    val notices = viewModel.state.value.cartNotices
    assertTrue(notices.any { it.kind == CartNoticeKind.PRICE_CHANGED })
    assertTrue(notices.any { it.kind == CartNoticeKind.STOCK_CHANGED })
    assertTrue(notices.any { it.kind == CartNoticeKind.NOT_ORDERABLE })
    // The line is still in the cart: the shopper decides, the app does not.
    assertEquals(1, viewModel.state.value.cart?.lines?.size)
  }

  @Test
  fun `checkout refresh reloads the shared cart before requesting a replacement quote`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository()
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()
    viewModel.beginCheckout()
    advanceUntilIdle()
    assertEquals(1, repository.quoteCalls.size)

    repository.cart = initialCart.copy(lines = listOf(CART_LINE.copy(quantity = 8, lineTotalPaise = 80_000)))
    viewModel.refreshCheckout()
    advanceUntilIdle()

    assertEquals(8, repository.quoteCalls.last().first.single().quantity)
    assertEquals(8, viewModel.state.value.cart?.lines?.single()?.quantity)
    assertTrue(repository.loadCartCalls >= 2)
  }

  @Test
  fun `opening the cart re-reads the server so a line added elsewhere appears`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository()
    val cartCounts = CartCountStore(repository)
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), cartCounts, RecordingFavoriteToggler())
    advanceUntilIdle()
    val readsAfterFirstOpen = repository.loadCartCalls

    // Another surface (a home or catalogue card, an order reorder, a restored
    // saved cart, or the web shop) added a line. This ViewModel still holds the
    // snapshot it read when the tab last appeared.
    repository.cart = initialCart.copy(
      lines = initialCart.lines + CART_LINE.copy(id = "line-2", quantity = 2, lineTotalPaise = 20_000),
      lineCount = 2,
      itemCount = 8,
    )
    viewModel.refreshCartOnOpen()
    advanceUntilIdle()

    assertEquals(readsAfterFirstOpen + 1, repository.loadCartCalls)
    assertEquals(listOf("line-1", "line-2"), viewModel.state.value.cart?.lines?.map { it.id })
    // One cart, one count: the badge moves with the same server response the
    // screen renders.
    assertEquals(2, cartCounts.state.value.lineCount)
    assertEquals(8, cartCounts.state.value.itemCount)
  }

  @Test
  fun `opening the cart during a change in flight never fetches a competing snapshot`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository()
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()
    val readsBefore = repository.loadCartCalls

    // A cart write is in flight: the server's answer to it is the newest truth,
    // so an appearance must not race a read against it.
    viewModel.addCartLine("pack-1", 6)
    viewModel.refreshCartOnOpen()
    advanceUntilIdle()

    assertEquals(readsBefore, repository.loadCartCalls)
    assertEquals(1, repository.addCalls.size)

    // The guard is transient: the next appearance reads normally, so a quick add
    // made while the cart tab was closed still shows up on the following open.
    viewModel.refreshCartOnOpen()
    advanceUntilIdle()
    assertEquals(readsBefore + 1, repository.loadCartCalls)
  }

  @Test
  fun `opening the cart while the first read is still running does not double-fetch`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository()
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), CartCountStore(repository), RecordingFavoriteToggler())

    // No advanceUntilIdle: the initial read is still in flight, and the screen
    // composes at exactly this moment.
    viewModel.refreshCartOnOpen()
    advanceUntilIdle()

    assertEquals(1, repository.loadCartCalls)
  }

  @Test
  fun `reloadAddressesIfStale picks up an address created in the address book`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository().apply {
      // First read (checkout entry): the retailer has no saved address yet.
      addressResults += AppResult.Success(emptyList())
    }
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()
    viewModel.beginCheckout()
    advanceUntilIdle()

    assertNull(viewModel.state.value.selectedAddressId)
    assertEquals(
      CartCheckoutViewModel.NO_ADDRESSES_MESSAGE,
      viewModel.state.value.quoteError,
    )
    assertTrue(repository.quoteCalls.isEmpty())

    // The retailer adds their first address in the address book and comes
    // back: checkout re-reads the server list and becomes orderable.
    repository.addressResults += AppResult.Success(listOf(address))
    viewModel.reloadAddressesIfStale()
    advanceUntilIdle()

    assertEquals(2, repository.addressCalls)
    assertEquals(address.id, viewModel.state.value.selectedAddressId)
    assertTrue(viewModel.state.value.hasAddressSelection)
    assertNull(viewModel.state.value.quoteError)
    assertEquals(address.id, repository.quoteCalls.single().second)
  }

  @Test
  fun `reloadAddressesIfStale keeps an unchanged selection without a redundant quote`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository()
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()
    viewModel.beginCheckout()
    advanceUntilIdle()
    assertEquals(1, repository.quoteCalls.size)
    assertEquals(address.id, viewModel.state.value.selectedAddressId)

    // Returning from the address book with no changes must not re-quote.
    repository.addressResults += AppResult.Success(listOf(address))
    viewModel.reloadAddressesIfStale()
    advanceUntilIdle()

    assertEquals(2, repository.addressCalls)
    assertEquals(1, repository.quoteCalls.size)
    assertEquals(address.id, viewModel.state.value.selectedAddressId)
    assertTrue(viewModel.state.value.hasAddressSelection)
  }

  @Test
  fun `reloadAddressesIfStale reselects and re-quotes when the selected address vanished`() = runTest(dispatcher) {
    val replacement = address.copy(id = "address-2", label = "Warehouse", isDefault = true)
    val repository = FakeCommerceRepository()
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()
    viewModel.beginCheckout()
    advanceUntilIdle()
    assertEquals(address.id, viewModel.state.value.selectedAddressId)

    repository.addressResults += AppResult.Success(listOf(replacement))
    viewModel.reloadAddressesIfStale()
    advanceUntilIdle()

    assertEquals(replacement.id, viewModel.state.value.selectedAddressId)
    assertTrue(viewModel.state.value.hasAddressSelection)
    // The quote must be re-requested for the new address — the old one was
    // priced for an address that no longer belongs to this selection.
    assertEquals(2, repository.quoteCalls.size)
    assertEquals(replacement.id, repository.quoteCalls.last().second)
  }

  @Test
  fun `reloadAddressesIfStale does nothing outside checkout`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository()
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()

    viewModel.reloadAddressesIfStale()
    advanceUntilIdle()

    assertEquals(0, repository.addressCalls)
    assertFalse(viewModel.state.value.checkoutOpen)
  }

  @Test
  fun `address loading failure can be retried without a quote or stale address`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository().apply {
      addressResults += AppResult.Failure(AppError.Network("offline"))
    }
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()

    viewModel.beginCheckout()
    advanceUntilIdle()
    assertNull(viewModel.state.value.quote)
    assertFalse(viewModel.state.value.hasAddressSelection)

    viewModel.refreshCheckout()
    advanceUntilIdle()

    assertEquals(2, repository.addressCalls)
    assertTrue(viewModel.state.value.hasAddressSelection)
    assertEquals(CommerceViewModelTest.quote, viewModel.state.value.quote)
  }

  @Test
  fun `definitive stock rejection requires a fresh cart and quote before another submit`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository().apply {
      placeResults += AppResult.Failure(AppError.Api(ApiErrorCode.INSUFFICIENT_STOCK, "Stock changed."))
    }
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(MemoryPreferenceStore()), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()
    viewModel.beginCheckout()
    advanceUntilIdle()

    viewModel.submitOrder()
    advanceUntilIdle()
    assertNull(viewModel.state.value.quote)
    assertTrue(viewModel.state.value.quoteError.orEmpty().contains("Refresh the shared cart"))
    assertEquals(1, repository.quoteCalls.size)

    viewModel.refreshCheckout()
    advanceUntilIdle()
    assertEquals(2, repository.quoteCalls.size)
    assertEquals(CommerceViewModelTest.quote, viewModel.state.value.quote)
  }

  @Test
  fun `stale quote or stock conflict clears the quote and cannot be submitted`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository().apply {
      quoteResults += AppResult.Failure(
        AppError.Api(ApiErrorCode.CONFLICT, "Availability changed. Refresh the quote."),
      )
    }
    val preferences = AppPreferences(MemoryPreferenceStore())
    val viewModel = CartCheckoutViewModel(repository, preferences, CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()

    viewModel.beginCheckout()
    advanceUntilIdle()

    assertNull(viewModel.state.value.quote)
    assertEquals(ApiErrorCode.CONFLICT, viewModel.state.value.quoteErrorCode)
    assertEquals(1, repository.quoteCalls.size)
    viewModel.submitOrder()
    advanceUntilIdle()
    assertTrue(repository.placeCalls.isEmpty())
  }

  @Test
  fun `uncertain submit keeps the key and cart until recovery confirms the committed order`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository().apply {
      commitCartOnNetworkFailure = true
      placeResults += AppResult.Failure(AppError.Network("response lost"))
      recoveryResults += AppResult.Success(actualOrder)
    }
    val store = MemoryPreferenceStore()
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(store), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()
    viewModel.beginCheckout()
    advanceUntilIdle()

    viewModel.submitOrder()
    advanceUntilIdle()
    val savedKey = store.getString("pending_order_request")
    assertTrue(!savedKey.isNullOrBlank())
    assertTrue(viewModel.state.value.pendingOrderUncertain)
    // The client keeps its last cart snapshot; it does not pretend success or
    // clear the basket just because the request may have reached the server.
    assertEquals(1, viewModel.state.value.cart?.lines?.size)
    assertNull(viewModel.state.value.confirmation)

    viewModel.checkPendingOrder()
    advanceUntilIdle()

    assertEquals(1, repository.placeCalls.size)
    assertEquals(listOf(savedKey), repository.recoveryCalls)
    assertEquals("order-actual", viewModel.state.value.confirmation?.id)
    assertEquals("processing", viewModel.state.value.confirmation?.status)
    assertEquals("2026-10-03T10:00:00Z", viewModel.state.value.confirmation?.placedAt)
    assertFalse(viewModel.state.value.pendingOrderUncertain)
    assertNull(store.getString("pending_order_request"))
    assertTrue(viewModel.state.value.cart?.lines.isNullOrEmpty())
  }

  @Test
  fun `a 404 recovery retries only with the identical persisted idempotency key`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository().apply {
      placeResults += AppResult.Failure(AppError.Network("timeout"))
      placeResults += AppResult.Success(confirmedOrder)
      recoveryResults += AppResult.Failure(AppError.Api(ApiErrorCode.NOT_FOUND, "No completed order yet."))
    }
    val store = MemoryPreferenceStore()
    val viewModel = CartCheckoutViewModel(repository, AppPreferences(store), CartCountStore(repository), RecordingFavoriteToggler())
    advanceUntilIdle()
    viewModel.beginCheckout()
    advanceUntilIdle()

    viewModel.submitOrder()
    advanceUntilIdle()
    val firstKey = repository.placeCalls.single().requestKey
    assertEquals(firstKey, store.getString("pending_order_request"))
    assertTrue(viewModel.state.value.pendingOrderUncertain)

    viewModel.submitOrder()
    advanceUntilIdle()

    assertEquals(2, repository.placeCalls.size)
    assertEquals(firstKey, repository.placeCalls[1].requestKey)
    assertEquals(confirmedOrder.id, viewModel.state.value.confirmation?.id)
    assertNull(store.getString("pending_order_request"))
    assertTrue(viewModel.state.value.cart?.lines.isNullOrEmpty())
  }

  @Test
  fun `history keeps actual server statuses items and timestamps while paging without duplicate ids`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository().apply {
      historyResults += AppResult.Success(
        OrderHistoryPage(orders = listOf(actualOrder), nextCursor = "cursor-2", hasMore = true),
      )
      historyResults += AppResult.Success(
        OrderHistoryPage(
          orders = listOf(actualOrder.copy(status = "delivered"), secondActualOrder),
          nextCursor = null,
          hasMore = false,
        ),
      )
    }
    val viewModel = OrderHistoryViewModel(repository)
    advanceUntilIdle()

    assertEquals("processing", viewModel.state.value.orders.single().status)
    assertEquals("2026-10-03T10:00:00Z", viewModel.state.value.orders.single().placedAt)
    assertEquals("Rice", viewModel.state.value.orders.single().items.single().productName)
    assertTrue(viewModel.state.value.hasMore)

    viewModel.loadMore()
    advanceUntilIdle()

    assertEquals(listOf("order-actual", "order-next"), viewModel.state.value.orders.map { it.id })
    assertEquals("processing", viewModel.state.value.orders.first().status)
    assertEquals("delivered", viewModel.state.value.orders.last().status)
    assertEquals("2026-10-02T09:00:00Z", viewModel.state.value.orders.last().placedAt)
    assertFalse(viewModel.state.value.hasMore)
  }

  @Test
  fun `failed history refresh preserves the loaded page and its pagination cursor`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository().apply {
      historyResults += AppResult.Success(
        OrderHistoryPage(listOf(actualOrder), nextCursor = "cursor-2", hasMore = true),
      )
      historyResults += AppResult.Failure(AppError.Network("refresh offline"))
      historyResults += AppResult.Success(OrderHistoryPage(listOf(secondActualOrder), null, false))
    }
    val viewModel = OrderHistoryViewModel(repository)
    advanceUntilIdle()
    viewModel.refresh()
    advanceUntilIdle()

    assertEquals(listOf("order-actual"), viewModel.state.value.orders.map { it.id })
    assertEquals("cursor-2", viewModel.state.value.nextCursor)
    assertTrue(viewModel.state.value.hasMore)
    assertTrue(viewModel.state.value.offline)

    viewModel.loadMore()
    advanceUntilIdle()
    assertEquals(listOf(null, null, "cursor-2"), repository.historyCursors)
    assertEquals(listOf("order-actual", "order-next"), viewModel.state.value.orders.map { it.id })
  }

  @Test
  fun `history reports network failure instead of creating placeholder orders`() = runTest(dispatcher) {
    val repository = FakeCommerceRepository().apply {
      historyResults += AppResult.Failure(AppError.Network("offline"))
    }
    val viewModel = OrderHistoryViewModel(repository)
    advanceUntilIdle()

    assertTrue(viewModel.state.value.offline)
    assertTrue(viewModel.state.value.orders.isEmpty())
    assertFalse(viewModel.state.value.loading)
  }

  private class MemoryPreferenceStore : PreferenceStore {
    private val values = mutableMapOf<String, Any>()

    override suspend fun getString(key: String): String? = values[key] as? String
    override suspend fun putString(key: String, value: String) { values[key] = value }
    override suspend fun getBoolean(key: String): Boolean? = values[key] as? Boolean
    override suspend fun putBoolean(key: String, value: Boolean) { values[key] = value }
    override suspend fun getLong(key: String): Long? = values[key] as? Long
    override suspend fun putLong(key: String, value: Long) { values[key] = value }
    override suspend fun remove(key: String) { values.remove(key) }
  }

  private class FakeCommerceRepository : CommerceRepository {
    var cart: CartSnapshot = CommerceViewModelTest.Companion.initialCart
    var loadCartCalls: Int = 0
    var addressCalls: Int = 0
    val addCalls = mutableListOf<Pair<String, Int>>()
    val addResults = mutableListOf<AppResult<CartSnapshot>>()
    val addressResults = mutableListOf<AppResult<List<DeliveryAddress>>>()
    val historyCursors = mutableListOf<String?>()
    val updateCalls = mutableListOf<Pair<String, Int>>()
    val placeCalls = mutableListOf<PlaceCall>()
    val recoveryCalls = mutableListOf<String>()
    val quoteCalls = mutableListOf<Pair<List<CartLineIntent>, String?>>()
    val updateResults = mutableListOf<AppResult<CartSnapshot>>()
    val placeResults = mutableListOf<AppResult<OrderConfirmation>>()
    val recoveryResults = mutableListOf<AppResult<RetailerOrder>>()
    val quoteResults = mutableListOf<AppResult<CheckoutQuote>>()
    val historyResults = mutableListOf<AppResult<OrderHistoryPage>>()
    val createAddressCalls = mutableListOf<AddressDraft>()
    val updateAddressCalls = mutableListOf<Pair<String, AddressDraft>>()
    val deleteAddressCalls = mutableListOf<String>()
    val setDefaultAddressCalls = mutableListOf<String>()
    var commitCartOnNetworkFailure: Boolean = false

    override suspend fun loadCart(): AppResult<CartSnapshot> {
      loadCartCalls += 1
      return AppResult.Success(cart)
    }
    override suspend fun addCartLine(packId: String, quantity: Int): AppResult<CartSnapshot> {
      addCalls += packId to quantity
      return if (addResults.isNotEmpty()) addResults.removeAt(0) else AppResult.Success(cart)
    }
    override suspend fun updateCartLine(lineId: String, quantity: Int): AppResult<CartSnapshot> {
      updateCalls += lineId to quantity
      return if (updateResults.isNotEmpty()) updateResults.removeAt(0) else AppResult.Success(cart)
    }
    val removeCalls = mutableListOf<String>()

    override suspend fun removeCartLine(lineId: String): AppResult<CartSnapshot> {
      removeCalls += lineId
      return AppResult.Success(cart)
    }
    override suspend fun loadAddresses(): AppResult<List<DeliveryAddress>> {
      addressCalls += 1
      return if (addressResults.isNotEmpty()) addressResults.removeAt(0)
      else AppResult.Success(listOf(CommerceViewModelTest.Companion.address))
    }
    override suspend fun createAddress(draft: AddressDraft): AppResult<List<DeliveryAddress>> {
      createAddressCalls += draft
      return AppResult.Success(listOf(CommerceViewModelTest.Companion.address))
    }
    override suspend fun updateAddress(addressId: String, draft: AddressDraft): AppResult<List<DeliveryAddress>> {
      updateAddressCalls += addressId to draft
      return AppResult.Success(listOf(CommerceViewModelTest.Companion.address))
    }
    override suspend fun deleteAddress(addressId: String): AppResult<List<DeliveryAddress>> {
      deleteAddressCalls += addressId
      return AppResult.Success(emptyList())
    }
    override suspend fun setDefaultAddress(addressId: String): AppResult<List<DeliveryAddress>> {
      setDefaultAddressCalls += addressId
      return AppResult.Success(listOf(CommerceViewModelTest.Companion.address))
    }
    override suspend fun applyCoupon(code: String): AppResult<CouponApplication> = AppResult.Success(CouponApplication(code, 0))
    override suspend fun removeCoupon(): AppResult<Unit> = AppResult.Success(Unit)
    override suspend fun quote(lines: List<CartLineIntent>, addressId: String?, useCoins: Boolean): AppResult<CheckoutQuote> {
      quoteCalls += lines to addressId
      return if (quoteResults.isNotEmpty()) quoteResults.removeAt(0) else AppResult.Success(CommerceViewModelTest.Companion.quote)
    }
    override suspend fun placeOrder(
      requestKey: String,
      lines: List<CartLineIntent>,
      addressId: String?,
      notes: String,
      useCoins: Boolean,
    ): AppResult<OrderConfirmation> {
      placeCalls += PlaceCall(requestKey, lines, addressId, notes)
      val result = if (placeResults.isNotEmpty()) placeResults.removeAt(0) else AppResult.Success(CommerceViewModelTest.Companion.confirmedOrder)
      if (result is AppResult.Success || (commitCartOnNetworkFailure && result is AppResult.Failure && result.error is AppError.Network)) {
        cart = cart.copy(lines = emptyList(), couponCode = null)
      }
      return result
    }
    override suspend fun recoverOrder(requestKey: String): AppResult<RetailerOrder> {
      recoveryCalls += requestKey
      val result = if (recoveryResults.isNotEmpty()) recoveryResults.removeAt(0)
      else AppResult.Failure(AppError.Api(ApiErrorCode.NOT_FOUND, "No completed order."))
      if (result is AppResult.Success) cart = cart.copy(lines = emptyList(), couponCode = null)
      return result
    }
    override suspend fun orderHistory(cursor: String?): AppResult<OrderHistoryPage> {
      historyCursors += cursor
      return if (historyResults.isNotEmpty()) historyResults.removeAt(0)
      else AppResult.Success(OrderHistoryPage(emptyList(), null, false))
    }
    val detailCalls = mutableListOf<String>()
    val detailResults = mutableListOf<AppResult<RetailerOrder>>()
    val invoiceCalls = mutableListOf<String>()
    val invoiceResults = mutableListOf<AppResult<OrderInvoice>>()
    val deliveryCalls = mutableListOf<String>()
    val deliveryResults = mutableListOf<AppResult<OrderDelivery>>()
    val reorderCalls = mutableListOf<List<CartLineIntent>>()
    val reorderResults = mutableListOf<AppResult<ReorderOutcome>>()

    override suspend fun orderDetail(orderId: String): AppResult<RetailerOrder> {
      detailCalls += orderId
      return if (detailResults.isNotEmpty()) detailResults.removeAt(0)
      else AppResult.Failure(AppError.Api(ApiErrorCode.NOT_FOUND, "This order could not be found."))
    }
    override suspend fun orderInvoice(orderId: String): AppResult<OrderInvoice> {
      invoiceCalls += orderId
      return if (invoiceResults.isNotEmpty()) invoiceResults.removeAt(0)
      else AppResult.Failure(AppError.Api(ApiErrorCode.NOT_FOUND, "This invoice could not be found."))
    }
    override suspend fun orderDelivery(orderId: String): AppResult<OrderDelivery> {
      deliveryCalls += orderId
      return if (deliveryResults.isNotEmpty()) deliveryResults.removeAt(0)
      else AppResult.Failure(AppError.Api(ApiErrorCode.NOT_FOUND, "This delivery record could not be found."))
    }
    override suspend fun reorderLines(intents: List<CartLineIntent>): AppResult<ReorderOutcome> {
      reorderCalls += intents
      val result = if (reorderResults.isNotEmpty()) reorderResults.removeAt(0)
      else AppResult.Success(ReorderOutcome(intents.size, intents.size, cart))
      if (result is AppResult.Success) {
        result.value.cart?.let { snapshot -> cart = snapshot }
      }
      return result
    }
  }

  private data class PlaceCall(
    val requestKey: String,
    val lines: List<CartLineIntent>,
    val addressId: String?,
    val notes: String,
  )

  private companion object {
    val CART_LINE = CartLine(
      id = "line-1",
      packId = "pack-1",
      productId = "product-1",
      productName = "Rice",
      packName = "Small pack",
      quantity = 6,
      quantityUnit = "pieces",
      quantityIncrement = 1,
      moq = 6,
      unitsPerCase = 12,
      unitPricePaise = 10_000,
      lineTotalPaise = 60_000,
      gstPercent = 5.0,
      availability = "in_stock",
      orderable = true,
      message = null,
    )
    val initialCart = CartSnapshot(listOf(CART_LINE), couponCode = null, couponUnavailable = false)
    val address = DeliveryAddress(
      id = "address-1",
      label = "Shop",
      line = "Market Road, Patna",
      receiverName = "Shop Owner",
      phone = "9000000000",
      isDefault = true,
    )
    val quote = CheckoutQuote(
      lines = listOf(
        QuoteLine(
          packId = "pack-1",
          productId = "product-1",
          productName = "Rice",
          packName = "Small pack",
          quantity = 6,
          quantityUnit = "pieces",
          moq = 6,
          unitsPerCase = 12,
          unitPricePaise = 10_000,
          lineTotalPaise = 60_000,
          gstPercent = 5.0,
          availability = "in_stock",
          orderable = true,
        ),
      ),
      subtotalPaise = 57_143,
      gstTotalPaise = 2_857,
      discountTotalPaise = 0,
      grandTotalPaise = 60_000,
      coinsBalancePaise = 0,
      coinsUsedPaise = 0,
      balanceAfterCoinsPaise = 0,
      couponCode = null,
      address = address,
    )
    val actualOrder = RetailerOrder(
      id = "order-actual",
      orderNumber = "MK-20261003-00001",
      status = "processing",
      subtotalPaise = 57_143,
      gstTotalPaise = 2_857,
      discountTotalPaise = 0,
      grandTotalPaise = 60_000,
      placedAt = "2026-10-03T10:00:00Z",
      updatedAt = "2026-10-03T10:00:00Z",
      notes = "Leave at shop",
      shippingAddressLine = "Market Road, Patna",
      items = listOf(
        OrderItem(
          id = "item-actual",
          productId = "product-1",
          packId = "pack-1",
          productName = "Rice",
          packName = "Small pack",
          quantity = 6,
          quantityUnit = "pieces",
          quantityPieces = 6,
          unitsPerCase = 12,
          unitPricePaise = 10_000,
          gstPercent = 5.0,
          lineTotalPaise = 60_000,
        ),
      ),
      coinsUsedPaise = 0,
      balanceAfterCoinsPaise = 0,
    )
    val secondActualOrder = actualOrder.copy(
      id = "order-next",
      orderNumber = "MK-20261002-00002",
      status = "delivered",
      placedAt = "2026-10-02T09:00:00Z",
      updatedAt = "2026-10-03T09:00:00Z",
    )
    val confirmedOrder = OrderConfirmation(
      id = "order-confirmed",
      orderNumber = "MK-20261004-00001",
      status = "pending",
      placedAt = "2026-10-04T10:00:00Z",
      grandTotalPaise = 60_000,
      coinsUsedPaise = 0,
      balanceAfterCoinsPaise = 0,
      idempotentReplay = false,
    )
  }
}
