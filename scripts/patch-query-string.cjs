// Expo Router 56 uses query-string 7 (CommonJS). Its patched decoder is ESM.
// Remove this adapter and the override together when Router updates its dependency.
const fs = require('node:fs');
const { createRequire } = require('node:module');
const router = createRequire(require.resolve('expo-router/package.json'));
const file = router.resolve('query-string');
const source = fs.readFileSync(file, 'utf8');
const original = "const decodeComponent = require('decode-uri-component');";
const patched = "const decodeComponent = require('decode-uri-component').default;";
if (source.includes(original)) {
  fs.writeFileSync(file, source.replace(original, patched));
} else if (!source.includes(patched)) {
  throw new Error('Review the Expo Router query-string adapter after updating dependencies.');
}
const query = router('query-string');
if (query.parse('name=Penny%20Pilot').name !== 'Penny Pilot') {
  throw new Error('URL parameter decoding failed');
}
