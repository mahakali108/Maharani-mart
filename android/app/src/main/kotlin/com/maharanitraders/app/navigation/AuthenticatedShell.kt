package com.maharanitraders.app.navigation

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.NavigationDrawerItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScaffoldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.maharanitraders.app.ui.AccountScreen
import com.maharanitraders.app.ui.HomeDashboardViewModel
import com.maharanitraders.app.ui.SessionHomeScreen
import com.maharanitraders.app.ui.ShellBadgesViewModel
import com.maharanitraders.app.ui.UnsupportedAccountScreen
import com.maharanitraders.app.ui.greetingFor
import com.maharanitraders.app.ui.homeQuickActions
import com.maharanitraders.core.common.SystemTimeSource
import com.maharanitraders.core.designsystem.IsoDateDisplay
import com.maharanitraders.core.designsystem.components.MahaBazarAppBarSurface
import com.maharanitraders.core.designsystem.components.AccountGlyph
import com.maharanitraders.core.designsystem.components.BackGlyph
import com.maharanitraders.core.designsystem.components.BellGlyph
import com.maharanitraders.core.designsystem.components.BrandGlyph
import com.maharanitraders.core.designsystem.components.CartGlyph
import com.maharanitraders.core.designsystem.components.CategoryGlyph
import com.maharanitraders.core.designsystem.components.CrownGlyph
import com.maharanitraders.core.designsystem.components.HeaderIconButton
import com.maharanitraders.core.designsystem.components.HomeGlyph
import com.maharanitraders.core.designsystem.components.MahaBazarBottomBar
import com.maharanitraders.core.designsystem.components.MahaBazarBottomBarItem
import com.maharanitraders.core.designsystem.components.MahaBazarGradients
import com.maharanitraders.core.designsystem.components.MahaBazarWordmark
import com.maharanitraders.core.designsystem.components.MaharaniSearchBar
import com.maharanitraders.core.designsystem.components.MenuGlyph
import com.maharanitraders.core.designsystem.components.OrdersGlyph
import com.maharanitraders.core.designsystem.components.UnavailableFeatureState
import com.maharanitraders.core.designsystem.labels.label
import com.maharanitraders.core.designsystem.theme.MaharaniDimens
import com.maharanitraders.core.designsystem.theme.MaharaniPalette
import com.maharanitraders.core.designsystem.theme.MaharaniThemeTokens
import com.maharanitraders.core.model.SessionSnapshot
import com.maharanitraders.core.model.UserRole
import com.maharanitraders.feature.catalog.CatalogTab
import com.maharanitraders.feature.catalog.ProductDetailViewModel
import com.maharanitraders.feature.catalog.ui.BeautyZoneScreen
import com.maharanitraders.feature.catalog.ui.CatalogScreen
import com.maharanitraders.feature.catalog.ui.FavoritesScreen
import com.maharanitraders.feature.catalog.ui.HomeScreenTags
import com.maharanitraders.feature.catalog.ui.ProductDetailScreen
import com.maharanitraders.feature.catalog.ui.RetailerHomeScreen
import com.maharanitraders.feature.engagement.ManagedPageViewModel
import com.maharanitraders.feature.engagement.ui.CouponsScreen
import com.maharanitraders.feature.engagement.ui.HelpScreen
import com.maharanitraders.feature.engagement.ui.LegalCentreScreen
import com.maharanitraders.feature.engagement.ui.ManagedPageScreen
import com.maharanitraders.feature.engagement.ui.NotificationPreferencesScreen
import com.maharanitraders.feature.engagement.ui.NotificationsScreen
import com.maharanitraders.feature.engagement.ui.PurchaseReportsScreen
import com.maharanitraders.feature.engagement.ui.RetailerProfileScreen
import com.maharanitraders.feature.engagement.ui.SchemesScreen
import com.maharanitraders.feature.engagement.ui.SecurityScreen
import com.maharanitraders.feature.engagement.ui.SupportScreen
import com.maharanitraders.feature.engagement.ui.WalletScreen
import com.maharanitraders.feature.orders.CartCheckoutViewModel
import com.maharanitraders.feature.orders.OrderDetailViewModel
import com.maharanitraders.feature.orders.ui.AddressBookScreen
import com.maharanitraders.feature.orders.ui.BuyAgainScreen
import com.maharanitraders.feature.orders.ui.CartScreen
import com.maharanitraders.feature.orders.ui.OrderDeliveryScreen
import com.maharanitraders.feature.orders.ui.OrderDetailScreen
import com.maharanitraders.feature.orders.ui.OrderHistoryScreen
import com.maharanitraders.feature.orders.ui.OrderInvoiceScreen
import com.maharanitraders.feature.orders.ui.QuickOrderScreen
import com.maharanitraders.feature.orders.ui.SavedCartsScreen
import kotlinx.coroutines.launch

/** Test tags for the shell, used by Compose UI tests added in later phases. */
object ShellTags {
  const val DRAWER_CONTENT = "shell_drawer"
  const val OPEN_DRAWER = "shell_open_drawer"
  const val SIGN_OUT = "shell_sign_out"
  const val OPEN_ACCOUNT = "shell_open_account"
  const val ACCOUNT_SHEET = "shell_account_sheet"
  const val BRAND = "shell_brand"
  const val GREETING = "shell_greeting"
  const val BOTTOM_BAR = "shell_bottom_bar"
  const val CART_BADGE = "shell_cart_badge"
  const val NOTIFICATIONS = "shell_notifications"
  const val NOTIFICATIONS_BADGE = "shell_notifications_badge"

  /**
   * The small "maharani" wordmark that appears in the collapsed home header.
   * Present only while collapsed — its absence at the top of the list is how a
   * test proves the full header is restored.
   */
  const val COMPACT_BRAND = "shell_compact_brand"
}

/**
 * The filters the home screen hands to the catalogue when the shopper searches
 * or taps a category / brand.
 *
 * A value object rather than navigation arguments on purpose: the catalogue
 * destination keeps one stable route, so bottom-bar selection state and
 * back-stack identity do not depend on what the shopper last typed.
 */
data class CatalogRequest(
  val search: String = "",
  val categoryId: String? = null,
  val brandId: String? = null,
  val brandLabel: String? = null,
  /** Which pane to open on. A home rail's "View all" lands on the pane it summarises. */
  val tab: CatalogTab = CatalogTab.PRODUCTS,
  /**
   * Open already narrowed to the server's own offer filter — the home Deals
   * rail's "Shop offers". Part of the request rather than a second route, so the
   * full list is the rail continued and cannot drift from it.
   */
  val offersOnly: Boolean = false,
)

/**
 * The five tabs of the shopping bottom bar, in the order they are drawn.
 *
 * THIS LIST IS THE ORDER. The destination table is grouped by workspace, not by
 * how a shopper thinks, so the bar reads the order from here (`mapNotNull` below)
 * rather than from wherever the routes happen to sit in that table.
 *
 * `Home | Catalog | Brands | Orders | Cart`:
 *
 * - `BRANDS` earns a tab because brand is how a shopkeeper restocks — "my
 *   flour", "my oil" — and it opens the SAME catalogue on its Brands pane, so a
 *   brand-filtered list cannot price or stock differently from a category-filtered
 *   one. `CATEGORIES` stays a drawer entry: a category is one hop from the home
 *   rail and from the catalogue's own tab strip, and six tabs do not fit 360dp.
 * - `CART` moves last, where the thumb already is on a shopping bar, and keeps
 *   its live line-count badge.
 * - `ACCOUNT` leaves the bar but stays one tap away in the app bar on every
 *   screen (and in the drawer). The account is visited, not shopped; the bar is
 *   for shopping.
 *
 * A route the session may not open is dropped by `mapNotNull`, so the bar can
 * never offer a tab that is a dead end for this role.
 */
