import * as THREE from 'three';
import { CarState, TrackData } from '../types';
import { sampleTrackAt } from './trackGenerator';

export interface DrivingInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  handbrake: boolean;
}

export function createInitialCarState(): CarState {
  return {
    s: 0,
    lat: 0,
    headingOffset: 0,
    speed: 0,
    latVel: 0,
    steerAngle: 0,
    throttle: 0,
    brake: 0,
    handbrake: false,
    drifting: false,
    driftIntensity: 0,
    gear: 1,
    rpm: 0.14,
    longG: 0,
    latG: 0,
    brakeTemp: 0,
    shiftFlash: 0,
    drsOpen: 0,
    kerbPhase: 0,
    railHitCooldown: 0,
    railHitTimer: 0,
    railHitSide: 0,
    railHits: 0,
    topSpeedKmh: 0,
    wheelSpin: 0,
    onKerb: false,
    drsActive: false,
    lapProgress: 0,
    lapTimeMs: 0,
    sectors: [0, 0, 0, 0],
    sectorIndex: 0,
  };
}

export interface PhysicsStepResult {
  finishedLap: boolean;
  railHitIntensity: number; // >0 if hit this step
  railHitSide: number; // -1 or +1
  crossedSector: number; // 1..4 if crossed this step, else 0
  gearChanged: number; // +1 upshift, -1 downshift, 0 none
}

/**
 * Authentic Formula 1 ground-effect physics with:
 * - Speed-squared aerodynamic downforce (massive high-speed stability, trail-braking bite in hairpins)
 * - Real longitudinal & lateral weight transfer driving 4-corner suspension dive/squat/roll
 * - Progressive oversteer & smooth counter-steer drift control
 * - 8-speed seamless-shift F1 gearbox up to 316 km/h (DRS) with shift backfire pulses
 * - Glowing carbon-ceramic brake disc thermal model & serrated kerb bump oscillation
 */
