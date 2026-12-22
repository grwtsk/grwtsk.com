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
import { createControls } from './controls.js';

// A session owns the cyclic paths between the clock, geometry and audio.
// Factories keep their own histories. No frame or listener outlives the host.
export function createChamber({ field, banks, onFrame, onError }) {
  const controller = new AbortController();
  const chamber = {
    field,
    ...banks,
    // Read the current view after any WebAssembly memory growth.
    get ordinates() {
      return banks.affine.ordinates();
    },
    onFrame,
    onError,
    lifetime: controller.signal,
  };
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
  return {
    toggle: chamber.transport.toggle,
    snapshot() {
      return {
        ...chamber.affine.snapshot(),
        cursor: chamber.crests.cursor,
        shape: { ...chamber.windowProfile.shape },
      };
    },
    dispose() {
      controller.abort();
      chamber.controls.destroy();
    },
  };
}