private val BOTTOM_NAV_ROUTES = listOf(
  MaharaniRoutes.HOME,
  MaharaniRoutes.CATALOG,
  MaharaniRoutes.BRANDS,
  MaharaniRoutes.ORDERS,
  MaharaniRoutes.CART,
)

/**
 * The signed-in shell: one drawer, one bottom bar, one navigation graph, all
 * role-shaped.
 *
 * Every entry comes from [MaharaniRouter], so the bar, the drawer and the graph
 * can never disagree with the server's policy. Unshipped destinations render
 * [UnavailableFeatureState]. Phase E cart, checkout and history use the existing
 * authenticated API; the app never fabricates a basket, price, payment or order.
 *
 * Role awareness is preserved exactly as before: a retailer lands on the
 * shopping home, every other role keeps the session home that shows the account
 * and the workspaces the server allowed. Nothing here decides a permission —
 * that stays with the server, and every protected API call is re-checked there.
 */
/** Repository/UI injection seam for rendering tests; production passes null.
 * Contains no fixture or default data. The same NavHost, bars and padding render. */
internal interface ShellRenderSource {
  val cartCount: Int?
  val unreadCount: Int?
  @Composable fun Content(route: String, request: CatalogRequest, navigate: (String) -> Unit)
}

@Composable
internal fun AuthenticatedShell(
  snapshot: SessionSnapshot,
  onSignOut: () -> Unit,
  renderSource: ShellRenderSource? = null,
) {
  when (val routing = remember(snapshot) { MaharaniRouter.resolveSession(snapshot) }) {
    is SessionRouting.Unsupported -> UnsupportedAccountScreen(routing.reason, onSignOut)
    is SessionRouting.Ready -> RoutedShell(snapshot, routing, onSignOut, renderSource)
  }
}

/**
 * How far the home header has collapsed.
 *
 * WHY THIS IS A CLASS AND NOT TWO `remember { mutableStateOf }`s
 * A [NestedScrollConnection] is remembered once and keeps whatever it captured at
 * creation, so a connection that closed over a `var compactHeader` would keep
 * writing to the first composition's copy forever. Holding the state in one
 * remembered object means the connection, the header and the tests all read the
 * same instance no matter how often the shell recomposes.
 *
 * THE RULE, IN WORDS
 *  - Scrolling DOWN (the finger moving up, positive scroll delta) accumulates; it
 *    collapses the big header once the shopper is clearly reading, not on the
 *    first pixel of an accidental nudge.
 *  - Scrolling UP expands IMMEDIATELY. Reaching for the menu, the cart or the
 *    account is the moment the header is needed, and waiting for a threshold
 *    there would make the bar feel stuck.
 *  - Reaching the top always restores the full header, even if the shopper got
 *    there by flinging (see [atTop]).
 */
/**
 * Not private: `HeaderCollapseStateTest` drives this state machine directly, and
 * a private class cannot be reached from the test source set.
 */
internal class HeaderCollapseState {
  /** True when only the brand label and the search field are showing. */
  var compact by mutableStateOf(false)

  /** Scroll distance measured since the last state change, in pixels. */
  var accumulated by mutableFloatStateOf(0f)

  /**
   * @param deltaY the nested-scroll delta in FINGER space: negative when the
   *   finger moves up (which scrolls the list forwards) and positive when it
   *   moves down. Compose reports drag distance, not scroll offset, so the sign
   *   is the opposite of "how far down the list am I".
   */
  fun onScroll(deltaY: Float, collapseAfterPx: Float) {
    if (deltaY < 0f) {
      // Reading down the shop: collapse once the movement is clearly a scroll.
      accumulated += -deltaY
      if (!compact && accumulated > collapseAfterPx) compact = true
    } else if (deltaY > 0f) {
      // Any upward drag restores it: reaching for the menu or the cart is the
      // moment the header is needed, and a threshold there would feel stuck.
      accumulated -= deltaY
      if (accumulated <= 0f) {
        accumulated = 0f
        compact = false
      }
    }
  }

  /** Called when the list reports it is back at its very first pixel. */
  fun atTop() {
    accumulated = 0f
    compact = false
  }

  fun reset() = atTop()
}

