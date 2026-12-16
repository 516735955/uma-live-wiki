// Render the first frame from the same model and animation used in the lobby.
// Usage: node pipelines/battle_assets/render-companions.cjs https://host
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const origin = new URL(process.argv[2]).origin;
  const output = path.resolve(__dirname, '../img/battle/companions');
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome',
    args: ['--enable-unsafe-swiftshader', '--disk-cache-size=16777216'] });
  try {
    const page = await browser.newPage({ viewport: { width: 304, height: 304 }, deviceScaleFactor: 1 });
    await page.route('**/__companion_portrait', route => route.fulfill({ contentType: 'text/html',
      body: '<body style="margin:0"><div id="stage" style="width:304px;height:304px"></div></body>' }));
    await page.goto(origin + '/__companion_portrait');
    const models = await page.evaluate(async () => {
      const { BattleStage3D } = await import('/src/web/frontend/battle/stage-3d.js');
      const boot = await (await fetch('/api/battle/bootstrap?shape=compact')).json();
      window.portraitStage = new BattleStage3D(document.getElementById('stage'));
      window.introAnimation = boot.animations.find(url => url.includes('music02')) || boot.animations[0];
      const first = new Map();
      for (const model of boot.models) if (!first.has(model.characterId)) first.set(model.characterId, model);
      return Array.from(first.values());
    });
    await fs.mkdir(output, { recursive: true });
    for (const model of models) {
      if (!/^[a-z0-9_-]+$/i.test(model.characterId)) throw new Error('Invalid character ID');
      const portrait = await page.evaluate(async model => {
        const stage = window.portraitStage;
        await stage.setActors([{ id: model.id, modelUrl: model.assetUrl, animUrl: window.introAnimation, expression: 'normal' }]);
        const actor = stage.actors[0];
        if (!actor || actor.id !== model.id) throw new Error('Could not load ' + model.id);
        actor.mixer.setTime(0.4);
        stage.renderer.render(stage.scene, stage.camera);
        return stage.renderer.domElement.toDataURL('image/webp', 0.90).split(',')[1];
      }, model);
      const file = path.join(output, model.characterId + '.webp');
      await fs.writeFile(file + '.tmp', Buffer.from(portrait, 'base64'));
      await fs.rename(file + '.tmp', file);
    }
    const ids = models.map(model => model.characterId).sort();
    await fs.writeFile(path.resolve(__dirname, '../../src/battle/client/companion-roster.js'),
      'window.umaCompanionRoster = ' + JSON.stringify(ids) + ';\n');
    console.log('Rendered', ids.length, 'full-body frames');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
