import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';

import { Folder, Image, Search, IconTheme, iconThemes } from './Icons';

const themes = ['Original', 'Darkroom', 'Graphite', 'Paper', 'Terminal', 'Orchid', 'System'];
const fontSizes = ['Medium', 'Small', 'Large', 'Larger'];
const backgrounds = ['Theme', 'Black', 'Gray', 'White', 'Checkerboard'];

function useAppearance(key: string, options: readonly string[]) {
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

const ChooseIcons = createContext<(name: string) => void>(() => {});

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [icons, chooseIcons] = useAppearance('iconTheme', iconThemes);
  return (
    <IconTheme.Provider value={icons}>
      <ChooseIcons.Provider value={chooseIcons}>{children}</ChooseIcons.Provider>
    </IconTheme.Provider>
  );
}

export default function Appearance() {
  const icons = useContext(IconTheme);
  const chooseIcons = useContext(ChooseIcons);
  const [theme, setTheme] = useAppearance('theme', themes);
  const [fontSize, setFontSize] = useAppearance('fontSize', fontSizes);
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
      <fieldset className="icon-choices">
        <legend>Icons</legend>
        {iconThemes.map(name => (
          <label key={name}>
            <input type="radio" name="icons" checked={icons === name} onChange={() => chooseIcons(name)} />
            {name}
            <IconTheme.Provider value={name}>
              <span aria-hidden="true"><Folder size={17} /><Image size={17} /><Search size={16} /></span>
            </IconTheme.Provider>
          </label>
        ))}
      </fieldset>
      <label>
        Font size
        <select value={fontSize} onChange={event => setFontSize(event.target.value)}>
          {fontSizes.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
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
