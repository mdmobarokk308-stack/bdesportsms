import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';

export type UserThemeMode = 'light' | 'dark';

export interface UserThemeContextType {
  theme: UserThemeMode;
  isDark: boolean;
  toggleTheme: () => void;
  setTheme: (theme: UserThemeMode) => void;
}

const STORAGE_KEY = 'bd_user_theme';
const LEGACY_STORAGE_KEY = 'bd_esports_theme_dark';

const getInitialTheme = (): UserThemeMode => {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy === 'true') return 'dark';
    if (legacy === 'false') return 'light';
  } catch {}
  return 'light';
};

const UserThemeContext = createContext<UserThemeContextType>({
  theme: 'light',
  isDark: false,
  toggleTheme: () => {},
  setTheme: () => {},
});

export const UserThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<UserThemeMode>(getInitialTheme);

  const setTheme = useCallback((newTheme: UserThemeMode) => {
    setThemeState(newTheme);
    try {
      localStorage.setItem(STORAGE_KEY, newTheme);
      localStorage.setItem(LEGACY_STORAGE_KEY, newTheme === 'dark' ? 'true' : 'false');
      window.dispatchEvent(new Event('themeChanged'));
    } catch {}
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(STORAGE_KEY, next);
        localStorage.setItem(LEGACY_STORAGE_KEY, next === 'dark' ? 'true' : 'false');
        window.dispatchEvent(new Event('themeChanged'));
      } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    const handleStorageChange = () => {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved === 'dark' || saved === 'light') {
          setThemeState(saved);
        } else {
          const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
          if (legacy === 'true') setThemeState('dark');
          else if (legacy === 'false') setThemeState('light');
        }
      } catch {}
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('themeChanged', handleStorageChange);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('themeChanged', handleStorageChange);
    };
  }, []);

  const value = useMemo(
    () => ({
      theme,
      isDark: theme === 'dark',
      toggleTheme,
      setTheme,
    }),
    [theme, toggleTheme, setTheme]
  );

  return <UserThemeContext.Provider value={value}>{children}</UserThemeContext.Provider>;
};

export const useUserTheme = (): UserThemeContextType => {
  return useContext(UserThemeContext);
};
