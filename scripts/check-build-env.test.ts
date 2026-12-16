import { build, cli } from '../eas.json';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const script = path.join(process.cwd(), 'scripts/check-build-env.js');

function run(env: Record<string, string | undefined>) {
  return spawnSync(process.execPath, [script], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: process.env.NODE_ENV ?? 'test',
      ...env,
    },
    encoding: 'utf8',
  });
}

describe('EAS build env guard', () => {
  test('development builds fail closed when the Nhost project is not configured', () => {
    const missing = run({ EAS_BUILD_PROFILE: 'development', EXPO_PUBLIC_DATA_SOURCE: 'nhost' });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('EXPO_PUBLIC_NHOST_SUBDOMAIN');
    expect(missing.stderr).toContain('--environment development');

    const device = run({ EAS_BUILD_PROFILE: 'development-device' });
    expect(device.status).toBe(1);
    expect(device.stderr).toContain('EXPO_PUBLIC_DATA_SOURCE');
    expect(device.stderr).toContain('--environment development');
  });

  test('a development build with the public Nhost vars is allowed', () => {
    const ok = run({
      EAS_BUILD_PROFILE: 'development',
      EXPO_PUBLIC_DATA_SOURCE: 'nhost',
      EXPO_PUBLIC_NHOST_SUBDOMAIN: 'example',
      EXPO_PUBLIC_NHOST_REGION: 'us-east-1',
    });
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain('live Nhost data');
  });

  test('TestFlight uses a store build with live data and rejects incomplete environments', () => {
    expect(cli.appVersionSource).toBe('remote');
    expect(build.production).toMatchObject({
      distribution: 'store', autoIncrement: true, environment: 'production',
      ios: { simulator: false }, env: { EXPO_PUBLIC_DATA_SOURCE: 'nhost' },
    });
    const missing = run({ EAS_BUILD_PROFILE: 'production', ...build.production.env });
    expect(missing.status).toBe(1);
    const ready = run({ EAS_BUILD_PROFILE: 'production', ...build.production.env,
      EXPO_PUBLIC_NHOST_SUBDOMAIN: 'example', EXPO_PUBLIC_NHOST_REGION: 'us-east-1' });
    expect(ready.status).toBe(0);
  });

  test('local expo start is not guarded', () => {
    const local = run({});
    expect(local.status).toBe(0);
  });
});