// The opt-in belongs to the shell (it uses the experimental M3 app bar), not to
// the state class above it — an annotation left one declaration early compiles
// as "no opt-in" and fails on every experimental API inside the function.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RoutedShell(
  snapshot: SessionSnapshot,
  routing: SessionRouting.Ready,
  onSignOut: () -> Unit,
  renderSource: ShellRenderSource?,
) {
  val navController = rememberNavController()
  val drawerState = rememberDrawerState(DrawerValue.Closed)
  val scope = rememberCoroutineScope()
  // The two badges read the shared stores; the shell never counts anything
  // itself — see ShellBadgesViewModel.
  val badges: ShellBadgesViewModel? = if (renderSource == null) hiltViewModel() else null
  val cartLineCount = if (badges != null) badges.cartLineCount.collectAsStateWithLifecycle().value else renderSource?.cartCount
  val unreadCount = if (badges != null) badges.unreadCount.collectAsStateWithLifecycle().value else renderSource?.unreadCount
  LaunchedEffect(Unit) { badges?.refresh() }

  // Every sign-out in the shell goes through here, so the previous account's
  // badge counts are cleared before the session ends.
  val handleSignOut: () -> Unit = {
    badges?.onSignOut()
    onSignOut()
  }
  val backStackEntry by navController.currentBackStackEntryAsState()
  val currentRoute = backStackEntry?.destination?.route ?: routing.start.route

  // The home header collapses as the shop is read. Only the home screen has a big
  // header to collapse, but the connection is attached to the NavHost so a scroll
  // anywhere in the shell reaches it; the bar only reacts while HOME is showing.
  /**
   * The catalogue draws its own brand header, so the shell must not draw one too.
   *
   * It also takes the top window inset itself (the gradient starts at the top
   * edge of the display, not below the status bar), which is why the Scaffold is
   * asked for no content insets on these routes and keeps them everywhere else.
   */
  val catalogRoute = currentRoute == MaharaniRoutes.CATALOG ||
    currentRoute == MaharaniRoutes.CATEGORIES ||
    currentRoute == MaharaniRoutes.BRANDS
  val headerState = remember { HeaderCollapseState() }
  val density = LocalDensity.current
  val collapseAfterPx = with(density) { 28.dp.toPx() }
  val headerScrollConnection = remember(collapseAfterPx) {
    object : NestedScrollConnection {
      override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
        // Only real finger movement collapses the bar: a programmatic scroll (a
        // restored position, a "jump to top") must not change the chrome.
        if (source == NestedScrollSource.UserInput) {
          headerState.onScroll(available.y, collapseAfterPx)
        }
        // The connection observes only; the list keeps every pixel it was given.
        return Offset.Zero
      }

      /**
       * Restore the full header when the list reaches its top.
       *
       * `available.y > 0` after the list has taken its share means an upward drag
       * went unconsumed: there is nothing above the first item. That is the one
       * moment the shopper is unambiguously back at the top — including after a
       * fling they did not steer — so the header comes back even if the drag
       * itself was too small to cross the expansion threshold.
       */
      override fun onPostScroll(
        consumed: Offset,
        available: Offset,
        source: NestedScrollSource,
      ): Offset {
        if (source == NestedScrollSource.UserInput && available.y > 0f) {
          headerState.atTop()
        }
        return Offset.Zero
      }
    }
  }
  // A new destination starts with the full header: arriving on a screen with a
  // half-collapsed bar from the previous one would look broken.
  LaunchedEffect(currentRoute) { headerState.reset() }
  val showAccount = rememberSaveable { mutableStateOf(false) }
  var catalogRequest by remember { mutableStateOf(CatalogRequest()) }

  var homeSearch by rememberSaveable { mutableStateOf("") }
  // The greeting is read from the device clock, shifted to IST (see
  // `greetingFor`): a "Good night" at 18:30 because the server speaks UTC is
  // exactly the kind of small wrongness that makes an app feel foreign.
  val greeting = remember { greetingFor(SystemTimeSource().nowEpochSeconds()) }

  // A retailer gets the shopping home; everyone else keeps the session home.
  // The role comes from the SERVER-verified snapshot, not from anything the
  // shopper can influence.
  val retailerHome = snapshot.role == UserRole.RETAILER &&
    routing.destinations.any { it.route == MaharaniRoutes.CATALOG }
  val canUseRetailerCommerce = snapshot.role == UserRole.RETAILER &&
    snapshot.navigation.can("orders.create") && snapshot.navigation.can("orders.view.own")

  // Ordered by BOTTOM_NAV_ROUTES, not by the destination table's own grouping.
  val bottomItems = BOTTOM_NAV_ROUTES.mapNotNull { route ->
    routing.destinations.firstOrNull { it.route == route }
  }
  val drawerItems = routing.destinations.filter { it.route !in BOTTOM_NAV_ROUTES }
  // The drawer's "Categories" entry renders the SAME catalogue on its Categories
  // pane, so it counts as the Catalog tab: the bar stays visible and keeps its
  // selection instead of vanishing because a second route to one screen is open.
  // Brands is its own tab now, so it selects itself.
  val selectedTabRoute = if (currentRoute == MaharaniRoutes.CATEGORIES) {
    MaharaniRoutes.CATALOG
  } else {
    currentRoute
  }
  val showBottomBar = currentRoute in BOTTOM_NAV_ROUTES ||
    currentRoute == MaharaniRoutes.CATEGORIES
  val currentLabel = routing.destinations.firstOrNull { it.route == currentRoute }?.label
    ?: routing.start.label

  fun openDrawer() {
    scope.launch { drawerState.open() }
  }

  fun openCatalog(request: CatalogRequest) {
    catalogRequest = request
    navController.navigate(MaharaniRoutes.CATALOG) {
      launchSingleTop = true
      restoreState = true
      popUpTo(navController.graph.findStartDestination().id) { saveState = true }
    }
  }

  fun selectTab(destination: MaharaniDestination) {
    // Categories is a Shop sub-route. Restoring Shop's saved stack here can
    // restore Categories again and make tapping Shop appear to do nothing.
    if (destination.route == MaharaniRoutes.CATALOG && currentRoute == MaharaniRoutes.CATEGORIES &&
      navController.popBackStack(MaharaniRoutes.CATALOG, inclusive = false)) return
    if (destination.route == currentRoute) return
    navController.navigate(destination.route) {
      // One entry per destination, state preserved across switches.
      launchSingleTop = true
      restoreState = true
      popUpTo(navController.graph.findStartDestination().id) { saveState = true }
    }
  }

  ModalNavigationDrawer(
    drawerState = drawerState,
    drawerContent = {
      ModalDrawerSheet(modifier = Modifier.testTag(ShellTags.DRAWER_CONTENT)) {
        DrawerContent(
          snapshot = snapshot,
          destinations = drawerItems,
          currentRoute = currentRoute,
          onSelect = { destination ->
            scope.launch { drawerState.close() }
            selectTab(destination)
          },
          onSignOut = {
            scope.launch { drawerState.close() }
            handleSignOut()
          },
        )
      }
    },
  ) {
    Scaffold(
      contentWindowInsets = if (catalogRoute) {
        WindowInsets(0, 0, 0, 0)
      } else {
        ScaffoldDefaults.contentWindowInsets
      },
      topBar = {
        when {
          // The catalogue's header is inside the catalogue: only a bar that
          // scrolls with the list can leave the tabs and search pinned, and a
          // Scaffold top bar cannot scroll.
          catalogRoute -> Unit

          currentRoute == MaharaniRoutes.HOME && retailerHome -> RetailerHomeTopBar(
            expanded = !headerState.compact,
            snapshot = snapshot,
            greeting = greeting,
            search = homeSearch,
            onSearchChange = { homeSearch = it },
            // `MaharaniSearchBar.onSubmit` carries no argument: the shell owns the
            // field's text, so submit reads the state it already holds.
            onSearchSubmit = { openCatalog(CatalogRequest(search = homeSearch.trim())) },
            onOpenDrawer = ::openDrawer,
            onOpenAccount = { navController.navigate(MaharaniRoutes.ACCOUNT) { launchSingleTop = true } },
            onOpenCart = { navController.navigate(MaharaniRoutes.CART) { launchSingleTop = true } },
            cartLineCount = cartLineCount,
            onOpenNotifications = {
              navController.navigate(MaharaniRoutes.NOTIFICATIONS) { launchSingleTop = true }
            },
            unreadCount = unreadCount,
          )

          currentRoute == MaharaniRoutes.PRODUCT_DETAIL ||
            currentRoute == MaharaniRoutes.ORDER_DETAIL ||
            currentRoute == MaharaniRoutes.ORDER_INVOICE ||
            currentRoute == MaharaniRoutes.ORDER_DELIVERY -> MahaBazarAppBarSurface {
              TopAppBar(
                title = {
                  Text(
                    when (currentRoute) {
                      MaharaniRoutes.ORDER_INVOICE -> "Invoice"
                      MaharaniRoutes.ORDER_DELIVERY -> "Delivery record"
                      MaharaniRoutes.PRODUCT_DETAIL -> "Product details"
                      else -> "Order details"
                    }
                  )
                },
                navigationIcon = {
                  IconButton(onClick = { navController.popBackStack() }) {
                    BackGlyph(modifier = Modifier.size(22.dp))
                  }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                  containerColor = Color.Transparent,
                  titleContentColor = MaharaniPalette.FoundationWhite,
                  navigationIconContentColor = MaharaniPalette.FoundationWhite,
                  actionIconContentColor = MaharaniPalette.FoundationWhite,
                ),
              )
            }

          else -> MahaBazarAppBarSurface {
            TopAppBar(
              title = {
                // The two browse surfaces carry the brand lockup itself; the
                // catalogue's own tab strip already answers "which catalogue
                // pane am I on", so the app bar spends its width on the name that
                // must never be cut off. Every other route names itself.
                if (currentRoute == MaharaniRoutes.HOME) {
                  BrandLockup()
                } else if (
                  currentRoute == MaharaniRoutes.CATALOG ||
                  currentRoute == MaharaniRoutes.CATEGORIES ||
                  currentRoute == MaharaniRoutes.BRANDS
                ) {
                  BrandLockup(subtitle = currentLabel)
                } else {
                  Text(currentLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
              },
              navigationIcon = {
                IconButton(
                  onClick = ::openDrawer,
                  modifier = Modifier.testTag(ShellTags.OPEN_DRAWER),
                ) {
                  MenuGlyph(modifier = Modifier.size(22.dp))
                }
              },
              actions = {
                IconButton(
                  onClick = { navController.navigate(MaharaniRoutes.NOTIFICATIONS) { launchSingleTop = true } },
                  modifier = Modifier.testTag(ShellTags.NOTIFICATIONS),
                ) {
                  BadgedBox(
                    badge = {
                      // Only a real, server-reported count is drawn. Nothing is
                      // shown before the server has answered, and 99+ caps the
                      // bubble instead of stretching the bar.
                      if (unreadCount != null && unreadCount!! > 0) {
                        Badge(modifier = Modifier.testTag(ShellTags.NOTIFICATIONS_BADGE)) {
                          Text(if (unreadCount!! > 99) "99+" else unreadCount.toString())
                        }
                      }
                    },
                  ) {
                    BellGlyph(modifier = Modifier.size(22.dp))
                  }
                }
                if (currentRoute != MaharaniRoutes.ACCOUNT) {
                  IconButton(
                    onClick = { navController.navigate(MaharaniRoutes.ACCOUNT) { launchSingleTop = true } },
                    modifier = Modifier.testTag(ShellTags.OPEN_ACCOUNT),
                  ) {
                    AccountGlyph(modifier = Modifier.size(22.dp))
                  }
                }
              },
              colors = TopAppBarDefaults.topAppBarColors(
                containerColor = Color.Transparent,
                titleContentColor = MaharaniPalette.FoundationWhite,
                navigationIconContentColor = MaharaniPalette.FoundationWhite,
                actionIconContentColor = MaharaniPalette.FoundationWhite,
              ),
            )
          }
          }
        },
      bottomBar = {
        if (showBottomBar && bottomItems.isNotEmpty()) {
          // Premium chrome: a lifted, rounded bar with the identity gradient on
          // the selected tab, instead of M3's flat container + tonal indicator.
          // The tags and the `Role.Tab` selectable semantics are unchanged, so
          // the shell's rendered navigation test still drives this bar.
          MahaBazarBottomBar(testTag = ShellTags.BOTTOM_BAR) {
            bottomItems.forEach { destination ->
              val isSelected = destination.route == selectedTabRoute
              MahaBazarBottomBarItem(
                selected = isSelected,
                onClick = { selectTab(destination) },
                label = destination.label,
                testTag = "shell_tab_${destination.route}",
                // Equal shares of the row: the bar is a five-way split, not a
                // left-packed list, and this is what keeps "Orders" inside 360dp.
                modifier = Modifier.weight(1f),
              ) {
                // On the gradient pill the glyph must be white; the local
                // content colour is what every Glyph tints from, so selecting a
                // tab repaints its mark without a second parameter on each one.
                CompositionLocalProvider(
                  LocalContentColor provides if (isSelected) {
                    MaharaniPalette.FoundationWhite
                  } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                  },
                ) {
                  if (destination.route == MaharaniRoutes.CART) {
                    BadgedBox(
                      badge = {
                        if (cartLineCount != null && cartLineCount!! > 0) {
                          Badge(modifier = Modifier.testTag(ShellTags.CART_BADGE)) {
                            Text(if (cartLineCount!! > 99) "99+" else cartLineCount.toString())
                          }
                        }
                      },
                    ) {
                      BottomBarIcon(route = destination.route)
                    }
                  } else {
                    BottomBarIcon(route = destination.route)
                  }
                }
              }
            }
          }
        }
      },
    ) { padding ->
      NavHost(
        navController = navController,
        startDestination = routing.start.route,
        // The scroll connection lives here, above every destination, so the
        // header collapses from whichever list the shopper is reading and the
        // content itself keeps the full height it was given.
        modifier = Modifier
          .padding(padding)
          .nestedScroll(headerScrollConnection),
      ) {
        routing.destinations.forEach { destination ->
          composable(destination.route) {
            if (renderSource != null) {
              renderSource.Content(destination.route, catalogRequest) { navController.navigate(it) { launchSingleTop = true } }
            } else {
            // A cart handle for the two surfaces that can quick-add: the home
            // dashboard's cards and the catalogue's cards.
            // Every route that can show a product card gets the cart handle:
            // home, and the catalogue on each of the three routes that open it.
            // Missing one would leave cards on that pane without an add control —
            // the same product, two different capabilities, decided by which tab
            // the shopper happened to arrive from.
            val quickAdd = quickAddCartHandle(
              enabled = canUseRetailerCommerce &&
                (
                  destination.route == MaharaniRoutes.HOME ||
                    destination.route == MaharaniRoutes.CATALOG ||
                    destination.route == MaharaniRoutes.CATEGORIES ||
                    destination.route == MaharaniRoutes.BRANDS
                  ),
            )

            DestinationSurface(
              destination = destination,
              catalogChrome = CatalogChrome(
                compact = headerState.compact,
                unreadCount = unreadCount,
                onOpenDrawer = { scope.launch { drawerState.open() } },
                onOpenNotifications = {
                  navController.navigate(MaharaniRoutes.NOTIFICATIONS) { launchSingleTop = true }
                },
                onOpenAccount = {
                  navController.navigate(MaharaniRoutes.ACCOUNT) { launchSingleTop = true }
                },
              ),
              snapshot = snapshot,
              availableRoutes = routing.destinations.mapTo(mutableSetOf()) { it.route },
              retailerHome = retailerHome,
              catalogRequest = catalogRequest,
              onOpenCatalog = ::openCatalog,
              onOpenProduct = { productId ->
                navController.navigate(MaharaniRoutes.productDetail(productId))
              },
              onViewOrders = {
                navController.navigate(MaharaniRoutes.ORDERS) { launchSingleTop = true }
              },
              onSignOut = handleSignOut,
              onOpenAddresses = { navController.navigate(MaharaniRoutes.ADDRESS_BOOK) { launchSingleTop = true } },
              onOpenOrder = { orderId -> navController.navigate(MaharaniRoutes.orderDetail(orderId)) },
              onOpenDestination = { route ->
                navController.navigate(route) {
                  launchSingleTop = true
                  restoreState = true
                  popUpTo(navController.graph.findStartDestination().id) { saveState = true }
                }
              },
              cartLineCount = cartLineCount,
              onQuickAddToCart = quickAdd?.add,
              quickAddPackId = quickAdd?.pendingPackId,
              quickAddMessage = quickAdd?.message,
              onQuickAddMessageShown = { quickAdd?.onMessageShown?.invoke() },
            )
            }
          }
        }

        // The address book is a sub-screen of Account, not a drawer entry: it
        // is reached from the account tab and its own screen is the same one
        // checkout opens.
        composable(MaharaniRoutes.ADDRESS_BOOK) {
          AddressBookScreen()
        }

        // Dedicated Theme 8 Pink + Purple Beauty Zone collection surface.
        composable(MaharaniRoutes.BEAUTY_ZONE) {
          val quickAdd = quickAddCartHandle(enabled = canUseRetailerCommerce)
          BeautyZoneScreen(
            onOpenProduct = { productId ->
              navController.navigate(MaharaniRoutes.productDetail(productId))
            },
            onOpenCatalogCategory = { categoryId ->
              openCatalog(CatalogRequest(categoryId = categoryId))
            },
            onOpenBrand = { brandId, brandName ->
              openCatalog(CatalogRequest(brandId = brandId, brandLabel = brandName))
            },
            onBrowseAllCatalog = { openCatalog(CatalogRequest()) },
            onQuickAddToCart = quickAdd?.add,
            quickAddPackId = quickAdd?.pendingPackId,
          )
        }

        // Policies & information, and one page. Both read PUBLISHED managed
        // content from the server, so the app never ships policy text and an
        // unpublished page can only ever answer "not available right now" —
        // never a draft. Public content: they work before sign-in too, which is
        // why they are plain routes rather than account-gated surfaces.
        composable(MaharaniRoutes.LEGAL) {
          LegalCentreScreen(
            onOpenPage = { slug -> navController.navigate(MaharaniRoutes.legalPage(slug)) },
            onOpenContact = { navController.navigate(MaharaniRoutes.legalPage("contact")) },
          )
        }

        composable(
          route = MaharaniRoutes.LEGAL_PAGE,
          arguments = listOf(
            navArgument(ManagedPageViewModel.ARG_SLUG) { type = NavType.StringType },
          ),
        ) {
          ManagedPageScreen(
            onOpenPage = { slug -> navController.navigate(MaharaniRoutes.legalPage(slug)) { launchSingleTop = true } },
            onOpenIndex = { navController.navigate(MaharaniRoutes.LEGAL) { launchSingleTop = true } },
          )
        }

        // Order sub-screens. The history list opens the detail record; the
        // detail record opens its server-computed invoice and its delivery
        // note. Each reads its own order id from the navigation argument, so a
        // stale screen can never show another order's figures.
        composable(
          route = MaharaniRoutes.ORDER_DETAIL,
          arguments = listOf(
            navArgument(OrderDetailViewModel.ARG_ORDER_ID) { type = NavType.StringType },
          ),
        ) {
          OrderDetailScreen(
            onBack = { navController.popBackStack() },
            onOpenInvoice = { orderId -> navController.navigate(MaharaniRoutes.orderInvoice(orderId)) },
            onOpenDelivery = { orderId -> navController.navigate(MaharaniRoutes.orderDelivery(orderId)) },
            onOpenCart = {
              navController.navigate(MaharaniRoutes.CART) {
                launchSingleTop = true
                popUpTo(navController.graph.findStartDestination().id) { saveState = true }
              }
            },
          )
        }

        composable(
          route = MaharaniRoutes.ORDER_INVOICE,
          arguments = listOf(
            navArgument(OrderDetailViewModel.ARG_ORDER_ID) { type = NavType.StringType },
          ),
        ) {
          OrderInvoiceScreen(onBack = { navController.popBackStack() })
        }

        composable(
          route = MaharaniRoutes.ORDER_DELIVERY,
          arguments = listOf(
            navArgument(OrderDetailViewModel.ARG_ORDER_ID) { type = NavType.StringType },
          ),
        ) {
          OrderDeliveryScreen(onBack = { navController.popBackStack() })
        }

        // Product detail sits outside the drawer catalog: it is reachable from
        // the home rail and the catalogue grid, and it is never a drawer entry.
        composable(
          route = MaharaniRoutes.PRODUCT_DETAIL,
          arguments = listOf(
            navArgument(ProductDetailViewModel.ARG_PRODUCT_ID) { type = NavType.StringType },
          ),
        ) {
          if (renderSource != null) {
            renderSource.Content(MaharaniRoutes.PRODUCT_DETAIL, catalogRequest) { navController.navigate(it) }
          } else if (canUseRetailerCommerce) {
            val cartViewModel: CartCheckoutViewModel = hiltViewModel()
            val cartState by cartViewModel.state.collectAsStateWithLifecycle()
            ProductDetailScreen(
              onBack = { navController.popBackStack() },
              onAddToCart = cartViewModel::addCartLine,
              canAddToCart = true,
              addingToCart = cartState.isCartMutating,
              cartLoading = cartState.cartLoading,
              cartMessage = cartState.message,
              cartError = cartState.cartError,
              cartNeedsRefresh = cartState.cartNeedsRefresh,
              onRefreshCart = cartViewModel::refreshCart,
              onBuyNow = { packId, qty ->
                cartViewModel.addCartLine(packId, qty)
                navController.navigate(MaharaniRoutes.CART) { launchSingleTop = true }
              },
              // A recommendation opens its OWN detail destination. Pushing a new
              // entry (rather than replacing this one) gives it a separate
              // ViewModel and a separate back-stack entry, so its pack,
              // quantity and price state can never be mixed with this product's,
              // and Back returns here.
              onOpenProduct = { recommendedId ->
                navController.navigate(MaharaniRoutes.productDetail(recommendedId))
              },
              // "View all" opens the catalogue on the same server query the rail
              // was drawn from, so the full list is the rail continued.
              onViewCategory = { categoryId -> openCatalog(CatalogRequest(categoryId = categoryId)) },
              onViewBrand = { brandId -> openCatalog(CatalogRequest(brandId = brandId)) },
            )
          } else {
            ProductDetailScreen(
              onBack = { navController.popBackStack() },
              onAddToCart = { _, _ -> },
              canAddToCart = false,
              onOpenProduct = { recommendedId ->
                navController.navigate(MaharaniRoutes.productDetail(recommendedId))
              },
            )
          }
        }
      }
    }
  }

  if (showAccount.value) {
    AccountDialog(snapshot = snapshot, onClose = { showAccount.value = false }, onSignOut = {
      showAccount.value = false
      handleSignOut()
    })
  }
}

