import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const serverRoot = fileURLToPath(new URL('../..', import.meta.url));
const tscBin = path.join(serverRoot, 'node_modules', 'typescript', 'bin', 'tsc');

function environment(overrides: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...process.env, ...overrides };
}

function collectJavaScriptFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectJavaScriptFiles(fullPath));
    else if (entry.name.endsWith('.js')) files.push(fullPath);
  }
  return files;
}

describe('E2E test server production guard', () => {
  it('refuses to start the fake-model server when NODE_ENV=production', () => {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'src/test/e2eServer.ts'],
      {
        cwd: serverRoot,
        env: environment({ NODE_ENV: 'production' }),
        encoding: 'utf8',
        timeout: 30_000,
      },
    );
    const output = `${result.stdout}${result.stderr}`;

    expect(result.status).not.toBe(0);
    expect(output).toContain('Refusing to start the E2E test server with NODE_ENV=production');
  }, 60_000);

  it('keeps the fake model out of the production build and requires a real key in production', () => {
    const cacheDir = path.join(serverRoot, 'node_modules', '.cache');
    mkdirSync(cacheDir, { recursive: true });
    const tempRoot = mkdtempSync(path.join(cacheDir, 'e2e-guard-'));
    const outDir = path.join(tempRoot, 'dist');

    try {
      const build = spawnSync(
        process.execPath,
        [tscBin, '-p', 'tsconfig.build.json', '--outDir', outDir],
        {
          cwd: serverRoot,
          env: environment({ NODE_ENV: 'test' }),
          encoding: 'utf8',
          timeout: 60_000,
        },
      );
      expect(build.status, `${build.stdout}\n${build.stderr}`).toBe(0);

      expect(existsSync(path.join(outDir, 'test'))).toBe(false);
      const files = collectJavaScriptFiles(outDir);
      expect(files.length).toBeGreaterThan(0);
      expect(
        files.some((file) =>
          path.relative(outDir, file).replaceAll('\\', '/').startsWith('test/'),
        ),
      ).toBe(false);

      const output = files.map((file) => readFileSync(file, 'utf8')).join('\n');
      expect(output).not.toContain('E2eModel');
      expect(output).not.toContain('e2e-fake-model');
      expect(output).not.toContain('e2e-tool');
      expect(output).not.toContain('STREAM_PART_ONE');

      const run = spawnSync(process.execPath, [path.join(outDir, 'index.js')], {
        cwd: tempRoot,
        env: environment({
          NODE_ENV: 'production',
          PORT: '3999',
          MONGO_URI: 'mongodb://127.0.0.1:27017/open-agent-guard-test',
          JWT_ACCESS_SECRET: 'guard-test-access-secret-at-least-32-chars',
          JWT_REFRESH_SECRET: 'guard-test-refresh-secret-at-least-32-chars',
          REDIS_URL: 'redis://127.0.0.1:6379',
          COHERE_API_KEY: '',
          TRUSTED_PROXIES: '',
          DAILY_MESSAGE_LIMIT: '',
          GOOGLE_CLIENT_ID: '',
          GOOGLE_CLIENT_SECRET: '',
          GOOGLE_CALLBACK_URL: '',
        }),
        encoding: 'utf8',
        timeout: 30_000,
      });
      const runOutput = `${run.stdout}${run.stderr}`;

      expect(run.status).not.toBe(0);
      expect(runOutput).toContain('COHERE_API_KEY');
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 90_000);
});
