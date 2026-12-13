// Hermes has no Web Crypto global. This has to run before expo-router loads
// Nhost, or the first Apple/Google tap throws `Property "crypto" doesn't exist`.
import './src/polyfills';
import 'expo-router/entry';
