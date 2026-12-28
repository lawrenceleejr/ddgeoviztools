// A knock you can feel when a collision happens: the phone's own motor, or the
// controllers' in a headset. iPhones give web pages no way to do this.
export const canKnock = 'vibrate' in navigator && matchMedia('(pointer: coarse)').matches;

export function knock(session) {
  if (session) {
    for (const { gamepad } of session.inputSources) gamepad?.hapticActuators?.[0]?.pulse?.(0.7, 70)?.catch?.(() => {});
    return;
  }
  // Before a first touch a browser would refuse, and say so in the console.
  if (canKnock && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate([28, 50, 12]);
}
