import { Platform } from 'react-native';

export async function saveExport(contents: string, format: 'csv' | 'json') {
  const mimeType = format === 'csv' ? 'text/csv' : 'application/json';
  const name = 'penny-pilot-' + new Date().toISOString().slice(0, 10) + '.' + format;
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([contents], { type: mimeType + ';charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    document.body.appendChild(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    return;
  }

  const Sharing = await import('expo-sharing');
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing unavailable');
  const { File, Paths } = await import('expo-file-system');
  const file = new File(Paths.cache, Date.now() + '-' + name);
  file.create({ overwrite: true });
  try {
    file.write(contents);
    await Sharing.shareAsync(file.uri, {
      mimeType, UTI: format === 'csv' ? 'public.comma-separated-values-text' : 'public.json',
      dialogTitle: 'Save your Penny Pilot data',
    });
  } finally {
    // Android share targets can read the URI after the chooser closes.
    if (Platform.OS === 'android') {
      setTimeout(() => { try { if (file.exists) file.delete(); } catch {} }, 300000);
    } else if (file.exists) file.delete();
  }
}