/**
 * The shopping app bar: brand, the shop the server verified, the notification
 * and account entries, and the always-visible search field.
 *
 * It is drawn in the MAHARANI VIOLET IDENTITY (the app-bar gradient pair in
 * `ExtraColors`) rather than a marketplace blue, and it extends behind the
 * status bar (edge-to-edge) and pads its own content, so the brand colour is
 * continuous from the top of the window down to the search field.
 *
 * Width discipline at 360dp: the menu, the bell and the account action are
 * three fixed 48dp targets, and everything left over goes to the shop's name —
 * which is why the title is no longer truncated and why the lockup carries no
 * second brand mark of its own.
 */
@Composable
private fun RetailerHomeTopBar(
  /**
   * True at the top of the home list, false once the shopper has scrolled into
   * the shop. Collapsed keeps EXACTLY TWO things: the maharani brand label and
   * the search field. The menu, wordmark, notifications, cart and account are
   * part of the big header and scroll away with it.
   */
  expanded: Boolean = true,
  snapshot: SessionSnapshot,
  /** "Good morning" for the shop's own timezone. */
  greeting: String,
  search: String,
  onSearchChange: (String) -> Unit,
  onSearchSubmit: () -> Unit,
  onOpenDrawer: () -> Unit,
  onOpenAccount: () -> Unit,
  onOpenNotifications: () -> Unit,
  onOpenCart: () -> Unit,
  cartLineCount: Int?,
  unreadCount: Int?,
  modifier: Modifier = Modifier,
) {
  val tokens = MaharaniThemeTokens.colors

  // Premium header: the approved three-stop identity wash (magenta → royal
  // purple → deep purple) on a rounded, lifted surface, carrying the Maha Bazar
  // wordmark and tagline. The bar used to be a flat two-stop verticalGradient on
  // a square surface, which is why the redesigned screens still looked like a
  // stock app with a coloured rectangle on top.
  Surface(
    modifier = modifier
      .fillMaxWidth()
      .shadow(elevation = MaharaniDimens.appBarElevation + 4.dp, clip = false),
    color = Color.Transparent,
    shape = RoundedCornerShape(
      bottomStart = MaharaniDimens.radiusHero,
      bottomEnd = MaharaniDimens.radiusHero,
    ),
  ) {
    Column(
      modifier = Modifier
        // The collapse is animated rather than snapped: a header that jumped from
        // two rows to one would read as a glitch, and the animation is what makes
        // the list appear to slide underneath the chrome.
        .animateContentSize()
        .background(MahaBazarGradients.hero)
        // The rounded bottom edge must clip the wash, or the gradient paints
        // over the corner radius and the header reads square again.
        .clip(
          RoundedCornerShape(
            bottomStart = MaharaniDimens.radiusHero,
            bottomEnd = MaharaniDimens.radiusHero,
          ),
        )
        .windowInsetsPadding(
          WindowInsets.statusBars.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal),
        )
        .padding(
          horizontal = MaharaniDimens.pageGutter,
          vertical = MaharaniDimens.spaceSm,
        ),
      verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
    ) {
      if (expanded) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs),
      ) {
        HeaderIconButton(
          onClick = onOpenDrawer,
          testTag = ShellTags.OPEN_DRAWER,
        ) {
          MenuGlyph(modifier = Modifier.size(22.dp), tint = tokens.onAppBar)
        }

        // The wordmark takes the leftover width; the three actions are fixed
        // 40dp discs, so at 360dp the lockup still has ~150dp and never
        // ellipsises the shop's name below it.
        Box(
          modifier = Modifier
            .weight(1f)
            .padding(horizontal = MaharaniDimens.spaceXs)
            .testTag(ShellTags.BRAND),
        ) {
          MahaBazarWordmark(onDark = true)
        }

        HeaderIconButton(onClick = onOpenNotifications, testTag = ShellTags.NOTIFICATIONS) {
          BadgedBox(
            badge = {
              // Same rule as before: only a server-reported count is ever drawn,
              // and 99+ caps the bubble.
              if (unreadCount != null && unreadCount!! > 0) {
                Badge(modifier = Modifier.testTag(ShellTags.NOTIFICATIONS_BADGE)) {
                  Text(if (unreadCount!! > 99) "99+" else unreadCount.toString())
                }
              }
            },
          ) {
            BellGlyph(modifier = Modifier.size(22.dp), tint = tokens.onAppBar)
          }
        }

        HeaderIconButton(onClick = onOpenCart) {
          BadgedBox(badge = {
            if (cartLineCount != null && cartLineCount > 0) Badge {
              Text(if (cartLineCount > 99) "99+" else cartLineCount.toString())
            }
          }) {
            CartGlyph(modifier = Modifier.size(22.dp), tint = tokens.onAppBar)
          }
        }

        HeaderIconButton(onClick = onOpenAccount, testTag = ShellTags.OPEN_ACCOUNT) {
          AccountGlyph(modifier = Modifier.size(22.dp), tint = tokens.onAppBar)
        }
      }
      }

      // THE BRAND LABEL ROW — the one line that survives the collapse.
      //
      // Expanded it carries the shop the server verified (or the greeting when
      // the session has no shop name yet). Collapsed it leads with the maharani
      // wordmark so the sticky strip still says whose shop this is, and the shop
      // name follows in the same line rather than being dropped.
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXs),
      ) {
        val retailerName = snapshot.user.fullName?.takeIf { it.isNotBlank() }
        if (!expanded) {
          Text(
            text = "maharani",
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            color = tokens.onAppBar,
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.testTag(ShellTags.COMPACT_BRAND),
          )
        }
        Text(
          text = snapshot.retailer?.shopName ?: retailerName?.let { "$greeting, $it" } ?: greeting,
          style = MaterialTheme.typography.labelMedium,
          color = tokens.onAppBarMuted,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          modifier = Modifier
            .weight(1f)
            .testTag(ShellTags.GREETING),
        )
      }

      MaharaniSearchBar(
        value = search,
        onValueChange = onSearchChange,
        onSubmit = onSearchSubmit,
        onBar = true,
        testTag = HomeScreenTags.SEARCH_FIELD,
      )
    }
  }
}

