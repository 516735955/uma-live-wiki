import { account, loginHref, startAccount } from '/uma_tools/frontend/account-state.js';
import { component } from '/uma_tools/frontend/views/battle.js';

const root = Vue.createApp({
  components: { BattlePage: component },
  setup() {
    return {
      routes: window.UmaRoutes,
      navNavigate: path => location.assign(path),
    };
  },
  template: '<battle-page />',
});

root.provide('umaAccount', {
  account,
  openAccountModal: () => location.assign(loginHref()),
});
startAccount();
root.mount('#battle-app');
