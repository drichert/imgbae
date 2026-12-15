import { useLayoutEffect, useState } from 'react';

const themes = ['Original', 'Darkroom', 'Graphite', 'Paper', 'Terminal', 'Orchid', 'System'];
const backgrounds = ['Theme', 'Black', 'Gray', 'White', 'Checkerboard'];

function useAppearance(key: string, options: string[]) {
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem('imgbae.' + key);
      if (saved && options.includes(saved)) return saved;
    } catch { /* Storage may be disabled. */ }
    return options[0];
  });

  useLayoutEffect(() => {
    document.documentElement.dataset[key] = value;
    try { localStorage.setItem('imgbae.' + key, value); } catch { /* Session only. */ }
  }, [key, value]);

  return [value, setValue] as const;
}

export default function Appearance() {
  const [theme, setTheme] = useAppearance('theme', themes);
  const [background, setBackground] = useAppearance('viewerBackground', backgrounds);

  return (
    <>
      <fieldset className="themes">
        <legend>Theme</legend>
        {themes.map(name => (
          <label key={name}>
            <input type="radio" name="theme" checked={theme === name} onChange={() => setTheme(name)} />
            <span aria-hidden="true" data-theme={name} />
            {name}
          </label>
        ))}
      </fieldset>
      <label>
        Viewer background
        <select value={background} onChange={event => setBackground(event.target.value)}>
          {backgrounds.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <hr />
    </>
  );
}
