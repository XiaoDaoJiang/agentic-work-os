import { useEffect, useLayoutEffect, useState } from 'react';

const storageKey = 'workos.appearance';

function readAppearance() {
  try {
    const value = localStorage.getItem(storageKey);
    if (value === 'light' || value === 'dark') return value;
  } catch {
    // Storage may be disabled. The control still works for this page.
  }
  return 'system';
}

export function Appearance() {
  const [theme, setTheme] = useState(readAppearance);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) setTheme(readAppearance());
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  function choose(value: string) {
    if (value !== 'light' && value !== 'dark' && value !== 'system') return;
    setTheme(value);
    try {
      localStorage.setItem(storageKey, value);
    } catch {
      // Keep the current selection even when the browser cannot save it.
    }
  }

  return (
    <div className="appearance">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 2a6 6 0 0 1 0 12Z" fill="currentColor" />
      </svg>
      <select aria-label="外观" title="外观" value={theme} onChange={(event) => choose(event.target.value)}>
        <option value="system">跟随系统</option>
        <option value="light">浅色</option>
        <option value="dark">深色</option>
      </select>
    </div>
  );
}

export function Brand() {
  return (
    <>
      <svg className="brand-mark" aria-hidden="true" viewBox="0 0 32 32" fill="none">
        <path d="M8 10h16M8 16h11M8 22h6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
      <span>
        本地工作台<small>Agentic Work OS</small>
      </span>
    </>
  );
}
