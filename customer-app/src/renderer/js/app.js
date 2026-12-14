/**
 * Start-up and the tabs of the customer program.
 *
 *   Parts and machines   the customer site: parts lookup, alarm help, training (sign-in there)
 *   Help center          the customer knowledge base
 *   Get remote help      Ronchi Connect: a 9-digit code, an Allow prompt, a red banner, End session
 *
 * The two sites are shown by the main process in their own views under the tab bar; this window
 * only draws the bar and the Get remote help screen. The connection for remote help is opened
 * when the program starts and stays open, so the support code is there at all times: it shows on
 * the Get remote help tab button whatever page is open (Aaron, 2026-12-14).
 */
import { h, toast, modal, setChildren, formatCode } from './ui.js';
import { applyBrand, brandMark } from './brand.js';
import { ServerConnection } from './connection.js';
import { HostController } from './host-controller.js';
import { CustomerView } from './customer-view.js';

const root = document.getElementById('app');
const note = document.getElementById('site-note');

async function start() {
  const info = await window.ronchi.info();
  applyBrand(info.brand);
  setChildren(document.getElementById('bar-brand'), brandMark('small'));

  const connection = new ServerConnection(info.serverUrl);
  const host = new HostController(connection, info);
  const customerView = new CustomerView(host, { openSettings: () => settingsDialog(info, connection) }, info);
  host.setUi(customerView.hostUi());
  setChildren(root, customerView.element);

  const TABS = [
    info.brand.partsUrl && { id: 'parts', label: 'Parts and machines' },
    info.brand.helpUrl && { id: 'help', label: 'Help center' },
    { id: 'support', label: 'Get remote help', className: 'help' },
  ].filter(Boolean);
  const buttons = new Map();
  let current = null;

  async function show(id) {
    current = await window.ronchi.shell.show(id);
    for (const [key, button] of buttons) button.setAttribute('aria-selected', String(key === current));
    document.body.classList.toggle('site', current !== 'support');
    note.hidden = true;
  }
  const tabs = document.getElementById('tabs');
  for (const tab of TABS) {
    const button = h('button', { type: 'button', role: 'tab', id: `tab-${tab.id}`, class: tab.className || '', onclick: () => show(tab.id) },
      tab.id === 'support' && h('span', { class: 'dot' }), tab.label,
      tab.id === 'support' && h('span', { class: 'tab-code', id: 'tab-code', title: 'Your support code' }));
    buttons.set(tab.id, button);
    tabs.append(button);
  }
  document.getElementById('bar-back').onclick = () => window.ronchi.shell.back();
  document.getElementById('bar-reload').onclick = () => { note.hidden = true; window.ronchi.shell.reload(current); };

  // A site that cannot be reached says so, with a way to try again.
  window.ronchi.shell.onSiteFailed(({ tab }) => {
    if (tab !== current) return;
    setChildren(note, h('div', {},
      h('h2', {}, 'This page could not be opened'),
      h('p', {}, 'Check that this computer has an internet connection, then try again.'),
      h('button', { type: 'button', class: 'primary', onclick: () => { note.hidden = true; window.ronchi.shell.reload(tab); } }, 'Try again')));
    note.hidden = false;
  });
  window.ronchi.shell.onSiteLoaded(({ tab }) => { if (tab === current) note.hidden = true; });

  // The Allow prompt and the session must be seen, whatever tab is open.
  const ui = customerView.hostUi();
  host.setUi({
    ...ui,
    askConsent: (request, isFirst) => { show('support'); return ui.askConsent(request, isFirst); },
    // The code stays on the tab button, so it can be read out from any page.
    onChange: () => { ui.onChange(); document.getElementById('tab-code').textContent = host.code && !host.sharing ? formatCode(host.code) : ''; },
  });
  host.onSharingChange = (sharing) => {
    buttons.get('support').classList.toggle('live', sharing);
    if (sharing) show('support');
  };

  await show(TABS[0].id);
  connection.connect();
}

function settingsDialog(info, connection) {
  const url = h('input', { type: 'text', value: connection.url, spellcheck: false });
  const dialog = modal({
    title: 'Settings',
    body: [
      h('label', { class: 'field' }, 'Server address', url),
      h('p', { class: 'hint' }, 'Only change this if Ronchi support asks you to. Leave empty to use the default.'),
      h('p', { class: 'hint' }, `${info.brand.productName} ${info.version} · ${info.osName}`),
    ],
    actions: [
      h('button', { type: 'button', class: 'secondary', onclick: () => dialog.close() }, 'Cancel'),
      h('button', { type: 'button', class: 'primary', onclick: async () => {
        try {
          const saved = await window.ronchi.settings.setServerUrl(url.value);
          if (connection.ws) connection.setUrl(saved); else connection.url = saved;
          dialog.close();
          toast('Server address saved.', 'success');
        } catch (err) { toast(err.message.replace(/^Error invoking remote method [^:]+: Error: /, ''), 'error'); }
      } }, 'Save'),
    ],
  });
}

start().catch((err) => {
  console.error(err);
  setChildren(root, h('p', { class: 'empty' }, `Ronchi Portal could not start: ${err.message}`));
});
