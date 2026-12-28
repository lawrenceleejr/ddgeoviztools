// A knock you can feel when a collision happens: the phone's own motor, or the
// controllers' in a headset.
//
// iPhones give web pages no vibration, but their switch control ticks when it
// is flipped, also from a script that answers a touch. A hidden one stands in.
const flips = 'switch' in HTMLInputElement.prototype;
const phone = matchMedia('(pointer: coarse)').matches;

export const canKnock = phone && ('vibrate' in navigator || flips);

let label = null;

export function knock(session) {
  if (session) {
    for (const { gamepad } of session.inputSources) gamepad?.hapticActuators?.[0]?.pulse?.(0.7, 70)?.catch?.(() => {});
    return;
  }
  // Before a first touch a browser would refuse, and say so in the console.
  if (!canKnock || navigator.userActivation?.hasBeenActive === false) return;
  if ('vibrate' in navigator) { navigator.vibrate([28, 50, 12]); return; }
  if (!label) {
    label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText = 'position:fixed;left:-99px;opacity:0;pointer-events:none';
    const input = Object.assign(document.createElement('input'), { type: 'checkbox', tabIndex: -1 });
    input.setAttribute('switch', '');
    label.append(input);
    document.body.append(label);
  }
  label.click();
}
