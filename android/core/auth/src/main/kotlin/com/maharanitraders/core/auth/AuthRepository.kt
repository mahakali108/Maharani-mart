package com.maharanitraders.core.auth

import com.maharanitraders.core.common.AppError
import com.maharanitraders.core.common.AppResult
import com.maharanitraders.core.common.TimeSource
// `AppResult.map`/`getOrNull`/`onSuccess` are top-level extensions, not members
// (a member `map` would put `T` in an `in` position and break the covariance
// that lets `Failure : AppResult<Nothing>` stand in for any `AppResult<T>`).
// Extensions live in a package, not in the interface, so they need importing
// wherever the receiver's own import does not already bring them: without this
// line every `.map { }` below is `Unresolved reference 'map'`.
import com.maharanitraders.core.common.map
import com.maharanitraders.core.model.ApiErrorCode
import com.maharanitraders.core.model.SessionTokens
import com.maharanitraders.core.network.ApiCallExecutor
import com.maharanitraders.core.network.DisabledMobileOtpApi
import com.maharanitraders.core.network.MaharaniApi
import com.maharanitraders.core.network.MobileOtpApi
import com.maharanitraders.core.network.dto.AuthSessionDto
import com.maharanitraders.core.network.dto.EmailOtpRequestDto
import com.maharanitraders.core.network.dto.EmailOtpVerifyDto
import com.maharanitraders.core.network.dto.LoginRequestDto
import com.maharanitraders.core.network.dto.PasswordResetRequestDto
import com.maharanitraders.core.network.dto.PasswordUpdateRequestDto
import com.maharanitraders.core.network.dto.PasswordChangeRequestDto
import com.maharanitraders.core.network.dto.RefreshRequestDto
import com.maharanitraders.core.network.dto.RegisterRetailerRequestDto
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Where a successfully authenticated account must go next.
 *
 * Mirrors the server's `nextStep` verbatim. The two non-`APP` values mean "signed
 * in, but this account cannot use the business features yet" — and they are the
 * ONLY reason a session is returned for them.
 */
enum class AuthNextStep {
  APP,
  PENDING_APPROVAL,
  ACCESS_EXPIRED,
  ;

  companion object {
    fun fromWire(value: String?): AuthNextStep = when (value?.trim()?.lowercase()) {
      AuthSessionDto.NEXT_STEP_PENDING_APPROVAL -> PENDING_APPROVAL
      AuthSessionDto.NEXT_STEP_ACCESS_EXPIRED -> ACCESS_EXPIRED
      // Unknown or absent means the ordinary path. This is only a screen
      // choice — the server re-checks entitlement on every call regardless.
      else -> APP
    }
  }
}

/** A successful sign-in: stored tokens plus the screen the app should show. */
data class AuthSession(
  val tokens: SessionTokens,
  val nextStep: AuthNextStep,
)

/** A successful registration. Always pending approval, by database design. */
data class RegistrationOutcome(
  val requiresEmailConfirmation: Boolean,
  val tokens: SessionTokens?,
)

/**
 * The app's only door to the auth endpoints.
 *
 * Responsibilities kept deliberately narrow:
 *  - call the API and translate the wire shapes into domain values;
 *  - turn a missing provider expiry into a documented, safe assumption;
 *  - never decide entitlement — [AuthNextStep] is copied from the server.
 *
 * It does NOT own session state; [SessionManager] does. That keeps exactly one
 * in-memory token holder in the process.
 */