@Composable
/**
 * The mark for one bottom tab.
 *
 * EVERY bottom route is listed, with no `else` fallback: an unlisted tab used to
 * fall through to the home glyph, so the Catalog tab wore the same mark as Home
 * and the bar read as two home buttons. A route with no mark of its own is now a
 * compile-visible gap rather than a silent duplicate, and the `when` throws for a
 * route that reaches the bar without one — which `BOTTOM_NAV_ROUTES` cannot
 * produce, so the branch exists to fail loudly if the two lists ever drift.
 */
private fun BottomBarIcon(route: String, modifier: Modifier = Modifier) {
  val iconModifier = modifier.size(24.dp)
  when (route) {
    MaharaniRoutes.HOME -> HomeGlyph(modifier = iconModifier)
    // Browse the aisles. Categories opens this same mark from the drawer, so the
    // two entry points to one screen read as one thing.
    MaharaniRoutes.CATALOG -> CategoryGlyph(modifier = iconModifier)
    MaharaniRoutes.CATEGORIES -> CategoryGlyph(modifier = iconModifier)
    MaharaniRoutes.BRANDS -> BrandGlyph(modifier = iconModifier)
    MaharaniRoutes.CART -> CartGlyph(modifier = iconModifier)
    MaharaniRoutes.ORDERS -> OrdersGlyph(modifier = iconModifier)
    // Still reachable from the app bar and the drawer on every screen.
    MaharaniRoutes.ACCOUNT -> AccountGlyph(modifier = iconModifier)
    else -> error("No bottom-bar mark declared for route '$route'")
  }
}

