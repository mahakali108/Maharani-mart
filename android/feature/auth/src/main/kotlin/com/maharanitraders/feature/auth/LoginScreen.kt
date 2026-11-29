package com.maharanitraders.feature.auth

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.maharanitraders.core.designsystem.components.ShoppingBagCrownGlyph
import com.maharanitraders.core.designsystem.components.TertiaryAction
import com.maharanitraders.core.designsystem.i18n.MaharaniText
import com.maharanitraders.core.designsystem.theme.MaharaniPalette

object LoginTags {
  const val IDENTIFIER = "login_identifier"
  const val PASSWORD = "login_password"
  const val PASSWORD_TOGGLE = "login_password_toggle"
  const val MODE_PASSWORD = "login_mode_password"
  const val MODE_EMAIL_OTP = "login_mode_email_otp"
  const val OTP_EMAIL = "login_otp_email"
  const val OTP_CODE = "login_otp_code"
  const val OTP_SEND = "login_otp_send"
  const val OTP_VERIFY = "login_otp_verify"
  const val SUBMIT = "login_submit"
  const val ERROR = "login_error"
  const val OPEN_REGISTER = "login_open_register"
  const val OPEN_FORGOT_PASSWORD = "login_open_forgot_password"
}

/**
 * Sign-in for Maha Bazar by Maharani.
 *
 * Supports Password sign-in (with Show/Hide password visibility toggle) AND
 * 6–8 digit Email OTP verification backed by the real Supabase authentication
 * endpoints.
 */
