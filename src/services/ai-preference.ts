import AsyncStorage from '@react-native-async-storage/async-storage';

// Opt-in belongs to a single account on this device. No cloud snapshot can enable it.
export const AI_OPT_IN_KEY = 'penny:aiOptIn';
export const AI_CACHE = 'penny:aiMerchantGuesses:v3';
export const AI_KEYS = [AI_OPT_IN_KEY, AI_CACHE, 'penny:aiMerchantGuesses:v2', 'penny:aiMerchantGuesses'];

export async function aiAllowed(userId: string | null) {
  if (!userId) return false;
  return (await AsyncStorage.getItem(AI_OPT_IN_KEY).catch(() => null)) === userId;
}

export async function setAiAllowed(userId: string, enabled: boolean) {
  await AsyncStorage.multiRemove(AI_KEYS);
  if (enabled && userId) await AsyncStorage.setItem(AI_OPT_IN_KEY, userId);
}
