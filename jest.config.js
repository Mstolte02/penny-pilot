// The jest-expo preset is spread here, not named with `preset`, so that
// scripts/jest-stack-fix.js runs before the preset's own setup files.
const expoPreset = require('jest-expo/jest-preset');

module.exports = {
  ...expoPreset,
  setupFiles: [require.resolve('./scripts/jest-stack-fix.js'), ...expoPreset.setupFiles],
  testMatch: ['**/*.test.ts', '**/*-test.ts'],
  moduleNameMapper: {
    ...expoPreset.moduleNameMapper,
    '^@/(.*)$': '<rootDir>/src/$1',
  },
};