/**
 * The brand lockup shown on non-retailer home app bars: a white mark on the
 * primary colour — no bitmap asset is needed, and nothing about it can disagree
 * with the theme.
 */
@Composable
private fun BrandLockup(
  modifier: Modifier = Modifier,
  subtitle: String = "Wholesale for retailers",
) {
  Row(
    modifier = modifier
      .fillMaxWidth()
      .padding(vertical = 6.dp)
      .testTag(ShellTags.BRAND),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    CrownGlyph(modifier = Modifier.size(24.dp))
    Column(modifier = Modifier.weight(1f)) {
      // The name is the one string on this bar that must not be cut off: it
      // takes the leftover width (the two actions and the menu are fixed 48dp
      // targets) and it is the FIRST thing to get that width, because the marks
      // beside it are deliberately compact. At 360dp the name needs ~130dp of
      // the ~205dp available, which leaves headroom for the largest system font
      // scale a shop phone is likely to run.
      Text(
        text = "Maharani Traders",
        style = MaterialTheme.typography.titleMedium,
        maxLines = 1,
        softWrap = false,
        overflow = TextOverflow.Ellipsis,
      )
      Text(
        text = subtitle,
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.85f),
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
    }
  }
}

/**
 * The signed-in account, in one dialog.
 *
 * Every line is a fact from the server-verified session: the account name, the
 * role the server assigned, the shop's approval status and the access expiry.
 * Sign out is here as well as in the drawer and the account tab, because a
 * shopper who opened the account action expects to find it.
 */
