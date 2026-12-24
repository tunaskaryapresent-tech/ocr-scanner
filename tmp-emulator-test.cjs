const { _android } = require('/tmp/pw/node_modules/playwright-core');
const { execSync } = require('child_process');
const fs = require('fs');
const sh = (c) => execSync('adb ' + c, { maxBuffer: 1e8 }).toString().trim();
const PKG = 'com.klikdo.scanner';
const shot = (n) => fs.writeFileSync(`out/${n}.png`, execSync('adb exec-out screencap -p', { maxBuffer: 1e8 }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  sh('install -r KlikDo.apk');
  const [device] = await _android.devices();
  const start = async (grant) => {
    sh(`shell pm clear ${PKG}`);
    if (grant) for (const p of ['CAMERA', 'POST_NOTIFICATIONS']) sh(`shell pm grant ${PKG} android.permission.${p}`);
    sh(`shell am start -n ${PKG}/.MainActivity`);
    const page = await (await device.webView({ pkg: PKG }, { timeout: 60000 })).page();
    page.setDefaultTimeout(30000);
    return page;
  };
  let page = await start(true);
  console.log('UA', await page.evaluate(() => navigator.userAgent));
  await page.evaluate(() => {
    localStorage.setItem('klikdo_welcome_done_v1', '1');
    location.reload();
  });
  await wait(5000);
  await page.evaluate(() => {
    window.__log = [];
    const C = window.ImageCapture;
    const take = C.prototype.takePhoto;
    C.prototype.takePhoto = async function (s) {
      const t = performance.now();
      try {
        const b = await take.call(this, s);
        const i = await createImageBitmap(b);
        window.__log.push({ asked: s, got: [i.width, i.height], kb: Math.round(b.size / 1024), ms: Math.round(performance.now() - t) });
        return b;
      } catch (e) {
        window.__log.push({ asked: s, error: String(e) });
        throw e;
      }
    };
    window.__screens = [];
    const f = () => {
      const q = (x) => !!document.querySelector(x);
      const s = q('.kd-scan-progress') ? 'proses' : q('.kd-camera-screen') ? 'kamera' : q('.kd-crop-overlay') ? 'crop' : q('.kd-edit-screen') ? 'editor' : 'dashboard';
      if (window.__screens.at(-1) !== s) window.__screens.push(s);
      requestAnimationFrame(f);
    };
    f();
  });
  const tapScan = () => page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent && /scan/i.test(b.textContent))[0].click());
  await tapScan();
  await page.waitForSelector('.kd-shutter-btn:not([disabled])');
  await wait(3000);
  console.log('camera', await page.evaluate(() => {
    const v = document.querySelector('video');
    const t = v.srcObject.getVideoTracks()[0];
    return JSON.stringify({ video: [v.videoWidth, v.videoHeight], set: t.getSettings(), torch: t.getCapabilities().torch, button: !!document.querySelector('[aria-label=Lampu]') });
  }));
  shot('1-kamera');
  await page.evaluate(() => document.querySelector('.kd-shutter-btn').click());
  await page.waitForSelector('.kd-crop-overlay', { timeout: 60000 });
  await wait(1500);
  shot('2-crop');
  console.log('single', await page.evaluate(() => JSON.stringify([window.__screens, window.__log])));
  await page.evaluate(() => document.querySelector('.kd-crop-foot-btn.primary').click());
  await wait(4000);
  shot('3-editor');
  // several pages, with a trip to the background in between
  await page.evaluate(() => document.querySelector('[title="Tambah halaman dari kamera"]').click());
  await page.waitForSelector('.kd-shutter-btn:not([disabled])');
  await wait(2500);
  const snap = async (n) => {
    await page.evaluate(() => document.querySelector('.kd-shutter-btn').click());
    await page.waitForFunction((x) => document.querySelector('.kd-batch-badge')?.textContent === String(x), n);
  };
  await snap(1);
  await snap(2);
  sh('shell input keyevent KEYCODE_HOME');
  await wait(4000);
  sh(`shell am start -n ${PKG}/.MainActivity`);
  await wait(4000);
  const alive = () => page.evaluate(async () => {
    const v = document.querySelector('video');
    const t0 = v.currentTime;
    await new Promise((r) => setTimeout(r, 1000));
    return [v.srcObject.getVideoTracks()[0].readyState, v.currentTime > t0];
  });
  console.log('after background', JSON.stringify(await alive()));
  shot('4-batch');
  await snap(3);
  await page.evaluate(() => document.querySelector('.kd-batch-done-btn').click());
  await page.waitForSelector('.kd-film-item:nth-child(4)', { timeout: 90000 });
  await wait(1500);
  shot('5-batch-editor');
  console.log('batch', await page.evaluate(() => JSON.stringify([window.__screens, window.__log])));
  // permission: ask through Android's own dialog
  page = await start(false);
  await wait(3000);
  shot('6-izin');
  console.log('focus', sh('shell dumpsys window').split('\n').filter((l) => /mCurrentFocus/.test(l)).join(''));
  fs.writeFileSync('out/logcat.txt', sh('logcat -d'));
  for (const n of ['1-kamera', '2-crop', '3-editor', '4-batch', '6-izin']) {
    const b = fs.readFileSync(`out/${n}.png`).toString('base64');
    for (let i = 0; i < b.length; i += 8000) console.log(`IMG ${n} ${b.slice(i, i + 8000)}`);
  }
  await device.close();
})().catch((e) => {
  console.error(e);
  try { shot('gagal'); fs.writeFileSync('out/logcat.txt', sh('logcat -d')); } catch {}
  process.exit(1);
});
