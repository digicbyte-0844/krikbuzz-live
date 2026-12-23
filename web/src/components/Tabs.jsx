/**
 * Accessible tabs (WAI-ARIA tabs pattern): arrow keys / Home / End move
 * between tabs, only the active tab is in the tab order, panels are labelled.
 */
import { useRef } from 'react';
import { Icon } from './Icon.jsx';

export function TabList({ tabs, active, onChange, label }) {
  const refs = useRef([]);

  function onKeyDown(e) {
    const i = tabs.findIndex((t) => t.id === active);
    let next = null;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  }

  return (
    <div className="tabbar">
      <div role="tablist" aria-label={label} className="tablist" onKeyDown={onKeyDown}>
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => (refs.current[i] = el)}
            role="tab"
            type="button"
            id={`tab-${t.id}`}
            aria-selected={active === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={active === t.id ? 0 : -1}
            className="tab"
            onClick={() => onChange(t.id)}
          >
            <Icon name={t.id} />
            <span className="tab-label">{t.label}</span>
            {t.badge ? (
              <span className="tab-badge" aria-label={`${t.badge} new`}>
                {t.badge}
              </span>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}

export function TabPanel({ id, active, children }) {
  return (
    <section
      role="tabpanel"
      id={`panel-${id}`}
      aria-labelledby={`tab-${id}`}
      hidden={active !== id}
      tabIndex={0}
      className="tabpanel"
    >
      {active === id ? children : null}
    </section>
  );
}
