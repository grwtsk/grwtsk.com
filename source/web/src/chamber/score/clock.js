export function createTime(chamber) {
  const session = {};
  // Play arms the microphone. Only a supported prediction runs the score.
  session.armed = false;
  session.running = false;
  session.muted = false;
  session.leg = null;
  session.period = 180;
  session.frame = 0;
  session.strikes = [];
  session.toneCache = new Map();
  session.queue = [];
  session.timer = 0;
  const ease = (t) => t * t * (3 - 2 * t);
  const blend = (x, y, t) => x + (y - x) * t;
  const clock = () => (chamber.synth.audio ? chamber.synth.audio.currentTime : performance.now() / 1000);
  const motion = {
    turn: 0,
    tilt: 0,
    pulse: 0,
    lift: 0,
  };
  return Object.assign(session, {
    blend,
    ease,
    motion,
    clock,
  });
}
