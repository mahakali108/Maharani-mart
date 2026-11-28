package com.maharanitraders.core.network

import com.maharanitraders.core.network.dto.ApiEnvelope
import com.maharanitraders.core.network.dto.AuthSessionDto
import com.maharanitraders.core.network.dto.EmailOtpRequestDto
import com.maharanitraders.core.network.dto.EmailOtpSentDto
import com.maharanitraders.core.network.dto.EmailOtpVerifyDto
import retrofit2.http.Body
import retrofit2.http.POST

/**
 * Mobile Email OTP endpoints (`/api/mobile/v1/auth/otp/request` and
 * `/api/mobile/v1/auth/otp/verify`). Kept as a focused Retrofit interface so
 * existing test doubles of [MaharaniApi] remain binary- and source-compatible.
 */
interface MobileOtpApi {
  @POST("api/mobile/v1/auth/otp/request")
  suspend fun requestEmailOtp(
    @Body body: EmailOtpRequestDto,
  ): ApiEnvelope<EmailOtpSentDto>

  @POST("api/mobile/v1/auth/otp/verify")
  suspend fun verifyEmailOtp(
    @Body body: EmailOtpVerifyDto,
  ): ApiEnvelope<AuthSessionDto>
}

object DisabledMobileOtpApi : MobileOtpApi {
  override suspend fun requestEmailOtp(
    body: EmailOtpRequestDto,
  ): ApiEnvelope<EmailOtpSentDto> =
    throw UnsupportedOperationException("MobileOtpApi is not configured in this test double.")

  override suspend fun verifyEmailOtp(
    body: EmailOtpVerifyDto,
  ): ApiEnvelope<AuthSessionDto> =
    throw UnsupportedOperationException("MobileOtpApi is not configured in this test double.")
}
