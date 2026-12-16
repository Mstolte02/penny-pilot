import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { PennyBadge } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { purchasePreview } from '@/domain/daily-plan';
import { formatMoney } from '@/domain/mobile-finance';
import type { useDailyPlan } from '@/services/safe-to-spend';

const gold = '#FFCA78';
const cream = '#F3EBDD';

export function PurchasePreview({ plan }: { plan: ReturnType<typeof useDailyPlan> }) {
  const router = useRouter();
  const [price, setPrice] = useState(40);
  const [width, setWidth] = useState(0);
  const { safe, check } = plan;
  const after = purchasePreview(safe.remaining, safe.daysLeft, check, price);
  const max = 200;
  const change = (value: number) => setPrice(Math.max(0, Math.min(max, Math.round(value))));
  const drag = (x: number) => width > 20 && change((x - 10) / (width - 20) * max);
  const short = after.balance < -0.001;
  const result = formatMoney(Math.abs(after.balance), 2) + (short ? ' short ' : ' left ') + after.window;
  return (
    <View style={styles.preview}>
      <View style={styles.row}>
        <ThemedText type="smallBold" style={{ color: cream }}>What if I spend…</ThemedText>
        <ThemedText type="money" style={{ color: gold }}>{formatMoney(price)}</ThemedText>
      </View>
      {Platform.OS === 'web' ? (
        <input aria-label="Purchase amount" type="range" min={0} max={max} value={price}
          aria-valuetext={formatMoney(price)} onChange={e => change(Number(e.target.value))}
          style={{ width: '100%', margin: 0, height: 44, accentColor: gold, cursor: 'pointer' }} />
      ) : (
        <View accessible accessibilityRole="adjustable" accessibilityLabel="Purchase amount"
          accessibilityValue={{ min: 0, max, now: price, text: formatMoney(price) }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={e => change(price + (e.nativeEvent.actionName === 'increment' ? 1 : -1))}
          onLayout={e => setWidth(e.nativeEvent.layout.width)}
          onStartShouldSetResponder={() => true}
          onResponderGrant={e => drag(e.nativeEvent.locationX)}
          onResponderMove={e => drag(e.nativeEvent.locationX)}
          style={{ height: 44, justifyContent: 'center', paddingHorizontal: 10 }}>
          <View pointerEvents="none" style={styles.rail}>
            <View style={{ width: `${price / max * 100}%`, height: 6, backgroundColor: gold, borderRadius: 3 }}>
              <View style={styles.thumb} />
            </View>
          </View>
        </View>
      )}
      <View style={styles.row}>
        <View accessibilityLiveRegion="polite" style={{ flex: 1 }}>
          <ThemedText type="section" style={{ color: short ? '#F2A38F' : gold }}>
            {formatMoney(after.daily, 2)} / day
          </ThemedText>
          <ThemedText type="small" style={{ color: cream }}>{result}</ThemedText>
        </View>
        <PennyBadge size={56} animated={false} expression={short ? 'concerned' : 'happy'} />
      </View>
      <Pressable accessibilityRole="button" disabled={!price}
        onPress={() => router.push({ pathname: '/afford', params: { price: String(price) } })}
        style={{ paddingTop: 10, minHeight: 40 }}>
        <ThemedText type="smallBold" style={{ color: gold }}>
          {price ? 'Check ' + formatMoney(price) + ' in detail  →' : 'Slide to try a purchase'}
        </ThemedText>
      </Pressable>
      <ThemedText type="small" style={{ color: cream }}>
        {check?.left == null ? 'Plan only. ' : ''}No spending logged.
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { alignSelf: 'stretch', marginTop: 6, paddingTop: 14, borderTopWidth: 1, borderColor: '#786D59', borderStyle: 'dashed' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  rail: { backgroundColor: '#697188', height: 6, borderRadius: 3 },
  thumb: { position: 'absolute', right: -10, top: -7, width: 20, height: 20, backgroundColor: gold, borderRadius: 10 },
});
