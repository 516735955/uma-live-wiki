'use strict';

const { menuFor, ready, validMeal, supportsRules } = require('../web/frontend/club/diner-rules.js');

const only = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => keys.includes(key));
const line = (value, length) => value === undefined ||
  (typeof value === 'string' && value.length <= length && !/[\r\n]/.test(value));
const tray = data => only(data.meal,['guest','main','side','order','garnish','title']) &&
  validMeal(data.meal) && line(data.meal.title,20);

function checkDiner(mode, publicData, secret, reply) {
  const requireValid = (ok, message = '这张菜单有误，请重新选一张') => {
    if (!ok) throw Object.assign(new Error(message), {status:400});
  };
  requireValid(publicData && supportsRules(publicData.version));
  if (mode === 'friend') {
    const menu = menuFor(publicData.level);
    requireValid(menu && only(publicData,['version','level','note','title']) &&
      line(publicData.title,16) && line(publicData.note,50));
    // Validate forced beats too. Scores are derived from this exact replay on both clients.
    const ticket = value => only(value,['log']) && ready(menu,value.log);
    requireValid(ticket(secret),'请选一张完整的小票');
    if (reply !== undefined) requireValid(ticket(reply),'请按这张菜单做完再交卷');
    return;
  }
  requireValid(mode === 'kitchen' && only(publicData,['version','meal']) && tray(publicData) &&
    (secret === undefined || only(secret,[])));
  if (reply !== undefined) {
    requireValid(only(reply,['meal']) && tray(reply) && reply.meal.guest === publicData.meal.guest &&
      reply.meal.main === publicData.meal.main,'请保留原来的客人和主食');
  }
}

module.exports = { checkDiner };
