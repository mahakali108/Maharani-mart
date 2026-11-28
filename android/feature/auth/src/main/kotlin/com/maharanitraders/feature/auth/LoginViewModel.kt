package com.maharanitraders.feature.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.maharanitraders.core.auth.SessionController
import com.maharanitraders.core.auth.SessionState
import com.maharanitraders.core.auth.SignOutReason
import com.maharanitraders.core.common.AppError
import com.maharanitraders.core.common.AppResult
import com.maharanitraders.core.model.ApiErrorCode
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class LoginMode {
  PASSWORD,
  EMAIL_OTP,
}

data class LoginUiState(
  val mode: LoginMode = LoginMode.PASSWORD,
  val identifier: String = "",
  val password: String = "",
  val otpEmail: String = "",
  val otpCode: String = "",
  val otpSent: Boolean = false,
  val otpCooldownSeconds: Int = 0,
  /** Field errors, keyed by field name (`identifier`, `password`, `otp_email`, `otp_code`). */
  val fieldErrors: Map<String, String> = emptyMap(),
  /** A message about the submission as a whole (bad credentials, offline, …). */
  val formError: String? = null,
  val infoMessage: String? = null,
  val submitting: Boolean = false,
  /** Set once the credentials were accepted; the shell reacts and navigates. */
  val signedIn: Boolean = false,
) {
  val canSubmit: Boolean get() = !submitting && identifier.isNotBlank() && password.isNotEmpty()
  val canRequestOtp: Boolean get() = !submitting && otpCooldownSeconds == 0 && otpEmail.contains("@")
  val canVerifyOtp: Boolean get() = !submitting && otpEmail.contains("@") && otpCode.trim().length in 6..8
}

/**
 * Sign-in via Password OR 6–8 digit Email OTP.
 *
 * Never stores passwords or OTP codes beyond transient form state, never fakes
 * OTP codes, and routes exclusively from the server-verified session.
 */
