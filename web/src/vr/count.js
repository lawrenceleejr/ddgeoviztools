// Visits are counted with Cloudflare Web Analytics, on the live site only. Nothing here needs it.
const LIVE = location.hostname === 'maia.muoncollider.us';

/** This page, embedded views included. The token is public: it says whose site this is. */
export function countVisit() {
  if (!LIVE) return;
  const s = document.createElement('script');
  s.type = 'module';
  s.dataset.cfBeacon = '{"token": "f71a27eb971e4231be7c13a4ed7f073a"}';
  s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  document.body.append(s);
}

/** Another person at a kiosk. To load the page again would end the session in the headset, and a
 *  browser starts another only when someone presses the button. So a page without anything on it
 *  is loaded instead, out of sight, and taken away when it has been counted. */
export function countVisitor(base) {
  if (!LIVE) return;
  const f = document.createElement('iframe');
  f.src = `${base}vr/kiosk-visitor.html`;
  f.referrerPolicy = 'no-referrer'; // someone new, who did not come from this page
  f.ariaHidden = 'true';
  f.tabIndex = -1;
  f.style.cssText = 'position: fixed; width: 1px; height: 1px; border: 0; opacity: 0; pointer-events: none;';
  document.body.append(f);
  setTimeout(() => f.remove(), 20000);
}
