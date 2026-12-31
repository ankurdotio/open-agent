import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import type { RequestHandler, Response } from 'express';
import { matchedData } from 'express-validator';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { config } from '../config/env.js';
import { userDAO } from '../DAO/user.dao.js';
import type { UserDAO } from '../DAO/user.dao.js';
import { chatDAO } from '../DAO/chat.dao.js';
import type { ChatDAO } from '../DAO/chat.dao.js';
import { messageDAO } from '../DAO/message.dao.js';
import type { MessageDAO } from '../DAO/message.dao.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import {
  createAccessToken,
  createRefreshToken,
  hashRefreshToken,
  refreshCookieName,
  refreshCookieOptions,
} from '../utils/tokens.js';
import type {
  CustomInstructions,
  LoginInput,
  PublicUser,
  RegisterInput,
  User,
  VerifiedGoogleIdentity,
} from '../types/user.js';

function publicUser(user: {
  _id: { toString(): string };
  name: string;
  email: string;
  passwordHash?: string;
}): PublicUser {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    hasPassword: Boolean(user.passwordHash),
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

const REAUTH_TTL_MS = 5 * 60 * 1000;
const REAUTH_PENDING_TTL_MS = 10 * 60 * 1000;
const GOOGLE_REAUTH_PROOF_COOKIE = 'google_reauth';
const GOOGLE_REAUTH_OWNER_COOKIE = 'google_reauth_pending';
const reauthSecret = `${config.jwtRefreshSecret}:delete-reauth`;

function reauthCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.nodeEnv === 'production',
    path: '/api/auth',
    maxAge,
  };
}

function createGoogleReauthToken(userId: string): string {
  return jwt.sign({ sub: userId, purpose: 'account-deletion' }, reauthSecret, { expiresIn: '5m' });
}

function createGoogleReauthPendingToken(userId: string): string {
  return jwt.sign({ sub: userId, purpose: 'google-reauth-pending' }, reauthSecret, { expiresIn: '10m' });
}

function createGoogleDeletionReauthPendingToken(userId: string): string {
  return jwt.sign({ sub: userId, purpose: 'google-delete-reauth-pending' }, reauthSecret, {
    expiresIn: '10m',
  });
}

function verifyGoogleReauthToken(
  token: string,
  purpose: 'account-deletion' | 'google-reauth-pending' | 'google-delete-reauth-pending',
): string | null {
  try {
    const payload = jwt.verify(token, reauthSecret);
    return typeof payload === 'object' && payload.purpose === purpose && typeof payload.sub === 'string'
      ? payload.sub
      : null;
  } catch {
    return null;
  }
}

/** Handles registration, login, token rotation, logout, and the current-user endpoint. */
export class AuthController {
  constructor(
    private readonly users: UserDAO = userDAO,
    private readonly chats: ChatDAO = chatDAO,
    private readonly messages: MessageDAO = messageDAO,
  ) {}

  private async setRefreshCookie(res: Response, user: User): Promise<void> {
    const userId = user._id.toString();
    const refreshToken = createRefreshToken(userId);
    const updated = await this.users.updateRefreshToken(userId, hashRefreshToken(refreshToken));
    if (!updated) throw new AppError(401, 'INVALID_CREDENTIALS', 'This account is unavailable');
    res.cookie(refreshCookieName, refreshToken, refreshCookieOptions());
  }

  private async issueSession(res: Response, user: User, status: number, message: string): Promise<void> {
    const accessToken = createAccessToken(user._id.toString());
    await this.setRefreshCookie(res, user);
    sendSuccess(res, status, message, { user: publicUser(user), accessToken });
  }

  private async linkGoogleAccount(email: string, identity: VerifiedGoogleIdentity): Promise<User> {
    try {
      const linked = await this.users.linkGoogleId(email, identity.googleId);
      if (linked) return linked;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }

    const linkedElsewhere = await this.users.findByGoogleId(identity.googleId);
    if (linkedElsewhere) return linkedElsewhere;
    throw new AppError(409, 'GOOGLE_ACCOUNT_CONFLICT', 'This Google account could not be linked');
  }

