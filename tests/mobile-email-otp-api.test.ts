import { beforeEach, describe, expect, it, vi } from 'vitest';

const signInWithOtpMock = vi.fn();
const verifyOtpMock = vi.fn();
const evaluateAccountStateMock = vi.fn();

vi.mock('@/lib/mobile/clients', () => ({
  createMobileAnonClient: () => ({
    auth: {
      signInWithOtp: signInWithOtpMock,
      verifyOtp: verifyOtpMock,
    },
  }),
}));

vi.mock('@/lib/mobile/auth-api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/mobile/auth-api')>('@/lib/mobile/auth-api');
  return {
    ...actual,
    evaluateAccountState: (...args: unknown[]) => evaluateAccountStateMock(...args),
  };
});

import { POST as requestOtpPost } from '@/app/api/mobile/v1/auth/otp/request/route';
import { POST as verifyOtpPost } from '@/app/api/mobile/v1/auth/otp/verify/route';

function makeJsonRequest(url: string, body: unknown, ip = '203.0.113.42'): Request {
  return new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': ip,
    },
    body: JSON.stringify(body),
  });
}

describe('Mobile 6–8 digit Email OTP API (/api/mobile/v1/auth/otp/{request,verify})', () => {
  beforeEach(() => {
    signInWithOtpMock.mockReset();
    verifyOtpMock.mockReset();
    evaluateAccountStateMock.mockReset();
  });

  it('rejects malformed email addresses with 400 validation_failed', async () => {
    const res = await requestOtpPost(
      makeJsonRequest('https://mahabazar.example/api/mobile/v1/auth/otp/request', { email: 'not-an-email' }, '198.51.100.10'),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe('validation_failed');
    expect(signInWithOtpMock).not.toHaveBeenCalled();
  });

  it('requests OTP with shouldCreateUser=false and returns uniform 200 without account enumeration', async () => {
    signInWithOtpMock.mockResolvedValueOnce({ data: {}, error: { message: 'Signups not allowed for otp', status: 400 } });
    const res = await requestOtpPost(
      makeJsonRequest('https://mahabazar.example/api/mobile/v1/auth/otp/request', { email: 'Shop@Example.com' }, '198.51.100.11'),
    );
    expect(res.status).toBe(200);
    expect(signInWithOtpMock).toHaveBeenCalledWith({
      email: 'shop@example.com',
      options: { shouldCreateUser: false },
    });
    const json = await res.json();
    expect(json.data.sent).toBe(true);
    expect(json.data.cooldownSeconds).toBe(60);
  });

  it('propagates provider 429 rate-limit responses honestly', async () => {
    signInWithOtpMock.mockResolvedValueOnce({
      data: {},
      error: { message: 'For security purposes, you can only request this after 60 seconds.', status: 429 },
    });
    const res = await requestOtpPost(
      makeJsonRequest('https://mahabazar.example/api/mobile/v1/auth/otp/request', { email: 'shop@example.com' }, '198.51.100.12'),
    );
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.error.code).toBe('rate_limited');
  });

  it('rejects short or invalid/expired OTP codes with zero fake OTP bypass', async () => {
    const badFormat = await verifyOtpPost(
      makeJsonRequest('https://mahabazar.example/api/mobile/v1/auth/otp/verify', { email: 'shop@example.com', token: '123' }, '198.51.100.13'),
    );
    expect(badFormat.status).toBe(400);

    verifyOtpMock.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { message: 'Token has expired or is invalid', status: 401 },
    });
    const badCode = await verifyOtpPost(
      makeJsonRequest('https://mahabazar.example/api/mobile/v1/auth/otp/verify', { email: 'shop@example.com', token: '000000' }, '198.51.100.14'),
    );
    expect(badCode.status).toBe(401);
    const json = await badCode.json();
    expect(json.error.code).toBe('invalid_credentials');
  });

  it.each([429, 500, 503])('does not misreport provider %s as an invalid OTP', async (status) => {
    verifyOtpMock.mockResolvedValueOnce({ data: { session: null, user: null }, error: { status, message: 'provider failure' } });
    const res = await verifyOtpPost(makeJsonRequest(
      'https://mahabazar.example/api/mobile/v1/auth/otp/verify',
      { email: 'shop@example.com', token: '001234' }, `198.51.100.${status === 429 ? 20 : status === 500 ? 21 : 22}`,
    ));
    expect(res.status).toBe(status === 429 ? 429 : 503);
    const json = await res.json();
    expect(json.error.code).toBe(status === 429 ? 'rate_limited' : 'database_unavailable');
  });

  it('returns server-verified session tokens when Supabase verifies a valid 6-digit email OTP', async () => {
    verifyOtpMock.mockResolvedValueOnce({
      data: {
        session: {
          access_token: 'access-tok-1',
          refresh_token: 'refresh-tok-1',
          expires_at: 1890000000,
          token_type: 'bearer',
        },
        user: { id: 'user-uuid-1', email: 'shop@example.com' },
      },
      error: null,
    });
    evaluateAccountStateMock.mockResolvedValueOnce({
      kind: 'allowed',
      payload: {
        accessToken: 'access-tok-1',
        refreshToken: 'refresh-tok-1',
        expiresAt: 1890000000,
        tokenType: 'bearer',
        nextStep: 'app',
      },
    });

    const res = await verifyOtpPost(
      makeJsonRequest('https://mahabazar.example/api/mobile/v1/auth/otp/verify', { email: 'shop@example.com', token: '482910' }, '198.51.100.15'),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.accessToken).toBe('access-tok-1');
    expect(json.data.nextStep).toBe('app');
  });

  it('also accepts 8-digit Supabase GoTrue OTP codes when mailer_otp_length=8', async () => {
    verifyOtpMock.mockResolvedValueOnce({
      data: {
        session: {
          access_token: 'access-tok-8',
          refresh_token: 'refresh-tok-8',
          expires_at: 1890000000,
          token_type: 'bearer',
        },
        user: { id: 'user-uuid-8', email: 'shop@example.com' },
      },
      error: null,
    });
    evaluateAccountStateMock.mockResolvedValueOnce({
      kind: 'allowed',
      payload: {
        accessToken: 'access-tok-8',
        refreshToken: 'refresh-tok-8',
        expiresAt: 1890000000,
        tokenType: 'bearer',
        nextStep: 'app',
      },
    });
    const res = await verifyOtpPost(
      makeJsonRequest(
        'https://mahabazar.example/api/mobile/v1/auth/otp/verify',
        { email: 'shop@example.com', token: '00123456' },
        '198.51.100.16',
      ),
    );
    expect(res.status).toBe(200);
    expect(verifyOtpMock).toHaveBeenCalledWith({
      email: 'shop@example.com',
      token: '00123456',
      type: 'email',
    });
  });
});
