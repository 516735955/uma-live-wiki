export const bindings = ["contactEmails"];
export const template = `
                <article class="entity-section information-document">
                <div class="legal-section">
                    <div class="legal-sec-head"><span class="legal-sec-no">一、</span><span class="legal-sec-title">浏览与账户</span></div>
                    <p class="legal-text">浏览公开资料无需注册或登录。启用账号功能时，您可以使用邮箱验证码或密码登录。本站保存邮箱、自定义头像、本命马娘以及您主动保存的收藏、订阅、提醒已读状态与修订记录，用于跨设备同步和反馈处理。登录验证码由 Resend 代为发送。</p>
                    <p class="legal-text">个人日历按订阅内容生成。持有专属地址的人或日历应用可以读取相关日程。您可以在订阅中心撤销地址，已经导入其他应用的日程需在该应用中删除。</p>
                </div>

                <div class="legal-section">
                    <div class="legal-sec-head"><span class="legal-sec-no">二、</span><span class="legal-sec-title">自动产生的访问记录</span></div>
                    <p class="legal-text">托管服务器为提供页面和排查故障，可能记录请求时间、访问 IP、浏览器标识、请求路径和响应状态等访问日志。维护者仅在排障、防滥用或处理安全问题时查看相关记录；日志保存方式和期限取决于实际托管环境。</p>
                    <p class="legal-text">本站目前未接入广告或站内行为分析服务。部分图片、视频缩略图及您主动打开的媒体播放器可能由外部服务提供；浏览器向这些服务请求资源时，相关服务可能按其自身政策处理访问数据。</p>
                </div>

                <div class="legal-section">
                    <div class="legal-sec-head"><span class="legal-sec-no">三、</span><span class="legal-sec-title">Cookie 与本地存储</span></div>
                    <p class="legal-text">登录后，本站使用会话 Cookie 保持登录。播放队列、音量及界面主题偏好保存在浏览器本地。</p>
                    <p class="legal-text">清除浏览器站点数据会清除本地播放偏好，并退出当前浏览器的登录。</p>
                </div>

                <div class="legal-section">
                    <div class="legal-sec-head"><span class="legal-sec-no">四、</span><span class="legal-sec-title">用户主动提交的内容</span></div>
                    <p class="legal-text">登录后提交的订正、补充说明与处理状态保存在本站，供您和维护者查看。游客可以在自己的邮件客户端打开表单草稿，核对内容后自行发送。邮件副本的保留取决于维护者使用的邮箱及处理需要。订正内容由维护者核实后决定是否采用。</p>
                    <p class="legal-text">请勿在表单或邮件中提交他人的非公开个人信息。若希望查询、更正或删除您提交的内容，请通过下方邮箱说明提交时间与相关内容。</p>
                </div>

                <div class="legal-section">
                    <div class="legal-sec-head"><span class="legal-sec-no">五、</span><span class="legal-sec-title">资料来源与外部链接</span></div>
                    <p class="legal-text">站点的资料更新任务会从公开来源整理活动、角色与音乐信息。该后台采集不以访问者身份向来源站点发送请求。若您点击外部来源链接、播放外部媒体，或浏览页面中直接来自第三方的资源，则由您的浏览器连接相应服务。</p>
                </div>

                <div class="legal-section">
                    <div class="legal-sec-head"><span class="legal-sec-no">六、</span><span class="legal-sec-title">未成年人</span></div>
                    <p class="legal-text">本站面向一般受众。请勿提交未成年人的个人信息；未成年人提交资料前，请先取得监护人同意。</p>
                </div>

                <div class="legal-section">
                    <div class="legal-sec-head"><span class="legal-sec-no">七、</span><span class="legal-sec-title">访问、更正与删除请求</span></div>
                    <p class="legal-text">若希望查询、更正或删除您的账号记录及提交内容，请通过下方邮箱联系维护者。备份副本将随备份轮换自动清理；第三方服务保存的数据适用其各自的保存方式。</p>
                </div>

                <div class="legal-section">
                    <div class="legal-sec-head"><span class="legal-sec-no">八、</span><span class="legal-sec-title">版权方与资料来源方的删改请求</span></div>
                    <p class="legal-text">若您是权利方、资料来源方或当事人，认为某条目涉及权利问题，请提供页面链接和说明并通过下方邮箱联系我们。维护者会优先核实并处理。相关内容使用说明见「使用条款」。</p>
                </div>

                <div class="legal-section">
                    <div class="legal-sec-head"><span class="legal-sec-no">九、</span><span class="legal-sec-title">联系方式</span></div>
                    <p class="legal-text">联系邮箱：<span class="email-inline-list"><a v-for="email in contactEmails" :key="email" class="email-chip" :href="'mailto:'+email">{{ email }}</a></span>。资料订正也可直接使用页脚的「参与共建」入口。</p>
                    <p class="legal-text">本政策可能随站点功能与实际服务变化而更新；变更会在本页注明日期。</p>
                </div>

                <p class="legal-updated">最后更新：2026-11-21</p>
                </article>
        `;
