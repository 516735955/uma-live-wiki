export const bindings = ["fix","fixDone","fixSendState","fixError","fixMailto","submitFix","goLegal","fixTitleOptions","contactEmails","routes","internalLink","navNavigate"];
export const setup = () => {
    const { account, openAccountModal } = Vue.inject('umaAccount');
    return { account, openAccountModal };
};
export const template = `
            <div class="fix-wrap contribute-shell">
                <form class="contribute-surface" @submit.prevent="submitFix">
                    <header class="contribute-head">
                        <h1>参与共建</h1>
                        <a v-if="account.user" class="settings-action-btn" :href="routes.account('submissions')" @click.prevent="openAccountModal('submissions')">修订记录</a>
                    </header>

                    <div class="contribute-grid">
                        <div class="fix-row contribute-span-2">
                            <label class="fix-label" for="fixPage">页面 URL<span class="req">*</span></label>
                            <input class="fix-input" id="fixPage" type="text" v-model.trim="fix.page"
                                placeholder="粘贴需要订正的页面链接" required>
                        </div>

                        <div class="fix-row contribute-span-2">
                            <span class="fix-label">问题类型</span>
                            <div class="ui-filter-group fix-chips"><div>
                                <button type="button" :class="{active: fix.kind==='k1'}" @click="fix.kind='k1'">资料错误</button>
                                <button type="button" :class="{active: fix.kind==='k2'}" @click="fix.kind='k2'">缺少资料</button>
                                <button type="button" :class="{active: fix.kind==='k3'}" @click="fix.kind='k3'">翻译问题</button>
                                <button type="button" :class="{active: fix.kind==='k4'}" @click="fix.kind='k4'">图片问题</button>
                                <button type="button" :class="{active: fix.kind==='k5'}" @click="fix.kind='k5'">链接问题</button>
                                <button type="button" :class="{active: fix.kind==='k6'}" @click="fix.kind='k6'">其他</button>
                            </div></div>
                        </div>

                        <div class="fix-row">
                            <label class="fix-label" for="fixTitle">条目类型</label>
                            <ui-select id="fixTitle" v-model="fix.title" :options="fixTitleOptions" aria-label="条目类型"></ui-select>
                        </div>

                        <div class="fix-row">
                            <label class="fix-label" for="fixSrc">来源链接（可选）</label>
                            <input class="fix-input" id="fixSrc" type="text" v-model.trim="fix.src"
                                placeholder="附上官方公告或出处链接">
                        </div>

                        <div v-if="fix.racingContext" class="fix-row">
                            <label class="fix-label" for="fixEntry">条目</label>
                            <input class="fix-input" id="fixEntry" v-model.trim="fix.entry" maxlength="250">
                        </div>

                        <div v-if="fix.racingContext" class="fix-row">
                            <label class="fix-label" for="fixField">字段／比赛记录</label>
                            <input class="fix-input" id="fixField" v-model.trim="fix.field" maxlength="250">
                        </div>

                        <div class="fix-row contribute-span-2">
                            <label class="fix-label" for="fixBody">修订内容<span class="req">*</span></label>
                            <textarea class="fix-textarea" id="fixBody" v-model.trim="fix.body" maxlength="2000"
                                placeholder="描述哪里不对、正确的应该是什么" required></textarea>
                            <p class="fix-hint">{{ fix.body.length }} / 2000</p>
                        </div>

                        <div v-if="!account.user" class="fix-row contribute-span-2">
                            <label class="fix-label" for="fixContact">联系方式（可选）</label>
                            <input class="fix-input" id="fixContact" type="text" v-model.trim="fix.contact"
                                placeholder="邮箱或其他联络方式">
                        </div>
                    </div>

                    <div class="fix-row fix-agreement">
                        <label class="fix-check">
                            <input type="checkbox" v-model="fix.agree">
                            <span>我已阅读并同意<a class="account-inline-link" :href="routes.legal('terms')" @click.prevent="goLegal('terms')">法律声明</a></span>
                        </label>
                    </div>

                    <div class="contribute-actions">
                        <button v-if="account.user" class="account-primary contribute-submit" type="submit" :disabled="!account.ready || !fix.page || !fix.body || !fix.agree || fixSendState==='sending' || fixSendState==='ok'">
                            {{ fixSendState==='sending' ? '提交中…' : '提交修订' }}
                        </button>
                        <a v-else-if="account.ready && fix.page && fix.body && fix.agree" class="account-primary contribute-submit" :href="fixMailto">打开邮件草稿</a>
                        <button v-else class="account-primary contribute-submit" type="button" disabled>打开邮件草稿</button>
                    </div>
                    <div v-if="fixSendState==='error'" class="fix-feedback error" role="alert">{{ fixError || '未能确认提交成功，内容仍保留在表单中' }}<button v-if="account.user" type="button" class="info-inline-action" @click="submitFix()">重试</button></div>
                    <div v-if="fixDone" class="fix-feedback success" role="status">已收到你的修订，感谢参与共建！<a v-if="account.user" class="account-inline-link" :href="routes.account('submissions')" @click.prevent="openAccountModal('submissions')">查看修订记录</a></div>
                </form>

                <section class="contribute-contact-card">
                    <div class="contribute-contact-row">
                        <span class="contribute-contact-label">联系邮箱</span>
                        <div class="email-chip-list"><a v-for="email in contactEmails" :key="email" class="email-chip" :href="'mailto:'+email">{{ email }}</a></div>
                    </div>
                </section>
            </div>
        `;
