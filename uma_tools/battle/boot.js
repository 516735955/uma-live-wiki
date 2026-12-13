import { account, openAccountModal, startAccount } from '/uma_tools/frontend/account-state.js';
import { registerAccountControls } from '/uma_tools/frontend/account-controls.js';
import { component } from '/uma_tools/frontend/views/battle.js';

const root = Vue.createApp({
  components: { BattlePage: component },
  setup() {
    return {
      routes: window.UmaRoutes,
      navNavigate: path => location.assign(path),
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
