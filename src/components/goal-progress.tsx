import { View } from 'react-native';
import { ThemedText } from '@/components/themed-text';
import { formatMoney } from '@/domain/mobile-finance';
import { milestone } from '@/domain/progress';
import { useTheme } from '@/hooks/use-theme';

export function GoalProgress({ current, target }: { current: number; target: number }) {
  const theme = useTheme();
  const progress = milestone(current, target);
  if (!progress) return <ThemedText type="small">Set a target to see your milestones.</ThemedText>;
  return <View style={{ gap: 8 }}>
    <ThemedText type="smallBold">{formatMoney(current, 2)} of {formatMoney(target, 2)} saved</ThemedText>
    <View accessibilityRole="progressbar" accessible accessibilityLabel="Savings goal"
      accessibilityValue={{ min: 0, max: 100, now: progress.percent }}
      style={{ flexDirection: 'row', gap: 5 }}>
      {progress.stops.map(stop => (
        <View key={stop.percent} style={{ flex: 1, gap: 4 }}>
          <View style={{ height: 8, backgroundColor: theme.border, borderRadius: 4, overflow: 'hidden' }}>
            <View style={{ height: 8, backgroundColor: stop.reached ? theme.success : theme.info,
              width: `${Math.max(0, Math.min(100, (progress.percent + 25 - stop.percent) * 4))}%` }} />
          </View>
          <ThemedText type="small" style={{ textAlign: 'center' }}>{stop.reached ? '✓ ' : ''}{stop.percent}%</ThemedText>
        </View>
      ))}
    </View>
    <ThemedText type="smallBold" themeColor={progress.next ? 'primary' : 'success'}>
      {progress.next ? formatMoney(progress.next.left, 2) + ' to reach ' + progress.next.percent + '%' : 'Goal reached!'}
    </ThemedText>
  </View>;
}