  private async findOrCreateGoogleUser(identity: VerifiedGoogleIdentity): Promise<User> {
    const linked = await this.users.findByGoogleId(identity.googleId);
    if (linked) return linked;

    const existing = await this.users.findByEmail(identity.email, { includeGoogleId: true });
    if (existing) {
      if (existing.googleId === identity.googleId) return existing;
      if (existing.googleId) {
        throw new AppError(
          409,
          'GOOGLE_ACCOUNT_CONFLICT',
          'This email is linked to a different Google account',
        );
      }
      return this.linkGoogleAccount(existing.email, identity);
    }

    const suggestedName = identity.name?.trim() || identity.email.split('@')[0] || 'Google user';
    try {
      return await this.users.createWithGoogle({
        name: suggestedName.slice(0, 60),
        email: identity.email,
        googleId: identity.googleId,
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;

      const concurrentGoogleUser = await this.users.findByGoogleId(identity.googleId);
      if (concurrentGoogleUser) return concurrentGoogleUser;

      const concurrentEmailUser = await this.users.findByEmail(identity.email, { includeGoogleId: true });
      if (!concurrentEmailUser) throw error;
      if (concurrentEmailUser.googleId === identity.googleId) {
        return concurrentEmailUser;
      }
      if (concurrentEmailUser.googleId) {
        throw new AppError(
          409,
          'GOOGLE_ACCOUNT_CONFLICT',
          'This email is linked to a different Google account',
        );
      }
      return this.linkGoogleAccount(concurrentEmailUser.email, identity);
    }
  }

  /** Registers a user and issues access and refresh tokens. */
  register: RequestHandler = async (req, res) => {
    const input = matchedData<RegisterInput>(req);
    const existing = await this.users.findByEmail(input.email);
    if (existing) throw new AppError(409, 'EMAIL_TAKEN', 'Email is already registered');

    const passwordHash = await bcrypt.hash(input.password, 12);
    const user = await this.users.create({ name: input.name, email: input.email, passwordHash });
    await this.issueSession(res, user, 201, 'Account created');
  };

  /** Authenticates credentials without revealing which value was incorrect. */
  login: RequestHandler = async (req, res) => {
    const input = matchedData<LoginInput>(req);
    const user = await this.users.findByEmail(input.email, { includePassword: true });
    if (!user?.passwordHash || !(await bcrypt.compare(input.password, user.passwordHash))) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    }

    const state = await this.users.findAuthState(user._id.toString());
    if (!state || state.deletingAt) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    }

    await this.issueSession(res, user, 200, 'Login successful');
  };

