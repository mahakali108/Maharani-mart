import { z } from 'zod';
import {
  enforceRateLimit,
  jsonError,
  jsonOk,
  logServerError,
  methodNotAllowed,
  mobileFailureResponse,
  newRequestId,
  parseJsonBody,
} from '@/lib/mobile';
import { createMobileAnonClient } from '@/lib/mobile/clients';

export const dynamic = 'force-dynamic';

const otpRequestSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(160),
});

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();

  const limited = enforceRateLimit('auth.login', request, { requestId });
  if (limited) return limited;

  const body = await parseJsonBody(request, otpRequestSchema, requestId);
  if (!body.ok) return body.response;

  const email = body.data.email.toLowerCase();

  try {
    const anon = createMobileAnonClient();
    const { error } = await anon.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    });

    if (error) {
      const msg = error.message.toLowerCase();
      if (error.status === 429 || msg.includes('rate limit') || msg.includes('security purposes')) {
        return jsonError(
          'rate_limited',
          'Please wait 60 seconds before requesting another verification code.',
          { status: 429, requestId },
        );
      }
      // Do not enumerate whether an email exists; unknown accounts appear identical to sent.
      if (!msg.includes('signups not allowed') && !msg.includes('user not found')) {
        logServerError('auth.otp.request', requestId, new Error(`Provider request unavailable (status ${error.status ?? 'unknown'}).`));
        return mobileFailureResponse(
          {
            code: 'database_unavailable',
            status: 503,
            message: 'Verification email could not be sent right now. Please try again.',
          },
          requestId,
        );
      }
    }

    return jsonOk(
      {
        sent: true,
        cooldownSeconds: 60,
        message: 'If an active account matches this email, a verification code has been sent.',
      },
      { requestId },
    );
  } catch {
    logServerError('auth.otp.request', requestId, new Error('OTP request failed.'));
    return mobileFailureResponse(
      {
        code: 'database_unavailable',
        status: 503,
        message: 'The service is temporarily unavailable. Please try again.',
      },
      requestId,
    );
  }
}

export async function GET(): Promise<Response> {
  return methodNotAllowed(['POST']);
}
