// A range input that a thumb can work. Phones make you hit the knob itself, and
// a small one; here a touch anywhere in the control's 44 pixels of height takes
// hold. On or near the knob it drags from where it is, elsewhere the knob comes
// to the finger. Mouse and keyboard keep the browser's own behaviour.
const NEAR = 32; // px

/** Draws the filled part of the line. Call after setting `value` from code. */
export function fill(input) {
  input.style.setProperty('--at', (input.value - input.min) / (input.max - input.min));
}

export function slider(input) {
  let from = null; // finger's distance from the knob, or null when not held
  const knob = () => parseFloat(getComputedStyle(input).getPropertyValue('--knob'));
  const move = (e) => {
    const box = input.getBoundingClientRect();
    const size = knob();
    const at = (e.clientX - from - box.left - size / 2) / (box.width - size);
    const was = input.value;
    input.value = Number(input.min) + Math.min(1, Math.max(0, at)) * (input.max - input.min); // the browser rounds to `step`
    if (input.value !== was) input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  // Without this the browser would move the knob too.
  input.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  input.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    const box = input.getBoundingClientRect();
    const size = knob();
    const off = e.clientX - (box.left + size / 2 + parseFloat(input.style.getPropertyValue('--at')) * (box.width - size));
    from = Math.abs(off) < NEAR ? off : 0;
    input.setPointerCapture(e.pointerId);
    input.classList.add('held');
    move(e);
  });
  input.addEventListener('pointermove', (e) => { if (from !== null && e.isPrimary) move(e); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    input.addEventListener(type, (e) => { if (e.isPrimary) { from = null; input.classList.remove('held'); } });
  }
  input.addEventListener('input', () => fill(input));
  fill(input);
}
