import { useCallback, useEffect, useMemo, useState } from 'react';
import { ThemeContext } from './themeContextValue';
import { subscribeCollections, readCollectionSnapshot } from '../api/memoryStore.js';

const STORAGE_KEY = 'admin-theme';
const DEFAULT_THEME = 'dark';
const isValid = (t) => t === 'light' || t === 'dark';

// Boshlang‘ich mavzu: foydalanuvchi tanlovi → index.html skripti o‘rnatgan qiymat → qorong‘i
const getInitialTheme = () => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isValid(stored)) return stored;
  } catch {
    /* localStorage mavjud emas (masalan, private rejim) */
  }
  const attr = document.documentElement.getAttribute('data-theme');
  return isValid(attr) ? attr : DEFAULT_THEME;
};

// Mavzu o'zgarganda har xil elementlarning turli vaqtda sekin/notekis o'zgarishi
// ("svetofor" miltillash effekti) ning oldini olish uchun o'tish vaqtida transitionlarni to'xtatish
const disableTransitionsTemporarily = () => {
  const css = document.createElement('style');
  css.setAttribute('type', 'text/css');
  css.appendChild(
    document.createTextNode(
      `*, *::before, *::after {
        -webkit-transition: none !important;
        -moz-transition: none !important;
        -o-transition: none !important;
        -ms-transition: none !important;
        transition: none !important;
      }`
    )
  );
  document.head.appendChild(css);

  return () => {
    // Brauzer yangi CSS o'zgaruvchilarni bir zumda to'liq hisoblashi uchun majburiy reflow
    if (document.body) {
      void window.getComputedStyle(document.body).opacity;
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (css.parentNode) {
          document.head.removeChild(css);
        }
      });
    });
  };
};

export const ThemeProvider = ({ children }) => {
  const [theme, setThemeState] = useState(getInitialTheme);
  useEffect(() => {
    let previous;
    return subscribeCollections((key) => {
      if (key !== 'edu-settings-v1') return;
      const next = readCollectionSnapshot(key)?.appearance?.theme;
      if (isValid(next) && next !== previous) setThemeState(next);
      previous = next;
    });
  }, []);

  // Mavzuni <html> ga qo‘llaydi — CSS tokenlar ([data-theme='dark']) shu orqali ishlaydi
  useEffect(() => {
    const restoreTransitions = disableTransitionsTemporarily();
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.style.colorScheme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#11161f' : '#d5dce2');
    window.notifyEduControlTheme?.(theme);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* e'tiborsiz */
    }
    restoreTransitions();
  }, [theme]);

  const setTheme = useCallback((next) => {
    if (isValid(next)) setThemeState(next);
  }, []);
  const toggleTheme = useCallback(
    () => setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark')),
    [],
  );

  const value = useMemo(() => ({ theme, setTheme, toggleTheme }), [theme, setTheme, toggleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};
