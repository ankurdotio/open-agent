import { EventEmitter } from 'node:events';
import type { ClientRequest } from 'node:http';
import https from 'node:https';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from './app.js';
import { chatDAO } from './DAO/chat.dao.js';
import { messageDAO } from './DAO/message.dao.js';
import { ChatModel } from './models/chat.model.js';
import { MessageModel } from './models/message.model.js';
import { UserModel } from './models/user.model.js';
import jwt from 'jsonwebtoken';
import { config } from './config/env.js';

vi.mock('./config/env.js', async (importOriginal) => {
  const { config } = await importOriginal<typeof import('./config/env.js')>();
  return {
    config: {
      ...config,
      googleOAuth: Object.freeze({
        clientID: 'test-client-id',
        clientSecret: 'test-client-secret',
        callbackURL: 'http://localhost:5173/api/auth/google/callback',
      }),
    },
  };
});

const app = createApp();
let mongo: MongoMemoryReplSet;

function cookieFrom(
  response: { headers: Record<string, string | string[] | undefined> },
  name = 'refresh_token',
): string {
  const header = response.headers['set-cookie'];
  const cookie = (Array.isArray(header) ? header : [header])
    .find((value) => value?.startsWith(`${name}=`))
    ?.split(';')[0];
  if (!cookie) throw new Error(`Expected the ${name} cookie`);
  return cookie;
}

function mockGoogleProfile(profile: { sub: string; email: string; email_verified: boolean; name: string }) {
  const exchange = vi.fn<(body: string) => void>();
  const transport = vi.spyOn(https, 'request').mockImplementation((options) => {
    if (typeof options !== 'object' || !('method' in options)) throw new Error('Unexpected Google request');
    const body =
      options.method === 'POST'
        ? { access_token: 'test-google-access-token', token_type: 'Bearer' }
        : profile;
    const outgoing = Object.assign(new EventEmitter(), {
      write: exchange,
      end() {
        queueMicrotask(() => {
          const incoming = Object.assign(new EventEmitter(), { statusCode: 200 });
          outgoing.emit('response', incoming);
          incoming.emit('data', JSON.stringify(body));
          incoming.emit('end');
        });
      },
    });
    return outgoing as unknown as ClientRequest;
  });
  return { exchange, transport };
}

async function beginGoogleLogin(googleApp: typeof app) {
  const start = await request(googleApp).get('/api/auth/google').expect(302);
  const authorize = new URL(start.headers.location);
  const state = authorize.searchParams.get('state');
  const cookie = cookieFrom(start, 'google_oauth_state');
  const callback = `/api/auth/google/callback?code=test-code&state=${state}`;
  return { start, authorize, state, cookie, callback };
}

async function finishGoogleLogin(googleApp: typeof app) {
  const { callback, cookie } = await beginGoogleLogin(googleApp);
  return request(googleApp).get(callback).set('Cookie', cookie);
}

