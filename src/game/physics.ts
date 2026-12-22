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
    railHitCooldown: 0,
    railHitTimer: 0,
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
  crossedSector: number; // 1..4 if crossed this step, else 0
}

/**
 * Semi-arcade Formula 1 physics in curvilinear circuit coordinates.
 * Lets the player clip red/white apex kerbs, sweep onto the emerald-teal Monaco apron,
 * drift with handbrake, hit 270+ km/h with DRS on bridges/straights, and bounce cleanly off concrete rails.
 */
export function stepCarPhysics(
  car: CarState,
  track: TrackData,
  input: DrivingInput,
  dt: number
): PhysicsStepResult {
  const safeDt = Math.min(0.05, Math.max(0.001, dt));
  const sample = sampleTrackAt(track, car.s);

  // Road half-width + 2.6m Monaco emerald apron - car half-width (~1.12m)
  const asphaltHalf = track.roadWidth * 0.5;
  const barrierLimit = asphaltHalf + 1.42;

  car.throttle = input.throttle;
  car.brake = input.brake;
  car.handbrake = input.handbrake;

  // Responsive F1 steering rack
  const steerLerp = 1 - Math.exp(-12.5 * safeDt);
  car.steerAngle += (input.steer - car.steerAngle) * steerLerp;

  const speedKmh = Math.abs(car.speed) * 3.6;

  // DRS boost on straights / suspension bridges above 170 km/h
  const isStraight = Math.abs(sample.curvature) < 0.0024 || sample.isBridge;
  car.drsActive = isStraight && speedKmh > 170 && input.throttle > 0.7 && !input.handbrake;

  // Top speed: ~266 km/h standard, ~285 km/h with DRS
  const maxSpeedMs = car.drsActive ? 79.2 : 73.9;
  const maxReverseMs = -18.5;

  // Punchy F1 hybrid torque curve
  let accel = 0;
  if (input.throttle > 0.01) {
    const speedRatio = Math.max(0, car.speed / maxSpeedMs);
    const enginePush = (38.0 * (1 - Math.pow(speedRatio, 1.5)) + 5.2) * input.throttle;
    accel += enginePush;
  }

  if (input.brake > 0.01) {
    if (car.speed > 1.2) {
      // Carbon-ceramic F1 braking
      accel -= 49.0 * input.brake;
    } else {
      // Reverse
      accel -= 14.5 * input.brake;
    }
  }

  // Rolling resistance + aerodynamic downforce drag
  const aeroDrag = 0.0036 * car.speed * Math.abs(car.speed) + 0.15 * car.speed;
  accel -= aeroDrag;

  // Slight off-asphalt grass/apron scrub when deep on the emerald runoff
  const onEmeraldApron = Math.abs(car.lat) > asphaltHalf + 0.35;
  if (onEmeraldApron && car.speed > 20) {
    accel -= 3.2;
  }

  // Drift scrubbing & slip drag
  const absSlip = Math.abs(car.headingOffset);
  if (input.handbrake && car.speed > 12) {
    accel -= 11.2;
  } else if (absSlip > 0.14) {
    accel -= absSlip * 9.0;
  }

  // Gravity influence on coastal hills & bridge climbs
  const slope = sample.tangent.y;
  accel -= slope * 7.5;

  car.speed += accel * safeDt;
  car.speed = THREE.MathUtils.clamp(car.speed, maxReverseMs, maxSpeedMs);

  if (Math.abs(car.speed) < 0.25 && input.throttle < 0.05 && input.brake < 0.05) {
    car.speed = 0;
  }

  // Steering yaw rate
  const speedNorm = Math.min(1, Math.abs(car.speed) / 13.5);
  const highSpeedStability = 1.0 - Math.min(0.44, (speedKmh / 280) * 0.44);
  const driftTurnBoost = input.handbrake && speedKmh > 45 ? 1.52 : 1.0;
  const dirSign = car.speed >= -0.1 ? 1 : -1;

  const yawRate = car.steerAngle * 2.25 * speedNorm * highSpeedStability * driftTurnBoost * dirSign;

  const forwardVel = car.speed * Math.cos(car.headingOffset);
  const ds = forwardVel * safeDt;
  const trackTurnDelta = sample.curvature * ds;

  car.headingOffset += yawRate * safeDt - trackTurnDelta;

  // Natural aero self-centering alignment torque
  const gripFactor = input.handbrake ? 1.25 : 3.6;
  if (Math.abs(input.steer) < 0.05 && Math.abs(car.speed) > 4) {
    car.headingOffset *= Math.exp(-gripFactor * 0.45 * safeDt);
  }
  car.headingOffset = THREE.MathUtils.clamp(car.headingOffset, -1.15, 1.15);

  // Lateral velocity + subtle cornering centrifugal load
  const centrifugal = car.speed * car.speed * -sample.curvature * (input.handbrake ? 0.21 : 0.08);
  const targetLatVel = car.speed * Math.sin(car.headingOffset) + centrifugal;
  const latGrip = input.handbrake ? 4.3 : 12.0;
  car.latVel += (targetLatVel - car.latVel) * (1 - Math.exp(-latGrip * safeDt));

  car.lat += car.latVel * safeDt;

  // Raised red/white apex kerb rumble detection (matches kerb geometry at asphaltHalf - 0.25 .. + 1.15)
  const absLat = Math.abs(car.lat);
  car.onKerb =
    absLat > asphaltHalf - 0.85 &&
    absLat < asphaltHalf + 1.15 &&
    Math.abs(sample.curvature) > 0.0018;

  // Drift state
  const lateralLoad = Math.abs(car.steerAngle) * (speedKmh / 160) + (input.handbrake ? 0.65 : 0);
  car.drifting =
    speedKmh > 42 &&
    (input.handbrake || (Math.abs(car.headingOffset) > 0.17 && lateralLoad > 0.65));
  const targetDrift = car.drifting
    ? Math.min(1, (input.handbrake ? 0.68 : 0.26) + Math.abs(car.headingOffset) * 1.45)
    : 0;
  car.driftIntensity += (targetDrift - car.driftIntensity) * (1 - Math.exp(-10 * safeDt));

  // Monaco Concrete Barrier Collision Detection
  let railHitIntensity = 0;
  if (car.railHitCooldown > 0) car.railHitCooldown = Math.max(0, car.railHitCooldown - safeDt);
  if (car.railHitTimer > 0) car.railHitTimer = Math.max(0, car.railHitTimer - safeDt);

  if (Math.abs(car.lat) > barrierLimit) {
    const sign = Math.sign(car.lat);
    car.lat = sign * barrierLimit;

    const impactSpeed =
      Math.abs(car.latVel) + Math.abs(car.speed) * Math.abs(Math.sin(car.headingOffset));
    car.latVel = -sign * Math.min(4.6, Math.abs(car.latVel) * 0.35 + 1.45);
    car.headingOffset *= 0.36;
    car.speed *= 0.84;

    if (car.railHitCooldown <= 0 && speedKmh > 24) {
      railHitIntensity = THREE.MathUtils.clamp(impactSpeed / 18, 0.3, 1.0);
      car.railHits += 1;
      car.railHitCooldown = 0.55;
      car.railHitTimer = 1.2;
    }
  }

  // Advance arc length along circuit
  const prevS = car.s;
  car.s += ds;

  if (car.s < 0 && prevS < 60) {
    car.s = 0;
    if (car.speed < 0) car.speed = 0;
  }

  // Lap timer & quarterly sector splits (Q1..Q4)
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

  // 7-speed F1 seamless-shift gearbox & RPM
  if (car.speed < -0.4) {
    car.gear = 0;
    car.rpm = THREE.MathUtils.clamp(0.2 + (Math.abs(car.speed) / 18) * 0.65, 0.15, 0.9);
  } else {
    const thresholds = [0, 58, 98, 138, 178, 218, 254, 295];
    let gear = 1;
    for (let g = 1; g <= 7; g++) {
      if (newSpeedKmh >= thresholds[g - 1]) gear = g;
    }
    car.gear = gear;
    const gMin = thresholds[gear - 1];
    const gMax = thresholds[gear];
    const inGear = THREE.MathUtils.clamp((newSpeedKmh - gMin) / Math.max(1, gMax - gMin), 0, 1);
    const targetRpm = gear === 1 ? 0.16 + inGear * 0.82 : 0.45 + inGear * 0.53;
    car.rpm += (targetRpm - car.rpm) * (1 - Math.exp(-16 * safeDt));
  }

  return { finishedLap, railHitIntensity, crossedSector };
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