export function stepCarPhysics(
  car: CarState,
  track: TrackData,
  input: DrivingInput,
  dt: number
): PhysicsStepResult {
  const safeDt = Math.min(0.05, Math.max(0.001, dt));
  const sample = sampleTrackAt(track, car.s);
  const prevSpeed = car.speed;
  const prevGear = car.gear;

  const asphaltHalf = track.roadWidth * 0.5;
  const barrierLimit = asphaltHalf + 1.42;

  car.throttle = input.throttle;
  car.brake = input.brake;
  car.handbrake = input.handbrake;

  const speedKmh = Math.abs(car.speed) * 3.6;
  const speedNorm300 = THREE.MathUtils.clamp(speedKmh / 300, 0, 1);

  // Speed-sensitive F1 steering rack: razor-quick turn-in at slow/mid speeds, surgical precision at 280+ km/h
  const steerRate = THREE.MathUtils.lerp(15.5, 9.2, speedNorm300);
  car.steerAngle += (input.steer - car.steerAngle) * (1 - Math.exp(-steerRate * safeDt));

  // DRS opens smoothly on straights & suspension bridges above 175 km/h
  const isStraight = Math.abs(sample.curvature) < 0.0025 || sample.isBridge;
  car.drsActive = isStraight && speedKmh > 175 && input.throttle > 0.72 && !input.handbrake && input.brake < 0.05;
  car.drsOpen += ((car.drsActive ? 1 : 0) - car.drsOpen) * (1 - Math.exp(-14 * safeDt));

  // Top speed: ~290 km/h standard, ~316 km/h with DRS flap open!
  const maxSpeedMs = car.drsActive ? 87.8 : 80.6;
  const maxReverseMs = -19.0;

  // F1 hybrid power unit acceleration curve (explosive low-end MGU-K torque + relentless top-end pull)
  let accel = 0;
  if (input.throttle > 0.01) {
    const speedRatio = Math.max(0, car.speed / maxSpeedMs);
    const mguKLaunch = speedKmh < 120 ? 1.18 : 1.0;
    const enginePush = (42.0 * mguKLaunch * (1 - Math.pow(speedRatio, 1.48)) + 5.6) * input.throttle;
    accel += enginePush;
  }

  // Carbon-ceramic F1 braking enhanced by aerodynamic downforce (up to 5.5G braking at high speed!)
  const downforceFactor = 1.0 + speedNorm300 * speedNorm300 * 0.65;
  if (input.brake > 0.01) {
    if (car.speed > 1.2) {
      accel -= 46.0 * downforceFactor * input.brake;
    } else {
      accel -= 15.0 * input.brake;
    }
  }

  // Aerodynamic drag (reduced by 18% when DRS flap opens!)
  const dragCoeff = car.drsActive ? 0.0027 : 0.0033;
  const aeroDrag = dragCoeff * car.speed * Math.abs(car.speed) + 0.13 * car.speed;
  accel -= aeroDrag;

  // Emerald runoff apron subtle grip scrub
  const onEmeraldApron = Math.abs(car.lat) > asphaltHalf + 0.4;
  if (onEmeraldApron && car.speed > 18) {
    accel -= 4.2;
  }

  // Tire slip & handbrake drift scrub
  const absSlip = Math.abs(car.headingOffset);
  if (input.handbrake && car.speed > 12) {
    accel -= 12.5;
  } else if (absSlip > 0.14) {
    accel -= absSlip * 8.8;
  }

  // Elevation slope gravity feel
  const slope = sample.tangent.y;
  accel -= slope * 8.2;

  car.speed += accel * safeDt;
  car.speed = THREE.MathUtils.clamp(car.speed, maxReverseMs, maxSpeedMs);

  if (Math.abs(car.speed) < 0.25 && input.throttle < 0.05 && input.brake < 0.05) {
    car.speed = 0;
  }

  // Compute longitudinal G-force for suspension dive/squat & camera pull
  const rawLongG = ((car.speed - prevSpeed) / safeDt) / 9.81;
  car.longG += (THREE.MathUtils.clamp(rawLongG, -5.5, 4.2) - car.longG) * (1 - Math.exp(-12 * safeDt));

  // Carbon brake disc heat model (glows bright orange-red under hard braking from 140+ km/h!)
  const brakeHeatIn = input.brake > 0.15 && speedKmh > 55 ? input.brake * (0.45 + speedNorm300 * 1.4) : 0;
  const brakeCool = 0.55 + speedNorm300 * 0.75;
  car.brakeTemp = THREE.MathUtils.clamp(car.brakeTemp + (brakeHeatIn * 2.1 - car.brakeTemp * brakeCool) * safeDt, 0, 1);

  // Trail-braking front bite: light braking while turning adds crisp front rotation!
  const trailBrakeBite = input.brake > 0.1 && car.speed > 14 ? 1.18 : 1.0;
  const speedNormLow = Math.min(1, Math.abs(car.speed) / 12.5);
  const highSpeedStability = 1.0 - Math.min(0.44, speedNorm300 * 0.44);
  const driftTurnBoost = input.handbrake && speedKmh > 45 ? 1.56 : 1.0;
  const dirSign = car.speed >= -0.1 ? 1 : -1;

  const yawRate =
    car.steerAngle * 2.32 * speedNormLow * highSpeedStability * driftTurnBoost * trailBrakeBite * dirSign;

  const forwardVel = car.speed * Math.cos(car.headingOffset);
  const ds = forwardVel * safeDt;
  const trackTurnDelta = sample.curvature * ds;

  // Update chassis heading relative to track tangent
  car.headingOffset += yawRate * safeDt - trackTurnDelta;

  // Aero & caster self-aligning torque (smooth counter-steer recovery when releasing steering)
  const aeroAlign = (input.handbrake ? 1.1 : 3.4) * (0.85 + downforceFactor * 0.35);
  if (Math.abs(input.steer) < 0.05 && Math.abs(car.speed) > 4) {
    car.headingOffset *= Math.exp(-aeroAlign * 0.48 * safeDt);
  }
  car.headingOffset = THREE.MathUtils.clamp(car.headingOffset, -1.18, 1.18);

  // Lateral grip scaled by ground-effect downforce
  const centrifugal = car.speed * car.speed * -sample.curvature * (input.handbrake ? 0.23 : 0.072 / downforceFactor);
  const targetLatVel = car.speed * Math.sin(car.headingOffset) + centrifugal;
  const latGrip = (input.handbrake ? 3.9 : 11.8) * (0.88 + speedNorm300 * 0.35);
  car.latVel += (targetLatVel - car.latVel) * (1 - Math.exp(-latGrip * safeDt));

  car.lat += car.latVel * safeDt;

  // Lateral G-force readout for chassis roll, camera corner swing & helmet lean
  const targetLatG = THREE.MathUtils.clamp(
    (car.steerAngle * 2.8 + car.headingOffset * 1.9) * Math.min(1.3, speedKmh / 145),
    -4.5,
    4.5
  );
  car.latG += (targetLatG - car.latG) * (1 - Math.exp(-10 * safeDt));

  // Raised red/white apex kerb detection & suspension rumble phase
  const absLat = Math.abs(car.lat);
  car.onKerb =
    absLat > asphaltHalf - 0.85 &&
    absLat < asphaltHalf + 1.18 &&
    Math.abs(sample.curvature) > 0.0018;
  if (car.onKerb && speedKmh > 25) {
    car.kerbPhase += safeDt * (24 + speedKmh * 0.25);
  }

  // Drift state
  const lateralLoad = Math.abs(car.steerAngle) * (speedKmh / 155) + (input.handbrake ? 0.68 : 0);
  car.drifting =
    speedKmh > 42 &&
    (input.handbrake || (Math.abs(car.headingOffset) > 0.16 && lateralLoad > 0.62));
  const targetDrift = car.drifting
    ? Math.min(1, (input.handbrake ? 0.72 : 0.26) + Math.abs(car.headingOffset) * 1.48)
    : 0;
  car.driftIntensity += (targetDrift - car.driftIntensity) * (1 - Math.exp(-10 * safeDt));

  // Monaco Concrete Barrier Collision Detection + Sparks
  let railHitIntensity = 0;
  let railHitSide = 0;
  if (car.railHitCooldown > 0) car.railHitCooldown = Math.max(0, car.railHitCooldown - safeDt);
  if (car.railHitTimer > 0) car.railHitTimer = Math.max(0, car.railHitTimer - safeDt);

  if (Math.abs(car.lat) > barrierLimit) {
    const sign = Math.sign(car.lat);
    car.lat = sign * barrierLimit;
    railHitSide = sign;
    car.railHitSide = sign;

    const impactSpeed =
      Math.abs(car.latVel) + Math.abs(car.speed) * Math.abs(Math.sin(car.headingOffset));
    car.latVel = -sign * Math.min(4.8, Math.abs(car.latVel) * 0.35 + 1.5);
    car.headingOffset *= 0.34;
    car.speed *= 0.85;

    if (car.railHitCooldown <= 0 && speedKmh > 22) {
      railHitIntensity = THREE.MathUtils.clamp(impactSpeed / 18, 0.32, 1.0);
      car.railHits += 1;
      car.railHitCooldown = 0.5;
      car.railHitTimer = 1.15;
    }
  }

  // Advance arc length along circuit
  const prevS = car.s;
  car.s += ds;

  if (car.s < 0 && prevS < 60) {
    car.s = 0;
    if (car.speed < 0) car.speed = 0;
  }

  // Lap timer & quarterly splits
  car.lapTimeMs += safeDt * 1000;
  car.lapProgress = THREE.MathUtils.clamp(car.s / track.totalLength, 0, 1);

  let crossedSector = 0;
  const nextQuarter = (car.sectorIndex + 1) * 0.25;
  if (car.sectorIndex < 3 && car.lapProgress >= nextQuarter) {
    const prevSum = car.sectors[0] + car.sectors[1] + car.sectors[2];
    car.sectors[car.sectorIndex] = Math.round(car.lapTimeMs - prevSum);
    car.sectorIndex++;
    crossedSector = car.sectorIndex;
  }

  let finishedLap = false;
  if (car.s >= track.totalLength) {
    const prevSum = car.sectors[0] + car.sectors[1] + car.sectors[2];
    car.sectors[3] = Math.max(0, Math.round(car.lapTimeMs - prevSum));
    car.lapProgress = 1;
    finishedLap = true;
    crossedSector = 4;
  }

  const newSpeedKmh = Math.max(0, car.speed * 3.6);
  if (newSpeedKmh > car.topSpeedKmh) car.topSpeedKmh = newSpeedKmh;
  car.wheelSpin += (car.speed / 0.37) * safeDt;

  // 8-speed F1 seamless-shift gearbox & RPM
  let gearChanged = 0;
  if (car.speed < -0.4) {
    car.gear = 0;
    car.rpm = THREE.MathUtils.clamp(0.2 + (Math.abs(car.speed) / 19) * 0.65, 0.15, 0.9);
  } else {
    const thresholds = [0, 62, 104, 146, 186, 224, 260, 290, 326];
    let gear = 1;
    for (let g = 1; g <= 8; g++) {
      if (newSpeedKmh >= thresholds[g - 1]) gear = g;
    }
    car.gear = gear;
    if (prevGear > 0 && gear !== prevGear && newSpeedKmh > 40) {
      gearChanged = gear > prevGear ? 1 : -1;
      car.shiftFlash = 1.0;
    }
    const gMin = thresholds[gear - 1];
    const gMax = thresholds[gear];
    const inGear = THREE.MathUtils.clamp((newSpeedKmh - gMin) / Math.max(1, gMax - gMin), 0, 1);
    const targetRpm = gear === 1 ? 0.15 + inGear * 0.83 : 0.48 + inGear * 0.51;
    car.rpm += (targetRpm - car.rpm) * (1 - Math.exp(-17 * safeDt));
  }

  car.shiftFlash = Math.max(0, car.shiftFlash - safeDt * 7.5);

  return { finishedLap, railHitIntensity, railHitSide, crossedSector, gearChanged };
}

/**
 * Computes world position and orientation quaternion for a car at (s, lat, headingOffset).
 */
export function computeCarWorldTransform(
  track: TrackData,
  s: number,
  lat: number,
  headingOffset: number,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion
): void {
  const sp = sampleTrackAt(track, s);
  outPos.copy(sp.pos).addScaledVector(sp.right, lat).addScaledVector(sp.up, 0.04);

  const cosH = Math.cos(headingOffset);
  const sinH = Math.sin(headingOffset);
  const forward = new THREE.Vector3()
    .addScaledVector(sp.tangent, cosH)
    .addScaledVector(sp.right, sinH)
    .normalize();
  const right = new THREE.Vector3().crossVectors(forward, sp.up).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();

  const basisX = new THREE.Vector3().crossVectors(up, forward).normalize();
  const mat = new THREE.Matrix4().makeBasis(basisX, up, forward);
  outQuat.setFromRotationMatrix(mat);
}
