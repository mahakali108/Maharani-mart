package com.maharanitraders.core.network

import com.maharanitraders.core.common.AppError
import com.maharanitraders.core.common.AppResult
import com.maharanitraders.core.model.ApiErrorCode
import com.maharanitraders.core.network.dto.EmailOtpRequestDto
import com.maharanitraders.core.network.dto.EmailOtpVerifyDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory

/** Real Retrofit serialization and HTTP handling against a local mock, never Supabase. */
class MobileOtpApiTest {
  private val json = Json { ignoreUnknownKeys = true }

  private fun api(server: MockWebServer): MobileOtpApi = Retrofit.Builder()
    .baseUrl(server.url("/"))
    .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
    .build()
    .create(MobileOtpApi::class.java)

  @Test
  fun `request and verification use mobile endpoints and preserve leading zeroes`() = runTest {
    MockWebServer().use { server ->
      server.enqueue(MockResponse().setHeader("Content-Type", "application/json")
        .setBody("""{"data":{"sent":true,"cooldownSeconds":60},"requestId":"test"}"""))
      server.enqueue(MockResponse().setHeader("Content-Type", "application/json")
        .setBody("""{"data":{"accessToken":"test-access","refreshToken":"test-refresh","expiresAt":2000000,"nextStep":"app"}}"""))
      val api = api(server)
      val requested = api.requestEmailOtp(EmailOtpRequestDto("shop@example.com"))
      val verified = api.verifyEmailOtp(EmailOtpVerifyDto("shop@example.com", "00123456"))
      assertEquals(60, requested.data.cooldownSeconds)
      assertEquals("test-access", verified.data.accessToken)
      val request = server.takeRequest()
      assertEquals("POST", request.method)
      assertEquals("/api/mobile/v1/auth/otp/request", request.path)
      assertEquals(json.parseToJsonElement("""{"email":"shop@example.com"}"""), json.parseToJsonElement(request.body.readUtf8()))
      val verify = server.takeRequest()
      assertEquals("POST", verify.method)
      assertEquals("/api/mobile/v1/auth/otp/verify", verify.path)
      assertEquals(json.parseToJsonElement("""{"email":"shop@example.com","token":"00123456"}"""), json.parseToJsonElement(verify.body.readUtf8()))
    }
  }

  @Test
  fun `request endpoint preserves rate limit and server error messages`() = runTest {
    MockWebServer().use { server ->
      val api = api(server)
      val executor = ApiCallExecutor(ApiErrorMapper(json), Dispatchers.IO)
      for ((status, code) in listOf(429 to ApiErrorCode.RATE_LIMITED, 503 to ApiErrorCode.DATABASE_UNAVAILABLE)) {
        server.enqueue(MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json")
          .setBody("""{"error":{"code":"${code.wireValue}","message":"Please retry safely."}}"""))
        val result = executor.executeEnvelope(replayOnTokenFailure = false) {
          api.requestEmailOtp(EmailOtpRequestDto("shop@example.com"))
        } as AppResult.Failure
        assertEquals(code, (result.error as AppError.Api).code)
        assertEquals("Please retry safely.", result.error.message)
        assertEquals("/api/mobile/v1/auth/otp/request", server.takeRequest().path)
      }
    }
  }

  @Test
  fun `http errors are mapped without exposing raw provider bodies`() = runTest {
    MockWebServer().use { server ->
      val api = api(server)
      val executor = ApiCallExecutor(ApiErrorMapper(json), Dispatchers.IO)
      for ((status, code) in listOf(401 to ApiErrorCode.INVALID_CREDENTIALS, 429 to ApiErrorCode.RATE_LIMITED, 503 to ApiErrorCode.DATABASE_UNAVAILABLE)) {
        server.enqueue(MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json")
          .setBody("""{"error":{"code":"${code.wireValue}","message":"Please retry safely."}}"""))
        val result = executor.executeEnvelope(replayOnTokenFailure = false) {
          api.verifyEmailOtp(EmailOtpVerifyDto("shop@example.com", "000123"))
        }
        assertTrue(result is AppResult.Failure)
        assertEquals(code, ((result as AppResult.Failure).error as AppError.Api).code)
      }
    }
  }
}
