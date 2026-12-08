export const bindings = ['routes', 'internalLink', 'navNavigate'];

export function setup(view) {
  const { account, openAccountModal } = Vue.inject('umaAccount');
  const pane = decodeURIComponent(location.pathname.split('/').filter(Boolean)[2] || '');
  Vue.onMounted(() => {
    openAccountModal(pane);
  });
  return { account, pane, open: () => openAccountModal(pane), goHome: (e) => view.internalLink(e, () => view.navNavigate(view.routes.home())) };
}

export const template = `
  <div class="info-page account-page account-route-bridge">
    <section class="account-panel account-bridge-card">
      <h1>{{ account.user ? '我的' : '登录' }}</h1>
      <p class="account-muted">账号功能已整合至顶部弹窗，无需离开当前页面即可使用</p>
      <div class="account-actions">
        <button type="button" class="account-primary" @click="open">{{ account.user ? '打开「我的」' : '打开登录窗口' }}</button>
        <a class="account-button" :href="routes.home()" @click="goHome">返回首页</a>
      </div>
    </section>
  </div>
`;
