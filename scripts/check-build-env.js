// Runs on EAS before every build (the "eas-build-pre-install" npm hook) and on
// Vercel production before `expo export`. .env is gitignored, so those builders
// never see it. Without these values the app quietly falls back to demo data.
// Preview, production, and Vercel production builds stop here instead.

const profile = process.env.EAS_BUILD_PROFILE;
const vercelProduction = process.env.VERCEL_ENV === 'production';
const guarded = profile === 'preview' || profile === 'production' || vercelProduction;

if (!guarded) {
  process.exit(0);
}

const label = profile || 'vercel production';
const problems = [];
if (process.env.EXPO_PUBLIC_DATA_SOURCE !== 'supabase') {
  problems.push(`EXPO_PUBLIC_DATA_SOURCE is "${process.env.EXPO_PUBLIC_DATA_SOURCE ?? ''}", not "supabase"`);
}
for (const name of ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY']) {
  if (!process.env[name]) problems.push(`${name} is not set`);
}

if (problems.length > 0) {
  console.error(`\nThe "${label}" build would run on demo data:`);
  for (const problem of problems) console.error(`  - ${problem}`);
  if (vercelProduction && !profile) {
    console.error(
      '\nSet EXPO_PUBLIC_DATA_SOURCE=supabase, EXPO_PUBLIC_SUPABASE_URL, and EXPO_PUBLIC_SUPABASE_ANON_KEY' +
        '\nas Production environment variables in the Vercel project, then redeploy.\n'
    );
  } else {
    console.error(
      `\nSet them as EAS environment variables for "${label}" (expo.dev > project > Environment variables),` +
        `\nor with: eas env:create --environment ${label} --name <NAME> --value <VALUE> --visibility plaintext\n`
    );
  }
  process.exit(1);
}

console.log(`Build env OK for "${label}": live Supabase data.`);
