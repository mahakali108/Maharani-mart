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
    .regex(/^\d{6}$/, 'Enter the 6-digit verification code sent to your email.'),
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

    if (error || !data?.session || !data.user) {
      return jsonError(
        'invalid_credentials',
        'Invalid or expired 6-digit verification code. Please check your inbox or request a new code.',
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
  } catch (cause) {
    logServerError('auth.otp.verify', requestId, cause);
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