@HiltViewModel
class LoginViewModel @Inject constructor(
  private val session: SessionController,
) : ViewModel() {

  private val _state = MutableStateFlow(LoginUiState())
  val state: StateFlow<LoginUiState> = _state.asStateFlow()
  private var cooldownJob: Job? = null

  fun onModeChange(mode: LoginMode) {
    if (_state.value.submitting) return
    _state.update {
      val primedEmail = if (mode == LoginMode.EMAIL_OTP && it.otpEmail.isBlank() && it.identifier.contains("@")) {
        it.identifier.trim()
      } else {
        it.otpEmail
      }
      it.copy(mode = mode, otpEmail = primedEmail, formError = null, infoMessage = null, fieldErrors = emptyMap())
    }
  }

  fun onIdentifierChange(value: String) {
    _state.update { it.copy(identifier = value, fieldErrors = it.fieldErrors - FIELD_IDENTIFIER, formError = null) }
  }

  fun onPasswordChange(value: String) {
    _state.update { it.copy(password = value, fieldErrors = it.fieldErrors - FIELD_PASSWORD, formError = null) }
  }

  fun onOtpEmailChange(value: String) {
    if (_state.value.submitting) return
    _state.update {
      it.copy(
        otpEmail = value,
        otpSent = false,
        otpCode = "",
        fieldErrors = it.fieldErrors - FIELD_OTP_EMAIL,
        formError = null,
        infoMessage = null,
      )
    }
  }

  fun onOtpCodeChange(value: String) {
    if (_state.value.submitting) return
    val digitsOnly = value.filter { it in '0'..'9' }.take(8)
    _state.update { it.copy(otpCode = digitsOnly, fieldErrors = it.fieldErrors - FIELD_OTP_CODE, formError = null) }
  }

  fun requestEmailOtp() {
    if (_state.value.submitting || _state.value.otpCooldownSeconds > 0) return
    val email = _state.value.otpEmail.trim()
    val emailError = AuthValidation.validateRegistrationEmail(email)
    if (emailError != null) {
      _state.update { it.copy(fieldErrors = mapOf(FIELD_OTP_EMAIL to emailError)) }
      return
    }

    _state.update { it.copy(submitting = true, formError = null, infoMessage = null, fieldErrors = emptyMap()) }
    viewModelScope.launch {
      when (val res = session.requestEmailOtp(email)) {
        is AppResult.Success -> {
          val cooldown = res.value.coerceAtLeast(30)
          _state.update {
            it.copy(
              submitting = false,
              otpSent = true,
              otpCooldownSeconds = cooldown,
              infoMessage = "If an account matches this email, a verification code may arrive shortly.",
            )
          }
          startCooldown(cooldown)
        }
        is AppResult.Failure -> {
          val limited = (res.error as? AppError.Api)?.code == ApiErrorCode.RATE_LIMITED
          _state.update {
            it.copy(submitting = false, formError = res.error.message, otpCooldownSeconds = if (limited) 60 else it.otpCooldownSeconds)
          }
          if (limited) startCooldown(60)
        }
      }
    }
  }

  fun verifyEmailOtp() {
    if (_state.value.submitting) return
    val email = _state.value.otpEmail.trim()
    val code = _state.value.otpCode.trim()
    val emailError = AuthValidation.validateRegistrationEmail(email)
    val codeError = if (code.length !in 6..8 || !code.all { it in '0'..'9' }) {
      "Enter the 6 to 8-digit verification code."
    } else {
      null
    }
    val errors = buildMap {
      emailError?.let { put(FIELD_OTP_EMAIL, it) }
      codeError?.let { put(FIELD_OTP_CODE, it) }
    }
    if (errors.isNotEmpty()) {
      _state.update { it.copy(fieldErrors = errors) }
      return
    }

    _state.update { it.copy(submitting = true, formError = null, infoMessage = null, fieldErrors = emptyMap()) }
    viewModelScope.launch {
      val result = session.signInWithEmailOtp(email = email, code = code)
      handleSessionOutcome(result)
    }
  }

  fun submit() {
    if (_state.value.submitting) return

    val current = _state.value
    val identifierError = AuthValidation.validateIdentifier(current.identifier)
    val passwordError = AuthValidation.validatePassword(current.password)
    val fieldErrors = buildMap {
      identifierError?.let { put(FIELD_IDENTIFIER, it) }
      passwordError?.let { put(FIELD_PASSWORD, it) }
    }
    if (fieldErrors.isNotEmpty()) {
      _state.update { it.copy(fieldErrors = fieldErrors) }
      return
    }

    _state.update { it.copy(submitting = true, formError = null, fieldErrors = emptyMap()) }

    viewModelScope.launch {
      val result = session.signIn(
        identifier = current.identifier.trim(),
        password = current.password,
      )
      handleSessionOutcome(result)
    }
  }

  private fun handleSessionOutcome(result: SessionState) {
    when (result) {
      is SessionState.Authenticated ->
        _state.update { it.copy(submitting = false, signedIn = true, password = "", otpCode = "") }

      is SessionState.SignedOut -> _state.update {
        it.copy(
          submitting = false,
          formError = messageForGate(result.reason),
        )
      }

      is SessionState.Unavailable -> _state.update {
        it.copy(submitting = false, formError = result.message)
      }

      SessionState.Restoring -> _state.update { it.copy(submitting = false) }
    }
  }

  private fun startCooldown(seconds: Int) {
    cooldownJob?.cancel()
    cooldownJob = viewModelScope.launch {
      var remaining = seconds
      while (remaining > 0) {
        delay(1000L)
        remaining -= 1
        _state.update { it.copy(otpCooldownSeconds = remaining) }
      }
    }
  }

  private fun messageForGate(reason: SignOutReason): String = when (reason) {
    SignOutReason.PENDING_APPROVAL -> "Your sign-in worked — the shop is awaiting approval."
    SignOutReason.ACCESS_EXPIRED -> "Your access period has ended. Contact Maharani Traders to renew it."
    SignOutReason.ACCOUNT_SUSPENDED -> "This account is suspended. Please contact Maharani Traders."
    SignOutReason.ACCOUNT_INACTIVE -> "This account is not active. Please contact Maharani Traders."
    SignOutReason.UNSUPPORTED_ACCOUNT -> "This app version cannot open your account. Please update the app."
    SignOutReason.SESSION_EXPIRED -> "Your session expired. Please sign in again."
    SignOutReason.NEVER_SIGNED_IN, SignOutReason.SIGNED_OUT -> "Please sign in again."
  }

  companion object {
    const val FIELD_IDENTIFIER = "identifier"
    const val FIELD_PASSWORD = "password"
    const val FIELD_OTP_EMAIL = "otp_email"
    const val FIELD_OTP_CODE = "otp_code"
  }
}
