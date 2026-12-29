import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from 'react';
import {
  getLocalizedMemoryFlavor,
  resolveLocalizedText,
} from '../engine/erosionEngine';
import { en } from '../locales/en';
import { ja } from '../locales/ja';
import type {
  ErosionState,
  FlavorText,
  LocalizedMessage,
} from '../types/gameV2';

export type Language = 'ja' | 'en';

export const DICTIONARIES: Record<Language, Record<string, string>> = {
  ja,
  en,
};

export interface I18nContextValue {
  language: Language;
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  erosion: ErosionState;
  t: (key: string, params?: Record<string, string | number>) => string;
  tMsg: (msg: LocalizedMessage) => string;
  getMemoryText: (
    flavor: FlavorText,
  ) => { itemName: string; originText: string; priestMemo: string };
}

const I18nContext = createContext<I18nContextValue | null>(null);

interface I18nProviderProps {
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  erosion: ErosionState;
  children: ReactNode;
}

export function I18nProvider({
  language,
  onChangeLanguage,
  erosion,
  children,
}: I18nProviderProps) {
  const dict = DICTIONARIES[language];

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) =>
      resolveLocalizedText(dict, key, params, erosion),
    [dict, erosion],
  );

  const tMsg = useCallback(
    (msg: LocalizedMessage) =>
      resolveLocalizedText(dict, msg.key, msg.params, erosion),
    [dict, erosion],
  );

  const getMemoryText = useCallback(
    (flavor: FlavorText) => getLocalizedMemoryFlavor(flavor, language),
    [language],
  );

  const toggleLanguage = useCallback(() => {
    onChangeLanguage(language === 'ja' ? 'en' : 'ja');
  }, [language, onChangeLanguage]);

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      setLanguage: onChangeLanguage,
      toggleLanguage,
      erosion,
      t,
      tMsg,
      getMemoryText,
    }),
    [language, onChangeLanguage, toggleLanguage, erosion, t, tMsg, getMemoryText],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within an I18nProvider');
  }
  return ctx;
}