async function currentUserFromGoogle(googleApp: typeof app, cookie: string) {
  const refresh = await request(googleApp).post('/api/auth/refresh').set('Cookie', cookie).expect(200);
  return request(googleApp)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${refresh.body.data.accessToken}`)
    .expect(200);
}

describe('authentication API', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri());
  }, 240_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    await MessageModel.deleteMany({});
    await ChatModel.deleteMany({});
    await UserModel.deleteMany({});
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('registers without returning password hashes and sets an httpOnly cookie', async () => {
    const response = await request(app).post('/api/auth/register').send({
      name: 'Student',
      email: 'student@example.com',
      password: 'valid-pass-123',
    });

    expect(response.status).toBe(201);
    expect(response.body.data.user).toEqual({
      id: expect.any(String),
      name: 'Student',
      email: 'student@example.com',
      hasPassword: true,
    });
    expect(response.body.data).not.toHaveProperty('passwordHash');
    expect(response.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
  });

  it('rejects duplicate email and short passwords with stable errors', async () => {
    const body = { name: 'Student', email: 'dup@example.com', password: 'valid-pass-123' };
    await request(app).post('/api/auth/register').send(body);

    const duplicate = await request(app).post('/api/auth/register').send(body);
    const short = await request(app)
      .post('/api/auth/register')
      .send({ ...body, email: 'new@example.com', password: 'short' });

    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('EMAIL_TAKEN');
    expect(short.status).toBe(400);
    expect(short.body.error.details).toContainEqual({
      field: 'password',
      message: 'Password must be 8–72 characters',
    });
  });

  it('returns the same credentials error for unknown email and wrong password', async () => {
    await request(app).post('/api/auth/register').send({
      name: 'Student',
      email: 'known@example.com',
      password: 'valid-pass-123',
    });
    const success = await request(app).post('/api/auth/login').send({
      email: 'known@example.com',
      password: 'valid-pass-123',
    });
    const wrongPassword = await request(app).post('/api/auth/login').send({
      email: 'known@example.com',
      password: 'incorrect-pass',
    });
    const unknownEmail = await request(app).post('/api/auth/login').send({
      email: 'unknown@example.com',
      password: 'incorrect-pass',
    });

    expect(success.status).toBe(200);
    expect(success.body.data.accessToken).toEqual(expect.any(String));
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknownEmail.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('binds the callback to the browser and exchanges the code only with matching state', async () => {
    const googleApp = createApp();
    const { exchange, transport } = mockGoogleProfile({
      sub: 'google-subject-1',
      email: 'google.student@example.com',
      email_verified: true,
      name: 'Google Student',
    });
    const { start, authorize, state, callback, cookie } = await beginGoogleLogin(googleApp);
    expect(authorize.origin).toBe('https://accounts.google.com');
    expect(authorize.searchParams.get('client_id')).toBe('test-client-id');
    expect(authorize.searchParams.get('redirect_uri')).toBe('http://localhost:5173/api/auth/google/callback');
    expect(authorize.searchParams.has('client_secret')).toBe(false);
    expect(state).toMatch(/^[a-f0-9]{64}$/);
    expect(start.headers['set-cookie'][0]).toMatch(/HttpOnly; SameSite=Lax/);
    await request(googleApp).get(callback).expect(302).expect('Location', '/login?google=failed');
    await request(googleApp)
      .get(callback)
      .set('Cookie', `google_oauth_state=${'f'.repeat(64)}`)
      .expect(302)
      .expect('Location', '/login?google=failed');
    expect(transport).not.toHaveBeenCalled();

    const loggedIn = await request(googleApp)
      .get(callback)
      .set('Cookie', cookie)
      .expect(302)
      .expect('Location', '/chats');
    expect(cookieFrom(loggedIn, 'google_oauth_state')).toBe('google_oauth_state=');
    const sent = new URLSearchParams(exchange.mock.calls[0]?.[0]);
    expect(sent.get('client_secret')).toBe('test-client-secret');
    expect(sent.get('code')).toBe('test-code');
    expect(transport).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        method: 'GET',
        path: '/oauth2/v3/userinfo',
        headers: expect.objectContaining({ Authorization: 'Bearer test-google-access-token' }),
      }),
    );
    const profile = await currentUserFromGoogle(googleApp, cookieFrom(loggedIn));
    expect(profile.body.data.user).toMatchObject({
      name: 'Google Student',
      email: 'google.student@example.com',
    });
    const repeated = await finishGoogleLogin(googleApp);
    const repeatedProfile = await currentUserFromGoogle(googleApp, cookieFrom(repeated));
    expect(repeatedProfile.body.data.user.id).toBe(profile.body.data.user.id);
    expect(await UserModel.countDocuments({ email: 'google.student@example.com' })).toBe(1);
  });

  it('links a verified Google email to an existing account and keeps password login working', async () => {
    const accountApp = createApp();
    const registration = await request(accountApp).post('/api/auth/register').send({
      name: 'Existing Student',
      email: 'existing.student@example.com',
      password: 'valid-pass-123',
    });
    mockGoogleProfile({
      sub: 'google-subject-existing',
      email: 'existing.student@example.com',
      email_verified: true,
      name: 'Google Profile Name',
    });
    const googleLogin = await finishGoogleLogin(accountApp);
    expect(googleLogin.headers.location).toBe('/chats');
    const profile = await currentUserFromGoogle(accountApp, cookieFrom(googleLogin));
    const passwordLogin = await request(accountApp).post('/api/auth/login').send({
      email: 'existing.student@example.com',
      password: 'valid-pass-123',
    });

    expect(profile.body.data.user.id).toBe(registration.body.data.user.id);
    expect(profile.body.data.user.name).toBe('Existing Student');
    expect(passwordLogin.status).toBe(200);
    expect(passwordLogin.body.data.user.id).toBe(registration.body.data.user.id);
  });

  it('does not link a matching email already attached to another Google account', async () => {
    const googleApp = createApp();
    const { transport } = mockGoogleProfile({
      sub: 'google-subject-owner',
      email: 'linked@example.com',
      email_verified: true,
      name: 'Linked User',
    });
    expect((await finishGoogleLogin(googleApp)).headers.location).toBe('/chats');
    transport.mockRestore();
    mockGoogleProfile({
      sub: 'google-subject-other',
      email: 'linked@example.com',
      email_verified: true,
      name: 'Other User',
    });
    const conflict = await finishGoogleLogin(googleApp);
    expect(conflict.headers.location).toBe('/login?google=conflict');
    expect(await UserModel.countDocuments({ email: 'linked@example.com' })).toBe(1);
  });

  it('does not create a session or account for an unverified Google email', async () => {
    const googleApp = createApp();
    mockGoogleProfile({
      sub: 'unverified-subject',
      email: 'unverified@example.com',
      email_verified: false,
      name: 'Unverified User',
    });
    const response = await finishGoogleLogin(googleApp);
    expect(response.headers.location).toBe('/login?google=failed');
    expect(response.headers['set-cookie']).toHaveLength(1);
    expect(await UserModel.countDocuments({ email: 'unverified@example.com' })).toBe(0);
  });

  it('reads empty custom instructions by default and saves them for the signed-in user only', async () => {
    // A separate app gets its own auth rate limiter, so these registrations don't affect other tests.
    const prefsApp = createApp();
    const register = async (email: string) => {
      const response = await request(prefsApp).post('/api/auth/register').send({
        name: 'Student',
        email,
        password: 'valid-pass-123',
      });
      return `Bearer ${response.body.data.accessToken}`;
    };
    const owner = await register('prefs@example.com');
    const otherUser = await register('other-prefs@example.com');

    const empty = await request(prefsApp).get('/api/auth/me/instructions').set('Authorization', owner);
    const saved = await request(prefsApp)
      .put('/api/auth/me/instructions')
      .set('Authorization', owner)
      .send({ about: '  I am a student in Pune.  ', style: 'Keep answers short.' });
    const readBack = await request(prefsApp).get('/api/auth/me/instructions').set('Authorization', owner);
    const otherUsersInstructions = await request(prefsApp)
      .get('/api/auth/me/instructions')
      .set('Authorization', otherUser);

    expect(empty.status).toBe(200);
    expect(empty.body.data.instructions).toEqual({ about: '', style: '' });
    expect(saved.status).toBe(200);
    expect(saved.body.data.instructions).toEqual({ about: 'I am a student in Pune.', style: 'Keep answers short.' });
    expect(readBack.body.data.instructions).toEqual(saved.body.data.instructions);
    expect(otherUsersInstructions.body.data.instructions).toEqual({ about: '', style: '' });
  });

  it('validates custom instructions and requires a signed-in user', async () => {
    const prefsApp = createApp();
    const registration = await request(prefsApp).post('/api/auth/register').send({
      name: 'Student',
      email: 'limits@example.com',
      password: 'valid-pass-123',
    });
    const owner = `Bearer ${registration.body.data.accessToken}`;
    const save = (body: object) =>
      request(prefsApp).put('/api/auth/me/instructions').set('Authorization', owner).send(body);

    const atLimit = await save({ about: 'a'.repeat(1500) });
    const tooLong = await save({ about: '', style: 'a'.repeat(1501) });
    const notText = await save({ about: 42, style: '' });
    const afterRejected = await request(prefsApp).get('/api/auth/me/instructions').set('Authorization', owner);
    const noTokenRead = await request(prefsApp).get('/api/auth/me/instructions');
    const noTokenSave = await request(prefsApp).put('/api/auth/me/instructions').send({ about: 'Hi', style: '' });

    expect(atLimit.status).toBe(200);
    expect(atLimit.body.data.instructions).toEqual({ about: 'a'.repeat(1500), style: '' });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.code).toBe('VALIDATION_ERROR');
    expect(notText.status).toBe(400);
    expect(afterRejected.body.data.instructions).toEqual({ about: 'a'.repeat(1500), style: '' });
    expect(noTokenRead.status).toBe(401);
    expect(noTokenSave.status).toBe(401);
  });

  it('authenticates /me, rotates refresh tokens, and rejects reuse', async () => {
    const registration = await request(app).post('/api/auth/register').send({
      name: 'Student',
      email: 'rotate@example.com',
      password: 'valid-pass-123',
    });
    const oldCookie = cookieFrom(registration);
    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${registration.body.data.accessToken}`);
    const missingToken = await request(app).get('/api/auth/me');
    const rotated = await request(app).post('/api/auth/refresh').set('Cookie', oldCookie);
    const reused = await request(app).post('/api/auth/refresh').set('Cookie', oldCookie);

    expect(me.status).toBe(200);
    expect(missingToken.status).toBe(401);
    expect(rotated.status).toBe(200);
    expect(cookieFrom(rotated)).not.toBe(oldCookie);
    expect(reused.status).toBe(401);
    expect(reused.body.error.code).toBe('INVALID_TOKEN');
  });

  it('clears refresh credentials on logout and limits the eleventh auth request', async () => {
    const registered = await request(app).post('/api/auth/register').send({
      name: 'Student',
      email: 'logout@example.com',
      password: 'valid-pass-123',
    });
    const cookie = cookieFrom(registered);
    const logout = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    const afterLogout = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    const limiterApp = createApp();
    const attempts = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      attempts.push(
        await request(limiterApp)
          .post('/api/auth/login')
          .send({ email: 'no@example.com', password: 'wrong-password' }),
      );
    }

    expect(logout.status).toBe(200);
    expect(afterLogout.status).toBe(401);
    expect(attempts.slice(0, 10).every((response) => response.status === 401)).toBe(true);
    expect(attempts.at(10)?.status).toBe(429);
  });

  it('requires the current password and deletes password accounts with their owned data', async () => {
    const deleteApp = createApp();
    const registration = await request(deleteApp).post('/api/auth/register').send({
      name: 'Student',
      email: 'delete.password@example.com',
      password: 'valid-pass-123',
    });
    const userId = registration.body.data.user.id as string;
    const chat = await chatDAO.create(userId);
    await messageDAO.create({
      chatId: chat._id.toString(),
      userId,
      role: 'user',
      content: 'Private message',
    });
    const accessToken = registration.body.data.accessToken as string;

    await request(deleteApp)
      .delete('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ email: 'delete.password@example.com' })
      .expect(403);
    await request(deleteApp)
      .delete('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: 'incorrect-pass' })
      .expect(403);
    const deleted = await request(deleteApp)
      .delete('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Cookie', cookieFrom(registration))
      .send({ password: 'valid-pass-123' })
      .expect(200);

    expect(deleted.body.data).toEqual({});
    expect(deleted.headers['set-cookie']).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^refresh_token=;/),
        expect.stringMatching(/^google_reauth=;/),
      ]),
    );
    expect(await UserModel.countDocuments({ _id: userId })).toBe(0);
    expect(await ChatModel.countDocuments({ userId })).toBe(0);
    expect(await MessageModel.countDocuments({ userId })).toBe(0);
  });

  it('blocks old access and refresh tokens and retries a partially failed deletion', async () => {
    const deleteApp = createApp();
    const registration = await request(deleteApp).post('/api/auth/register').send({
      name: 'Student',
      email: 'delete.retry@example.com',
      password: 'valid-pass-123',
    });
    const userId = registration.body.data.user.id as string;
    const accessToken = registration.body.data.accessToken as string;
    const refreshCookie = cookieFrom(registration);
    const chat = await chatDAO.create(userId);
    await messageDAO.create({
      chatId: chat._id.toString(),
      userId,
      role: 'user',
      content: 'Private message',
    });
    vi.spyOn(messageDAO, 'deleteAllByUser').mockRejectedValueOnce(new Error('temporary cleanup failure'));

    await request(deleteApp)
      .delete('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: 'valid-pass-123' })
      .expect(500);
    const expiredAccessToken = jwt.sign({ sub: userId }, config.jwtAccessSecret, { expiresIn: '-1s' });
    await request(deleteApp)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ content: 'Create a chat after deletion began' })
      .expect(401);
    await request(deleteApp).post('/api/auth/refresh').set('Cookie', refreshCookie).expect(401);

    await request(deleteApp)
      .delete('/api/auth/me')
      .set('Authorization', `Bearer ${expiredAccessToken}`)
      .send({ password: 'valid-pass-123' })
      .expect(200);
    await request(deleteApp).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`).expect(401);
    await request(deleteApp)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ content: 'Create a chat after deletion' })
      .expect(401);
    expect(await UserModel.countDocuments({ _id: userId })).toBe(0);
    expect(await ChatModel.countDocuments({ userId })).toBe(0);
    expect(await MessageModel.countDocuments({ userId })).toBe(0);
  });

  it('requires a fresh Google sign-in for the same Google-only account', async () => {
    const googleApp = createApp();
    const profile = {
      sub: 'google-subject-delete',
      email: 'delete.google@example.com',
      email_verified: true,
      name: 'Google Student',
    };
    const firstLogin = mockGoogleProfile(profile);
    const initial = await finishGoogleLogin(googleApp);
    const refreshCookie = cookieFrom(initial);
    firstLogin.transport.mockRestore();
    const login = await request(googleApp).post('/api/auth/refresh').set('Cookie', refreshCookie).expect(200);
    const accessToken = login.body.data.accessToken as string;

    const user = await UserModel.findOne({ email: profile.email });

    if (!user) {
      throw new Error('Expected Google account to be created');
    }

    const userId = user._id.toString();

    const chat = await chatDAO.create(userId);

    await messageDAO.create({
      chatId: chat._id.toString(),
      userId,
      role: 'user',
      content: 'Private message',
    });
    const currentRefreshCookie = cookieFrom(login);

    const start = await request(googleApp)
      .get('/api/auth/google/reauth')
      .set('Cookie', currentRefreshCookie)
      .expect(302);
    const authorization = new URL(start.headers.location);
    expect(authorization.searchParams.get('prompt')).toBe('login');
    expect(authorization.searchParams.get('redirect_uri')).toMatch(/\/google\/callback$/);
    const state = authorization.searchParams.get('state');
    const pendingCookie = cookieFrom(start, 'google_reauth_pending');
    const stateCookie = cookieFrom(start, 'google_oauth_state');
    const verified = mockGoogleProfile(profile);
    const callback = await request(googleApp)
      .get(`/api/auth/google/callback?code=test-code&state=${state}`)
      .set('Cookie', `${pendingCookie}; ${stateCookie}`)
      .expect(302)
      .expect('Location', '/chats?google=reauth');
    expect(verified.transport).toHaveBeenCalled();
    const proofCookie = cookieFrom(callback, 'google_reauth');

    const deleted = await request(googleApp)
      .delete('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Cookie', proofCookie)
      .send({})
      .expect(200);
    expect(deleted.body.message).toBe('Account deleted');
    expect(await UserModel.countDocuments({ email: profile.email })).toBe(0);
    expect(await ChatModel.countDocuments({ userId })).toBe(0);
    expect(await MessageModel.countDocuments({ userId })).toBe(0);
  });

  it('resumes Google account deletion after the access token expires', async () => {
    const googleApp = createApp();
    const profile = {
      sub: 'google-subject-delete-retry',
      email: 'delete.google.retry@example.com',
      email_verified: true,
      name: 'Google Student',
    };

    const firstLogin = mockGoogleProfile(profile);
    const initial = await finishGoogleLogin(googleApp);
    const refreshCookie = cookieFrom(initial);
    firstLogin.transport.mockRestore();

    const login = await request(googleApp).post('/api/auth/refresh').set('Cookie', refreshCookie).expect(200);

    const accessToken = login.body.data.accessToken as string;
    const user = await UserModel.findOne({ email: profile.email });

    if (!user) {
      throw new Error('Expected Google account to be created');
    }

    const userId = user._id.toString();
    const chat = await chatDAO.create(userId);

    await messageDAO.create({
      chatId: chat._id.toString(),
      userId,
      role: 'user',
      content: 'Private message',
    });
    const currentRefreshCookie = cookieFrom(login);

    const start = await request(googleApp)
      .get('/api/auth/google/reauth')
      .set('Cookie', currentRefreshCookie)
      .expect(302);

    const authorization = new URL(start.headers.location);
    const state = authorization.searchParams.get('state');
    const pendingCookie = cookieFrom(start, 'google_reauth_pending');
    const stateCookie = cookieFrom(start, 'google_oauth_state');

    const firstVerification = mockGoogleProfile(profile);
    const verified = await request(googleApp)
      .get(`/api/auth/google/callback?code=test-code&state=${state}`)
      .set('Cookie', `${pendingCookie}; ${stateCookie}`)
      .expect(302)
      .expect('Location', '/chats?google=reauth');

    const proofCookie = cookieFrom(verified, 'google_reauth');

    vi.spyOn(messageDAO, 'deleteAllByUser').mockRejectedValueOnce(new Error('temporary cleanup failure'));

    await request(googleApp)
      .delete('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Cookie', proofCookie)
      .send({})
      .expect(500);

    const expiredAccessToken = jwt.sign({ sub: userId }, config.jwtAccessSecret, { expiresIn: '-1s' });

    firstVerification.transport.mockRestore();

    const retryGoogle = mockGoogleProfile(profile);

    const retryStart = await request(googleApp)
      .get('/api/auth/google/reauth')
      .set('Authorization', `Bearer ${expiredAccessToken}`)
      .set('Cookie', refreshCookie)
      .expect(302);

    const retryAuthorization = new URL(retryStart.headers.location);
    const retryState = retryAuthorization.searchParams.get('state');
    const retryPendingCookie = cookieFrom(retryStart, 'google_reauth_pending');
    const retryStateCookie = cookieFrom(retryStart, 'google_oauth_state');

    const retryCallback = await request(googleApp)
      .get(`/api/auth/google/callback?code=test-code&state=${retryState}`)
      .set('Cookie', `${retryPendingCookie}; ${retryStateCookie}`)
      .expect(302)
      .expect('Location', '/chats?google=reauth');

    expect(retryGoogle.transport).toHaveBeenCalled();
    const setCookies = retryCallback.headers['set-cookie'];
    expect(
      (Array.isArray(setCookies) ? setCookies : [setCookies]).some((cookie) =>
        cookie?.startsWith('refresh_token='),
      ),
    ).toBe(false);

    const retryProofCookie = cookieFrom(retryCallback, 'google_reauth');

    await request(googleApp)
      .delete('/api/auth/me')
      .set('Authorization', `Bearer ${expiredAccessToken}`)
      .set('Cookie', retryProofCookie)
      .send({})
      .expect(200);

    expect(await UserModel.countDocuments({ email: profile.email })).toBe(0);
    expect(await ChatModel.countDocuments({ userId })).toBe(0);
    expect(await MessageModel.countDocuments({ userId })).toBe(0);
  });
});
