/**
 * Drives the real Windows app with the free test scanner of the TWAIN Working Group.
 * Usage: node e2e.mjs <KlikDo.exe test build> <folder with sample files>
 */
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [exe, samples] = process.argv.slice(2);
const data = join(process.env.LOCALAPPDATA, 'KlikDo');
const watched = join(process.env.RUNNER_TEMP, 'scanner-folder');
const shots = join(process.env.RUNNER_TEMP, 'shots');
for (const dir of [data, watched, shots]) mkdirSync(dir, { recursive: true });
writeFileSync(join(data, 'folder.txt'), watched);
writeFileSync(join(watched, 'old-file.jpg'), 'was here before');

// Stands in for the scanning program of a machine maker: a Start menu entry that leaves a file behind
const programs = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Test Scanner');
const opened = join(process.env.RUNNER_TEMP, 'scanner-app-opened.txt');
mkdirSync(programs, { recursive: true });
execFileSync('powershell', ['-NoProfile', '-Command', `
  $shell = New-Object -ComObject WScript.Shell
  foreach ($name in 'ScanSnap Home', 'ScanSnap Home Help') {
    $link = $shell.CreateShortcut("${programs}\\$name.lnk")
    $link.TargetPath = "$env:SystemRoot\\System32\\cmd.exe"
    $link.Arguments = '/c echo opened> "${opened}"'
    $link.Save()
  }`]);

// The app shows its offline screen if the site is not up yet
for (let i = 0; i < 60 && !(await fetch('http://localhost:4173/').then((r) => r.ok, () => false)); i++) {
  await new Promise((r) => setTimeout(r, 500));
}

const app = spawn(exe, [], { env: { ...process.env, KLIKDO_TEST_SITE: 'http://localhost:4173/' }, stdio: 'ignore' });
let page;

const check = (ok, what) => {
  if (!ok) throw new Error(`FAILED: ${what}`);
  console.log(`ok: ${what}`);
};
const shot = async (name) => {
  if (page) await page.screenshot({ path: join(shots, `${name}.jpg`), type: 'jpeg', quality: 60 });
};

