package com.maharanitraders.feature.orders.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.maharanitraders.core.designsystem.components.ErrorState
import com.maharanitraders.core.designsystem.components.LoadingState
import com.maharanitraders.core.designsystem.components.OfflineState
import com.maharanitraders.feature.orders.InvoiceUiState
import com.maharanitraders.feature.orders.InvoiceViewModel

/** Test tags retained for the unavailable tax-document surface. */
object InvoiceTags {
  const val SCREEN = "invoice_screen"
  const val LINE = "invoice_line"
  const val BACK = "invoice_back"
}

@Composable
fun OrderInvoiceScreen(
  onBack: () -> Unit,
  modifier: Modifier = Modifier,
  viewModel: InvoiceViewModel = hiltViewModel(),
) {
  val state by viewModel.state.collectAsStateWithLifecycle()
  OrderInvoiceContent(state = state, onRetry = viewModel::load, onBack = onBack, modifier = modifier)
}

/**
 * Statutory tax-document issuance is deliberately unavailable until verified
 * issuer particulars, invoice numbering and CA-confirmed product tax treatment
 * are implemented and approved. Fail closed even if a stale API response carries
 * invoice-shaped data: a confirmation/payment attestation is not a tax invoice
 * or a platform payment receipt.
 */
@Composable
fun OrderInvoiceContent(
  state: InvoiceUiState,
  onRetry: () -> Unit,
  onBack: () -> Unit,
  modifier: Modifier = Modifier,
) {
  if (state.loading && state.invoice == null) {
    LoadingState("Checking tax-document availability…", modifier)
    return
  }

  if (state.offline && state.invoice == null) {
    OfflineState(modifier, onRetry = onRetry)
    return
  }

  val message = if (state.invoice != null) {
    "GST tax invoice issuance is currently unavailable. Order confirmations and seller payment confirmations are not tax invoices or platform payment receipts."
  } else {
    state.error ?: "A GST tax invoice is not available. An order confirmation or seller payment confirmation is not a tax invoice or platform payment receipt."
  }

  Column(
    modifier = modifier.fillMaxSize().testTag(InvoiceTags.SCREEN),
    verticalArrangement = Arrangement.Center,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    ErrorState(
      message = message,
      modifier = Modifier.fillMaxWidth(),
      retryable = state.invoice == null,
      onRetry = onRetry,
    )
    TextButton(onClick = onBack, modifier = Modifier.testTag(InvoiceTags.BACK)) {
      Text("Back")
    }
  }
}
