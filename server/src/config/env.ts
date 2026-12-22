import 'dotenv/config';

type NodeEnvironment = 'development' | 'test' | 'production';

function readConfig() {
  const missing: string[] = [];
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const port = Number(process.env.PORT ?? 3000);
  const mongoUri = process.env.MONGO_URI;
  const accessSecret = process.env.JWT_ACCESS_SECRET;
  const refreshSecret = process.env.JWT_REFRESH_SECRET;
  const redisUrl = process.env.REDIS_URL?.trim() || 'redis://localhost:6379';
  const cohereApiKey = process.env.COHERE_API_KEY;
  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim() || undefined;
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || undefined;
  const googleCallbackUrl = process.env.GOOGLE_CALLBACK_URL?.trim() ||
    'http://localhost:5173/api/auth/google/callback';

  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    missing.push('NODE_ENV must be development, test, or production');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    missing.push('PORT must be an integer between 1 and 65535');
  }
  if (!mongoUri) missing.push('MONGO_URI');
  if (!accessSecret || accessSecret.length < 32) {
    missing.push('JWT_ACCESS_SECRET (at least 32 characters)');
  }
  if (!refreshSecret || refreshSecret.length < 32) {
    missing.push('JWT_REFRESH_SECRET (at least 32 characters)');
  }
  if (accessSecret && refreshSecret && accessSecret === refreshSecret) {
    missing.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
  }
  const parsedRedisUrl = URL.parse(redisUrl);
  if (!parsedRedisUrl || !['redis:', 'rediss:'].includes(parsedRedisUrl.protocol)) {
    missing.push('REDIS_URL must be a redis:// or rediss:// URL');
  }
  if (nodeEnv !== 'test' && !cohereApiKey) missing.push('COHERE_API_KEY');
  if (Boolean(googleClientId) !== Boolean(googleClientSecret)) {
    missing.push('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together');
  }
  if (googleClientId && googleClientSecret) {
    const url = URL.parse(googleCallbackUrl);
    if (
      !url || url.pathname !== '/api/auth/google/callback' || url.search || url.hash ||
      url.username || url.password ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    ) {
      missing.push('GOOGLE_CALLBACK_URL must be an HTTPS URL (or local HTTP) ending in /api/auth/google/callback');
    }
  }

  if (missing.length > 0) {
    throw new Error(`Invalid server configuration:\n- ${missing.join('\n- ')}`);
  }

  return Object.freeze({
    nodeEnv: nodeEnv as NodeEnvironment,
    port,
    mongoUri: mongoUri!,
    redisUrl,
    jwtAccessSecret: accessSecret!,
    jwtRefreshSecret: refreshSecret!,
    cohereApiKey,
    googleOAuth: googleClientId && googleClientSecret
      ? Object.freeze({ clientID: googleClientId, clientSecret: googleClientSecret, callbackURL: googleCallbackUrl })
      : undefined,
  });
}

/** Validated configuration, loaded once when the server starts. */
export const config = readConfig();