async function connect() {
  let seen = 'no debugging port';
  for (let i = 0; i < 60; i++) {
    try {
      const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
      const found = browser.contexts()[0].pages().find((p) => p.url().startsWith('http://localhost:4173'));
      if (found) return found;
      seen = browser.contexts()[0].pages().map((p) => p.url()).join(', ');
      await browser.close();
    } catch {
      // Not open yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`The app window did not open (${seen}, exit code ${app.exitCode})`);
}


async function testDrivers() {
  const canon = page.locator('.kd-driver').filter({ hasText: 'CanoScan LiDE 110' });
  const fujitsu = page.locator('.kd-driver').filter({ hasText: 'fi-7160' });
  const install = { name: 'Pasang Driver' };
  await canon.getByRole('button', install).waitFor({ timeout: 200_000 });
  await fujitsu.getByRole('button', install).waitFor();
  check((await page.locator('.kd-driver').count()) === 2, 'both scanners without a driver are offered one');
  await shot('5-driver');

  await canon.getByRole('button', install).click();
  await canon.waitFor({ state: 'detached', timeout: 300_000 });
  const device = execFileSync('powershell', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_PnPEntity | Where-Object { $_.HardwareID -match 'VID_04A9' } | ForEach-Object { $_.PNPClass + ': ' + $_.Name }",
  ]).toString().trim();
  check(device.startsWith('Image:'), `the driver from Windows Update is installed (${device})`);

  await fujitsu.getByRole('button', install).click();
  await fujitsu.getByText('Ikuti langkah di jendela pemasangan').waitFor({ timeout: 300_000 });
  const running = execFileSync('tasklist', ['/FI', 'IMAGENAME eq PSIPTWAIN*']).toString();
  check(running.includes('PSIPTWAIN'), "the maker's installer is open");
  await shot('6-driver-pembuat');
  execFileSync('taskkill', ['/F', '/T', '/IM', 'PSIPTWAIN*']);
  await fujitsu.getByRole('button', install).waitFor();
  check(true, 'closing the installer early offers the driver again');
}

try {
  page = await connect();
  page.setDefaultTimeout(30_000);
  check((await page.evaluate(() => navigator.userAgent)).includes('KlikDoWindows/'), 'site knows it runs in the app');

  await page.getByRole('button', { name: /tanpa akun/i }).click();
  const skip = page.getByRole('button', { name: /lewati/i }).first();
  await skip.click({ timeout: 8000 }).catch(() => undefined);

  // Scanning from a machine needs the Pro Windows plan
  await page.getByRole('button', { name: /Mesin atau aplikasi scanner/ }).click();
  await page.getByText('Scan dari Mesin ada di paket Pro Windows').waitFor();
  check(true, 'without the plan the app offers Pro Windows');
  await page.evaluate((key) => {
    const until = Date.now() + 86_400_000;
    const license = { isPro: true, plan: 'monthly', expiresAt: until, machineScan: true, windowsExpiresAt: until };
    localStorage.setItem(key, JSON.stringify(license));
    // The test site has no server that could register this computer
    localStorage.setItem('klikdo_scan_computer_v1', String(Date.now()));
  }, 'klikdo_cloud_license_v2');
  await page.reload();
  await page.evaluate(() => {
    window.logins = [];
    window.addEventListener('klikdo-auth-callback', (e) => window.logins.push(e.detail));
  });
  await page.getByRole('button', { name: /Mesin atau aplikasi scanner/ }).click();
  const machine = page.getByRole('radio').filter({ hasText: /TWAIN2|Software Scanner|FreeImage/i }).first();
  await machine.waitFor({ timeout: 60_000 });
  await shot('1-mesin');
  console.log('scanners:', await page.getByRole('radio').allInnerTexts());
  const programButtons = page.getByRole('button', { name: /ScanSnap Home/ });
  check((await programButtons.count()) === 1, 'the scanning program is offered, its help file is not');
  await programButtons.click();
  for (let i = 0; i < 40 && !existsSync(opened); i++) await page.waitForTimeout(250);
  check(existsSync(opened), 'the scanning program opens');
  if (process.env.TEST_DRIVERS === 'true') await testDrivers();
  await machine.click();
  await page.getByRole('button', { name: 'Mulai Scan' }).last().click();
  await page.locator('.cs-paper-canvas').first().waitFor({ timeout: 90_000 });
  check(true, 'scan from the TWAIN machine opens in the editor');
  // The test page has a black border, which auto crop would remove
  const shape = await page.locator('.cs-paper-canvas').first().evaluate((c) => c.height / c.width);
  check(Math.abs(shape - 297 / 210) < 0.01, `the page from the machine is not cropped (${shape.toFixed(3)}, A4)`);
  await page.waitForTimeout(1500);
  await shot('2-hasil');

  for (const name of readdirSync(samples)) copyFileSync(join(samples, name), join(watched, name));
  const bar = page.locator('.kd-scan-waiting');
  await bar.waitFor({ timeout: 60_000 });
  const barText = await bar.innerText();
  await shot('3-folder');
  check(barText.startsWith('5 halaman'), `five new pages wait while a document is open (${barText.split('\n')[0]})`);
  await bar.getByRole('button', { name: 'Buka' }).click();
  await bar.waitFor({ state: 'detached' });
  await page.locator('.cs-paper-canvas').first().waitFor();
  await page.waitForTimeout(6000);
  await shot('4-folder-terbuka');

  const link = 'com.klikdo.scanner://auth-callback?code=test';
  const second = spawn(exe, [link], { stdio: 'ignore' });
  const code = await new Promise((r) => second.on('exit', r));
  check(code === 0, 'second copy ends');
  await page.waitForFunction((l) => window.logins.includes(l), link);
  check(true, 'login link reaches the open window');

  const before = page.url();
  await page.evaluate(() => window.location.assign('https://example.com/'));
  await page.waitForTimeout(2000);
  check(page.url() === before, 'other sites never open in the app window');
} catch (e) {
  await shot('gagal').catch(() => undefined);
  console.error(e);
  process.exitCode = 1;
} finally {
  const log = join(data, 'log.txt');
  if (existsSync(log)) console.log(`--- app log\n${readFileSync(log, 'utf8')}`);
  app.kill();
  // Artifacts are not reachable for everyone, so the pictures also go into the log
  if (process.env.PRINT_SHOTS === 'true') {
    for (const f of readdirSync(shots)) {
      console.log(`SHOT ${f} ${readFileSync(join(shots, f)).toString('base64')}`);
    }
  }
  process.exit();
}