@Composable
private fun AccountDialog(
  snapshot: SessionSnapshot,
  onClose: () -> Unit,
  onSignOut: () -> Unit,
) {
  AlertDialog(
    onDismissRequest = onClose,
    modifier = Modifier.testTag(ShellTags.ACCOUNT_SHEET),
    title = { Text("Your account") },
    text = {
      Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
          text = snapshot.user.fullName ?: snapshot.user.email ?: "Signed in",
          style = MaterialTheme.typography.titleMedium,
        )
        snapshot.user.email?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        snapshot.user.phone?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        Text(
          text = snapshot.role.label(),
          style = MaterialTheme.typography.labelLarge,
          color = MaterialTheme.colorScheme.primary,
        )
        snapshot.retailer?.let { retailer ->
          Text(
            text = (retailer.shopName ?: "Your shop") + " · " + retailer.status.label(),
            style = MaterialTheme.typography.bodyMedium,
          )
        }
        snapshot.access?.let { access ->
          Text(
            text = IsoDateDisplay.formatDate(access.expiresAtIso)
              ?.let { "Access valid until $it (UTC)" }
              ?: "Access period: ${access.status}",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
      }
    },
    confirmButton = {
      TextButton(onClick = onSignOut, modifier = Modifier.testTag(ShellTags.SIGN_OUT)) {
        Text("Sign out")
      }
    },
    dismissButton = { TextButton(onClick = onClose) { Text("Close") } },
  )
}

/**
 * Everything a quick-adding surface needs from the cart, or null when this
 * session has no cart to add to.
 *
 * The cart action itself is the real `CartCheckoutViewModel.addCartLine`, so a
 * tap here is the same server round trip as adding from the Product detail
 * screen — including the shared badge update (`CartCountStore`), which is why
 * the bottom bar's bubble moves without the shell counting anything.
 *
 * [pendingPackId] is cleared when the mutation finishes, whichever way it
 * finished: a spinner that outlived a failed add would claim work was still in
 * progress when the server had already answered.
 */
@Composable
private fun quickAddCartHandle(enabled: Boolean): QuickAddCartHandle? {
  if (!enabled) return null
  val cart: CartCheckoutViewModel = hiltViewModel()
  val state by cart.state.collectAsStateWithLifecycle()
  var pendingPackId by remember { mutableStateOf<String?>(null) }
  LaunchedEffect(state.isCartMutating) {
    if (!state.isCartMutating) pendingPackId = null
  }
  return QuickAddCartHandle(
    add = { packId, quantity ->
      pendingPackId = packId
      cart.addCartLine(packId, quantity)
    },
    pendingPackId = pendingPackId.takeIf { state.isCartMutating },
    message = state.cartError,
    onMessageShown = cart::clearCartError,
  )
}

/** The cart facts a quick-adding screen draws, as one value. */
private data class QuickAddCartHandle(
  val add: (String, Int) -> Unit,
  val pendingPackId: String?,
  val message: String?,
  val onMessageShown: () -> Unit,
)

/**
 * What the catalogue's own brand header needs from the shell.
 *
 * A bundle rather than five parameters because the five travel together and mean
 * one thing: the collapsing chrome the catalogue draws above its pinned controls.
 * The shell owns the scroll state and the navigation; the screen only paints.
 */
private data class CatalogChrome(
  val compact: Boolean,
  val unreadCount: Int?,
  val onOpenDrawer: () -> Unit,
  val onOpenNotifications: () -> Unit,
  val onOpenAccount: () -> Unit,
)