@Singleton
class AuthRepository @Inject constructor(
  private val api: MaharaniApi,
  private val executor: ApiCallExecutor,
  private val timeSource: TimeSource,
  private val otpApi: MobileOtpApi = DisabledMobileOtpApi,
) {

  suspend fun login(identifier: String, password: String): AppResult<AuthSession> =
    executor.executeEnvelope { api.login(LoginRequestDto(identifier = identifier, password = password)) }
      .map { dto ->
        AuthSession(
          tokens = tokensOf(dto.accessToken, dto.refreshToken, dto.expiresAt),
          nextStep = AuthNextStep.fromWire(dto.nextStep),
        )
      }

  suspend fun requestEmailOtp(email: String): AppResult<Int> =
    otpFailureForMissingEndpoint(executor.executeEnvelope(replayOnTokenFailure = false) {
      otpApi.requestEmailOtp(EmailOtpRequestDto(email = email))
    }).map { dto -> dto.cooldownSeconds }

  suspend fun verifyEmailOtp(email: String, code: String): AppResult<AuthSession> =
    otpFailureForMissingEndpoint(executor.executeEnvelope(replayOnTokenFailure = false) {
      otpApi.verifyEmailOtp(EmailOtpVerifyDto(email = email, token = code))
    }).map { dto ->
        AuthSession(
          tokens = tokensOf(dto.accessToken, dto.refreshToken, dto.expiresAt),
          nextStep = AuthNextStep.fromWire(dto.nextStep),
        )
      }

  /** Keep a useful structured server message; explain a generic missing route. */
  private fun <T> otpFailureForMissingEndpoint(result: AppResult<T>): AppResult<T> {
    val error = (result as? AppResult.Failure)?.error as? AppError.Api ?: return result
    if (error.code != ApiErrorCode.NOT_FOUND) return result
    val generic = error.message.trim().let {
      it.equals("Not found", ignoreCase = true) ||
        it.equals("Not found.", ignoreCase = true) ||
        it == "Something went wrong. Please try again."
    }
    return if (generic) {
      AppResult.Failure(AppError.Api(ApiErrorCode.NOT_FOUND,
        "This app needs a server update for email codes. Please sign in with your password or contact support."))
    } else result
  }

  /**
   * Refresh tokens.
   *
   * A failure here is terminal for the session: the caller signs the user out
   * rather than retrying a token the server has already rejected.
   *
   * Never replays on a token failure: the caller holds the session layer's
   * refresh lock, and a replay would re-enter that lock.
   */
  suspend fun refresh(refreshToken: String): AppResult<SessionTokens> =
    executor.executeEnvelope(replayOnTokenFailure = false) {
      api.refresh(RefreshRequestDto(refreshToken = refreshToken))
    }.map { dto -> tokensOf(dto.accessToken, dto.refreshToken, dto.expiresAt) }

  /**
   * Server-side revocation of the caller's refresh token.
   *
   * The bearer header comes from the interceptor, so this must be called while
   * the session is still active. Its result is advisory: the local session is
   * wiped regardless, because a failed revocation must never trap a user in the
   * app.
   */
  suspend fun revokeSession(): AppResult<Unit> =
    executor.executeEnvelope { api.logout() }.map { Unit }

  suspend fun requestPasswordReset(email: String): AppResult<Unit> =
    executor.executeEnvelope { api.requestPasswordReset(PasswordResetRequestDto(email = email)) }
      .map { Unit }

  suspend fun updatePassword(password: String, confirmPassword: String): AppResult<Unit> =
    executor.executeEnvelope {
      api.updatePassword(PasswordUpdateRequestDto(password = password, confirmPassword = confirmPassword))
    }.map { Unit }

  suspend fun changePassword(currentPassword: String, newPassword: String, confirmPassword: String): AppResult<Unit> =
    executor.executeEnvelope {
      api.changePassword(
        PasswordChangeRequestDto(
          currentPassword = currentPassword,
          newPassword = newPassword,
          confirmPassword = confirmPassword,
        ),
      )
    }.map { Unit }

  /** Provider-wide revocation; local credentials are wiped separately by SessionController. */
  suspend fun revokeAllSessions(): AppResult<Unit> =
    executor.executeEnvelope { api.revokeAllSessions() }.map { Unit }

  suspend fun registerRetailer(
    fullName: String,
    shopName: String,
    phone: String,
    email: String,
    areaId: String,
    address: String,
    password: String,
  ): AppResult<RegistrationOutcome> =
    executor.executeEnvelope {
      api.registerRetailer(
        RegisterRetailerRequestDto(
          fullName = fullName,
          shopName = shopName,
          phone = phone,
          email = email,
          areaId = areaId,
          address = address,
          password = password,
        )
      )
    }.map { dto ->
      RegistrationOutcome(
        requiresEmailConfirmation = dto.requiresEmailConfirmation,
        tokens = dto.session?.let { tokensOf(it.accessToken, it.refreshToken, it.expiresAt) },
      )
    }

  /**
   * Convert a wire session to stored tokens.
   *
   * `expiresAt` is optional on the wire. When GoTrue omits it, the lifetime is
   * assumed to be [ASSUMED_TOKEN_LIFETIME_SECONDS] so the app still has a
   * refresh schedule. This is an assumption about *timing only*: the server
   * verifies every token on every request, so a wrong guess causes an early
   * refresh (harmless) or a late one the server rejects with `invalid_token`
   * (which signs the user out).
   */
  private fun tokensOf(
    accessToken: String,
    refreshToken: String,
    expiresAt: Long?,
  ): SessionTokens = SessionTokens(
    accessToken = accessToken,
    refreshToken = refreshToken,
    expiresAtEpochSeconds = expiresAt
      ?: (timeSource.nowEpochSeconds() + ASSUMED_TOKEN_LIFETIME_SECONDS),
  )
}

/**
 * How long a session is assumed to last when the provider omits `expires_at`
 * (GoTrue's own default of one hour). This only schedules the refresh; it never
 * grants access — the server verifies every token on every request.
 */
private const val ASSUMED_TOKEN_LIFETIME_SECONDS = 3600L
