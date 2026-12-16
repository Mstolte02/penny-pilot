import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Platform, Switch, View } from 'react-native';

import { Card, PillButton } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { financialJson, transactionsCsv } from '@/domain/data-export';
import { aiAllowed, setAiAllowed } from '@/services/ai-preference';
import { appStateService } from '@/services';
import { DATA_OWNER_KEY, useFinance } from '@/services/finance-store';
import { saveExport } from '@/services/save-export';

export function DataControls({ userId }: { userId: string | null }) {
  const data = useFinance();
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    let live = true;
    void aiAllowed(userId).then(value => {
      if (live) {
        setEnabled(value);
        setSaving(false);
      }
    });
    return () => { live = false; };
  }, [userId]);

  const changeAi = async (next: boolean) => {
    if (!userId || saving) return;
    setSaving(true);
    setError('');
    try {
      await setAiAllowed(userId, next);
      setEnabled(next);
    } catch {
      setEnabled(await aiAllowed(userId));
      setError('Could not save this preference. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const download = async (format: 'csv' | 'json') => {
    if (exporting) return;
    setExporting(true);
    setExportError('');
    try {
      if (process.env.EXPO_PUBLIC_DATA_SOURCE === 'nhost') {
        const owner = await AsyncStorage.getItem(DATA_OWNER_KEY);
        if (!owner || owner !== userId || owner !== await appStateService.currentUserId()) {
          setExportError('Sign in and wait for your account to finish loading before exporting.');
          return;
        }
      }
      await saveExport(format === 'csv' ? transactionsCsv(data.transactions) : financialJson(data), format);
    } catch {
      setExportError('Could not open the file. Try again or download it from Penny Pilot on the web.');
    } finally {
      setExporting(false);
    }
  };

  return <>
    {userId && <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <ThemedText type="smallBold" style={{ flex: 1 }}>AI category suggestions</ThemedText>
        <Switch accessibilityLabel="AI category suggestions" value={enabled}
          disabled={saving} onValueChange={changeAi} />
      </View>
      <ThemedText type="small" themeColor="textSecondary">
        {process.env.EXPO_PUBLIC_DATA_SOURCE !== 'nhost' && 'Demo only. No data is sent. '}
        Optional on this device. During merchant review Penny can send merchant names, charge counts,
        rounded amounts, categories and examples of past choices to Anthropic for suggestions.
        Turn this off to clear saved AI suggestions and keep using your own rules.
      </ThemedText>
      {error && <ThemedText type="small" themeColor="danger">{error}</ThemedText>}
    </Card>}
    <Card>
      <ThemedText type="smallBold">Export your data</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        CSV includes transactions. JSON adds your budget, goals, planned expenses, planning settings
        and account balances on this device. Keep the file private.
      </ThemedText>
      <PillButton disabled={exporting || !data.transactions.some(t => t.source !== 'sample')}
        onPress={() => download('csv')}>{Platform.OS === 'web' ? 'Download' : 'Save'} transactions (.csv)</PillButton>
      <PillButton disabled={exporting} onPress={() => download('json')}>
        {Platform.OS === 'web' ? 'Download' : 'Save'} financial data (.json)
      </PillButton>
      {exportError && <ThemedText type="small" themeColor="danger">{exportError}</ThemedText>}
    </Card>
  </>;
}
