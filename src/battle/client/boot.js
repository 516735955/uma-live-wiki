import './anti-copy.js';
import { account, openAccountModal, startAccount } from '/src/web/frontend/account-state.js';
import { registerAccountControls } from '/src/web/frontend/account-controls.js';
import { component } from '/src/web/frontend/views/battle.js';

import { installed, external } from './device.js';

import { isIdentify, gameName } from '/src/web/frontend/battle/game-mode.js';

if (isIdentify) {
  document.documentElement.classList.add('is-identify');
  document.title = gameName;
  const loader = document.querySelector('.bg-stage-loading');
  if (loader) {
    loader.querySelector('strong').textContent = gameName;
    loader.querySelector('i').className = 'identify-symbol';
  }
}

const root = Vue.createApp({
  components: { BattlePage: component },
  setup() {
    return {
      routes: window.UmaRoutes,
      navNavigate: path => installed ? external(path) : location.assign(path),
      internalLink(event, navigate) {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate();
      },
    };
  },
  template: '<battle-page /><account-modal />',
});

registerAccountControls(root, window.UmaRoutes);
root.provide('umaAccount', { account, openAccountModal, session:startAccount() });
root.mount('#battle-app');