  /** Signs in with the verified Google identity and returns the browser to the app. */
  googleLogin: RequestHandler = async (req, res) => {
    const identity = req.user?.googleIdentity;
    if (!identity) throw new AppError(401, 'INVALID_GOOGLE_CREDENTIAL', 'Google sign-in failed');
    const pendingToken: unknown = req.cookies?.[GOOGLE_REAUTH_OWNER_COOKIE];
    if (typeof pendingToken === 'string') {
      const deletionUserId = verifyGoogleReauthToken(pendingToken, 'google-delete-reauth-pending');
      const reauthUserId = verifyGoogleReauthToken(pendingToken, 'google-reauth-pending');
      const userId = deletionUserId ?? reauthUserId;
      res.clearCookie(GOOGLE_REAUTH_OWNER_COOKIE, reauthCookieOptions(REAUTH_PENDING_TTL_MS));
      if (!userId) {
        res.redirect('/login?google=failed');
        return;
      }
      const [user, state] = await Promise.all([
        this.users.findById(userId, { includeGoogleId: true }),
        this.users.findAuthState(userId),
      ]);
      if (
        !user ||
        !user.googleId ||
        user.googleId !== identity.googleId ||
        !state ||
        (deletionUserId ? !state.deletingAt : Boolean(state.deletingAt))
      ) {
        res.redirect('/login?google=failed');
        return;
      }
      res.cookie(
        GOOGLE_REAUTH_PROOF_COOKIE,
        createGoogleReauthToken(userId),
        reauthCookieOptions(REAUTH_TTL_MS),
      );
      res.redirect('/chats?google=reauth');
      return;
    }
    try {
      const user = await this.findOrCreateGoogleUser(identity);
      const state = await this.users.findAuthState(user._id.toString());
      if (!state || state.deletingAt) {
        res.redirect('/login?google=failed');
        return;
      }
      await this.setRefreshCookie(res, user);
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'GOOGLE_ACCOUNT_CONFLICT') throw error;
      res.redirect('/login?google=conflict');
      return;
    }
    res.redirect('/chats');
  };

  /** Validates and rotates the persisted refresh token. */
  refresh: RequestHandler = async (req, res) => {
    const token: unknown = req.cookies?.[refreshCookieName];
    if (typeof token !== 'string') {
      throw new AppError(401, 'INVALID_TOKEN', 'The refresh token is invalid');
    }

    let subject: string | undefined;
    try {
      const payload = jwt.verify(token, config.jwtRefreshSecret);
      if (typeof payload === 'object' && typeof payload.sub === 'string') subject = payload.sub;
    } catch {
      const decoded = jwt.decode(token);
      if (
        typeof decoded === 'object' &&
        decoded !== null &&
        typeof decoded.sub === 'string' &&
        Types.ObjectId.isValid(decoded.sub)
      ) {
        await this.users.clearRefreshToken(decoded.sub);
      }
      throw new AppError(401, 'INVALID_TOKEN', 'The refresh token is invalid');
    }
    if (!subject || !Types.ObjectId.isValid(subject)) {
      throw new AppError(401, 'INVALID_TOKEN', 'The refresh token is invalid');
    }

    const account = await this.users.findById(subject, { includeRefreshToken: true });
    if (!account || account.refreshTokenHash !== hashRefreshToken(token)) {
      if (account) await this.users.clearRefreshToken(subject);
      throw new AppError(401, 'INVALID_TOKEN', 'The refresh token is invalid');
    }

    const state = await this.users.findAuthState(subject);
    if (!state || state.deletingAt) {
      throw new AppError(401, 'INVALID_TOKEN', 'The refresh token is invalid');
    }

    const accessToken = createAccessToken(subject);
    const refreshToken = createRefreshToken(subject);
    const updated = await this.users.updateRefreshToken(subject, hashRefreshToken(refreshToken));
    if (!updated) throw new AppError(401, 'INVALID_TOKEN', 'The refresh token is invalid');
    res.cookie(refreshCookieName, refreshToken, refreshCookieOptions());
    sendSuccess(res, 200, 'Session refreshed', { accessToken });
  };

  /** Validates the session or an in-progress deletion before starting Google reauthentication. */
  beginGoogleReauth: RequestHandler = async (req, res) => {
    const wantsJson = req.accepts(['html', 'json']) === 'json';
    const refreshToken: unknown = req.cookies?.[refreshCookieName];
    let subject: string | undefined;
    let isDeletionRetry = false;
    let isValidRefreshSession = false;

    if (typeof refreshToken === 'string') {
      let refreshSubject: string | undefined;

      try {
        const payload = jwt.verify(refreshToken, config.jwtRefreshSecret);
        if (
          typeof payload === 'object' &&
          typeof payload.sub === 'string' &&
          Types.ObjectId.isValid(payload.sub)
        ) {
          refreshSubject = payload.sub;
        }
      } catch {
        // Try the deletion-retry access-token path below.
      }

      if (refreshSubject) {
        const refreshUser = await this.users.findById(refreshSubject, {
          includeRefreshToken: true,
        });
        const refreshState = await this.users.findAuthState(refreshSubject);

        isValidRefreshSession =
          Boolean(refreshUser) &&
          refreshUser?.refreshTokenHash === hashRefreshToken(refreshToken) &&
          Boolean(refreshState) &&
          !refreshState?.deletingAt;

        if (isValidRefreshSession) {
          subject = refreshSubject;
        }
      }
    }

    if (!isValidRefreshSession) {
      const match = req.get('authorization')?.match(/^Bearer\s+(.+)$/i);
      if (!match) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
      }

      try {
        const payload = jwt.verify(match[1], config.jwtAccessSecret, {
          ignoreExpiration: true,
        });

        if (
          typeof payload !== 'object' ||
          typeof payload.sub !== 'string' ||
          !Types.ObjectId.isValid(payload.sub) ||
          typeof payload.exp !== 'number' ||
          typeof payload.iat !== 'number' ||
          payload.iat > Math.floor(Date.now() / 1000)
        ) {
          throw new AppError(401, 'INVALID_TOKEN', 'The access token is invalid');
        }

        subject = payload.sub;
        isDeletionRetry = true;
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(401, 'INVALID_TOKEN', 'The access token is invalid');
      }
    }
    if (!subject) {
      throw new AppError(401, 'INVALID_TOKEN', 'The session is invalid');
    }

    const user = await this.users.findById(subject, {
      includeRefreshToken: true,
      includeGoogleId: true,
      includePassword: true,
    });
    const state = await this.users.findAuthState(subject);

    if (
      !user ||
      !user.googleId ||
      user.passwordHash ||
      !state ||
      (isDeletionRetry ? !state.deletingAt : state.deletingAt || !isValidRefreshSession)
    ) {
      throw new AppError(401, 'INVALID_TOKEN', 'The session is invalid');
    }

    const oauth = config.googleOAuth;
    if (!oauth) {
      if (wantsJson) {
        throw new AppError(503, 'GOOGLE_UNAVAILABLE', 'Google sign-in is unavailable');
      }
      res.redirect('/login?google=unavailable');
      return;
    }

    const stateValue = randomBytes(32).toString('hex');
    const secure = config.nodeEnv === 'production' || oauth.callbackURL.startsWith('https:');

    res.set('Cache-Control', 'no-store');
    res.cookie(secure ? '__Host-google_oauth_state' : 'google_oauth_state', stateValue, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: REAUTH_PENDING_TTL_MS,
    });

    const pendingToken = isDeletionRetry
      ? createGoogleDeletionReauthPendingToken(subject)
      : createGoogleReauthPendingToken(subject);

    res.cookie(GOOGLE_REAUTH_OWNER_COOKIE, pendingToken, reauthCookieOptions(REAUTH_PENDING_TTL_MS));

    const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorization.searchParams.set('client_id', oauth.clientID);
    authorization.searchParams.set('redirect_uri', oauth.callbackURL);
    authorization.searchParams.set('response_type', 'code');
    authorization.searchParams.set('scope', 'openid email profile');
    authorization.searchParams.set('state', stateValue);
    authorization.searchParams.set('prompt', 'login');
    authorization.searchParams.set('access_type', 'online');

    const authorizationUrl = authorization.toString();
    if (wantsJson) {
      sendSuccess(res, 200, 'Google reauthentication started', { authorizationUrl });
      return;
    }
    res.redirect(authorizationUrl);
  };

  /** Clears a user's refresh-token hash when possible and expires the cookie. */
  logout: RequestHandler = async (req, res) => {
    const token: unknown = req.cookies?.[refreshCookieName];
    if (typeof token === 'string') {
      const decoded = jwt.decode(token);
      if (
        typeof decoded === 'object' &&
        decoded !== null &&
        typeof decoded.sub === 'string' &&
        Types.ObjectId.isValid(decoded.sub)
      ) {
        await this.users.clearRefreshToken(decoded.sub);
      }
    }
    res.clearCookie(refreshCookieName, refreshCookieOptions());
    sendSuccess(res, 200, 'Logged out', {});
  };

  /** Returns the authenticated user's public profile. */
  me: RequestHandler = async (req, res) => {
    const user = req.userId ? await this.users.findById(req.userId, { includePassword: true }) : null;
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    sendSuccess(res, 200, 'Current user', {
      user: publicUser(user),
      hasPassword: Boolean(user.passwordHash),
    });
  };

  /** Updates the authenticated user's display name. */
  updateMe: RequestHandler = async (req, res) => {
    const { name } = matchedData<{ name: string }>(req);
    const user = req.userId ? await this.users.updateName(req.userId, name) : null;
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    sendSuccess(res, 200, 'Profile updated', { user: publicUser(user) });
  };

  /** Changes the password and ends the current session. */
  changePassword: RequestHandler = async (req, res) => {
    const input = matchedData<{ currentPassword: string; newPassword: string }>(req);
    const user = req.userId ? await this.users.findById(req.userId, { includePassword: true }) : null;
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    if (!user.passwordHash) {
      throw new AppError(400, 'NO_PASSWORD', 'This account signs in with Google and has no password');
    }
    if (!(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
      throw new AppError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
    }

    await this.users.updatePassword(user._id.toString(), await bcrypt.hash(input.newPassword, 12));
    res.clearCookie(refreshCookieName, refreshCookieOptions());
    sendSuccess(res, 200, 'Password changed; please log in again', {});
  };

  /** Returns the signed-in user's custom instructions. */
  getInstructions: RequestHandler = async (req, res) => {
    const instructions = await this.users.findInstructions(req.userId!);
    if (!instructions) throw new AppError(404, 'NOT_FOUND', 'User not found');
    sendSuccess(res, 200, 'Custom instructions', { instructions });
  };

  /** Saves the signed-in user's custom instructions. */
  updateInstructions: RequestHandler = async (req, res) => {
    const { about, style } = matchedData<CustomInstructions>(req);
    const instructions = await this.users.updateInstructions(req.userId!, { about, style });
    if (!instructions) throw new AppError(404, 'NOT_FOUND', 'User not found');
    sendSuccess(res, 200, 'Custom instructions saved', { instructions });
  };
  /** Removes the user's data in retryable, idempotent steps. */
  private async purgeAccount(userId: string): Promise<void> {
    const deletionState = await this.users.markDeleting(userId);
    if (deletionState === 'busy') {
      throw new AppError(
        409,
        'ACCOUNT_BUSY',
        'Please wait for active requests to finish, then retry deletion',
      );
    }
    if (deletionState === 'missing') throw new AppError(404, 'NOT_FOUND', 'User not found');
    await this.users.clearRefreshToken(userId);
    await this.messages.deleteAllByUser(userId);
    await this.chats.deleteAllByUser(userId);
    await this.users.deleteById(userId);
  }

  /** Reauthenticates, then deletes messages, chats and the account. */
  deleteMe: RequestHandler = async (req, res) => {
    const userId = req.userId!;
    const { password } = matchedData<{ password?: string }>(req);
    const user = await this.users.findById(userId, { includePassword: true });
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');

    const state = await this.users.findAuthState(userId);
    if (!state) throw new AppError(404, 'NOT_FOUND', 'User not found');
    const validReauth =
      verifyGoogleReauthToken(
        typeof req.cookies?.[GOOGLE_REAUTH_PROOF_COOKIE] === 'string'
          ? req.cookies[GOOGLE_REAUTH_PROOF_COOKIE]
          : '',
        'account-deletion',
      ) === userId;
    const verified = user.passwordHash
      ? Boolean(password) && (await bcrypt.compare(password!, user.passwordHash))
      : validReauth;
    if (!verified) throw new AppError(403, 'REAUTH_REQUIRED', 'Please verify your identity again');

    await this.purgeAccount(userId);

    res.clearCookie(refreshCookieName, refreshCookieOptions());
    res.clearCookie(GOOGLE_REAUTH_PROOF_COOKIE, reauthCookieOptions(REAUTH_TTL_MS));
    res.clearCookie(GOOGLE_REAUTH_OWNER_COOKIE, reauthCookieOptions(REAUTH_PENDING_TTL_MS));
    sendSuccess(res, 200, 'Account deleted', {});
  };

}

/** Shared controller for the production router. */
export const authController = new AuthController();
