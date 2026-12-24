const { _android } = require('/tmp/pw/node_modules/playwright-core');
const { execSync } = require('child_process');
const fs = require('fs');
const sh = (c) => execSync('adb ' + c, { maxBuffer: 1e8 }).toString().trim();
const PKG = 'com.klikdo.scanner';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  fs.mkdirSync('out', { recursive: true });
  sh('install -r KlikDo.apk');
  const [device] = await _android.devices();
  sh(`shell pm clear ${PKG}`);
  sh(`shell am start -n ${PKG}/.MainActivity`);
  const page = await (await device.webView({ pkg: PKG }, { timeout: 60000 })).page();
  page.setDefaultTimeout(90000);
  page.on('console', (m) => /error|warn/.test(m.type()) && console.log('CONSOLE', m.type(), m.text().slice(0, 400)));
  page.on('pageerror', (e) => console.log('PAGEERR', e.message));
  console.log('UA', await page.evaluate(() => navigator.userAgent));
  await page.evaluate(() => { localStorage.setItem('klikdo_welcome_done_v1', '1'); location.reload(); });
  await wait(6000);
  await page.evaluate(() => {
    window.__wasm = [];
    for (const k of ['instantiate', 'instantiateStreaming']) {
      const f = WebAssembly[k];
      WebAssembly[k] = (...a) => f.apply(WebAssembly, a).then((r) => (window.__wasm.push(k + ' ok'), r), (e) => { window.__wasm.push(k + ' ' + e); throw e; });
    }
  });
  // The sheet lies in a corner: the search without the network only finds sheets around the middle
  for (const [name, x, y, w, h, turn] of [['pojok', 330, 420, 420, 560, 0.12], ['tengah', 800, 1000, 900, 1250, -0.1]]) {
    const ms = await page.evaluate(async ([x, y, w, h, turn]) => {
      const c = document.createElement('canvas'); c.width = 1600; c.height = 2000;
      const g = c.getContext('2d');
      g.fillStyle = '#6b4a32'; g.fillRect(0, 0, 1600, 2000);
      for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${i % 2 ? 255 : 0},${i % 2 ? 220 : 0},${i % 2 ? 180 : 0},.06)`; g.fillRect(0, (i * 7919) % 2000, 1600, 1 + (i % 5)); }
      g.translate(x, y); g.rotate(turn);
      g.fillStyle = '#f4f2ec'; g.fillRect(-w / 2, -h / 2, w, h);
      g.fillStyle = '#222'; g.font = `${w / 22}px sans-serif`;
      for (let i = 0; i < 20; i++) g.fillText('Surat keterangan nomor ' + (1000 + i * 37), -w * 0.4, -h * 0.4 + (i * h) / 25);
      const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      const d = new DataTransfer(); d.items.add(new File([b], 'tes.jpg', { type: 'image/jpeg' }));
      const input = document.querySelector('input[type=file][multiple]');
      window.__t = performance.now();
      input.files = d.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    }, [x, y, w, h, turn]).then(async () => {
      await page.waitForFunction(() => /Hal \d.*(Auto-Crop|Foto Penuh)/.test(document.body.innerText));
      return page.evaluate(() => Math.round(performance.now() - window.__t));
    });
    console.log('RESULT', name, ms, 'ms', await page.evaluate(() => document.body.innerText.match(/Hal \d.*(Auto-Crop|Foto Penuh)/)[0]), await page.evaluate(() => JSON.stringify(window.__wasm)));
    await wait(2500);
    const b = execSync('adb exec-out screencap -p', { maxBuffer: 1e8 }).toString('base64');
    for (let i = 0; i < b.length; i += 8000) console.log(`IMG ${name} ${b.slice(i, i + 8000)}`);
    await page.evaluate(() => { document.querySelector('.kd-edit-screen button').click(); });
    await wait(1500);
  }
  await device.close();
})().catch((e) => { console.error(e); process.exit(1); });
