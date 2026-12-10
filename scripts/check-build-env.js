// Runs on EAS before every build (the "eas-build-pre-install" npm hook) and on
// Vercel production before `expo export`. .env is gitignored, so those builders
// never see it. Without these values the app quietly falls back to demo data.
// Development, preview, production, and Vercel production builds stop here instead.
//
// EXPO_PUBLIC_DATA_SOURCE is set in eas.json. The subdomain and region are EAS
// environment variables (development / preview / production). They are not
// committed.

const PROFILE_ENVIRONMENT = {
  development: 'development',
  'development-device': 'development',
  preview: 'preview',
  production: 'production',
};

const profile = process.env.EAS_BUILD_PROFILE;
const vercelProduction = process.env.VERCEL_ENV === 'production';
const environment = PROFILE_ENVIRONMENT[profile];

if (!environment && !vercelProduction) {
  process.exit(0);
}

const label = environment || 'vercel production';
const problems = [];
if (process.env.EXPO_PUBLIC_DATA_SOURCE !== 'nhost') {
  problems.push(`EXPO_PUBLIC_DATA_SOURCE is "${process.env.EXPO_PUBLIC_DATA_SOURCE ?? ''}", not "nhost"`);
}
for (const name of ['EXPO_PUBLIC_NHOST_SUBDOMAIN', 'EXPO_PUBLIC_NHOST_REGION']) {
  if (!process.env[name]) problems.push(`${name} is not set`);
}

if (problems.length > 0) {
  console.error(`\nThe "${profile || label}" build would run on demo data:`);
  for (const problem of problems) console.error(`  - ${problem}`);
  if (vercelProduction && !profile) {
    console.error(
      '\nSet EXPO_PUBLIC_DATA_SOURCE=nhost, EXPO_PUBLIC_NHOST_SUBDOMAIN, and EXPO_PUBLIC_NHOST_REGION' +
        '\nas Production environment variables in the Vercel project, then redeploy.\n'
    );
  } else {
    console.error(
      `\nSet EXPO_PUBLIC_NHOST_SUBDOMAIN and EXPO_PUBLIC_NHOST_REGION as EAS environment variables` +
        `\nfor "${label}" (expo.dev > project > Environment variables),` +
        `\nor with: eas env:create --environment ${label} --name <NAME> --value <VALUE> --visibility plaintext\n` +
        `\nDo not commit those values. EXPO_PUBLIC_DATA_SOURCE=nhost is already in eas.json.\n`
    );
  }
  process.exit(1);
}

console.log(`Build env OK for "${profile || label}": live Nhost data.`);
