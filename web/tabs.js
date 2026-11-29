const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
const modules = { clouds: './app.js', droplets: './droplets.js' };
const loaded = new Set();

function select(id) {
  document.body.dataset.simulation = id;
  for (const tab of tabs) {
    const selected = tab.id === id + '-tab';
    tab.setAttribute('aria-selected', selected);
    tab.tabIndex = selected ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
  }
  if (!loaded.has(id)) {
    loaded.add(id);
    import(modules[id]).catch(error => {
      document.getElementById(id === 'clouds' ? 'status' : 'droplets-status').textContent = error.message;
    });
  }
}

function navigate(tab) {
  const id = tab.id.replace('-tab', '');
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  select(id);
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => navigate(tab));
  tab.addEventListener('keydown', event => {
    const next = { ArrowLeft: 1 - index, ArrowRight: 1 - index, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    tabs[next].focus();
    navigate(tabs[next]);
  });
}
const fromHash = () => select(location.hash === '#droplets' ? 'droplets' : 'clouds');
window.addEventListener('hashchange', fromHash);
fromHash();
