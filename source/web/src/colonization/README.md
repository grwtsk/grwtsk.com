# Space colonization in three dimensions

The build [generates six million approximate zeta-zero ordinates](#generating-the-ordinates)
from prime terms.
Each ordinate selects a set of primes by phase. A pair of distinct zeros choosing
the same prime counts as one **collision** at that prime. These
collisions determine the directions of growth and how strongly each
target attracts a branch. The [collision Laplacian](#spatial-distribution-from-the-collision-laplacian)
then maps each terminal history into three dimensions.

The [zero phases](#how-the-zeros-drive-the-vortex) place the 58 branch
starts relative to the [all-prime marks](#angular-distribution-of-the-roots)
and set the buds' [initial angular momentum](#initial-angular-momentum).
Gravity draws the buds together. Their drag sets the surrounding fluid
in motion. [Local rotation](#vortex-time-and-spherical-motion)
carries the 58 red prime markers over a translucent red [sphere](#from-the-shadow-to-the-tree) representing $(0)$.
Orbiting reveals the depth of the tree on both sides of its surface.

Grey cubic Bézier curves connect neighboring nodes within a tree.
[Red curves](#connections-between-trees) join different trees where
they capture the two directions of a shared collision.
[Volumetric buds](#light-through-a-bud) mark terminal nodes. Their
volumes reflect the weights of the prime targets that drove each
final step. Each fork adds the raw RGB counts of its children.
The luminance of the mixture sets the grey base. Buds touching the
blue focal sphere's projected circle illuminate the surrounding tree. The phases of shared
zeros determine where the light intensifies or fades. Both renderers
compute lighting in RGB. At display time they use red for the
shared-zero connections and grey for local branches and buds.
The drawing stays sharp at every depth and runs silently.

Each target votes for the nearest node descended from its source
prime, including that prime's root. The targets themselves remain
invisible. Each bud's mass [pulls the other buds](#gravity-from-the-buds).
The buds exchange momentum with the fluid and with each other on
contact. Branches follow the moving tips without pulling them back.
The phases and spacings of the [zeros shared at its tip](#a-local-response-for-each-bud)
control how its mass contributes to curvature over time. The combined
field steers the fluid, bends light and changes its brightness.

The drawing has no visible labels or controls. Its background matches
the [logo](../../../generator/assets/mark.webp) in light mode
(`#ffffff`) and dark mode (`#1e1e1e`).

## Explore the model

From the repository root, after [setup](../../README.md#first-time-setup),
run `npm --prefix source/web run dev` and open the address Vite prints.
For a portable copy, run `npm --prefix source/web run export:colonization`
and open `source/web/.colonization/Space-Colonization.html` directly in
a browser. The file embeds the renderer, growth inputs, light and
curvature tables, styles, logo and dependency licenses.

The canvas takes keyboard focus as the page opens and keeps it when
you click the footer. The keys work without a preliminary click or
a visible focus outline. Leaving the window clears held keys. Returning
to the page restores canvas focus.

| Action | Pointer | Keyboard |
| --- | --- | --- |
| Orbit | Drag with a mouse, one finger or pen, then release to coast | Use the arrows |
| Zoom manually | Scroll with two fingers or pinch on a trackpad, or use the mouse wheel | Press 0 to resume automatic zoom |
| Turn at constant speed | Slide two fingers in the desired direction and hold | Hold an arrow key |
| Reverse the turn | Hold a third finger down while steering with two | Hold Shift with the arrows |
| Pause or resume | Tap with four fingers | Press Space |
| Illuminate a bud | Drag a bud to the center of the drawing | Orbit a bud to the center with the arrows |
| Teach a pattern | Press on a bud or drag over successive buds | Press arrows in sequence to select buds near the corresponding edges of the circle |
| Replay from the roots | Double-click the drawing | R |

The [camera](camera.js) orbits the center of mass of the revealed buds.
After each simulation step, [automatic framing](framing.js) weights each
moving tip by its volume, including partially grown tips. The distance
to the farthest bud sets the radius of a sphere around this center,
with a minimum radius of 0.5. The camera fits the sphere to 84% of the
shorter canvas dimension, leaving room for silhouettes and light bending.
It pulls back immediately when a bud moves farther away, even after it
escapes the disk. It eases closer as the cloud contracts. Pausing freezes
the automatic fit.

The first scroll or pinch switches to manual zoom at the current fit.
There are no preset zoom stops. The camera keeps following the center of
mass as the cloud expands or contracts, even if some buds leave the view.
Manual zoom also works while paused. Press **0** to fit the current cloud
immediately and resume automatic zoom. Framing preserves every trajectory,
bud diameter and line width.

The main view opens 74% of the way through the recorded
generations. The remaining growth takes 12 seconds of animation time.
Gravity and the fluid keep evolving after growth ends. Replay rewinds the growth for 1.5 seconds, then shows the whole
trace over 12 seconds. The fluid continues forward through the rewind.
A link to an individual bud opens the mature tree facing that tip.
Its silhouette stays in front of overlapping resting buds.

Press the primary mouse button or use one finger or a pen to pause
growth and the fluid. Drag to orbit the frozen scene.
Adding a second finger resumes the simulation. Slide both fingers in
the direction you want to look, then hold them there to turn. Add a
third finger to reverse direction. Return to one finger to pause and
orbit. Releasing the last pointer resumes motion from the new view
unless you paused with four fingers or Space.

The [camera](#manual-orbit) turns at a constant speed while you hold
an arrow key or steer with two fingers. Releasing the arrows stops the
turn. A pointer flick can coast. Taps, held keys and camera movement
leave the initial spin and subsequent forces unchanged.
Both axes allow full turns through either pole.

Tap with four fingers or press Space to stop the camera and freeze
the simulation clock. You can still orbit the paused scene. Lift all
fingers, then tap with four fingers again or press Space to resume.
The buds and fluid retain their velocities through the pause.
With reduced motion enabled the drawing opens
fully grown, the fluid stays at rest and manual movement stops on release.
The resting buds still bend the view as you orbit.

### Contact circle

The [blue contact circle](circular-contact.js) stays at the center of the
drawing above the fixed footer. Its radius $R$ in CSS pixels comes from
the projected silhouette of the [inner sphere](#projected-radius).
Its physical radius equals the zero sphere's radius divided by the square root of two.
Resizing the viewport changes the circle. Turning the camera
leaves it fixed. Both renderers use the same circle for lighting and prediction.

The [renderer](render.js) tests each bud's apparent disc after light
deflection and projection. A bud of projected radius $r_b$ touches the
circle whenever the distance $d_b$ between their centers satisfies
$d_b\le R+r_b$. While a bud touches the circle it sends light
along the path toward its root and across its red connections. Motion,
resize and replay update each contact from the current geometry.

### Offline pitch experiment

The following synthesis, gain and interference calculations document
the separate [piano tests](../../test/colonization-piano.test.mjs).
The website and portable export omit the synthesizer and pitch table.

Each bud sounds one combination of pure sine tones. The [synthesizer](piano.js)
uses the source primes that voted for the terminal step. A partner
prime affects the weight of its source's vote without adding a second
pitch.

The [projection](zero-piano.js) assigns each ordinate $\gamma$ to every
prime it selected for the drawing. Round $17\gamma$ to the nearest
semitone relative to A0 and wrap around the 88-key scale. The phase
sums retain the original rank $r$ and key index $k$.

$$
r(\gamma)=\operatorname{round}(12\log_2(17\gamma/27.5))\bmod 88,
\qquad k=21+r.
$$

The synthesizer spaces the 88 ranks evenly on a logarithmic frequency
scale across three octaves. Ranks 0, 29, 58 and 87 sound at 27.5, 55,
110 and 220 Hz. The new frequencies preserve the membership and complex
coefficients of each rank.

$$
f_k=27.5\,2^{3r/87}\ \mathrm{Hz},\qquad r=k-21.
$$

The [phase rule](#the-phase-rule) uses $\gamma\log p$ to decide which
primes receive each ordinate. For sound, the ordinate carries the same
phase $e^{i\gamma}$ as the [vortex](#how-the-zeros-drive-the-vortex).
Let $S_{p,k}$ contain the ordinates that select prime $p$ and map to key
$k$. Lower zeros receive more weight so they remain audible among the
more numerous high zeros.

$$
E_{p,k}=\sum_{\gamma\in S_{p,k}}\frac{1}{1/4+\gamma^2},
\qquad
Z_{p,k}=\sum_{\gamma\in S_{p,k}}\frac{e^{i\gamma}}{1/4+\gamma^2}.
$$

The build sums in double precision and stores three 32-bit floats per
prime and key, $E_{p,k}$, $\Re Z_{p,k}$ and $\Im Z_{p,k}$. The browser
divides each by the prime's total weight $M_p=\sum_{j=21}^{108}E_{p,j}$.
This keeps cancellations within a key audible as a drop in amplitude.

Let $w_{b,p}$ be the total vote weight from source $p$ at bud $b$.
The bud's complex coefficient for key $k$ is

$$
G_{b,k}=0.8\,\frac{\sum_p w_{b,p}\,Z_{p,k}/M_p}{\sum_p w_{b,p}}.
$$

#### Distance and volume

Each frame measures $d_b$ from the projected center of bud $b$ to the
center of the circle in CSS pixels. For circle radius $R$ and set of
held buds $B$, the distance weight and envelope target are

$$
w_b=2^{-2(d_b/R)^2},
\qquad
a_b^*=\frac{w_b}{\max\left(1,\sqrt{\sum_{i\in B}w_i^2}\right)}.
$$

For a single bud, the target is 1 at the center and 1/4 when its center
reaches the rim. The gain keeps falling while the bud's edge still
overlaps the circle. With several buds, the common divisor keeps
the sum of squared targets at or below 1 while preserving their ratios.
The envelope $a_b(t)$ ramps linearly from its current value to each new
target over 12 ms. The [spatial gain](#offline-spatial-audio) applies separately.
A contact remains in $B$ until release, even at maximum attenuation.

#### Interference between buds

Each key has a shared pair of sine and cosine oscillators at the same
frequency. Both start at $t_k$ and stay synchronized as buds enter and
leave. Let $\theta_k(t)=2\pi f_k(t-t_k)$. Each bud has its own
[delay and pressure gain](#offline-spatial-audio), $D_b$ and $g_b$. With
$\theta_{b,k}=\theta_k(t-D_b)$ the signal before directional filtering is

$$
x_b(t)=a_b(t)g_b\sum_{k=21}^{108}\left[
  \Re(G_{b,k})\sin\theta_{b,k} + \Im(G_{b,k})\cos\theta_{b,k}
\right].
$$

A zero at height $\gamma$ thus contributes a weighted
$\sin(\theta_{b,k}+\gamma)$. At a shared pitch, equal arriving phases reinforce
each other. Opposite phases of equal strength cancel. Intermediate
phase differences give partial interference. Two buds with the same
source spectrum keep the same initial phases regardless of entry order.
Different travel times can shift their relative phase at the listener.

The six million ordinates produce 58 prime spectra covering 88 frequencies.
A full spectrum uses 176 shared oscillators. Each distinct source
prime in use has a mix bus with 176 signed sine and cosine gains.
All buds with that single source tap the same bus. A bud with votes
from several source primes receives its own weighted mix. Each bud
has its own gate, delay, pressure gain, volume envelope and spatial
position.

Each departing bud fades to zero in 12 ms and releases its connections.
The bus stays connected through its last bud's release. The last
user of a pitch stops both oscillators. A stationary contact has
no time limit.

### Predict the next prime

The [predictor](predictor.js) uses the [recall field](recall.js)
to highlight a bud touching the circle. The prediction affects draw priority only.

The [gesture reader](gestures.js) takes observations from the latest
displayed positions. A primary press or drag selects the frontmost
bud under the pointer. Remaining over that bud adds no further
observations. Each new arrow press selects the closest visible bud
to the corresponding point on the circle in that half of the canvas.
Shift reverses this direction. Hover, key repeat, untrusted events and
inspection while paused with Space supply no evidence. Camera movement, automatic crossings
and predictions leave the model unchanged.

The [memory](memory.js) represents a gesture by a distribution over the
source primes on its bud. For each prime, sum its vote weights and divide
by the total at the bud. Keep the prime identities separate even when
their frequencies share keys. The underlying collision graph gives
the first estimate. Normalize each source prime's outgoing target weights
and mix those rows in proportion to the current gesture.

### Retention from collisions and drag

Only player gestures train the model. A sparse table retains the weight
and weighted duration of each directed prime transition. Another table
records the same two quantities by preceding prime, so the model can
distinguish two different continuations of a motif. Repeating a pattern
updates those sums. The number of distinct prime relationships determines
the space needed. There is no queue of past gestures or fixed expiry age.

Let $C_p$ be the total number of collisions at prime $p$, $W_{pq}$ the
shared collision count on its link to $q$, $\bar W_p$ the mean outgoing
link weight and $\bar W$ the mean over the whole graph. The model assigns
a relative diameter to each memory using

$$
d_{pq}^3=\frac{C_p}{\bar W}\frac{W_{pq}}{\bar W_p}.
$$

A repeated prime or a pair without a recorded link uses the source
volume $C_p/\bar W$ alone. These diameters describe a memory model.
The displayed geometry continues to use the terminal growth votes.

The [fluid solver](flow.js) measures slip speed $U$ as the root mean
square of the velocity difference between each bud and the fluid at
its location. Each coupling substep contributes in proportion to its
duration and the bud's viscous drag. The solver measures slip before
bud contacts. For reference diameter $D_0$, mass $m_0$ and unit-size
drag $\gamma_0=3\pi\nu D_0$, the retained fraction over elapsed time is

$$
F_d(t_0,t_1)=\exp\left[-\int_{t_0}^{t_1}
\left(\frac{\gamma_0}{m_0 d^2}+\frac{U(t)}{D_0 d}\right)dt\right].
$$

The first rate follows from the bud's Stokes relaxation time. The second
uses the time for relative motion to travel one effective diameter.
Stronger links retain more weight. Higher viscosity or greater slip
accelerates loss. The model integrates both rates on the presentation
clock even when no new gesture arrives. It evaluates dormant entries
from their last exposure when the corresponding prime is queried again.

For two successive gestures $a,b$ separated by $g$ seconds, add
$a_p b_q F_{d_{pq}}$ to the transition weight and $g$ times that amount
to its duration sum. The factor covers the gap between gestures. For
context, multiply those contributions by the surviving share of the
preceding prime. Subsequent decay acts equally on both sums. At query
time the current and preceding distributions select the matching
transition and context totals.

The tempo uses the aggregate mean collision volume and a one-second
initial beat of unit weight. The collision graph contributes one unit
of prior evidence at that tempo. For each candidate prime $q$, let
$M_q$ be its combined weight and $T_q$ its weighted mean interval.
The predictor limits the interval to 0.25–4 seconds before motion modulation.
The stored durations keep their original measurements.

### Motion and timing

The [predictor](predictor.js) evaluates each bud's response after the
motion step. The live activity depends on speed $v$ and relative
diameter $d$. The [offline tether](#offline-tether-model) also counts
the extension $r$. Set $r=0$ for freely falling buds and use the
reference [frequency](#offline-sound-driven-vibrations) $\omega$ to scale speed.

$$
D=\sqrt{\|r\|^2+\|v\|^2/\omega^2},\qquad
A=\frac{D}{D+0.08/3.5}.
$$

The reference displacement $0.08/3.5$ is a scale for prediction
only. A gesture adds its distribution to recent prime
mass $R_q$. This mass fades by the retention law at the source volume.
The playback interval in wall seconds is $T=T_q/(1+0.25A)$.

#### Interference in memory

Each bud $b$ has a [local response](#a-local-response-for-each-bud)
$F_b$ and a complex source $Z_b=\sum_\gamma e^{i\gamma}/\sqrt{N_b}$
over its $N_b$ distinct shared zeros. Evaluate the response at the
predicted frequency. At [clock rate](#frame-pacing) $\lambda$ the
delay bin $\delta=1/60$ in model seconds spans $\delta/\lambda$ wall
seconds. The [recall calculation](recall.js) uses

$$
H_b(T)=Z_b\sum_{k\ge1}
  [F_b(k\delta)-F_b((k-1)\delta)]e^{-2\pi i k\delta/(\lambda T)}.
$$

For the latest gesture at bud $a$, weight each outgoing link $p\to q$
by the gesture's share of $p$ times the normalized outgoing collision
weight. Normalize these weights over $p$ at each destination $q$ to
get $w_{pq}$. A learned repetition has unit link weight and unit
transfer. Every other link carries the [shared complex source](#light-from-shared-zeros)
$F_{pq}(0)$. Let $f_{pq}$ be the retained fraction since the gesture.
The incident amplitude and signed contrast at $b$ are

$$
I_q=H_a(T)\sqrt{\frac{M_q}{1+R_q}}
   \sum_p w_{pq}\sqrt{f_{pq}}\,F_{pq}(0),\qquad
C_{bq}=\frac{2\operatorname{Re}(\overline{H_b(T)}I_q)}
 {|H_b(T)|^2+|I_q|^2}.
$$

This contrast measures the change from incoherent power. Equal waves
in phase give $+1$ and equal opposite waves give $-1$. A missing or
zero incident wave contributes zero contrast and zero playback weight.
For source-prime shares $s_q$ at bud $b$, its signed contrast $C_b$ and
available power $P_b$ are

$$
C_b=\sum_q s_q C_{bq},\qquad
P_b=\sum_q s_q\frac{1+C_{bq}}{2}\sum_p w_{pq}f_{pq}.
$$

The model evaluates signed recall across the tree. It scores only buds touching the circle, using
$P_b M_q(1+A)\sqrt{s_q}/(1+R_q)$. The winning pair determines the
clock rate $1/T$. Integrating this rate over elapsed wall seconds
gives a playback phase $u$ from zero to one. At phase one the clock
resets without adding any evidence.

The [offline pressure tests](../../test/colonization-flow.test.mjs) can
apply a pulse $p_b=P_b\sin^2(\pi u)$ to the selected bud. In the live
view the solver takes no pulse input. Activity and slip can change the
next prediction. Only another direct gesture changes the phrase.

Space, replay, hiding the page and a change of motion preference end
the phrase. With reduced motion the model responds to manual redraws
without starting an animation.

#### Local storage

The [browser store](storage.js) opens on the first gesture. It keeps
aggregate transition and timing data under `colonization.memory.v4`.
If v4 is absent, the store can reuse active primes and contexts from
`colonization.memory.v3`, then v2 or v1. It leaves the old keys intact.
Recent mass, active predictions and the last gesture stay out of the
snapshot. Clearing site data resets the stored model. Blocked storage
still allows learning in the open page.

### Collective memory

The public drawing and portable export use local storage only.
The separate [SQLite model](../../collective.mjs) supports clients
that explicitly use the collective API. Each client maintains its own
phrase. A first strike requests learned continuations. Each subsequent
strike also teaches one transition and, when available, its preceding
context. Automatic replies in this API can request the next projection
and report motion without adding training samples. A stop ends the
phrase. Two players can influence the same prime without creating an
interval between their gestures.

The [client](collective.js) sends [bud primes](#prime-identity-of-a-bud) or a predicted source prime,
measured gaps and integrated relative travel, slip speed and rotational
release time to `POST /api/memory`. Each contribution has a new random
receipt for duplicate detection. No account, persistent device identifier,
cookies, coordinates, audio, spectra or stored browser history are sent
by this exchange. The server rebuilds each chord from the growth trace.
It stores sums and a physical clock, with temporary receipts kept separately
from the model. A response contains the global beat totals and the learned
weights and durations relevant to the current chord and motif.

The server serializes contributions. For overlapping motion reports it
counts only the previously uncovered time and the corresponding fraction
of measured travel. One report covers at most the longest playable
interval of four seconds. The training gap itself remains untruncated.
Between reports the browser advances the projection with its live flow.
The latest answer replaces the local estimate for that onset, preventing
double counting. Camera position, bud activity and recent notes remain
local, so two players can hear different results from the same memory.

The [server migration](../../README.md#collective-storage) can apply the
old decay law through the transition using the previous graph. The
server accepts the new bud primes for attacks. Prior node slots could
refer to other notes and are rejected.

### Learning from MIDI

The [offline reader](../../scripts/README.md#import-a-study) groups
simultaneous attacks into a single chord. Each attack receives its
fraction of the chord's total velocity. Successive chords contribute
one vote split over directed key pairs by the product of their fractions.
When a preceding chord exists, its key fractions also weight a separate
contextual vote. Each file keeps unordered totals for identical keys
and gaps. A triple retains its two gaps together. The playback limits
apply only when scheduling a prediction.

The [importer](../../studies.mjs) uses the stable MIDI label
$21+(p\bmod 88)$ for each prime $p$. This keeps earlier training
compatible when the audible timbre changes. Map each incoming key
to the closest label in the prime graph. Equidistant keys split the vote evenly.
Primes on the same key share it in proportion to their collision volumes.
For each observation with gap $g$, share $w$ and link diameter $d$,
the retained mass is $m=w\exp(-g/(0.08d^2))$ at zero external travel.
Its timing moment is $mg$. For context, multiply both by the preceding
share and the survival of that observation's preceding gap at its
own source diameter. Sum these contributions after decay. Evaluating
survival at a mean gap loses the effect of variation and gives too
little weight to short intervals. The unconditional pairs also train
the global tempo.

The server merges all contributions at one physical time. It commits
a digest of each study and its transition count in the same transaction.
Restarts skip a matching digest, even after the weights have decayed.
Visitor and study contributions share the subsequent motion and rest
equations. The database retains no MIDI file or ordered performance.

### Between visits

The local store applies decay over elapsed wall time on return.
The server applies the same calculation when nobody is driving the
shared model. A backwards clock change cannot increase the retained
strength. Each visit starts silently with a fresh phrase and recent
prime mass reset to zero.

For an inactive pattern we model the whole set of collisions as one
aggregate. Each individual collision contributes one unit of volume
at rest. During playback a mean link contributes one unit. This modeling
choice gives the resting diameter $d_* = d_{pq}\sqrt[3]{\bar W}$
and retains the same mass and drag laws. Tempo uses the analogous
diameter for the mean source volume.

Without new input, approximate residual slip by the free rotational
decay $U(t)=U_0 e^{-t/\tau}$, where $\tau$ is the ratio of rotational
inertia to the rotational drag coefficient at departure. Integrating the two rates
above gives the fraction of both weight and duration retained

$$
F_*(t)=\exp\left[-\frac{\gamma_0 t}{m_0 d_*^2}
-\frac{U_0\tau(1-e^{-t/\tau})}{D_0 d_*}\right].
$$

This uses one calculation per stored statistic, with no background
simulation or expiry timer. With reference viscosity and unit clock
rate, the viscous time constant ranges from 11.46 to 13.21 days across
directed links. The live view saves its effective viscosity instead.
At one time constant, viscosity alone leaves about 37% of the
original weight. As this evidence fades the collision prior gains
influence again.

### Offline spatial audio

The [synthesizer](piano.js) sonifies the [weak-field metric](#how-gravity-changes-the-view).
Use the physical tip $\mathbf x_b$ and the direction $\mathbf n$ toward
the camera. Stop at the nearer of the eye and the box boundary, distance
$L$. With $a$ the coordinate speed factor, the excess travel time over
the flat path is

$$
\delta t_b=\frac{1}{c_\ast}\int_0^L
\left(\frac{1}{a(\mathbf x_b+\ell\mathbf n)}-1\right)d\ell .
$$

The integrator uses the midpoint of each mesh-length segment, including
the shorter last segment. The listener has unit lapse outside the box.
At sample rate $S$ and [clock rate](#frame-pacing) $\lambda$,
the delay line targets $D_b=\operatorname{clip}(128/S+\delta t_b/\lambda,0,1)$
wall seconds. The shared buffer accommodates small negative excess
times. One delay shifts all partials of a bud while preserving the
shared carrier frequencies. This mapping uses the scene's light travel
time for sound design. It omits acoustic propagation through the fluid.

Before directional filtering, multiply the local lapse $\alpha$ by
a logarithmic fade and the amplitude of the [prediction pulse](#interference-in-memory).
Use the offline [distance envelope](focus.js) $b_C$ measured at
the physical tip before light deflection or projection. The pressure
gain targets

$$
g_b^*=\alpha(\mathbf x_b)\sqrt{1+C_b p_b}
\left[1-\log_2(1+b_C(\|\mathbf x_b\|))\right].
$$

The logarithmic factor is 1 at the origin, about 0.82 at a value of 0.13 and
0.097 at 0.87. Each crossing still opens a gate at maximum attenuation.
The pulse adjusts the predicted bud's gain while all other contacts
retain their usual spatial fade. The carriers keep running in phase
throughout contact, so the note can swell again without a fresh attack.

The delay and pressure gain smooth over one 128-sample quantum. The
[screen envelope](#distance-and-volume) opens when the first delayed
sample arrives and cuts off the delayed signal on release.

Each sounding bud has its own Web Audio panner using
a head-related transfer function (HRTF). The renderer supplies the
physical tip before light deflection, including partial growth and
positions outside the viewport. Transform the tip into camera coordinates, scale
the horizontal and vertical coordinates by the corresponding perspective
projection coefficients and divide all three by the camera's distance
from the origin. The frame edges correspond to 45 degrees on each axis.
Depth remains continuous through an orbit. During contact the panner
applies directional filtering with distance attenuation disabled. The
projected distance to the circle's center controls the envelope. Each
position update smooths over one 128-sample audio quantum.

In the offline fixture the compressor and spectrum analyser
receive the spatial mix, so the model responds to the sound reaching
the listener.

## From zero ordinates to roots and prime targets

### Generating the ordinates

The [numerical generator](../../scripts/prime-ordinates.cpp) takes only
a count, six million by default. At a prime $p$ and height $t$, the term
is $p^{-1/2}e^{-it\log p}$. For products, including prime powers, add
the logarithms and multiply the amplitudes.

The [signed Euler generator](https://github.com/grwtsk/math/tree/7c0c0df6f682c5dae22e35efc1823ffc89efbbdb/GRWTSK/NumberTheory/ZetaAndLFunctionsAnalyticTheory/PrimePhaseGenerator)
in Lean starts with the convergent Euler product and uses an analytic
completion and Taylor continuation. The repository's
[PrimePhaseIdentity.eigen_iff_zero](https://github.com/grwtsk/math/blob/7c0c0df6f682c5dae22e35efc1823ffc89efbbdb/GRWTSK/NumberTheory/ZetaAndLFunctionsAnalyticTheory/PrimePhaseIdentity/PrimePhaseIdentity.lean)
relates its eigenvalues $\mu$ to nontrivial zeros at $1/2+i\mu$. That
argument also uses the repository's arithmetic comparison. The abstract
multiplication law alone permits arbitrary real frequencies.

The site estimates positive heights by finding sign changes of Hardy's
$Z(t)$ on the critical line. It uses Euler–Maclaurin summation below
$t=1024$ and the Riemann–Siegel formula through the fourth correction
$C_4$ above that point. A grid with spacing $1/16$ supports local
interpolation through 20 samples. Checking for an intervening extremum
can separate two crossings in a single cell. A bracketed Newton step
refines each crossing. This finite search has no certificate of zero
isolation or completeness.

The generator rounds each height to units of $2^{-19}$. It writes the
successive positive differences as unsigned little-endian 24-bit words
to `prime-ordinates.bin`. The [build script](../../scripts/compile-colony.mjs)
[decodes](bank.js) this stream and finds the shortest prime prefix
where each row shares a crossing. It then narrows each selection to
the smallest balanced arc.

### Independent checks

The [test](../../test/prime-ordinates.test.mjs) compares the generated
heights by rank with the [reference bank](../chamber/README.md#numerical-score).
In the six-million-row comparison, more than 5.81 million rounded heights agreed exactly.
The largest discrepancy was eight ticks at rank 2,163,216. The smallest
reference gap was 1,551 ticks, so the neighborhoods of radius eight
ticks around different reference heights are disjoint. This gives a
unique numerical match at every rank. This comparison checks numerical
agreement with the catalogue. It does not certify the zeros.

The [gap calculation](zero-gaps.js) unfolds the generated heights by
$N(t)=x(\log x-1)$ with $x=t/(2\pi)$. Divide the 5,999,999 consecutive
differences in $N$ by their mean. The resulting spacings have variance
0.16749. A monotone cubic interpolant through 146 spacing and rank pairs
approximates their empirical cumulative distribution $F$. Checking both
sides of every jump gives a maximum absolute error below 0.000050.
This whole-bank curve serves as a benchmark only. Each bud uses
[its own shared zeros](#a-local-response-for-each-bud) during playback.

The [spacing test](../../test/colonization-zero-gaps.test.mjs) compares
the empirical distribution to the bulk Gaussian unitary ensemble (GUE)
spacing law. It evaluates $1+E'(s)$ for the sine-kernel gap probability
$E(s)$ using [Fredholm determinant quadrature](https://arxiv.org/abs/0904.1581).
On $0,0.001,\ldots,4$ the largest absolute discrepancy is 0.01228 for the
measured spacings and 0.01229 for the interpolant. A separate comparison
against the $2\times2$ Wigner surmise gives a distance of 0.01078 across
all empirical jumps. These benchmarks describe nearest-neighbor gaps.
They establish neither agreement of all spectral correlations nor a
physical law for gravity.

### The prime range

A prime contributes positively when $-\cos(\gamma\log p)>0$. In turns,
its signed distance $r_p$ from the half-turn peak lies between $-1/4$
and $1/4$. A crossing uses two such primes on opposite sides of the
peak. A **shared crossing** requires a second distinct frequency that
also crosses at the same two primes, in either orientation. Thus the
same two frequencies meet at both primes. The quarter turns are the
sign changes of the contribution.

For frequency $i$, let $C_i$ contain all unordered pairs giving such
a shared crossing. The [range calculation](collision-range.js) uses

$$
b_i=\min_{\{p,q\}\in C_i}\max(p,q),\qquad B=\max_i b_i.
$$

It visits primes in increasing numerical order and checks for a second
row whenever it encounters a possible pair. It caches support per pair.
Adding candidates preserves every crossing already found. Hence a
prefix ending at $P$ covers row $i$ exactly when $P\ge b_i$. Taking the
maximum proves minimality for the whole bank. No input height sets an
upper endpoint. This rule defines what the drawing resolves. It does
not imply that phases cease to collide beyond $B$.

Here $B=271$, giving **58 source primes**. Through 269, exactly
5,999,999 frequencies have a shared crossing. For row 865,694 at
$\gamma=526265.1056842804$, the nearest phase on the positive side
through 269 is at 23, about $+0.261773$ turns from the peak. It falls
outside the positive contribution region. Prime 271 supplies a phase
at $+0.048049$ turns, opposite 53 at $-0.008997$ turns. The final
arc selects $\{47,53,109,157,179,271\}$.

The [build verifier](bud-certificate.js) checks the obstructing row
against every earlier prime and recounts crossings after the arcs
narrow. Every row retains a crossing and each of the 1,653 prime
pairs crosses in at least 6,870 selected rows. This also proves the
same minimum for the narrowed arcs on this bank. The
[public index](https://grwtsk.com/bud-primes.json) records the
one-based witness in `range.critical`, counts of frequencies first
covered at each successive prime in `range.completed` and the final
support check in `crossings`. The [tests](../../test/colonization-bank.test.mjs)
include two banks with the same last height and different endpoints.

### The phase rule

Keep the peak of $-\cos(\gamma\log p)$ at half a turn. For each
candidate define the signed phase displacement in turns

$$
r_p=\left\{\frac{\gamma\log p}{2\pi}\right\}-\tfrac12.
$$

Grow a closed arc symmetrically about the peak until both sides are
represented. Its radius and the selected primes are

$$
a_\gamma=\max\left(\min_{r_p\le0}(-r_p),\min_{r_p\ge0} r_p\right),
\qquad P_\gamma=\{p: |r_p|\le a_\gamma\}.
$$

A smaller radius misses at least one side. All boundary ties belong.
A phase exactly at the center represents both sides. If one side is
empty, use the entire circle and report that event. No production row
needed this convention. Every observed arc has radius below a quarter
turn. Thus the selected phasors lie in the left half-plane and their
imaginary parts bracket zero. The arc is the smallest centered arc
allowing a convex combination on the negative real axis for these data.
This is a geometric modeling choice, not a theorem assigning a unique
prime set to a zeta zero.

The [interval calculation](phase-bounds.js) encloses $\log p/(2\pi)$
in units of $2^{-160}$. Range reduction to $[1,2)$ gives an atanh
series with argument at most $1/3$. Machin's identity gives $\pi$ by
two arctangent series. Each series uses 64 terms with an allowance of
one unit per truncated term and one for the tail. The double-precision
scan sends any uncertain phase side, wrap or boundary comparison to
integer interval arithmetic. Its arithmetic guard never enlarges the arc.
An unresolved membership stops the build. This bank required 25 refined
rows. The [full-bank test](../../test/colonization-build.test.mjs)
also reconstructs the phases in radians and checks every multiplicity
and all three packed values for each of the 5,104 prime and pitch
combinations. It checks the source field and [light profile](#light-from-shared-zeros)
structure for all 1,653 connections and independently verifies the
interior maxima for primes 2 and 3.

The first two generated ordinates select $\{107,167,257\}$ and
$\{23,103\}$. Two rows select 23 primes, the largest cardinality. The [public index](https://grwtsk.com/bud-primes.json)
reports the full histogram indexed by cardinality. There are
**17,999,488 incidences** across six million rows. For prime $p$ the set
of its rows is $S_p$, and $m_p=|S_p|$ is the coefficient of
$[\mathbb F_p]$ in the total K₀ class. The number of unordered pairs of
distinct zeros selecting $p$ is $M_p=\binom{m_p}{2}$. Summing over the
58 primes gives **2,793,352,052,218 collisions**. A pair counts once at
each prime it shares.

## How shared selections determine RGB

The [collision counts](collisions.js) use all six million rows. For each pair of distinct zeros
$i<j$, form their common selection $I_{ij}=P_i\cap P_j$. For every
$p\in I_{ij}$, add one to exactly one category of that prime.

| Count | What the pair shared | Count across all primes |
| --- | --- | ---: |
| $R_p$ | Only $p$ | 2,470,393,051,760 |
| $G_p$ | $p$ and exactly one other prime | 299,564,799,920 |
| $B_p$ | $p$ and at least two other primes | 23,394,200,538 |

Writing $[A]$ for 1 when $A$ holds and 0 otherwise gives

$$
C_p=(R_p,G_p,B_p)=
\sum_{\substack{i<j\\p\in I_{ij}}}
\left([|I_{ij}|=1], [|I_{ij}|=2], [|I_{ij}|\ge 3]\right).
$$

Thus $R_p+G_p+B_p=\binom{m_p}{2}$. For example, a pair sharing exactly
2 and 5 increments both $G_2$ and $G_5$. The compiled
prime data and each target's `color` store these raw counts as
`[r, g, b]`.

### Count shared subsets at full scale

Each row is a slice of one packed array with its own pair of offsets.
For a pair of rows sharing $t$ primes including $p$, the pair and triple
counters at $p$ contribute $t-1$ and $\binom{t-1}{2}$ respectively.
For $t\ge4$ the compiler replaces these contributions by 2 and 1.
The resulting triple total is exactly $B_p$. Subtract twice that total
from the corrected pair total to get $G_p$, then use $R_p=M_p-G_p-B_p$.

To find every correction, combine identical large rows, index their
four-element subsets and process a row pair at its first shared quadruple.
That storage convention counts a pair once regardless of the number of
shared quadruples. The correction uses its entire intersection. Direct
comparison is also available for small dense fixtures. No intersection
order is truncated. In the current bank five pairs share 13 primes each, the largest overlap.

## How collisions affect growth

### Directed targets

For distinct primes $p,q$, count pairs of zeros that selected both.

$$
W_{pq}=\binom{|S_p\cap S_q|}{2}.
$$

Whenever $W_{pq}>0$, [collisionTargets](space.js) creates both $p\to q$ and
$q\to p$ with weight $W_{pq}$. The six-million-row bank produces
**1,653 unordered prime pairs and 3,306 directed targets**.
A target $p\to q$ carries the label and collision counts of $p$. The partner
$q$ affects the target's weight and position.

In the reference growth calculation the horizontal coordinates compare
the shares for exactly two and at least three primes. The vertical coordinate measures the overlap of
the two collision sets.

$$
a_{pq}=\left(
\frac{G_p}{M_p}-\frac{G_q}{M_q},\quad
\frac{W_{pq}}{M_p+M_q-W_{pq}},\quad
\frac{B_p}{M_p}-\frac{B_q}{M_q}
\right).
$$

If $M_p>0$ but $p$ has no partner with a positive shared count, give
it one target at raw $(0,0,0)$ with weight $M_p$. A prime with
$M_p=0$ contributes no target.

For each axis, subtract the mean over the targets and divide by the
population standard deviation. Set a constant axis to zero. For the
resulting vector $v$, the target position is $v/\sqrt{1+\lVert v\rVert^2}$
inside the unit ball. Reversing a pair mirrors the $x$ and $z$ coordinates
and preserves $y$. The construction uses no ordering of the prime labels.

### Angular distribution of the roots

The [build evaluator](vortex.js) follows the [Hermitian collision flow](https://github.com/grwtsk/math/tree/3fb7f04781603da59ea19cda4ad59ec6bf0c7401/GRWTSK/NumberTheory/ZetaAndLFunctionsAnalyticTheory/PrimeCollisionFlow)
and [vortex roots](https://github.com/grwtsk/math/tree/3fb7f04781603da59ea19cda4ad59ec6bf0c7401/GRWTSK/NumberTheory/ZetaAndLFunctionsAnalyticTheory/VortexRoots).
The sphere representing $(0)$ of Spec ℤ is centered on the vortex axis. Each
marked orbit represents a closed point $(p)$. An angular mark is the intersection of such a trajectory with the
height-zero plane. This bounded Hermitian operator
supplies reference marks and a rotation rate. The signed Euler generator
above supplies the spectral interpretation of the heights.

$$
H_{pq}=\frac1{pq(\log(pq)+i(\log p-\log q))},\qquad
W_{pqr}=H_{pq}H_{qr}H_{rp}.
$$

Traverse each triangle in decreasing order of the diagonal entries,
equivalently $p<q<r$. With $p$ fixed as leader, write $A_p$ for its
circulation mass to distinguish it from the selection multiplicity $m_p$.

$$
Z=\sum_{p<q<r} W_{pqr},\qquad
A_p=\sum_{p<q<r}\operatorname{Im}W_{pqr},\qquad
\omega=\operatorname{Im}Z/\operatorname{Re}Z.
$$

Start at the direction of $Z$. Each leader receives a positive arc
proportional to $A_p$. Mark the beginning of that arc.

$$
w_p=\frac{Z}{|Z|}\exp\left(2\pi i\frac{\sum_{s<p}A_s}{\operatorname{Im}Z}\right).
$$

These reference marks use prime labels outside the display. The first
two arcs are about 6.14272 and 0.13627 radians. Many later reference
directions share a screen pixel. We sum the remaining arc backwards
to preserve the small gaps. The [compiler](compile.js) then applies the
zero phases below. The [public index](https://grwtsk.com/bud-primes.json)
records both the prime loop data and the rotated directions.

#### Evaluating the infinite sums

Partial fractions in $\log r$ reduce each pair's contribution to two
suffix sums. For a section through $L$, every omitted triple has $r>L$.
Put $B=\sum_{p<q}(pq)^{-2}$ and $T=\sum_{r>L}(r\log r)^{-2}$ over primes.
Bound the missing single-prime square-reciprocal sum in $B$ by $1/L$.
For $T$, sieve through $32L$ and bound the rest by
$1/(32L\log^2(32L))$. With $a,b,c$ the increasing logarithms, use
$|H_{pq}|=1/(pq\sqrt{2(a^2+b^2)})$ and
$(b-a)/(a^2+b^2)\le(\sqrt2-1)/(2a)$. The latter bounds the positive
imaginary numerator after using $(c-a)(c-b)\le c^2$.
For computed parts $R,I$ the resulting truncation bounds are

$$
\delta_R=BT/(4\log 2),\quad
\delta_I=(\sqrt2-1)\delta_R/2,\quad
\delta_\omega=\max(\delta_I,(I/R)\delta_R)/R.
$$

The phase of $Z$ changes by at most $\delta_\omega$. The normalized
mass preceding any mark changes by at most $\delta_I/I$ by positivity.
Double the section until $\delta_\omega+2\pi\delta_I/I\le10^{-4}$
radians and every requested leader has two successors. The current
section includes 3,512 primes through 32,749. It yields
$\omega\approx0.04602861$ with a truncation bound below $7.19\times10^{-7}$.
These estimates concern the omitted series. Floating-point roundoff and
relative accuracy of individual microscopic gaps are separate questions.
[Tests](../../test/colonization-vortex.test.mjs) compare direct complex
products, independent finite sections and a longer sum.

#### How the zeros drive the vortex

At unit log-distance, a frequency $\gamma_j$ has phase $z_j=e^{i\gamma_j}$.
The [site model](zero-vortex.js) uses the generated ordinates in increasing
order. For each prime, sum the phases of the rows that selected it and
rotate its all-prime mark by their mean direction.

$$
F_p=\sum_{j\in S_p}z_j,\qquad u_p=w_p\frac{F_p}{|F_p|}.
$$

A vanishing resultant would leave the angle undefined, so the build
rejects it. All 58 resultants here are nonzero. The widest initial gap between
successive longitudes is about 27.51 degrees.

Project the chord $z_{j+1}-z_j$ onto the unit tangent $iz_j$ and give
each consecutive pair equal weight. The constant that minimizes the
sum of squared differences from those projections is their mean,

$$
J=\frac{1}{N-1}\sum_{j=1}^{N-1}\operatorname{Im}(\overline{z_j}z_{j+1})
 =\frac{1}{N-1}\sum_{j=1}^{N-1}\sin(\gamma_{j+1}-\gamma_j).
$$

The offline helical flow uses $J$ as its axial velocity and $\omega J$ as its angular velocity.
For this bank, $J\approx0.48321342$ and $\omega J\approx0.02224164$
radians per active second. The [build verifier](bud-certificate.js)
checks the sine sum against determinants of successive unit vectors.
The live solver uses $J$ only to [initialize bud velocities](#initial-angular-momentum).
The index records 2,450 angular sectors with 2,304 to
2,609 phases in each. This histogram measures coverage. All velocities
and branch directions use the individual phases before binning.

#### From the shadow to the tree

The [sphere](circle.js) represents the generic point $(0)$ of Spec ℤ
in this visualization. Each red marker represents one of the 58 closed
points $(p)$ in the selected prime range. Its initial direction summarizes
the phases of all the zeta zeros that select $p$. One zero can contribute
to several markers. The reference growth calculation retains the
planar marks so that a change of view preserves all branch histories,
prime identities and collision weights.

Initialize each root at longitude $\theta_p=\arg u_p$. Rank the primes by phase concentration,
the magnitude of the mean unit phasor of their selected zeros. With $n$
roots and zero-based ascending rank $j_p$, use the midpoints of equal-area
bands. Tied concentrations share the mean rank. The resulting coordinates are

$$
z_p=\frac{2j_p+1}{n}-1,\qquad
P_p=R\left(\sqrt{1-z_p^2}\cos\theta_p,
           \sqrt{1-z_p^2}\sin\theta_p,z_p\right).
$$

The latitude rule initializes the display. [Surface transport](#vortex-time-and-spherical-motion)
then changes both angular coordinates in world space. The camera can orbit independently. The sphere
constrains the branch starts in three dimensions. Both renderers show
the 58 roots as red points four CSS pixels across.

**Display.** For full viewport dimensions $W,H$ in CSS pixels, including
the footer, [both renderers](spheres.js) draw a circle of radius
$r_{\rm display}=\sqrt{WH/(\pi\varphi)}$, where $\varphi=(1+\sqrt{5})/2$.
Its area before clipping is $WH/\varphi$. The circle stays centered on
the canvas during mass tracking and zoom. On wide or narrow screens
part of the circle can extend beyond the canvas.

**Physical model.** The original growth calibration uses
$r=\sqrt{0.6118\,WH/\pi}$ at 3.6× magnification. The ray through this
reference silhouette touches the sphere tangentially. At camera distance
$d$ and focal length $f$ in pixels, the resting world radius is
$R_0=dr/\sqrt{r^2+f^2}$. Changing the displayed area leaves the growth
trace, the 1,890 bud identities and their trajectories intact.

For a fixed viewport, [orbit controls](#manual-orbit) preserve the
radius $R_0$. Resizing changes the radius while preserving each
root's direction. The [inner sphere](#projected-radius) has radius
$R_0/\sqrt{2}$.

The [field](field.js) assigns a directed target $p\to q$ exclusively
to the tree rooted at $p$. Each tree checks occupancy among its own
descendants so two nearly coincident marks cannot block one another.
All contact multiplicities, RGB counts and pair weights still use the
full zero bank. The influence radius is 2, step length 0.05 and capture
radius 0.075.

### When the mean step is blocked

A group of targets can pull in different directions while their weighted
mean repeats a step that the parent already took. If a whole generation
produces no new node, the collision field enables `splitOnStall`. Each
parent with several votes tries a step toward each distinct direction
among its own voters. Coincident proposals at that parent carry their
votes together. A voter can contribute to only one such branch in that
generation. Once growth resumes, the usual weighted means apply again.

For a voter at distance $d>0.075$, a step on its own ray reduces the
distance to $d-0.05$. The endpoint must be unoccupied in that tree. The same eligibility
and capture tests apply to the new node. No extra roots, target positions
or random directions enter the calculation.

### Connections between trees

For each supported pair $p,q$, find the first generation in which the
tree of $p$ reaches the capture radius of the target $p\to q$. Among
the nodes born in that tree in that generation, take the one closest
to the target. Repeat in the other direction. The [attachment rule](spatial.js)
uses the original growth coordinates, before the Laplacian embedding,
fluid displacement or camera projection. A sibling can reach a target
that another branch voted for. The nearest capture differs from the
last voter for 30 directed targets in this drawing.

Join the two captured nodes with a red curve once both have arrived. The connection
carries $W_{pq}$, the number of pairs of distinct zeros selecting both
primes. Exact ties divide that weight equally across all minimizing
endpoint pairs. The six-million-row run has no ties. Its 1,653 connections
meet 3,012 distinct nodes across all 58 trees. A crossing in projection
creates no extra joint.

The [connecting curves](bridge-geometry.js) use the current branch
endpoints. Each Bézier handle averages the direction of the incoming
branch and the direction toward the opposite endpoint, both scaled to
one third of the span. The endpoints follow the flow and replay.
For weight normalized to $u$ between the weakest and strongest links,
base opacity is $0.11+0.24u^2$ before the [camera fade](#branch-width-and-opacity).
A source-prime address emphasizes all its connections. A bud address,
contact or prediction emphasizes links meeting that tip.
The links add no growth votes, forces or bud addresses.

## Prime identity of a bud

The [public index](https://grwtsk.com/bud-primes.json) records the address,
count, birth generation, counts on successive edges, terminal source
primes and rest position of every mature bud. A source such as [233](https://grwtsk.com/spec-z-the-prime-spectrum-of-the-ring-of-integers/233/)
can contribute to several tips. A bud address such as
[52374441367](https://grwtsk.com/spec-z-the-prime-spectrum-of-the-ring-of-integers/52374441367/)
selects just one. Opening either page is silent.

### Count the pairs that separate

Use the phase selections per generated ordinate [defined above](#from-zero-ordinates-to-roots-and-prime-targets).
For a directed vote $p \to q$, let $m_p=|S_p|$ and
$n_{pq}=|S_p\cap S_q|$. The existing attraction weight
$\binom{n_{pq}}2$ counts pairs that selected both primes together. This is
the undirected weight.

Consider two zeros that collide at $p$. How many such pairs
separate at $q$? One member must lie in $S_p\cap S_q$ and the other in
$S_p\setminus S_q$. These sets are disjoint, so the number of unordered
pairs is exactly

$$
D(p\to q)=n_{pq}(m_p-n_{pq}).
$$

A single source can have different partners with the same intersection
size. The reverse split measures what separates at the other end.
Count both disjoint cases by adding $D(q\to p)$ on every vote. The
directed spatial gradient still uses $D(p\to q)$ alone.

For each accepted edge $e$, take its recorded voters $V_e$ and let
$P_b$ be the path from the root to bud $b$. Define

$$
H(b)=\sum_{e\in P_b}\sum_{(p,q)\in V_e}
[D(p\to q)+D(q\to p)],\qquad
I(b)=\min\{r\in\mathbb P:r>H(b)\}.
$$

Each repeated vote counts on every step where it occurs. For example,
one path from 263 has six votes for the link to 7. Each contributes
$14694(306336+317109-2\cdot14694)=8729073558$. Its count is
52,374,441,348 and the first larger prime is 52,374,441,367.

This address rule is a choice of encoding. Once chosen, the calculation
is local to the path. A bijection of node names preserving parents and
votes maps each path to the corresponding path. A permutation of voters
preserves every integer sum. Renaming the source primes consistently
preserves the intersection sizes. Hence all three operations preserve
the address. Even unrelated buds can be removed without changing it.
No step uses a bud's rank, birth number, position or pitch.

### Proof of injectivity for the six-million-ordinate drawing

The [build verifier](bud-certificate.js) recounts the selected rows in a
separate square table. It checks every directed vote's contribution by
subtracting the two cases where both zeros agree at $q$ from the number
of pairs at $p$, then exchanging the two endpoints. It follows parents independently from each leaf, sums
the edge counts with integer arithmetic and checks the browser's result.
For every candidate from $H(b)+1$ through $I(b)$, trial division by all
primes through its square root verifies the first prime. The verifier
compares all 1,785,105 unordered pairs of mature buds.

| Quantity | Verified result |
| --- | ---: |
| Terminal paths | 1,890 |
| Smallest absolute difference between distinct paths' counts | 1,881,776 |
| Largest difference between a prime and its count | 234 |
| Smallest prime | 52,374,441,367 |
| Largest prime | 11,365,004,975,851 |

For any two different buds, name the one with smaller count $b$ and the
other $c$. The positive minimum guarantees this is possible. Then

$$
I(b)\le H(b)+234 < H(b)+1881776\le H(c)<I(c).
$$

Thus the prime intervals are disjoint and the map is one-to-one. This
finite proof applies to this bank and growth trace. The implementation
rejects a repeated prime and the build rejects loss of separation.
The [tests](../../test/colonization-bud-primes.test.mjs) reverse the root
and target inputs before growth and separately renumber the completed
forest, reverse every vote list and remove the prime labels.

The [browser](bud-primes.js) uses the first twelve prime bases with
exact BigInt modular arithmetic inside the safe integer range
([Sorenson and Webster, Theorem 1.1](https://arxiv.org/abs/1509.00864)).
The independent trial division above suffices for the finite proof.
The 58 source primes still determine the growth weights and learned
transitions. The larger primes encode these histories. The frequency
selector does not search for the larger primes or certify the generated
ordinates as isolated zeta zeros.

Rebuild the index and replay the tests from `source/web` after setup.

```sh
node scripts/compile-colony.mjs
node --test test/colonization-bud-primes.test.mjs test/colonization-laplacian.test.mjs
```

## Spatial distribution from the collision Laplacian

The [growth solver](model.js) records parent links and the directed
contacts voting at each step. Its reference coordinates still determine
these events. The [spatial trace](spatial.js) keeps this history and
replaces all nonroot positions. The view pins the roots to the sphere. The
renderers, picker, fluid and predictor use the same
embedded tree. The addresses above depend only on the recorded histories.

### Three axes

Use the 58 source primes as vertices. For each of the 1,653 unordered
pairs set $W_{pq}=W_{qp}=\binom{n_{pq}}2$, with zero diagonal. The two
directed targets supply one entry each. Write $d_p=\sum_q W_{pq}$,
$D_W=\operatorname{diag}(d)$ and form the symmetric normalized Laplacian

$$
L=I-D_W^{-1/2} W D_W^{-1/2}.
$$

The zero mode is proportional to $\sqrt d$. The [eigensolver](laplacian.js)
uses the three lowest positive eigenvalues in increasing order. Each
Euclidean unit mode $u_k$ is oriented by $\sum_p u_k(p)^3>0$. Write
$U(p)=(u_1(p),u_2(p),u_3(p))$. No axis uses a seed vertex, a prime's
magnitude or a random perturbation. Degree fixes the floating-point
summation order for this graph.

| Mode | Eigenvalue | Oriented cubic moment |
| --- | ---: | ---: |
| First | 1.013908477045 | 0.018262142 |
| Second | 1.014090061766 | 0.025617293 |
| Third | 1.014228059361 | 0.038807372 |
| Next, used to check separation | 1.014469052569 | |

For a vertex permutation $P$, the new matrix is $PLP^T$. Each selected
eigenvalue is simple, so its new unit vector is $\pm Pu_k$. The cubic
moment is permutation invariant and changes sign under negation. It
selects precisely $Pu_k$. The code rejects unresolved gaps or signs.
The [public index](https://grwtsk.com/bud-primes.json) reports the first
five eigenvalues, the three moments and the numerical residuals
$\lVert Lu_k-\lambda_k u_k\rVert_2$. These are floating-point checks.
The integer proof of address uniqueness is independent of them.

### From directed votes to a position

Write $s_{pq}=n_{pq}(m_p-n_{pq})$ for the split-pair count in the
identity formula. For each recorded edge $e$, take its mean directed
difference. Give each step on a root-to-bud path $P_b$ equal weight.

$$
g_e=\frac{\sum_{(p\to q)\in V_e}s_{pq}(U(p)-U(q))}
              {\sum_{(p\to q)\in V_e}s_{pq}},\qquad
v_b=\frac{1}{|P_b|}\sum_{e\in P_b} g_e.
$$

This keeps a large early vote from overwhelming subsequent steps.
Let $\mu$ be the mean of the $v_b$ and let $r^2$ be the mean squared
distance from $\mu$. The rest position in the index is

$$
X_b=\frac{v_b-\mu}{\sqrt{r^2+\lVert v_b-\mu\rVert^2}}.
$$

Every sum is over a set or multiset defined by the graph and history.
Renumbering vertices, nodes or voters leaves the mathematical position
unchanged. This choice of normalized modes, path means and radial scale
defines one intrinsic embedding. Other graph embeddings are possible.
The radial map preserves direction and has strictly increasing radius
for $r>0$. The build compares every pair of positions and checks that
all 1,890 remain distinct after Float32 rounding. The closest pair is
about 0.00116924 model units apart. All eight octants are occupied.
Perspective can still superimpose distinct positions on the screen.

At fixed spherical roots and tips, minimize the sum of squared chord lengths
over the remaining tree nodes. Each free joint equals the mean of its
neighbors. The minimizer is unique because any difference of solutions
has zero Dirichlet energy and vanishes at the roots of every tree.
[Tree elimination](curves.js) solves this system at rest and for the
boundary displacements during motion. The
[tests](../../test/colonization-laplacian.test.mjs) check the eigenvector
equations, orthogonality, renaming, order invariance, harmonicity, shared
tangents and selection through overlapping silhouettes.

### Integer certificate for the spatial modes

The [independent check](../../test/colonization-laplacian-certificate.mjs)
takes the computed vectors as proposals. With $S=2^{54}$ it rounds the
matrix, each eigenvalue and its vector to integers $B,m,X$ in units of
$1/S$. For $i\ne j$, put $a=-B_{ij}$. The positive weights give $a>0$.
Integer comparisons verify

$$
(a-1)^2d_i d_j\le (SW_{ij})^2\le(a+1)^2d_i d_j.
$$

The diagonal is exact. Thus $\lVert B/S-L\rVert_2\le 58/S$ by the
Frobenius bound. For each of the 58 proposed modes the check verifies

$$
S-18000<\lVert X\rVert_2<S+18000,\qquad
10^{28}\lVert BX-mX\rVert_2^2 < S^2\lVert X\rVert_2^2.
$$

For $x=X/\lVert X\rVert_2$ this gives
$\lVert (L-(m/S)I)x\rVert_2<2\times10^{-14}$. Expand $x$ in an orthonormal
eigenbasis. Some eigenvalue must lie within $2\times10^{-14}$ of $m/S$, since
otherwise the squared residual would be at least $4\times10^{-28}$. The checked
centers increase by more than $4\times10^{-6}$ apiece. These 58 disjoint
intervals exhaust the dimension, so every eigenvalue is simple. The
graph is connected and the normalized Laplacian is positive semidefinite,
so the first interval contains zero.

The first four adjacent center gaps exceed $1/10000$. For a selected
mode the perpendicular component of $x$ relative to the true eigenline
is at most $\epsilon/(1/10000-\epsilon)$ for $\epsilon=2\times10^{-14}$.
The nearer unit eigenvector is within $\sqrt2$ times that distance.
Including normalization error $18000/S$, each oriented witness is within
$\delta=3\times10^{-10}$ of the corresponding unit mode. The integer
witness has cubic moment above $1/2000$ after scaling. The moment
gradient has norm below 4 on this segment, so its sign is certified.

A directed difference incurs at most twice the vector error per axis.
Positive weighted means and path means preserve that bound. Truncating
the two averages adds less than $2/S$ per axis. Each unscaled point
therefore differs from its integer witness by less than $1.1\times10^{-9}$
in Euclidean norm. The integer check compares every pair of witnesses
and finds distances greater than $10^{-4}$. Thus all exact points are
distinct before centering, and the common translation and injective
radial map preserve distinctness. This argument concerns the fixed
recorded graph and histories. The separate Float32 test covers the
coordinates used for rendering.

## Read a bud and trace its color

Let $T_v$ be the targets that voted to create a terminal node $v$.
Each target $t$ contributes its growth weight $w_t$ to bud size and its
prime's [collision counts](signals.js) directly to the sum.

$$
W_v=\sum_{t\in T_v}w_t,\qquad
C_v=\sum_{t\in T_v}C_{p(t)}.
$$

A missing, null or all-zero vector contributes no counts. Let $\bar w$
be the mean target weight and $f$ the fraction of the last growth step
already displayed. Count the revealed collision pairs as $N_v(f)$.
The sphere diameter in point units is

$$
N_v(f)=\lceil fW_v\rceil,\qquad D_v=1.5\sqrt[3]{N_v(f)/\bar w}.
$$

Thus the volume $\pi D_v^3/6$ grows in whole collision units.
Doubling the occupied count multiplies the diameter
by $\sqrt[3]{2}$. The red root markers have zero physical diameter,
volume and bud mass. A separate draw pass gives them visible size
without affecting picking, lighting or contact.

Visit the nodes in reverse birth order. A single child passes its
counts straight through. At a fork, sum the children's integer vectors
component by component. Each terminal vote contributes once along its path
to its root. These sums remain raw integers throughout the tree.

### Bud size on screen

The [renderer](render.js) projects each center after
[light deflection](#how-gravity-changes-the-view). Depth determines
occlusion. Zoom and orbit leave each bud's on-screen diameter unchanged.
Growth still changes the diameter as the bud gains mass.

The renderer converts each point unit to CSS pixels by dividing the
shorter canvas dimension by 260 and clamping the result between 2 and
3.4. For example, a fully grown bud of mean weight spans 3 CSS pixels
on an 800 by 520 canvas. WebGL converts this size to device pixels.
Canvas, picking and circle contact use the same radius in CSS pixels.
The display conversion leaves mass, inertia and optical depth unchanged.

### Projected radius

Let $R_0$ be the
[zero sphere's resting radius](#from-the-shadow-to-the-tree) for the full browser
viewport, including the footer. The [root anchors](circle.js) stay on
the outer sphere. The inner sphere has radius $R=R_0/\sqrt{2}$.

The ray through the edge of the [contact circle](#contact-circle) is tangent
to the inner sphere. With camera distance $D$ and focal length $F$ in
CSS pixels, the projected radius in CSS pixels is

$$
r=\frac{F R}{\sqrt{D^2-R^2}}.
$$

The renderer uses the display camera's distance to the mass center and
its current focal length to center that projection on the canvas. A camera orbit
can move a stationary bud across the circle while preserving its
distance $d$ from the origin.

Both renderers draw the [two sphere surfaces](spheres.js) once each at
13% opacity, behind the branches and points. The blue sphere stays aligned
with the contact circle. The red sphere uses the [fixed projection](#from-the-shadow-to-the-tree).
Both renderers project each root's direction with the current orbit and
light deflection, independently of camera translation and zoom. They move
the start and first handle of the adjoining curve together on screen.
The next joint keeps its position and tangent in the bud camera.

WebGL draws wires and bud silhouettes directly into the canvas. Canvas
2D paints the same geometry without a filtering pass. In both cases,
depth changes projection, occlusion and lighting. All lines stay sharp.

### Branch width and opacity

An edge carries its child's weight. At a fork the child weights add,
so each branch carries the collision weight of all terminal votes
above it. Let $W_{\min}$ and $W_{\max}$ be the smallest and largest
edge weights across the complete trace. For an edge of weight $W$,

$$
u=\frac{W-W_{\min}}{W_{\max}-W_{\min}},\qquad
\alpha=0.13+0.74u.
$$

If all weights coincide, use $u=0.5$. This sets the base opacity.
The [camera](framing.js) halves the opacity of both red bridges and grey
branches at the reference distance. As it pulls back, the multiplier
falls toward 0.15 so overlapping lines leave the buds visible.
The fade applies equally to lit and unlit strokes. Buds stay opaque.

Red bridges and grey branches share a screen width of half a CSS pixel
or one physical pixel, whichever is thinner. WebGL expands each projected
curve in drawing-buffer pixels. Canvas 2D sets the equivalent stroke
width in CSS pixels. Zoom, depth and lighting leave that width unchanged.
Active connections carry extra light. Overlapping lines can appear denser
as they blend.

### Make small differences visible

Single-prime overlaps account for about 88.4% of all counts. To make
small differences visible, stretch each channel separately after mixing.
Divide the accumulated RGB counts by their sum. For each channel, map
the smallest and largest shares over all primes with positive counts
to 0 and 1. Clamp roundoff to that interval and leave constant shares
unchanged. These three scales stay fixed through growth and replay.

For the resulting linear RGB values $(r,g,b)$, compute luminance

$$
Y=0.2126r+0.7152g+0.0722b.
$$

On charcoal the base intensity is $0.18+0.82Y$. On white it is
$0.24-(0.24-F)Y$, where $F$ is the linear intensity of `#1e1e1e`.
All three channels start at this intensity. A node with
no counts uses the contrasting logo ink. The conversion affects neither
the original counts nor the geometry or bud sizes.

For a bud's hue, subtract the smallest stretched channel from all three
and divide by the channel span. Keep luminance at least 0.18 on charcoal
and at most 0.24 on white. A flat mixture takes the contrasting ink.
All buds illuminate the scene. The [renderer](render.js)
uses the [blue contact circle](#contact-circle) to select which sources emit
color on each frame. A bud uses its projected disc. A connection peak uses its projected half-power radius.
Other sources emit grey at their original linear luminance. When a
bud leaves, its own emission immediately returns to grey. It can still
receive color from elsewhere in the [3D field](#ambient-illumination-from-the-scene).
The final palette depends on the type of connection. Local branches and
buds use luminance. The red of a shared-zero bridge varies with the
light reaching the wire. Moving peaks keep the same palette as the
resting curve.

### Light from shared zeros

For a connection between primes $p$ and $q$, the [build](zero-light.js)
uses only the zeros that selected both primes. Let $S_{pq}=S_p\cap S_q$
and $N=|S_{pq}|$. The curve spans one unit of travel from the emitting
bud. Each zero starts with its vortex phase $e^{i\gamma}$ and contributes
equally to the complex field at distance $d$.

$$
F_{pq}(d)=\frac{1}{\sqrt N}\sum_{\gamma\in S_{pq}}e^{i\gamma(1+d)},
\qquad 0\le d\le 1.
$$

Sort the shared zeros by height and write $\Delta_{jk}=\gamma_k-\gamma_j$
for $j<k$. For each positive gap between adjacent heights, the relative
phase advances by a quarter turn over a distance $\pi/(2\Delta_{j,j+1})$.
The geometric mean of these distances gives the [coherence length](light-scale.js)
$\sigma$ for that connection. With no positive gaps, $\sigma=0$.
The [peak calculation](light-peaks.js) smooths the power $|F_{pq}|^2$
with a Gaussian of this width. Every pair of heights contributes.

$$
w_{jk}=e^{-(\sigma\Delta_{jk})^2/2},\qquad
P_{pq}(d)=1+\frac{2}{N}\sum_{j<k}w_{jk}\cos\bigl(\Delta_{jk}(1+d)\bigr).
$$

Independent uniform phases give a reference power of one. The build
isolates the strict interior extrema of $P_{pq}$ by locating sign
changes in its derivative. Let $K_{pq}$ contain those extrema and the
two endpoints. The signed excess $Q_{pq}(d)=(P_{pq}(d)-1)/s$ uses one
root mean square scale for all connections so brightness stays comparable.

$$
s=\sqrt{\frac{\sum_{p<q}\sum_{d\in K_{pq}}(P_{pq}(d)-1)^2}
{\sum_{p<q}|K_{pq}|}}.
$$

At each luminous knot the build evaluates the original field again to
recover its phase. A dark knot between two dark neighbors can be omitted
without changing the light. The complex amplitude for the wire is

$$
A_{pq}(d)=\sqrt{\max(0,Q_{pq}(d))}\,e^{i\arg F_{pq}(d)}.
$$

The renderer interpolates the real and imaginary parts between knots.
From the opposite end it reads the same profile at $1-d$. Each bud
keeps the vote-weighted mean of the original $F_{pq}(0)$ values.

For each source $j$, divide its linear RGB values by its strongest
channel. Let $C_j$ be one of those channel values, $a_j$ the arriving
light's envelope and $A_j$ its complex amplitude. The [intensity](interference.js)
in that channel is

$$
I=\left|\sum_j \sqrt{a_j C_j}\, A_j\right|^2.
$$

In-phase waves brighten that channel. Equal opposing waves cancel it.
At a complete null the resting wire remains visible. The brightness
scale is $2I_{\max}/(1+I_{\max})$, where $I_{\max}$ is the strongest
channel intensity.

#### Point light radii

Every bud has its own Three.js [point light](point-lights.js).
The source field sets its steady emission. Each connection has a bandwidth
$B_{pq}$ computed over all positive gaps, or zero if there are none.

$$
B_{pq}^2=\frac{\sum_{\Delta_{jk}>0}w_{jk}\Delta_{jk}^2}
{\sum_{\Delta_{jk}>0}w_{jk}}.
$$

The [bud's light radius](connection-light.js) is the length of its resting
path to the root divided by the vote-weighted root mean square of its
connections' bandwidths. A zero bandwidth mixture has no spatial emission.
The steady density is the source power divided by the squared radius,
relative to the mean density across the tree. The field calculation uses
linear power. The radius describes the region in which two waves can
interfere. It has no visible outline.

On a connection, a light appears when a color front reaches an interior
maximum with $Q_{pq}>0$ and the combined waves give nonzero intensity.
For a peak of height $Q$ with neighboring values $Q_L$ and $Q_R$, the
build finds the two crossings of the half-prominence level
$(Q+\max(0,Q_L,Q_R))/2$. The [moving cubic](bridge-geometry.js) maps
these crossings to 3D points. Half the straight-line distance between
them gives the radius. Coincident peaks from opposite ends use the
overlap of their two intervals. A flat profile produces no interior lights.

#### Diffuse 3D interference

The [field](light-field.js) models a coherent scalar wave in each
linear RGB channel. Each bud retains the phase of its vote-weighted
complex source. Each connection peak retains the three phases of
its combined wave. A neutral peak uses their luminance-weighted
circular mean, falling back to its strongest luminance contribution
when that mean vanishes.

The [point lights](point-lights.js) sample the [lapse](#how-gravity-changes-the-view)
$g_j=\alpha(\mathbf x_j)$ at each physical tip and cubic peak. For a
stationary source and a unit-lapse observer, invariance of $I_\nu/\nu^3$
gives a factor $g_j^4$ in frequency-integrated intensity. See
[Gralla, Holz and Wald, equations 10–11](https://arxiv.org/pdf/1906.00873#page=6).
The renderer treats each channel as integrated light and scales its
complex amplitude by $g_j^2$ once, before waves meet. This preserves
the source phase, contact color and radius. The approximation omits
Doppler shifts and redistribution between spectral bands.

For source $j$ with half-power radius $r_j$ let
$t_j=|\mathbf x-\mathbf x_j|/(2r_j)$. With linear source power $P_j$,
channel weight $C_{jc}$ and phase $\phi_{jc}$, the field at a receiver is

$$
E_c(\mathbf x)=\sum_{j:t_j<1}g_j^2\sqrt{P_j C_{jc}}\,
\frac{1-t_j^4}{\sqrt{1+(97/32)t_j^2}}\,
e^{i(\phi_{jc}+2t_j)},\qquad I_c=|E_c|^2.
$$

This uses [inverse-square spreading](https://www.pbr-book.org/4ed/Light_Sources/Point_Lights)
with a finite core and a smooth power cutoff. Solving
$(1-1/16)^2/(1+B/4)=1/2$ gives $B=97/32$. The phase advances by one
radian per coherence radius. That choice of wave number is a scene model
in normalized units. The zero ordinates do not specify optical wavelengths.
The [superposition law](https://phys.libretexts.org/Courses/University_of_Massachusetts_Dartmouth/Intro_to_Optics_and_Photonics/02%3A_Module_2_-_Wave_Optics/2.05%3A_Summary)
allows cancellation as well as reinforcement.

#### Ambient illumination from the scene

Each branch, bud and connection samples linear RGB at its own world
position. The Three.js ambient light records the normalized luminance
of the total field for comparison.
The [volume integral](light-volume.js) uses the entire 3D field, including
offscreen emitters and overlaps between sources that reach neither center.
It computes $H_c=\int I_c(\mathbf x)\,d^3\mathbf x$ before projection.
Expanding the squared magnitude gives individual powers and one term
$2\operatorname{Re}(E_{ic}\overline{E_{jc}})$ per overlapping pair.
Disjoint spheres have no cross term, even when they line up on screen.

For a pair with supports $a\le b$ and center separation $d>0$, integrate
in shells of radius $r$ around the smaller source. The distance $s$
to the other center runs from $|r-d|$ to $\min(b,r+d)$ wherever that
interval is nonempty. The volume element is $2\pi rs\,dr\,ds/d$.
An interpolated radial primitive supplies the inner integral and
Gauss–Legendre quadrature supplies the outer integral. Concentric sources
use $4\pi r^2\,dr$ directly.

The [diffuse field](diffuse-field.js) approximates the spatial
distribution of these integrals. It places each individual contribution
at the emitter and each signed cross term at the midpoint of the overlap
along the line of centers. When one sphere contains the other, this
is the smaller sphere's center. The cross term keeps its sign in each
channel. For example, two sources emitting yellow and magenta share
red. Their relative phase can cancel the red or reinforce it while the
green and blue components pass through independently.

The resting tree sets a fixed diffusion width. Each bud has weight
$w_i=P_i(2r_i)^3$ at steady white power before the lapse correction.
Let $s$ be the root mean
square of the three weighted coordinate standard deviations and
$N_{\rm eff}=(\sum_i w_i)^2/\sum_i w_i^2$. We use Scott's bandwidth
in three dimensions with the largest bud support radius as a lower bound,
$\sigma=\max(sN_{\rm eff}^{-1/7},\max_i 2r_i)$. This width describes
the mixing of ambient light independently of the direct emission radii.

On a world-aligned grid with spacing $\sigma/\sqrt{2}$, cubic B-splines
deposit and reconstruct each signed RGB contribution. Four heat steps
with weights $(1,4,1)/6$ along each axis give the combined filter variance
$\sigma^2$ per axis. Only the reconstructed energy in each channel is
clamped to zero from below. All three channels use the same divisor,
the mean reading at the mature tips with steady white sources diffused
independently. This reference stays fixed through growth, motion,
playback and camera changes. Write $F_c$ for each normalized reading.

The [display transform](transfer.js) makes the small color differences
visible against the light of all the neutral buds. Let $p=\max_c F_c$
and $s=p-\min_c F_c$. For $s>0$ use
$A_c=Y(F)+\sqrt{p/s}(F_c-Y(F))$. For a neutral reading set $A_c=F_c$.
This preserves luminance and hue, while allowing a small channel
difference to remain visible on an 8-bit display. Only the renderer
applies this transform. It leaves phase and energy in the field intact.

The [renderer](render.js) shares readings between short limbs at their
joints. Longer connections sample the moving cubic at its existing
vertices, including each interval of a traveling wave. Wire opacity
scales by $\sqrt{(0.18+Y(A))/(1+Y(A))}$ and ink in channel $c$ by
$(0.18+A_c)/\max_k(0.18+A_k)$. The neutral floor keeps early growth
visible. Both renderers apply the light only to the drawing. Lighting
adds no halos to the paper between branches.

At buds and short branch endpoints the direct diffuse term is
$I_c/(4\pi)$. This averages the positive incidence cosine over a sphere,
giving $1/4$, then applies the $1/\pi$ factor from
[Lambertian reflection](https://www.pbr-book.org/4ed/Reflection_Models/Diffuse_Reflection).
The direct term at a bud excludes its own wave. Branches carrying a
moving front keep their own wave calculation.

#### Light through a bud

The [transfer model](transfer.js) treats each bud as a homogeneous sphere.
Let $M_c$ be the squared magnitude of its own lapse-corrected source amplitude,
$\rho_c$ its material color, and $I_c^{\rm other}$ the direct intensity
of the other emitters at its center. The constant source function in
normalized linear RGB is

$$
S_c=M_c+\rho_c\left(A_c+\frac{I_c^{\rm other}}{4\pi}\right).
$$

A mean-weight bud has diameter $D_0=1.5$ point units at full growth.
We set its central optical depth to one. A ray at fraction $b$ of the
projected radius travels a chord $\ell=D_v\sqrt{1-b^2}$ for $0\le b\le1$.
With zero incident radiance at the far end of that chord, the homogeneous
[equation of transfer](https://www.pbr-book.org/4ed/Light_Transport_II_Volume_Rendering/The_Equation_of_Transfer)
has the solution

$$
\frac{dL_c}{d\ell}=\frac{S_c-L_c}{D_0},\qquad
L_c(b)=S_c\left(1-e^{-\ell/D_0}\right).
$$

These are normalized scene units. The model holds the illumination
constant inside each small bud and accounts for extinction along its
chords. WebGL evaluates the solution per fragment. Canvas interpolates
radial samples at device-pixel spacing. Both sample the axial ray in
the center pixel and stop at the projected boundary.

For display, consider buds whose centers fall inside the camera
frustum. Their maximum center luminance sets the frame's white point
$W=\max_v Y(L_v(0))$. For $W>0$, the
Reinhard mapping sends ray luminance $y=Y(L_v(b))$ to

$$
T(y)=\min\left(1,\frac{y+(y/W)^2}{1+y}\right).
$$

The mapped luminance sets all three display channels. Since $T(W)=1$,
the brightest core reaches logo white (`#fff`). Shorter chords fade
toward the rim. The white point affects display only. The ambient field keeps
its fixed normalization.

## Supply a different point cloud

The [solver](model.js) accepts arbitrary Cartesian positions and multiple
roots. It has no dependency on Three.js, a spectral bank, or a browser.

```js
import { createColony } from './model.js';

const colony = createColony({
  roots: [[0, 0, 0]],
  attractors: [
    { position: [0, 0.3, 0] },
    { position: [0.3, 0.5, -0.1], weight: 0.8 },
    { position: [-0.2, 0.6, 0.2], weight: 1.2 },
  ],
  influence: 0.5,
  step: 0.04,
  kill: 0.06,
  inertia: 0.2,
  maxSteps: 64,
  maxNodes: 256,
});
while (!colony.done) colony.advance();
```

Each generation assigns every active target within the influence radius
to its nearest eligible node. Supply `eligible` on a target to restrict
it to a list of zero-based root indices. Omitting it admits every root.
An empty list admits none. Equal distances favor the older node index.

A node averages the unit directions of its assigned targets by positive
weight, adds optional inertia along its incoming tangent and a bias
vector, then takes one fixed step along that result. All parents vote
before any child enters the next generation. The kill radius includes
its boundary. Only new nodes can improve nearest distances. The solver
groups targets that share an eligibility list. For sparse lists it
scans only the targets assigned to the current lineage.

Read `nodes` in birth order. Each node holds its position, parent index
and birth generation. A parent index of −1 denotes a root. `active` uses
the input order, and `remaining` counts unresolved targets. The stopping
reason distinguishes complete capture, a stall, and either resource limit.
The general solver defaults to `splitOnStall: false`. Even with splitting
enabled, targets with no eligible parent or with every permitted endpoint
occupied can remain active.

Supply `onGrowth(childIndex, voterIndices)` to record the input targets
that voted for each accepted child. A target can help create a child and
remain active after that step. Capture and voting are distinct events.

## Draw a recorded generation

[The trace](trace.js) runs the solver once. For a node at index `i`,
`trace.votes[i]` refers to the targets that drove its creation. Roots
have empty vote lists. The trace also records each node's birth and each
target's capture generation. Uncaptured targets retain an infinite capture
time. The last birth sets the end of the animation, even if the solver
takes another iteration to detect a stall.

All 58 roots grow. No targets are captured at generation zero.
The run consumes all 3,306 targets by generation 45, with 11,603 nodes,
11,545 tree curves, 1,653 connections between trees and 1,890 buds.
Each bud has one source prime. All 58 sources reach terminal tips.
Previous bud addresses remain valid Spec Z pages. The
[shared memory migration](../../README.md#collective-storage) preserves
compatible evidence over the new graph.

After running `npm --prefix source/web run generate` at the repository
root, reproduce the counts from `source/web/`.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { treeField } from './src/colonization/field.js';
import { growthTrace } from './src/colonization/trace.js';
import { spatialTrace } from './src/colonization/spatial.js';
import { branchSignals } from './src/colonization/signals.js';

const state = JSON.parse(readFileSync('.generated/colony.json', 'utf8'));
const field = treeField(state);
const trace = spatialTrace(growthTrace(field));
const buds = branchSignals(trace).flatMap(({ leaf }, i) =>
  leaf && i >= trace.roots ? [trace.votes[i].map(t => t.label)] : []);
console.log({
  ordinates: state.ordinates, selections: state.incidences,
  selectedPrimes: state.primes.length, targets: field.attractors.length,
  roots: trace.roots, collisions: field.collisions,
  growingRoots: new Set(trace.nodes.map(n => n.parent)
    .filter(i => i >= 0 && i < trace.roots)).size,
  initialCaptures: trace.targets.filter(t => t.death === 0).length,
  nodes: trace.nodes.length, segments: trace.limbs.length,
  buds: buds.length, primesAtBuds: new Set(buds.flat()).size,
  mixedBuds: buds.filter(labels => new Set(labels).size > 1).length,
  active: trace.remaining, lastBirth: trace.duration,
  iterations: trace.iteration, reason: trace.reason,
});
JS
```

`visibleAt(trace, time)` selects completed edges, the fraction of the
next generation to draw and the number of captured targets. The solver fixes the
positions and the capture clock before interpolation.

### Fibonacci joints

Each branch leaving a root starts along its first chord. For each child,
bisect the parent's tangent and the unit direction of the new chord.
An exact reversal uses the chord direction. A joint at depth $d$ has
tangent $T_d$, solver step $s$ and handle vector

$$
H_d=\frac{s}{2}\frac{F_{d+1}}{F_{d+2}}T_d,\qquad F_1=F_2=1.
$$

The ratios start at $1,1/2,2/3,3/5,5/8$. Depth counts parent links,
including branches born after a stalled step. For an edge from $P$ to
$Q$, the cubic has controls $P,P+H_P,Q-H_Q,Q$. In the reference geometry, every
incident curve at a non-root joint shares derivative $3H$, including at
forks. On the harmonic tree the same formula uses the smaller of the
shortest incident chord and the distance to the unit sphere for $s$.
Root controls use the midpoint of the first chord.
The resulting arc lengths depend on the shape of each turn. The complete
reference control hull lies in the unit ball on the production bank.

[Rendering](render.js) uses [de Casteljau subdivision](curves.js) to reveal a growing
curve. The bud follows the exact tip. Both renderers split lit connections
at their [light profile knots](#light-from-shared-zeros). WebGL samples
each tree curve at six parameter values. The [vertex shader](lens-material.js)
also transforms the tangent by the derivative of the lens map so the strip
stays perpendicular to the apparent curve. Canvas 2D uses a screen cubic
through the projected endpoints with handles adjusted for perspective.
For longer connections between trees it projects successive samples
of the curve through the lens.
The two renderers share widths, opacities, point positions and the camera.
Replay restores the previous partial curves before evaluating a new cut.

### Rotation and viscosity

#### Vortex time and spherical motion

For the offline helix, the [prime loop sum](vortex.js) gives the rotation per axial unit
$\omega=\operatorname{Im}Z/\operatorname{Re}Z$. The [zero current](#how-the-zeros-drive-the-vortex)
sets the signed axial displacement $s=Jt$ in active time $t$.
Writing $w=x+iy$, a free trajectory and its velocity per active second are

$$
\Phi_s(w,z)=(e^{i\omega s}w,z+s),\qquad
\mathbf U(x,y,z)=J(-\omega y,\omega x,1).
$$

The [clock](drive.js) caps each animation step at 0.1 model seconds.
The [stage](../components/canvas-stage.js) discards time spent in a
hidden tab. The live fluid starts at rest. Each bud contributes to
the gravity field. Moving buds transfer momentum to the grid through
drag. The surface follows the vorticity of that flow.

The [surface solver](sphere-flow.js) samples the normal component of
vorticity with centered differences at the fluid mesh spacing $h$.
For a unit direction $\mathbf n$ and radius $R$, it uses a
[stream function on the unit sphere](https://arxiv.org/pdf/2412.08182#page=3)
with sign checked against the offline helix,

$$
-\Delta_{S^2}\chi=\mathbf n\cdot(\nabla\times\mathbf u)(R\mathbf n),\qquad
\dot{\mathbf n}=a(R\mathbf n)\,\nabla_{S^2}\chi\times\mathbf n .
$$

The solver drops the constant mode and divides each remaining harmonic
by $\ell(\ell+1)$. It resolves wavelengths down to two mesh spacings
along a great circle, retaining at least degree one for rigid rotation.
For maximum degree $L$ the quadrature uses $L+1$ Gauss–Legendre
latitudes and $2L+1$ equally spaced longitudes. The derivative of the
Legendre addition kernel evaluates the rotation at each root. Uniform
translation contributes zero vorticity. At unit clock rate the surface
flow preserves area, avoiding artificial sinks where roots collect.
A spatially varying [metric factor](#how-gravity-changes-the-view) $a$
changes traversal speed. For a time-independent factor the preserved
surface measure is $dA/a$.

Each fluid substep turns the root by Rodrigues rotation and samples
the rotation and local rate again at the midpoint for the full step.
Renormalization removes radial roundoff. Resizing changes the radius
while retaining each direction. The updated branch starts drive the
same junction solve as moving tips. Replaying growth leaves the flow
running. A pause stops both the metric history and the surface solve.

#### Where the frame runs

The [build](../../scripts/build-kernels.mjs) embeds eight Rust WebAssembly
modules in both the live and offline drawings. The [loader](kernels.js)
compiles each once per thread and gives each solver its own memory.
JavaScript coordinates input, camera fitting, simulation steps, curve
construction and WebGL submission. It provides the scalar fallback
on devices without WebAssembly or SIMD support.

The live 16³ [staggered grid](../../kernels/mac.rs) uses double precision
for metric coefficients, advection, viscosity, pressure projection,
residuals and velocity samples. The [pressure inverse](../../kernels/fluid.rs)
computes pairs of independent Hartley modes with SIMD while retaining
the summation order. Other grid sizes use the general transform.
The [bud exchange](../../kernels/exchange.rs) gathers face velocities,
computes drag and curved transport, returns impulses to the grid,
advances positions and solves for branch junctions. The
[gravity solver](../../kernels/gravity.rs) builds the mutual tree and
resolves contacts. The [metric kernel](../../kernels/history.rs) uses
the same deposits for instantaneous and delayed density, computes
the gradient and integrates the lens. Padding the periodic grid with
its first plane along each axis lets the lens sample across seams with
fixed offsets. SIMD evaluates the first two components together with
the same eight weights and addition order. The [surface kernel](../../kernels/surface.rs)
transports the roots using the same fluid and local clock.

The synchronous [direct light pass](../../kernels/receivers.rs) bins receivers at the
mean emitter diameter and reuses shared wire joints. The
[ambient pass](../../kernels/lighting.rs) evaluates every overlapping
pair. For 128 or more sources it interpolates a table of the original
quadrature in radius ratio and separation, with separate tables for
containment and partial overlap. This approximation only affects light.
The dense heat grid spans at most 47 cells per axis. Beyond that box
the same diffusion stencil applies separately to each signed contribution.
An escaping bud therefore keeps its local lighting without allocating a
grid across the empty space back to the disk.

On WebGL2 with linear float filtering, the [bridge vertex shader](bridge-light.js)
samples the spatial field with eight trilinear reads per vertex. Curves
that can receive exterior light use batched profiles. The
[Wasm sampler](../../kernels/diffusion.rs) handles synchronous frames,
Canvas and devices without float filtering.
When the lattice is available, only curves whose control hulls reach
the exterior need [profile texture rows](bridge-profiles.js). An instance
attribute maps each curve to its row without reordering translucent lines.

On WebGL2 devices with linear float filtering and at least four logical
processors, a [bounded worker pool](frame-pool.js) prepares geometry,
interference and lighting in parallel. Each worker receives a snapshot
of a single completed step. The camera matrices, deflection field,
point colors and active light fronts travel with that frame. The GPU
draws the results in simulation order. A worker cannot advance the
fluid or write into the solver's memory. The maximum number of pending
frames is the smaller of seven and the processor count minus two.
Pause, replay, resize and reduced motion clear pending work and draw
synchronously. Canvas and browsers without workers use the synchronous
renderer throughout.

On devices with hardware WebGPU, each worker prepares the source
geometry, contact flags and signed fronts in double precision. The
[pair sweep](gpu-pairs.js) uses the same Wasm support tests as the
synchronous integrator. It assigns every overlapping pair and single
source to a lattice cell or the exterior list. The [compute passes](gpu-lighting.js)
then run asynchronously on the GPU.

* [Emission and transport](gpu-light.js) apply the local clock rate and
  phase. Bit masks reject disjoint support intervals before direct
  receivers sum the surviving sources in lamp order.
* [Interference](gpu-interference.js) uses the same two overlap charts.
  Each workgroup spreads up to 64 signed terms onto 64 neighboring
  voxels. A second pass sums the blocks in a fixed order.
* [Diffusion](gpu-diffusion.js) applies four heat steps along each axis.
  [Exterior terms](gpu-exterior.js) use the equivalent separate stencils.
  The GPU samples the field at each receiver and bridge subdivision
  and reduces the visible buds to a single white point.

The worker maps one completed result for transfer to WebGL2. Display
buffers use floating-point shader arithmetic and can round differently
from the double-precision reference. A missing adapter, device loss,
unsupported buffer sizes or fewer than 128 lamps select the CPU path.
Both paths use the same completed simulation state.

In the worker path, [wire shading](wire-shading.js) runs in the WebGL2
vertex shader. Workers sum signed waves in double precision and send
the three detected powers per endpoint. Only limbs without a wave need
the separate direct light pass. The shader computes exposure, reflected
light, coverage, highlight color and the circular color mask before
interpolating the endpoint colors. These display operations use GPU
floating point and can differ slightly in rounding from the synchronous
renderer. The solver, picking and contact triggers use their original
precision and never read these colors back.

#### Frame pacing

The [canvas stage](../components/canvas-stage.js) measures the browser's
animation callbacks, including skipped ones. The [controller](cadence.js)
estimates the refresh period $P$ from the faster cluster of recent
intervals. It measures CPU work $W$ for submitted frames and the delay
$L$ to the first callback with a clear [GPU fence](pipeline.js).
WebGL polls the fence without waiting. Canvas uses callback timing.
These are estimates of rendering opportunities and throughput. Browser
timers cannot establish the panel's native refresh rate or the
processor's peak capacity.

In parallel mode the gate aims for 60 frames per second, carrying
fractional refresh intervals on panels such as 90 Hz. The gate checks
for a free worker and polls the older of two GPU submissions. It skips
a busy slot before starting another simulation step. Submitting the
oldest ready image first lets WebGL run during the next solver tick.

For synchronous rendering an embedded WebAssembly module budgets whole
refresh intervals,

$$
B=P\max(1,\lceil W/P\rceil,\operatorname{round}(L/P)).
$$

The controller uses upper-quartile work and delay over recent frames,
and requires the 95th percentile to fit before increasing the rate.
The gate skips ordinary callbacks while the GPU is busy or the elapsed
time since submission is less than $B-P/2$. This decision precedes
simulation, geometry updates and GPU submission. Forced redraws can
bypass the gate. A JavaScript fallback uses the same rule when the
host disables WebAssembly. After a stall the stage draws once and
discards excess elapsed time. Hiding the page resets the estimates.

The [frame graph](pipeline.js) resolves dependencies recursively from
the requested output. Each pass runs at most once per accepted frame.
For example, orbit and growth are shared across the motion and rendering
passes. The motion pass reads the growth cut and simulation time.
Predictions and projected contacts affect only the rendering pass.

The [clock](drive.js) advances one reference fluid interval
$\delta=1/60$ model second per admitted parallel frame. Rounding a browser
timestamp to 16.7 ms therefore cannot split a single tick into two solves.
A frozen clock advances by zero. For conversion to wall time the parallel
path uses the observed admission rate $f$ capped at the target. The
synchronous path uses $f=1/B$ for $B$ in seconds and advances by
$\min(0.1,\lambda\Delta t)$ model seconds, where $\lambda=f\delta$. In model units light crosses one scene unit per reference
relaxation time $\tau_0=0.08$ second. In wall time the effective speed is

$$
c_\ast=1/\tau_0=12.5,\qquad c_{\rm wall}=\lambda c_\ast .
$$

For example, a display delivering a sustainable 30 frames per second
gives $6.25$ scene units per wall second. At 60 frames per second
the value is $12.5$. The conversion leaves dimensionless quantities
such as $\Phi/c_\ast^2$ unchanged. Exposure in memory uses wall seconds,
so viscosity and slip are multiplied by $\lambda$ and the release time
is divided by $\lambda$. Gesture timing remains in wall time.

#### Manual orbit

Held arrows rotate the camera at $0.8$ radians per wall second. A
brief press released between frames turns it by $0.05$ radians.
Opposite arrows cancel. Perpendicular arrows share one unit heading.
The first arrow press ends any remaining camera glide. Shift reverses
the turn immediately. Releasing the arrow keys ends the turn.
Space, visibility loss and loss of keyboard focus clear held inputs.

With two touches, the controller takes the displacement of their
midpoint from where the second finger landed, with positive axes
right and up. It normalizes this vector to obtain the same heading
as the corresponding arrow combination. A stationary midpoint at the
starting position leaves the camera still. Moving the fingers equally in
opposite directions leaves the midpoint unchanged. The arrow keys
take precedence while held.

A third finger reverses the turn just like Shift.
The first two contacts still determine the heading. When either of
them lifts, the controller shifts the midpoint origin by the change
in midpoint between the old and new pairs. This preserves the steering
vector and the current speed as the sign returns to positive.
Returning to one finger ends the turn and sets a fresh orbit origin
at the remaining finger.

The fourth touch triggers the same pause or resume as Space. The
controller ignores movement and changes in finger count until all
fingers lift. Lifting them one at a time cannot start a turn or
pause the scene again.

Direct pointing and paused camera inspection retain their own
response $\dot{\mathbf v}=(\mathbf u-\mathbf v)/\tau$ with
$\tau=0.32$ wall seconds. For a pointer moving by $(\Delta x,\Delta y)$ CSS pixels over
$\Delta t$ wall seconds, the uncapped target is

$$
\mathbf u=\frac{\pi}{\min(W,H)\Delta t}(-\Delta x,\Delta y).
$$

At the reference orbit radius $r=5.8$ the pointer speed limit is
$\Omega_{\max}=c_\ast/r\approx2.155$ radians per wall second.
Holding Shift negates the pointing target. Shift alone leaves a coast unchanged.

The camera integrates the timestamped segments, including samples
batched by the browser. For constant $\mathbf u$, the velocity change
is $\Delta\mathbf v=(\mathbf u-\mathbf v)(1-e^{-\Delta t/\tau})$ and
the angle changes by $\mathbf u\Delta t-\tau\Delta\mathbf v$.
Only the camera receives the pointer motion. Reduced motion
keeps direct positioning with no inertial travel on release.
Releasing the controls sets $\mathbf u=0$. Cancelling the gesture
or losing focus clears the remaining motion.

During a coast, [camera decay](dynamics.js) uses the bud masses $m_i$
and drag coefficients $\zeta_i=3\pi\nu_0 D_i$ at reference viscosity
$\nu_0=0.035$. A change in [fluid viscosity](#gravity-driven-flow)
leaves the camera response unchanged.
For a bud at rest position $\mathbf X_i$, averaging the squared lever
arm over the three axes gives $r_i^2=2\lVert\mathbf X_i\rVert^2/3$.
The flick response is independent of the viewing angle. The rigid rotation approximation holds these reference
positions fixed while the fluid moves the branch tips.

$$
I=\sum_i m_i r_i^2,\quad B=\sum_i\zeta_i r_i^2,\quad
I\dot v=-Bv,\qquad \tau=I/B.
$$

Only buds reached by growth contribute. A growing bud contributes
$N_i(f)/W_i$ of its full mass and the cube root of this ratio of its
full drag. The solver adds these terms to cumulative sums for the
completed generations. With no lever arm it uses
the reference relaxation time of $0.08$ seconds. For a fixed
tree the remaining turn is $\tau v_0$ radians at release speed $v_0$.

#### Offline spiral disk

The [disk experiment](galaxy.js) tests a kinematic density wave at
a supplied speed fraction $\beta$. The site and portable export
exclude this module. In the live scene, gravity and the coupled fluid
determine any clustering. The solver imposes no disk or spiral pattern.

Let $q=\beta^2$, $R$ be the current [zero sphere radius](#from-the-shadow-to-the-tree),
$D_0$ the reference bud diameter and $a=D_0/R$. In units of the
resting observation radius, the radial scale $s$ and thickness $h$ obey

$$
s=1-q+qR,\qquad
h^2=(1-q)+q\frac{a^2}{1+a^2}.
$$

For a harmonic vertical acceleration $-\nu_z^2 z$ and constant vertical
dispersion $\sigma_z$, the balance
$\sigma_z^2\partial_z\rho=-\rho\nu_z^2z$ gives a Gaussian profile
with scale height $\sigma_z/\nu_z$. This motivates scaling height
with dispersion. The chosen split leaves a finite core scale at
full speed. The actual height distribution comes from the tips.
See [vertical disk structure](https://jupiter.astr.tohoku.ac.jp/~hidekazu/lecture/astrophys_fluid_dyn_en.pdf#page=60).

For each terminal bud $b$, the [spectrum builder](bud-spectrum.js)
unites all its contact rows and counts each shared ordinate once.
The absolute phasor $Z_b=N_b^{-1/2}\sum_\gamma e^{i\gamma}$ supplies
the source. Each difference $P_{bk}=C_b[k]-C_b[k-1]$ of its cumulative
curvature response gives the adjacent-pair power at delay $k\Delta t$.
The same [flow solver](flow.js) that transports the zeros supplies
the revealed mass $M_b$, current tip $(x_b,y_b,z_b)$ and fluid velocity
$\mathbf v_b$. Write $J_b=x_bv_{by}-y_bv_{bx}$ and
$\omega_b=J_b/(x_b^2+y_b^2+D_0^2)$.

Use [log-polar Fourier analysis](https://doi.org/10.1088/0004-6256/148/6/133)
with material coordinates $(r_b,\theta_b)$ taken before disk deformation.
This prevents the last frame's arm pattern from seeding its own fit.
With $u_b=\tfrac12\log[(r_b^2+a^2)/(1+a^2)]$, the complex amplitude is

$$
A(m,p)=\sum_b M_b Z_b e^{-i(m\theta_b+p u_b)}
    \sum_{k\ge1}P_{bk} e^{-im\omega_b k\Delta t}.
$$

Every positive integer order $m$ competes on the same basis. The
radial frequencies $p=2\pi j/L$ span both signs and zero, with
$L=\tfrac12\log(1+a^{-2})$. A wavelength at the rim must span two
grid cells, giving $m^2+p^2\le(\pi R/\Delta x)^2$. The largest
$|A|^2$ selects the order. A Newton step using the first two radial
frequency derivatives refines the pitch inside that Fourier cell and
the grid limit. The phase follows its first derivative. When there is
no response, the cloud flattens without any imposed arms.

The rotation angle $\Phi$ integrates
$\dot\Phi=\sum_b M_bJ_b/\sum_b M_b(x_b^2+y_b^2)$. A crest satisfies
$m(\theta-\Phi)+pu+\arg A=0$ modulo $2\pi$. Thus the angular slope
in softened log radius is $-p/m$. The pitch can change continuously
and can reverse sign. For a displaced tip use this same phase $\psi$,
and concentrate its azimuth by the exact angular flow

$$
K=\frac{a^2+h r^2}{a^2+r^2},\qquad
\tan(\psi'/2)=K\tan(\psi/2),\qquad
(r',\theta',z')=(sr,\theta+(\psi'-\psi)/m,shz).
$$

The implementation uses the continuous angle difference. Because
$K>0$, points keep their order around each ring. When the strongest
mode changes, the previous map relaxes into the next over the reference
Stokes time. At rest the original geometry returns exactly.
The material spring offsets remain separate from this deformation.
The [flow solver](flow.js) samples the grid and deposits mass at the
mapped tips. It solves the junctions against the unchanged spherical
anchor constraint. The same world positions supply volumetric light,
projection and contact detection. Wire opacity scales with $h$. Tip opacity is unchanged.

#### Gravity from the buds

The [view](view.js) enables `freeFall` and sets `gravityStrength = 1`
in [scene units](dynamics.js). Each bud contributes the same
[mass](#two-way-momentum-exchange) $m_b$
that sets its inertia. Its source follows the moving Bézier tip during
growth and the displaced endpoint thereafter. Rewinding removes the
unrevealed mass. A bud outside the frame or the circle still gravitates.

Each terminal vote carries the number of unordered pairs of observations
shared by its two primes. Add these integers over the votes to get $W_b$.
In the [spatial trace](spatial.js), the first pair arrives as the tip
emerges. The [mass rule](dynamics.js) is

$$
\mu=\frac{m_0}{\bar w},\qquad
N_b(f)=\lceil fW_b\rceil,\qquad m_b=\mu N_b(f).
$$

The full scene has 1,890 buds with 224,177,354,731 occupied units in
total. Each unit contributes about $6.25749\times10^{-12}$ in scene
mass units. A vote counts once at its tip, regardless of how many
ancestors carry the same signal. Tip interpolation remains continuous.
Rounding after distributing mass to cells would break that balance.
Inputs without the spatial trace can still use continuous weights.

#### Initial angular momentum

The [initializer](accretion.js) uses the full cloud's reference positions
and mature masses. At each tip it averages the normalized phase marks
of its source primes, weighted by the collision counts of their votes.
The real and imaginary components of these marks are `x` and `y`.
Each component weights a separate mass dipole about the cloud's center
of mass. The cross product of the two dipoles sets the initial rotation
axis. A common shift of all phases leaves that axis unchanged.

The sign of the [zero current](#how-the-zeros-drive-the-vortex) $J$
sets the direction of rotation. As a modeling choice, the initializer
sets the rotational virial ratio to $|J|$, about 0.483 for this bank.
It scales the initial angular speed so that twice the rotational kinetic
energy is that fraction of the magnitude of the gravitational virial
computed from the mutual forces. Zero current or a degenerate axis
gives zero initial spin.

The solver computes these velocities once when the scene loads. Each
bud takes its tangential velocity at birth with no change to its
position. Rewinding past a bud's birth
restores that initial condition for replay. No later step drives the
cloud toward a target speed or axis. Pausing preserves its momentum.

#### Free fall and accretion

The [mutual gravity solver](mutual-gravity.js) treats the buds as an
isolated cloud. It computes nearby pairs directly with Plummer softening
to limit the force at short distances. The softening length combines
the reference radius and diffusion length in quadrature. Distant groups
share a second-order approximation that includes the tidal gradient
and its reaction on both group centers. This lets regions exchange
angular momentum without the gravity calculation adding a net torque.

Tidal torques redistribute the initial angular momentum, while drag
and [inelastic contacts](#inertia-of-each-prime-bud)
dissipate energy. A rotating accretion disk requires enough angular
momentum to support orbits as material falls inward. A cloud can also
collapse into clumps. The model prescribes no orbital plane,
central mass or final shape. The branch geometry follows the buds.

#### Filtered gravity on the grid

For fluid pressure and the delayed metric, the [particle-mesh solver](gravity.js)
distributes each mass to the eight surrounding cell centers with
trilinear weights $W_{ib}$.
On the fluid's periodic cube of side $B=2.5$ with spacing $h=B/16$,
the density and potential satisfy

$$
\rho_i=\frac{1}{h^3}\sum_b W_{ib}m_b,\qquad
\Delta_h\Phi=4\pi G\,F(-\Delta_h)\left(\rho-\frac{\sum_b m_b}{B^3}\right),
\qquad \langle\Phi\rangle=0.
$$

The periodic Laplacian sums to zero, so the solver subtracts the
mean density. This also removes the uniform fluid's contribution.
The [Poisson solver](poisson.js) labels a mode by its three periodic
integer indices $k$. On a grid with $n$ cells per side the eigenvalue
of $-\Delta_h$ is $\lambda_k=4\sum_j\sin^2(\pi k_j/n)/h^2$.
The [gravity filter](gravity.js) pairs the reference radius $R=D_0/2$
with the viscous diffusion length $L_\nu=\sqrt{\nu_0\tau_0}$.
Let $s=L_\nu/R$ and $z=\lambda R L_\nu$. The reciprocal map
$\kappa\mapsto-1/\kappa$ exchanges the levels $is$ and $i/s$.
Exchanging the levels leaves the response unchanged,

$$
F(\lambda)=\frac{1}{(1+zs)(1+z/s)}
=\frac{1}{(1+\lambda L_\nu^2)(1+\lambda R^2)}.
$$

This is a choice of two smoothing scales. The operator acts identically
on every vector in a given eigenspace, so rotating a degenerate basis
cannot change the result. It commutes with lattice translations.
The gain is one at zero frequency, about 0.982 at the first nonconstant
mode and 0.391 at the highest mode on the public grid. The potential's
constant mode is fixed separately by its zero-mean gauge. The pressure
inverse never uses this filter.

Centered differences give $\mathbf g_i=-\nabla_h^{\rm c}\Phi_i$.
In the [offline tether model](#offline-tether-model), each bud samples
$\mathbf g_b=\sum_i W_{ib}\mathbf g_i$. Matched weights and an
antisymmetric derivative give zero self-force and opposite pair forces
to roundoff. These forces can point away from the line between the
buds, creating a grid-dependent torque. The live view uses
[mutual gravity](#free-fall-and-accretion) for direct attraction.
See [Teyssier on particle-mesh gravity](https://www.physics.unlv.edu/~rthompson/summerschools/HIPACC10/rteyssier/lecture_gravity.pdf#page=11).

#### A local response for each bud

The [build](bud-spectrum.js) reads the final votes that grew bud $b$.
For every vote connecting $p$ and $q$, it takes the same shared zeros
$S_p\cap S_q$ as the [light calculation](#light-from-shared-zeros).
Merge these sets into a single increasing sequence
$\gamma_0,\ldots,\gamma_n$, counting a height once even if it appears
in multiple votes. Two buds with the same set of undirected contacts
share a response table. Each retains its own position and mass history.

Unfold the heights with $N(t)=x(\log x-1)$, $x=t/(2\pi)$. Use the
mean spacing $\mu_b=[N(\gamma_n)-N(\gamma_0)]/n$ of this bud alone.
One local mean spacing corresponds to the reference bud relaxation
time $\tau_0=0.08$ seconds. The delay and power of each adjacent pair are

$$
d_j=\tau_0\frac{N(\gamma_j)-N(\gamma_{j-1})}{\mu_b},\qquad
P_j=\frac{|e^{i\gamma_j}+e^{i\gamma_{j-1}}|^2}{2}
   =1+\cos(\gamma_j-\gamma_{j-1}).
$$

Spacings determine when a pair contributes. The original phases determine
how strongly it contributes. Equal phases give power two and opposite
phases give zero. The build stores the cumulative response at intervals
$\delta=1/60$ second through the last occupied interval,

$$
F_b(k\delta)=\frac1n\sum_{j=1}^n P_j\,\mathbf 1_{\{d_j\le k\delta\}}.
$$

Between samples the solver interpolates linearly. Beyond the last delay
the curve stays at the mean coherent power of the pairs. This preserves
phase differences in the strength of the steady field as well as in its
onset. In this build 1,890 buds use 1,464 tables spanning 24,506,542
adjacent gaps across those tables. A height can contribute to several
buds. The final responses range from 0.92757 to 1.92897 and the longest
table reaches its final value at 1.4 seconds.

For each stored time interval $r$ with ages $s_r$ to $s_{r+1}$, the
[solver](metric-sources.js) uses that interval's mass and eight trilinear
weights to form the effective density at cell $i$,

$$
\rho_i^{\rm eff}
=\frac{1}{h^3}\sum_b\sum_r
m_{br} W_{ibr}\,[F_b(s_{r+1})-F_b(s_r)] .
$$

Each delayed contribution stays at the bud's earlier position.
The [metric](spacetime.js) uses a second periodic Poisson solve on
the combined density,

$$
\Delta_h\overline\Phi=4\pi G\,F(-\Delta_h)(\rho^{\rm eff}-\langle\rho^{\rm eff}\rangle).
$$

The instantaneous grid potential $\Phi$ enters hydrostatic pressure.
A newly opened scene starts with a stationary history. Only
simulation time ages it. During a rewind the direct force follows the
revealed mass immediately while the metric retains each bud's earlier
contributions for its own response duration.
The conversion of spectral power to effective density and spacings to
delays is a modeling choice for this scene.

#### How gravity changes the view

Use coordinates $(c_\ast t,x,y,z)$ with $c_\ast=1/\tau_0=12.5$ in
scene units. Set $\psi=\overline\Phi/c_\ast^2$. For $|\psi|\ll1$, the
weak-field line element is

$$
ds^2=-\alpha^2 c_\ast^2\,dt^2+\beta^2 d\mathbf x^2,\qquad
\alpha=\sqrt{1+2\psi},\quad\beta=\sqrt{1-2\psi},\quad a=\alpha/\beta .
$$

The lapse $\alpha$ maps coordinate time to a stationary observer's
proper time. The spatial factor $\beta$ converts coordinate distances
to proper lengths along all three axes. Their ratio converts local
velocity to coordinate velocity for fluid advection and root motion.
The same lapse scales [light intensity](#diffuse-3d-interference).
For diagnostics the model evaluates
the linearized Riemann tensor from second differences in space and
backward differences in time, including mixed derivatives. The
[tests](../../test/colonization-spacetime.test.mjs) check all six
coordinate planes and tensor symmetries. The model takes a sequence of
weak-field snapshots. It omits strong lensing, changes of the field
during each ray's flight and the nonlinear evolution of Einstein's
equations.

For a source at $\mathbf x$, let $\mathbf n$ point toward the camera.
The [lens](lensing.js) samples $\mathbf g=-\nabla_h^{\rm c}\overline\Phi$ along the straight
ray (the [Born approximation](https://sites.astro.caltech.edu/~george/ay127/readings/Bartelmann_GravLensing.pdf#page=8)).
Let $\ell$ be distance from the source and $L$ the distance to the
nearer of the eye and the box boundary. The apparent position is
$\mathbf x+\delta\mathbf x$, with

$$
\mathbf g_\perp=\mathbf g-\mathbf n(\mathbf n\cdot\mathbf g),\qquad
\delta\mathbf x=-\frac{2}{c_\ast^2}
\int_0^L\ell\,\mathbf g_\perp(\mathbf x+\ell\mathbf n)\,d\ell .
$$

The sign describes the apparent shift. Light bends toward a foreground
mass, so a background source appears farther from that mass on the sky.
The factor of two includes both the time and space terms in the metric.
The integration stops after one box even though the field is periodic.

At each grid corner the lens uses midpoint samples one cell width
apart with a shorter final interval. Trilinear interpolation between
corners gives a continuous displacement as buds move. The view uses
the field after the latest motion step. Pausing or enabling reduced
motion holds the sources still while a manual orbit changes the rays.
WebGL and Canvas apply the displacement to buds, branches and connections
before projection. Contact with the circle uses these apparent positions
for buds and connection peaks. The fluid, mass deposition and bud contacts
use physical positions.

#### Gravity-driven flow

The [fluid](fluid.js) has unit density and starts at rest. The live
solver omits rotational forcing entirely. Specifying a zero target
velocity would still brake existing currents.

The [viscosity scale](accretion.js) uses the orbital period at unit
radius for the mature cloud's total mass. It sets the viscous diffusion
length over that period to one reference bud diameter, keeping viscosity
at or below $\nu_0=0.035$. Fluid diffusion and bud drag use the same
effective viscosity throughout growth. The gravity filter and camera
response retain the reference value.

The spatial metric $\beta^2 I$ bends the moving fluid. For each snapshot,
apply the [conformal connection](https://web.williams.edu/Mathematics/it3/texts/conformal.pdf#page=1)
to the vector $\mathbf u/\beta$ and express the result in the local
orthonormal frame. Moving the connection term to the right gives

$$
\mathbf B(\mathbf u)=|\mathbf u|^2\nabla\log\beta
-\mathbf u(\mathbf u\cdot\nabla\log\beta),\qquad
\nabla\log\beta=-\frac{\nabla\psi}{1-2\psi}.
$$

This acceleration is perpendicular to the local flow, so it changes
direction without directly doing work. With speed factor $a=\alpha/\beta$,
pressure $p$ and instantaneous potential $\Phi$, the live solver uses
the following approximation to the Navier–Stokes equation.

$$
\begin{aligned}
\partial_t\mathbf u+a(\mathbf u\cdot\nabla)\mathbf u
&=a\mathbf B(\mathbf u)-a\nabla(p+\Phi) + \nu\mathcal L_{\alpha,\beta}\mathbf u
+\mathbf f_{\rm buds},\\
\nabla\cdot(\alpha\beta^2\mathbf u)&=0.
\end{aligned}
$$

On each frozen spatial slice, a coordinate cell has proper volume
$\beta^3 h^3$. Local velocity $\mathbf u$ transports material at
coordinate velocity $a\mathbf u$. Their product gives the flux weight
$H=\beta^3a=\alpha\beta^2$.
At constant unit density the pressure force and gravity share the
same weighted gradient. In hydrostatic balance $p=-\Phi$ up to a constant. Even as
the buds move, the pressure projection absorbs the conservative field.
The connection term vanishes at zero velocity. Once fluid is moving,
spatial variation in the metric can change its vorticity. Moving buds
also stir the fluid through drag. See [Raymond on pressure and hydrostatic
balance](https://kestrel.nmt.edu/~raymond/classes/ph536/continuum.pdf#page=116).

On a staggered $16^3$ grid, pressure lives at cell centers and the three
velocity components on their corresponding faces. At each face,
average the potential of the two adjacent cells before computing $a$
and $\beta$. The normal derivative uses their difference and the two
transverse derivatives average their centered slopes. Backtrace along
$a\mathbf u$ and interpolate the transported velocity trilinearly.
Include the connection term, then apply viscous diffusion to obtain
$\mathbf u^*$. For grid spacing $h$ the time
step is at most $\min(1/60,h^2/(6\nu))$ seconds.

The [viscous operator](viscosity.js) acts on the velocity.
For local components $v_i$, the dimensionless staggered difference
$K$ approximates the connection in the coordinate direction $j$,

$$
(Kv)_{ji}\simeq h\left(\partial_jv_i+
\delta_{ij}\,\mathbf v\cdot\nabla\log\beta-v_j\partial_i\log\beta\right),
\qquad \mathcal L_{\alpha,\beta}=-h^{-2}M^{-1}K^\top C K.
$$

Here $M$ contains face values of $\beta^3$ and $C$ averages $\alpha\beta$
where differences meet. This choice dissipates kinetic energy
at rate $\nu h\sum C|K\mathbf u|^2$ on a frozen grid. The explicit
step subdivides using a bound on the largest weighted eigenvalue.
At $\alpha=\beta=1$ it reduces to the six-neighbor Laplacian.
This connection Laplacian is one possible closure. A viscous stress
based on the symmetric deformation tensor generally gives different
curvature terms, as discussed by [Chan, Czubak and Disconzi](https://arxiv.org/abs/1608.05114).

Advection uses the last completed metric. Each [substep](flow.js)
updates the fluid and bud motion, advances the metric history and
uses the refreshed metric for [surface motion](#vortex-time-and-spherical-motion).
First project the fluid without the bud reactions. After the buds
exchange momentum with the fluid, project again. Write $D$ for the
face-to-cell divergence and $G_h$ for the cell-to-face gradient.
Each [pressure projection](fluid-projection.js) solves

$$
D(Ha\,G_h q)=D(H\mathbf u^*),\qquad
\mathbf u^+=\mathbf u^*-aG_h q,\qquad q=\Delta t\,(p+\Phi).
$$

The pressure diagnostic recovers $p=q/\Delta t-\Phi$ for the last
projection. Each residual correction uses a zero-mean periodic Hartley
solve scaled by the inverse midpoint of the range of $Ha=\alpha^2\beta$.
The solve checks the maximum residual of the weighted flux and fails
explicitly if 64 passes do not converge. The matched gradient and
divergence make this an orthogonal projection in the proper-volume
inner product. See [Bridson and Müller-Fischer, chapters 3 and 4](https://www.cs.ubc.ca/~rbridson/fluidsimulation/fluids_notes.pdf)
for the flat advection and pressure scheme.

#### What the model unifies

The same occupied pairs set inertia, drag scale, gravitational sources
and the size of a bud. Both periodic grid solves use the same spectral
filter. Direct attraction uses the separate isolated gravity solver.
The delayed potential sets the clocks and distances used for fluid
transport, viscosity, projection, bud motion and optics.
These connections allow tests across the different parts of the drawing.

Quantization here means integer mass occupations and discrete gravity
modes. The reciprocal levels constrain a classical filter. They provide
no microscopic derivation, quantum states or quantized gravitational
field. The scalar potential uses a flat periodic reference mesh, and
constraints and delayed sources can exchange
energy and momentum with the scene. The simulation freezes the metric
during a step and omits the time derivative of proper cell volume,
relativistic inertia and the Einstein evolution equations. Compare the
conservative variables and fluxes in [GRHydro, section 2](https://arxiv.org/pdf/1304.5544#page=6).
The weak-field, low-speed approximation and coarse grid limit what
one can infer from the motion.

### Offline sound-driven vibrations

Only the [offline tests](../../test/colonization-flow.test.mjs) inject
the resonance model into the flow solver.

The [spectrum reader](resonance.js) measures the synthesized output after
the per-bud delays, gains, directional filters and compressor. Changes in
the local metric therefore feed back into the fluid through the measured
sound as well as through advection.

For a sample rate $S$, the FFT length $N$ is 4,096 up
to 48 kHz and 8,192 above it. Each positive bin $j=1,\ldots,N/2-1$
has frequency $jS/N$. The constant component cannot vibrate a bud.
Convert each measured level from decibels to linear power $P_j$ and
smooth it independently with a 60 ms attack and a 240 ms release.

The [resonance model](resonance.js) uses the revealed volume
$V=N_v(f)/\bar w$ and relative diameter $d=V^{1/3}$. The linearized
tether stiffness scales as $d^2$ and mass scales as $d^3$. The peak
of the bud's velocity response therefore occurs at

$$
\omega_b=\sqrt{K_b/m_b}=\sqrt{3.5/0.08}\;V^{-1/6}.
$$

A 64-fold increase in volume lowers the frequency one octave. The
model slows audio frequencies by a fixed ten octaves to resolve
the oscillation on the fluid clock. Each bud's peak in the input
spectrum is at $1024\,\omega_b/(2\pi)$ Hz. Frequencies away from the
peak still contribute.

For $w_j=2\pi jS/(1024N)$ and $\tau_b=m_b/\gamma_b$, the squared
velocity response of a damped spring, normalized to one at the peak,
gives the total power

$$
E_b=\sum_{j=1}^{N/2-1}
P_j\frac{w_j^2}{w_j^2+\tau_b^2(w_j^2-\omega_b^2)^2}.
$$

The solver evaluates this sum once per distinct visible volume per
frame. Viscosity controls the width of the response. The amplitude
$A_b=\sqrt{E_b}/(0.01+\sqrt{E_b})$ reaches half strength at −40 dB.
Pressure acts over the bud's relative cross section along the
undeformed terminal tangent $\hat{\mathbf t}_b$. With unit reference
acceleration in model units, the force is

$$
\mathbf F_{b,\rm sound}=m_0d^2 A_b\cos(\phi_b)\hat{\mathbf t}_b,
\qquad \dot\phi_b=\omega_b.
$$

Integrate the cosine over each coupling substep. The phase stays
continuous as the branch grows. The fluid receives the opposite impulse
at the moving tip. When both sources fall silent in this offline
experiment, viscosity damps the acoustic disturbances.

### Inertia of each prime bud

Let $d=(N_v(f)/\bar w)^{1/3}$ be the diameter relative to a bud of mean
weight. The [bud dynamics](flow.js) assume constant density, mass
proportional to $d^3$ and linear drag proportional to $\nu d$. The
resulting [Stokes relaxation time](https://pure.tue.nl/ws/portalfiles/portal/3658357/729780.pdf#page=23)
scales with $d^2$. At equal local velocity a bud with eight times
the volume has four times the relaxation time.

The hydrostatic pressure gradient produces [buoyancy](https://courses.washington.edu/mengr537/Lecture_Notes/DynamicsParticlesNonHomogeneousFlow.pdf).
For a spherical bud of model diameter $D_b$ in unit-density fluid, the
displaced fluid has mass $m_{{\rm f},b}=\pi D_b^3/6$. The solver reduces
the gravitational load by the displaced mass fraction. It applies both
sides of each mutual interaction over the same coordinate time interval.

The [connection](dynamics.js) bends the bud's local velocity with a
speed-preserving Cayley step. The solver combines the gravitational
impulse with implicit drag, using the bud's proper time for drag.
It records the drag reaction on the fluid. After contacts it converts
local velocity to coordinate velocity using the lapse divided by the
spatial stretch.

The [contact solver](accretion.js) checks nearby pairs using their
finite radii and predicted travel. Equal and opposite impulses along
the line of centers limit how fast the buds can close the gap. Sliding
remains free. The solver allows overlap already present at the reference
positions and relaxes additional compression over a finite time.

#### Offline tether model

The original attachment experiment uses the grid gravity gradient and
an elastic return force. The live view omits this spring and its
extension limit.

Use coordinate displacement $\mathbf s$ from the resting tip,
local bud velocity $\mathbf v$ and sampled fluid velocity $\mathbf u_b$.
For one exchange, hold the tip's lapse and stretch fixed.
Proper time advances by $dT=\alpha_b\,dt$ and the local tether extension
is $\mathbf r=\beta_b\mathbf s$. With optional test force $\mathbf F_b$,
the local attachment model is

$$
\frac{d\mathbf s}{dt}=a_b\mathbf v,\qquad
\tau\frac{d\mathbf v}{dT}=\frac{\tau}{\beta_b}\mathbf B(\mathbf v)+\mathbf u_b-\mathbf v
+\frac{\mathbf F_b+(m_b-m_{{\rm f},b})\mathbf g_b/\beta_b}{\gamma_b}
-\frac{k\mathbf r}{1-\lVert\mathbf r\rVert/L}.
$$

Use $\tau=0.08d^2(0.035/\nu)$, $k=3.5d(0.035/\nu)$ and $L=0.2$.
The tether's stiffness before division by drag scales with its cross
section. First rotate the velocity around $\mathbf v\times\nabla\log\beta$
with a norm-preserving Cayley step. Then integrate drag and the tether
implicitly over the local time interval. The updated proper extension
stays below $L$. This local spring approximation uses one metric sample
along the entire tether.

### Two-way momentum exchange

For each visible bud $b$ the [solver](flow.js) assigns a model diameter
$D_b=0.025d_b$. The reference diameter is half a growth step, independent
of camera zoom and pixel density. Set

$$
\gamma_b=3\pi\nu D_b,\qquad
m_b=m_0 d_b^3,\qquad
m_0=0.08\,(3\pi)(0.035)(0.025).
$$

The relaxation time $\tau_b=m_b/\gamma_b$ varies with the effective
viscosity. Mass follows the collision-weighted volume already revealed.
A hidden bud has no mass or drag contribution.

For a time increment $\delta t$, freeze the current bud positions
$\mathbf x_b$ for the batch. A partially grown bud uses the moving
Bézier tip. Use trilinear interpolation $I_b$ from the eight neighboring
faces of each projected velocity component. The bud sees
$\mathbf u_b=I_b\mathbf u$.
The drag impulse on the bud and its reaction on the grid are

$$
\mathbf J_b=\alpha_b\delta t\,\gamma_b (\mathbf u_b-\mathbf v_b^{+}),\qquad
\delta t\,\mathbf f_{\rm buds}=-\frac{M^{-1}}{h^3}\sum_b I_b^\top\mathbf J_b .
$$

Here $\mathbf v_b^{+}$ is the velocity after gravity and implicit
drag, before contacts. Contact impulses pass directly between buds.
Only the offline experiments can add a pressure pulse to this exchange.
All buds read the same fluid state.
The [grid](fluid.js) accumulates the reactions before changing velocity.
The same weights interpolate and distribute the force, including across
the periodic seams. See [Horwitz, chapter 4](https://web.stanford.edu/group/tfsa/TF_reports/TF-166_Horwitz.pdf#page=227)
for the consistency condition on these weights.

For each component, the weights sum to one. Multiplying by the unit-density
face mass $\beta^3 h^3$ and summing therefore returns $-\sum_b\mathbf J_b$
before projection. In flat space the periodic pressure gradient telescopes.
In a curved slice the weighted gradient can exchange coordinate momentum
with the prescribed geometry.

When the summed lapse-weighted drag assigned to a face exceeds its mass divided by the
time step, subdivide the exchange. Recompute the stencils and the bound
after each substep. This keeps the explicit fluid reaction stable even
when several buds pass through the same cell.

Interior joints minimize the sum of squared displacement differences
along edges, subject to the spherical root constraints and moving bud endpoints.
Eliminate children in reverse birth order and substitute forward.
The change in each chord adjusts its terminal handle in the same
Fibonacci proportion. Each child uses the opposite handle at the fork,
keeping a shared derivative. Space freezes the simulation. Reduced
motion keeps the completed geometry at rest.

## Replace or remove the view

The [entry](entry.js) passes the selected state to [presentColony](view.js).
The default `bankField` reads the packed collision graph. Pass
`{ stylesheet, field }` as the third argument to supply another
field function. The function receives the state and settings and returns
solver inputs. To select an entirely different presentation, change the
default target in [Vite](../../vite.config.mjs). The `shell` mode builds
a bare host in `.shell/` for verification.

`host.clear()` releases the scene, GPU resources, observers, scheduled
frames, input handlers and shadow stylesheet. The
[canvas lifetime](../components/canvas-stage.js) also handles resize
and cleanup for the optional helix. The logo and footer live outside
every view.

[Verification](../../test/README.md) · [K₀ and support](../k-theory/README.md)
