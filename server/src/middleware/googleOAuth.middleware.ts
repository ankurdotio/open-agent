import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { matchedData, validationResult } from 'express-validator';
import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import validator from 'validator';
import { config } from '../config/env.js';

class GoogleBearerStrategy extends GoogleStrategy {
  override userProfile(...args: Parameters<GoogleStrategy['userProfile']>): void {
    this._oauth2.useAuthorizationHeaderforGET(true);
    super.userProfile(...args);
  }
}

/** Creates the Google authorization flow without Passport sessions. */
export function createGoogleOAuth() {
  const oauth = config.googleOAuth;
  const authenticator = new passport.Passport();
  const secure = config.nodeEnv === 'production' || oauth?.callbackURL.startsWith('https:') === true;
  const stateCookie = secure ? '__Host-google_oauth_state' : 'google_oauth_state';
  const cookieOptions = { httpOnly: true, sameSite: 'lax' as const, secure, path: '/' };
  const authOptions = { session: false };

  if (oauth) {
    // Passport adds its default endpoints to the options object.
    authenticator.use(
      new GoogleBearerStrategy({ ...oauth }, (_accessToken, _refreshToken, profile, done) => {
        const verifiedEmail = profile.emails?.find(({ verified }) => verified === true)?.value;
        const email =
          verifiedEmail &&
          validator.isEmail(verifiedEmail) &&
          validator.normalizeEmail(verifiedEmail, { gmail_remove_dots: false });
        if (typeof profile.id !== 'string' || !profile.id || !email) return done(null, false);
        const user: Express.User = {
          googleIdentity: { googleId: profile.id, email, name: profile.displayName },
        };
        done(null, user);
      }),
    );
  }

  const start: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!oauth) {
      res.redirect('/login?google=unavailable');
      return;
    }
    const state = randomBytes(32).toString('hex');
    res.cookie(stateCookie, state, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
    authenticator.authenticate('google', { ...authOptions, scope: ['openid', 'email', 'profile'], state })(
      req,
      res,
      next,
    );
  };

  const callback: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const expectedState: unknown = req.cookies?.[stateCookie];
    res.clearCookie(stateCookie, cookieOptions);
    if (!oauth) {
      res.redirect('/login?google=unavailable');
      return;
    }
    if (req.query.error !== undefined || !validationResult(req).isEmpty()) {
      res.redirect('/login?google=failed');
      return;
    }
    const { state } = matchedData<{ state: string }>(req);
    // Validate state before Passport exchanges the code; no Passport session is used.
    if (
      typeof expectedState !== 'string' ||
      !/^[a-f0-9]{64}$/.test(expectedState) ||
      !timingSafeEqual(Buffer.from(state), Buffer.from(expectedState))
    ) {
      res.redirect('/login?google=failed');
      return;
    }
    authenticator.authenticate(
      'google',
      authOptions,
      (error: unknown, user?: Express.User | false | null) => {
        if (error || !user || !user.googleIdentity) {
          res.redirect('/login?google=failed');
          return;
        }
        req.user = user;
        next();
      },
    )(req, res, next);
  };

  return { initialize: authenticator.initialize(), start, callback };
}
