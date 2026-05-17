import { chromium } from 'playwright';
try {
  const browser = await chromium.connectOverCDP('http://172.31.64.1:9334');
  console.log('Connected:', !!browser);
  if (browser) {
    browser.disconnect();
    console.log('Disconnected OK');
  }
} catch(e) {
  console.log('Error:', e.message);
  console.log('Type:', e.constructor.name);
}