@Composable
fun LoginScreen(
  state: LoginUiState,
  onIdentifierChange: (String) -> Unit,
  onPasswordChange: (String) -> Unit,
  onSubmit: () -> Unit,
  onOpenRegister: () -> Unit,
  onOpenForgotPassword: () -> Unit,
  modifier: Modifier = Modifier,
  onModeChange: (LoginMode) -> Unit = {},
  onOtpEmailChange: (String) -> Unit = {},
  onOtpCodeChange: (String) -> Unit = {},
  onRequestOtp: () -> Unit = {},
  onVerifyOtp: () -> Unit = {},
) {
  val text = MaharaniText.current
  var showPassword by rememberSaveable { mutableStateOf(false) }

  Column(
    modifier = modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(24.dp),
    verticalArrangement = Arrangement.Center,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Box(
      modifier = Modifier
        .size(64.dp)
        .clip(RoundedCornerShape(18.dp))
        .background(
          Brush.linearGradient(
            colors = listOf(MaharaniPalette.BrandMagenta, MaharaniPalette.ActionPrimary, MaharaniPalette.Violet800),
          ),
        ),
      contentAlignment = Alignment.Center,
    ) {
      ShoppingBagCrownGlyph(
        modifier = Modifier.size(36.dp),
        bagTint = MaharaniPalette.FoundationWhite,
        crownTint = MaharaniPalette.Amber300,
      )
    }

    Text(
      text = text.appName,
      style = MaterialTheme.typography.headlineSmall,
      fontWeight = FontWeight.Bold,
      textAlign = TextAlign.Center,
      modifier = Modifier.padding(top = 12.dp),
    )
    Text(
      text = text.tagline,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.primary,
      textAlign = TextAlign.Center,
      modifier = Modifier.padding(top = 2.dp, bottom = 16.dp),
    )

    // Login Mode Switcher: Password vs Email OTP
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(bottom = 12.dp),
      horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
      FilterChip(
        selected = state.mode == LoginMode.PASSWORD,
        enabled = !state.submitting,
        onClick = { onModeChange(LoginMode.PASSWORD) },
        label = { Text(text.loginWithPassword) },
        modifier = Modifier.testTag(LoginTags.MODE_PASSWORD),
      )
      FilterChip(
        selected = state.mode == LoginMode.EMAIL_OTP,
        enabled = !state.submitting,
        onClick = { onModeChange(LoginMode.EMAIL_OTP) },
        label = { Text(text.loginWithEmailOtp) },
        modifier = Modifier.testTag(LoginTags.MODE_EMAIL_OTP),
      )
    }

    if (state.mode == LoginMode.PASSWORD) {
      OutlinedTextField(
        value = state.identifier,
        onValueChange = onIdentifierChange,
        label = { Text("Mobile number or email") },
        singleLine = true,
        isError = state.fieldErrors.containsKey(LoginViewModel.FIELD_IDENTIFIER),
        supportingText = state.fieldErrors[LoginViewModel.FIELD_IDENTIFIER]?.let { message ->
          { Text(message) }
        },
        keyboardOptions = KeyboardOptions(
          keyboardType = KeyboardType.Email,
          imeAction = ImeAction.Next,
        ),
        modifier = Modifier
          .fillMaxWidth()
          .testTag(LoginTags.IDENTIFIER),
      )

      OutlinedTextField(
        value = state.password,
        onValueChange = onPasswordChange,
        label = { Text("Password") },
        singleLine = true,
        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
        trailingIcon = {
          TextButton(
            onClick = { showPassword = !showPassword },
            modifier = Modifier.testTag(LoginTags.PASSWORD_TOGGLE),
          ) {
            Text(if (showPassword) text.hidePassword else text.showPassword)
          }
        },
        isError = state.fieldErrors.containsKey(LoginViewModel.FIELD_PASSWORD),
        supportingText = state.fieldErrors[LoginViewModel.FIELD_PASSWORD]?.let { message ->
          { Text(message) }
        },
        keyboardOptions = KeyboardOptions(
          keyboardType = KeyboardType.Password,
          imeAction = ImeAction.Done,
        ),
        keyboardActions = KeyboardActions(onDone = { if (state.canSubmit) onSubmit() }),
        modifier = Modifier
          .fillMaxWidth()
          .padding(top = 8.dp)
          .testTag(LoginTags.PASSWORD),
      )

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.End,
      ) {
        TertiaryAction(
          label = "Forgot password?",
          onClick = onOpenForgotPassword,
          enabled = !state.submitting,
          modifier = Modifier.testTag(LoginTags.OPEN_FORGOT_PASSWORD),
        )
      }

      state.formError?.let { message ->
        Text(
          text = message,
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.error,
          textAlign = TextAlign.Center,
          modifier = Modifier
            .fillMaxWidth()
            .padding(top = 12.dp)
            .testTag(LoginTags.ERROR),
        )
      }

      Button(
        onClick = onSubmit,
        enabled = state.canSubmit,
        modifier = Modifier
          .fillMaxWidth()
          .padding(top = 20.dp)
          .testTag(LoginTags.SUBMIT),
      ) {
        if (state.submitting) {
          CircularProgressIndicator(
            modifier = Modifier
              .padding(end = 8.dp)
              .size(18.dp),
            strokeWidth = 2.dp,
            color = MaterialTheme.colorScheme.onPrimary,
          )
        }
        Text(if (state.submitting) "Signing in…" else text.signIn)
      }
    } else {
      // 6–8 digit Email OTP Flow
      OutlinedTextField(
        value = state.otpEmail,
        enabled = !state.submitting,
        onValueChange = onOtpEmailChange,
        label = { Text(text.emailLabel) },
        singleLine = true,
        isError = state.fieldErrors.containsKey(LoginViewModel.FIELD_OTP_EMAIL),
        supportingText = state.fieldErrors[LoginViewModel.FIELD_OTP_EMAIL]?.let { message ->
          { Text(message) }
        },
        keyboardOptions = KeyboardOptions(
          keyboardType = KeyboardType.Email,
          imeAction = if (state.otpSent) ImeAction.Next else ImeAction.Done,
        ),
        modifier = Modifier
          .fillMaxWidth()
          .testTag(LoginTags.OTP_EMAIL),
      )

      if (state.otpSent) {
        OutlinedTextField(
          value = state.otpCode,
          enabled = !state.submitting,
          onValueChange = onOtpCodeChange,
          label = { Text(text.otpCodeLabel) },
          singleLine = true,
          isError = state.fieldErrors.containsKey(LoginViewModel.FIELD_OTP_CODE),
          supportingText = state.fieldErrors[LoginViewModel.FIELD_OTP_CODE]?.let { message ->
            { Text(message) }
          },
          keyboardOptions = KeyboardOptions(
            keyboardType = KeyboardType.NumberPassword,
            imeAction = ImeAction.Done,
          ),
          keyboardActions = KeyboardActions(onDone = { if (state.canVerifyOtp) onVerifyOtp() }),
          modifier = Modifier
            .fillMaxWidth()
            .padding(top = 8.dp)
            .testTag(LoginTags.OTP_CODE),
        )
      }

      state.infoMessage?.let { info ->
        Text(
          text = info,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.primary,
          textAlign = TextAlign.Center,
          modifier = Modifier
            .fillMaxWidth()
            .padding(top = 10.dp),
        )
      }

      state.formError?.let { message ->
        Text(
          text = message,
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.error,
          textAlign = TextAlign.Center,
          modifier = Modifier
            .fillMaxWidth()
            .padding(top = 12.dp)
            .testTag(LoginTags.ERROR),
        )
      }

      if (!state.otpSent) {
        Button(
          onClick = onRequestOtp,
          enabled = state.canRequestOtp,
          modifier = Modifier
            .fillMaxWidth()
            .padding(top = 18.dp)
            .testTag(LoginTags.OTP_SEND),
        ) {
          val label = if (state.otpCooldownSeconds > 0) {
            "${text.resendOtp} (${state.otpCooldownSeconds}s)"
          } else {
            text.sendOtp
          }
          Text(label)
        }
      } else {
        Button(
          onClick = onVerifyOtp,
          enabled = state.canVerifyOtp,
          modifier = Modifier
            .fillMaxWidth()
            .padding(top = 18.dp)
            .testTag(LoginTags.OTP_VERIFY),
        ) {
          Text(text.verifyOtp)
        }
        OutlinedButton(
          onClick = onRequestOtp,
          enabled = state.canRequestOtp,
          modifier = Modifier
            .fillMaxWidth()
            .padding(top = 8.dp)
            .testTag(LoginTags.OTP_SEND),
        ) {
          val label = if (state.otpCooldownSeconds > 0) {
            "${text.resendOtp} (${state.otpCooldownSeconds}s)"
          } else {
            text.resendOtp
          }
          Text(label)
        }
      }
    }

    TertiaryAction(
      label = "New retailer? Register your shop",
      onClick = onOpenRegister,
      enabled = !state.submitting,
      modifier = Modifier
        .padding(top = 10.dp)
        .testTag(LoginTags.OPEN_REGISTER),
    )

    Text(
      text = text.legalNotice,
      style = MaterialTheme.typography.bodySmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      textAlign = TextAlign.Center,
      modifier = Modifier.padding(top = 20.dp),
    )
  }
}
