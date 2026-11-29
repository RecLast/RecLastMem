import en from './i18n/en.json';
import tr from './i18n/tr.json';

export const dictionaries = { en, tr };

function lookup(dictionary, path) {
  return path.split('.').reduce((value, key) => (value == null ? undefined : value[key]), dictionary);
}

/**
 * Returns a translator for dotted keys, for example t('settings.general').
 * Missing keys fall back to English, then to the key itself so the gap is visible.
 */
export function translator(language) {
  const dictionary = dictionaries[language] ?? dictionaries.en;

  return (key, values) => {
    const found = lookup(dictionary, key) ?? lookup(dictionaries.en, key);
    const text = typeof found === 'string' ? found : key;
    if (!values) {
      return text;
    }
    return text.replace(/\{(\w+)\}/g, (match, name) => (values[name] ?? match));
  };
}
