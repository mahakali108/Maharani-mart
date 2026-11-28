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
import { evaluateAccountState, toSessionTokens } from '@/lib/mobile/auth-api';

export const dynamic = 'force-dynamic';

const otpVerifySchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(160),
  token: z
    .string()
    .trim()
    .regex(/^\d{6,8}$/, 'Enter the verification code sent to your email.'),
});

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();

  const limited = enforceRateLimit('auth.login', request, { requestId });
  if (limited) return limited;

  const body = await parseJsonBody(request, otpVerifySchema, requestId);
  if (!body.ok) return body.response;

  const email = body.data.email.toLowerCase();
  const token = body.data.token;

  try {
    const anon = createMobileAnonClient();
    const { data, error } = await anon.auth.verifyOtp({
      email,
      token,
      type: 'email',
    });

    if (error?.status === 429) {
      return jsonError('rate_limited', 'Too many verification attempts. Please wait and try again.', { status: 429, requestId });
    }
    if (error && (!error.status || error.status >= 500)) {
      logServerError('auth.otp.verify', requestId, new Error(`Provider verification unavailable (status ${error.status ?? 'unknown'}).`));
      return mobileFailureResponse(
        { code: 'database_unavailable', status: 503, message: 'Verification is temporarily unavailable. Please try again.' },
        requestId,
      );
    }
    if (error || !data?.session || !data.user) {
      return jsonError(
        'invalid_credentials',
        'Invalid or expired verification code. Please check your inbox or request a new code.',
        { status: 401, requestId },
      );
    }

    const tokens = toSessionTokens(data.session);
    const state = await evaluateAccountState(tokens, {
      id: data.user.id,
      email: data.user.email ?? email,
    });

    if (state.kind === 'blocked') {
      return mobileFailureResponse(state.failure, requestId);
    }

    return jsonOk(state.payload, { requestId });
  } catch {
    logServerError('auth.otp.verify', requestId, new Error('Verification request failed.'));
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
