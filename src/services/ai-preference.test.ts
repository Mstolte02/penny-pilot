import AsyncStorage from '@react-native-async-storage/async-storage';
import { aiAllowed, setAiAllowed, AI_CACHE } from './ai-preference';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));

test('AI suggestions require explicit opt-in for the current account and clear on disable', async () => {
  expect(await aiAllowed(null)).toBe(false);
  expect(await aiAllowed('first')).toBe(false);
  await setAiAllowed('first', true);
  expect(await aiAllowed('first')).toBe(true);
  expect(await aiAllowed('second')).toBe(false);
  await AsyncStorage.setItem(AI_CACHE, 'saved');
  await setAiAllowed('first', false);
  expect(await aiAllowed('first')).toBe(false);
  expect(await AsyncStorage.getItem(AI_CACHE)).toBeNull();
});

test('unavailable device storage fails closed', async () => {
  jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('unavailable'));
  expect(await aiAllowed('first')).toBe(false);
});