@Composable
private fun DestinationSurface(
  destination: MaharaniDestination,
  snapshot: SessionSnapshot,
  availableRoutes: Set<String>,
  retailerHome: Boolean,
  catalogRequest: CatalogRequest,
  onOpenCatalog: (CatalogRequest) -> Unit,
  onOpenProduct: (String) -> Unit,
  onViewOrders: () -> Unit,
  onSignOut: () -> Unit,
  onOpenAddresses: () -> Unit,
  onOpenOrder: (String) -> Unit,
  /** Open another destination of this account (the Account tab's shortcuts). */
  onOpenDestination: (String) -> Unit,
  /** The server's own saved-cart line count, for the cart shortcut's badge. */
  cartLineCount: Int?,
  /**
   * Quick add from a card, when this session has a cart at all. The shell owns
   * the cart action (and therefore the server round trip and the badge update);
   * the screens only draw the control.
   */
  onQuickAddToCart: ((String, Int) -> Unit)?,
  /** The pack whose add is in flight, for a single-card spinner. */
  quickAddPackId: String?,
  /** The cart's own last error, shown once by the catalogue's snackbar. */
  quickAddMessage: String?,
  onQuickAddMessageShown: () -> Unit,
  /** The catalogue's collapsing header, driven by the shell's scroll state. */
  catalogChrome: CatalogChrome,
) {
  when (destination.route) {
    MaharaniRoutes.HOME -> if (retailerHome) {
      // The dashboard is assembled ONE level up (it needs the wallet and orders
      // features at once); this screen only draws what it is handed.
      val dashboardViewModel: HomeDashboardViewModel = hiltViewModel()
      val dashboard by dashboardViewModel.state.collectAsStateWithLifecycle()
      RetailerHomeScreen(
        onOpenCatalog = { search, categoryId, brandId, brandLabel ->
          onOpenCatalog(CatalogRequest(search, categoryId, brandId, brandLabel))
        },
        onOpenProduct = onOpenProduct,
        // "View all" on a home rail opens the catalogue on that rail's pane.
        onOpenDirectory = { tab -> onOpenCatalog(CatalogRequest(tab = tab)) },
        onOpenDestination = onOpenDestination,
        quickActions = homeQuickActions(availableRoutes),
        onOpenBanner = { raw ->
          when (val target = com.maharanitraders.feature.catalog.homeBannerTarget(raw)) {
            is com.maharanitraders.feature.catalog.HomeBannerTarget.Catalog ->
              onOpenCatalog(CatalogRequest(target.search, target.categoryId, target.brandId))
            is com.maharanitraders.feature.catalog.HomeBannerTarget.Product -> onOpenProduct(target.id)
            com.maharanitraders.feature.catalog.HomeBannerTarget.Offers ->
              if (MaharaniRoutes.SCHEMES in availableRoutes) onOpenDestination(MaharaniRoutes.SCHEMES)
            com.maharanitraders.feature.catalog.HomeBannerTarget.Coupons ->
              if (MaharaniRoutes.COUPONS in availableRoutes) onOpenDestination(MaharaniRoutes.COUPONS)
            null -> Unit
          }
        },
        // The ticker strip and the offers rail both land on the offers screen;
        // the Deals rail opens the catalogue on the server's own offer filter, so
        // "Shop offers" is the rail continued rather than a different list. When
        // the session may not open the offers destination, the tap does nothing
        // rather than landing on a dead route.
        onOpenOffers = { if (MaharaniRoutes.SCHEMES in availableRoutes) onOpenDestination(MaharaniRoutes.SCHEMES) },
        onOpenDeals = { onOpenCatalog(CatalogRequest(offersOnly = true)) },
        onOpenBeautyZone = { onOpenDestination(MaharaniRoutes.BEAUTY_ZONE) },
        dashboard = dashboard,
        onRetryDashboard = dashboardViewModel::load,
        cartLineCount = cartLineCount,
        onOpenCoins = { onOpenDestination(MaharaniRoutes.COINS) },
        onOpenOrder = onOpenOrder,
        onQuickAddToCart = onQuickAddToCart,
        quickAddPackId = quickAddPackId,
      )
    } else {
      SessionHomeScreen(snapshot = snapshot, onSignOut = onSignOut)
    }

    MaharaniRoutes.CATALOG -> CatalogScreen(
      initialSearch = catalogRequest.search,
      initialCategoryId = catalogRequest.categoryId,
      initialBrandId = catalogRequest.brandId,
      initialBrandLabel = catalogRequest.brandLabel,
      initialTab = catalogRequest.tab,
      initialOffersOnly = catalogRequest.offersOnly,
      onOpenProduct = onOpenProduct,
      onQuickAddToCart = onQuickAddToCart,
      quickAddPackId = quickAddPackId,
      quickAddMessage = quickAddMessage,
      onQuickAddMessageShown = onQuickAddMessageShown,
      // The destination's own label, spelled here because the header is drawn
      // below the Scaffold's scope: "Catalog" is this route's name either way.
      brandSubtitle = "Catalog",
      brandCompact = catalogChrome.compact,
      unreadCount = catalogChrome.unreadCount,
      onOpenDrawer = catalogChrome.onOpenDrawer,
      onOpenNotifications = catalogChrome.onOpenNotifications,
      onOpenAccount = catalogChrome.onOpenAccount,
    )

    // One catalogue implementation, opened on its Categories pane. The drawer's
    // "Categories" entry and the home rail's "View all" both land here, and the
    // shopper can switch to Products or Brands without leaving the screen.
    MaharaniRoutes.CATEGORIES -> CatalogScreen(
      initialTab = CatalogTab.CATEGORIES,
      onOpenProduct = onOpenProduct,
      brandSubtitle = "Categories",
      brandCompact = catalogChrome.compact,
      unreadCount = catalogChrome.unreadCount,
      onOpenDrawer = catalogChrome.onOpenDrawer,
      onOpenNotifications = catalogChrome.onOpenNotifications,
      onOpenAccount = catalogChrome.onOpenAccount,
    )

    // The same catalogue on its Brands pane: one implementation, two entry
    // points, so a brand-filtered list cannot price or stock differently from a
    // category-filtered one.
    MaharaniRoutes.BRANDS -> CatalogScreen(
      initialTab = CatalogTab.BRANDS,
      onOpenProduct = onOpenProduct,
      brandSubtitle = "Brands",
      brandCompact = catalogChrome.compact,
      unreadCount = catalogChrome.unreadCount,
      onOpenDrawer = catalogChrome.onOpenDrawer,
      onOpenNotifications = catalogChrome.onOpenNotifications,
      onOpenAccount = catalogChrome.onOpenAccount,
    )

    MaharaniRoutes.FAVORITES -> FavoritesScreen(
      onOpenProduct = onOpenProduct,
      onBrowseCatalog = { onOpenCatalog(CatalogRequest()) },
      // Add to cart from the saved list, through the same cart handle the
      // catalogue's cards use — one cart, one badge, one server validation.
      onQuickAddToCart = onQuickAddToCart,
      quickAddPackId = quickAddPackId,
      quickAddMessage = quickAddMessage,
      onQuickAddMessageShown = onQuickAddMessageShown,
    )

    MaharaniRoutes.QUICK_ORDER -> QuickOrderScreen()

    MaharaniRoutes.BUY_AGAIN -> BuyAgainScreen(
      onBrowseCatalog = { onOpenCatalog(CatalogRequest()) },
    )

    MaharaniRoutes.CART -> CartScreen(
      onBrowseCatalog = { onOpenCatalog(CatalogRequest()) },
      onViewOrders = onViewOrders,
      onOpenAddressBook = onOpenAddresses,
    )

    MaharaniRoutes.ORDERS -> OrderHistoryScreen(onOpenOrder = onOpenOrder)

    MaharaniRoutes.COINS -> WalletScreen()

    MaharaniRoutes.NOTIFICATIONS -> NotificationsScreen()

    MaharaniRoutes.COUPONS -> CouponsScreen()

    MaharaniRoutes.PROFILE -> RetailerProfileScreen()

    MaharaniRoutes.NOTIFICATION_PREFERENCES -> NotificationPreferencesScreen()

    MaharaniRoutes.SECURITY -> SecurityScreen(onSignOut = onSignOut)

    MaharaniRoutes.SAVED_CARTS -> SavedCartsScreen(
      onOpenCart = { onOpenDestination(MaharaniRoutes.CART) },
    )

    MaharaniRoutes.SCHEMES -> SchemesScreen()

    MaharaniRoutes.REPORTS -> PurchaseReportsScreen()

    MaharaniRoutes.SUPPORT -> SupportScreen()

    MaharaniRoutes.HELP -> HelpScreen(
      onOpenLegal = { onOpenDestination(MaharaniRoutes.LEGAL) },
      onOpenSupport = { onOpenDestination(MaharaniRoutes.SUPPORT) },
      onOpenOrders = { onOpenDestination(MaharaniRoutes.ORDERS) },
      onOpenCoins = { onOpenDestination(MaharaniRoutes.COINS) },
      onOpenCatalog = { onOpenCatalog(CatalogRequest()) },
    )

    MaharaniRoutes.ACCOUNT -> AccountScreen(
      snapshot = snapshot,
      onSignOut = onSignOut,
      availableRoutes = availableRoutes,
      onOpenAddresses = onOpenAddresses,
      onOpenOrders = onViewOrders,
      onOpenDestination = { route -> onOpenDestination(route) },
    )

    else -> {
      val phase = destination.phase
      if (phase == null) {
        // A destination with no phase and no screen of its own is a
        // configuration error, not a place to invent content.
        SessionHomeScreen(snapshot = snapshot, onSignOut = onSignOut)
      } else {
        UnavailableFeatureState(
          title = destination.label,
          message = "${destination.summary} This screen is part of the planned native build; " +
            "the current web workspace remains the source of truth until then.",
          phaseLabel = "Planned · ${phase.label}",
        )
      }
    }
  }
}

@Composable
private fun DrawerContent(
  snapshot: SessionSnapshot,
  destinations: List<MaharaniDestination>,
  currentRoute: String,
  onSelect: (MaharaniDestination) -> Unit,
  onSignOut: () -> Unit,
) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .verticalScroll(rememberScrollState())
      .padding(vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(2.dp),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      CrownGlyph(
        modifier = Modifier.size(26.dp),
        tint = MaterialTheme.colorScheme.primary,
      )
      Text(
        text = "Maharani Traders",
        style = MaterialTheme.typography.titleLarge,
        color = MaterialTheme.colorScheme.primary,
      )
    }
    Text(
      text = snapshot.user.fullName ?: snapshot.user.email ?: "Signed in",
      style = MaterialTheme.typography.bodyMedium,
      modifier = Modifier.padding(horizontal = 24.dp),
    )
    Text(
      text = snapshot.user.role.label(),
      style = MaterialTheme.typography.labelMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      modifier = Modifier.padding(horizontal = 24.dp, vertical = 4.dp),
    )
    HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))

    if (destinations.isEmpty()) {
      Text(
        text = "Everything this account can open is on the bottom bar.",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp),
      )
    }

    destinations.forEach { destination ->
      NavigationDrawerItem(
        label = { Text(destination.label) },
        selected = destination.route == currentRoute,
        onClick = { onSelect(destination) },
        modifier = Modifier.padding(NavigationDrawerItemDefaults.ItemPadding),
      )
    }

    HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
    NavigationDrawerItem(
      label = { Text("Sign out") },
      selected = false,
      onClick = onSignOut,
      modifier = Modifier
        .padding(NavigationDrawerItemDefaults.ItemPadding)
        .testTag(ShellTags.SIGN_OUT),
    )
  }
}
