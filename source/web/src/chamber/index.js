import { createWindowProfile } from './score/bezier.js';
import { createCrests } from './score/crests.js';
import { createResolutionStudy } from './score/resolution.js';
import { createScore } from './score/closed-points.js';
import { createOutcomes } from './memory/outcomes.js';
import { createRehearsal } from './memory/rehearsal.js';
import { createJourneys } from './memory/journeys.js';
import { createDuets } from './memory/duets.js';
import { createEvolution } from './memory/evolution.js';
import { createCouncil } from './memory/council.js';
import { createForesight } from './memory/foresight.js';
import { createArchive } from './memory/archive.js';
import { createBeats } from './audio/interference.js';
import { createRecurring } from './memory/recurring.js';
import { createAnticipation } from './memory/anticipation.js';
import { createHorizon } from './memory/horizon.js';
import { createAdaptation } from './memory/adaptation.js';
import { createSkin } from './geometry/elastic-surface.js';
import { createFrameBody } from './geometry/elastic-rings.js';
import { createExchange } from './geometry/exchange.js';
import { createAcoustics } from './audio/chamber.js';
import { createSpatial } from './audio/spatial.js';
import { createMicrophone } from './audio/microphone.js';
import { createZeroEqualizer } from './memory/zero-equalizer.js';
import { createSynth } from './audio/voices.js';
import { createInterplay } from './audio/interplay.js';
import { createCounterpoint } from './audio/zero-locus.js';
import { createEchoes } from './memory/motifs.js';
import { createTime } from './score/clock.js';
import { createPartials } from './score/partials.js';
import { createTransport } from './score/transport.js';
import { createPressure } from './geometry/pressure.js';
import { createCutaway } from './geometry/cutaway.js';
import { createTemporal } from './score/time-shift.js';
import { createReturns } from './geometry/returns.js';
import { createInk } from './geometry/projection.js';
import { createView } from './geometry/draw.js';
import { createInputs } from './inputs.js';
import { createControls } from './controls.js';

// A session owns the cyclic paths between the clock, geometry and audio.
// Factories keep their own histories. No frame or listener outlives the host.
export function createChamber({ field, banks, points, dayTicks, onFrame }) {
  const controller = new AbortController();
  const chamber = {
    field,
    ...banks,
    // New user slots may grow Wasm memory and invalidate an old typed view.
    get ordinates() {
      return banks.affine.ordinates();
    },
    points,
    dayTicks,
    onFrame,
    lifetime: controller.signal,
  };
  chamber.inputs = createInputs(chamber.affine);
  chamber.windowProfile = createWindowProfile(chamber);
  chamber.crests = createCrests(chamber);
  chamber.resolutionStudy = createResolutionStudy(chamber);
  chamber.score = createScore(chamber);
  chamber.outcomes = createOutcomes(chamber);
  chamber.rehearsal = createRehearsal(chamber);
  chamber.journeys = createJourneys(chamber);
  chamber.duets = createDuets(chamber);
  chamber.evolution = createEvolution(chamber);
  chamber.council = createCouncil(chamber);
  chamber.foresight = createForesight(chamber);
  chamber.archive = createArchive(chamber);
  chamber.beats = createBeats(chamber);
  chamber.recurring = createRecurring(chamber);
  chamber.anticipation = createAnticipation(chamber);
  chamber.horizon = createHorizon(chamber);
  chamber.adaptation = createAdaptation(chamber);
  chamber.skin = createSkin(chamber);
  chamber.frameBody = createFrameBody(chamber);
  chamber.exchange = createExchange(chamber);
  chamber.acoustics = createAcoustics(chamber);
  chamber.spatial = createSpatial(chamber);
  chamber.synth = createSynth(chamber);
  chamber.microphone = createMicrophone(chamber);
  chamber.equalizer = createZeroEqualizer(chamber);
  chamber.interplay = createInterplay(chamber);
  chamber.counterpoint = createCounterpoint(chamber);
  chamber.echoes = createEchoes(chamber);
  chamber.time = createTime(chamber);
  chamber.partials = createPartials(chamber);
  chamber.transport = createTransport(chamber);
  chamber.pressure = createPressure(chamber);
  chamber.cutaway = createCutaway(chamber);
  chamber.temporal = createTemporal(chamber);
  chamber.returns = createReturns(chamber);
  chamber.ink = createInk(chamber);
  chamber.view = createView(chamber);
  chamber.controls = createControls(chamber);
  const { seek, command, destroy } = chamber.controls;
  return {
    seek,
    command,
    reserveInputs: chamber.inputs.reserveInputs,
    setInput: chamber.inputs.setInput,
    get ambient() {
      const room = chamber.equalizer.ambient;
      return room && { ...room, bands: room.bands.slice() };
    },
    snapshot() {
      return {
        ...chamber.inputs.snapshot(),
        cursor: chamber.crests.cursor,
        automatic: chamber.score.automatic,
        shape: { ...chamber.windowProfile.shape },
        elliptic: chamber.windowProfile.elliptic,
      };
    },
    restoreInputState(state) {
      const profile = chamber.windowProfile;
      if (
        !Number.isFinite(state.cursor) ||
        state.cursor < 2 ||
        state.cursor > chamber.score.xmax ||
        (state.elliptic && state.shape?.high > 330) ||
        !(state.shape?.high > state.shape?.low)
      )
        throw new RangeError('Invalid stage window');
      chamber.inputs.restore(state);
      if (chamber.time.leg) chamber.transport.pause(true);
      chamber.crests.cursor = state.cursor;
      chamber.crests.stepped = false;
      chamber.score.automatic = state.automatic;
      profile.bindBank(state.elliptic);
      profile.shape = { ...state.shape };
      profile.start = profile.clamp(
        state.cursor - 0.28 * profile.span,
        2,
        chamber.score.limit - profile.span,
      );
      chamber.score.lastWave = '';
      // Restore the inspected window even if captured partway through a gap.
      chamber.view.refresh(true);
    },
    dispose() {
      controller.abort();
      destroy();
    },
  };
}
